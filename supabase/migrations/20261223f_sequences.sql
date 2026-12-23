-- Follow-up sequences. A sequence is a list of templates with a gap in days before each. The app shows each follow-up when it is
-- due and a person approves it; nothing here sends an email. The database stops the sequence the moment there is a reason to.
create table public.sequences(id bigint generated always as identity primary key, name text not null unique check (length(name) between 1 and 120),
 steps jsonb not null check (jsonb_typeof(steps)='array' and jsonb_array_length(steps) between 1 and 8), created_by text default (auth.jwt()->>'email'), updated_at timestamptz not null default now());
-- step: which follow-up is next, counting from 0. It is -1 while the opening email it hangs on is still a draft.
create table public.sequence_people(id bigint generated always as identity primary key, sequence_id bigint not null references public.sequences(id) on delete cascade,
 contact_id bigint not null references public.contacts(id) on delete cascade, firm_id bigint references public.firms(id) on delete cascade, owner text not null,
 step int not null default 0, due date, email_id uuid references public.tracked_emails(id) on delete set null,
 state text not null default 'active' check (state in ('active','stopped','done')), why text, started_at timestamptz not null default now(), ended_at timestamptz);
create unique index sequence_people_one on public.sequence_people(contact_id) where state='active';
create index sequence_people_due on public.sequence_people(owner,due) where state='active'; create index sequence_people_seq on public.sequence_people(sequence_id);
create index sequence_people_firm on public.sequence_people(firm_id); create index sequence_people_email on public.sequence_people(email_id);
alter table public.sequences enable row level security; alter table public.sequence_people enable row level security;
create policy "team all" on public.sequences for all to authenticated using ((select public.is_team())) with check ((select public.is_team()));
create policy "team read" on public.sequence_people for select to authenticated using ((select public.is_team()));
revoke all on public.sequences,public.sequence_people from anon, authenticated; grant select,insert,update,delete on public.sequences to authenticated; grant select on public.sequence_people to authenticated;
grant select,insert,update,delete on public.sequences,public.sequence_people to service_role;
create trigger no_dnc_sequence before insert on public.sequence_people for each row execute function public.block_do_not_contact();
create trigger zz_log after insert or update or delete on public.sequences for each row execute function public.log_change();
create trigger zz_log after insert or update or delete on public.sequence_people for each row execute function public.log_change();

create function public.london(t timestamptz) returns date language sql stable set search_path to '' as $$ select (t at time zone 'Europe/London')::date $$;
-- When a follow-up falls due: so many days after the last email, and never at a weekend. Null when there isn't one.
create function public.follow_due(p_steps jsonb, p_step int, p_from date) returns date language sql immutable set search_path to '' as $$
 select d+case extract(isodow from d) when 6 then 2 when 7 then 1 else 0 end from (select p_from+(p_steps->p_step->>'d')::int d where p_step between 0 and jsonb_array_length(p_steps)-1) x $$;
create function public.seq_next(p_id bigint, p_from date) returns void language sql set search_path to '' as $$
 update public.sequence_people p set step=p.step+1, email_id=null, due=public.follow_due(s.steps,p.step+1,p_from), state=case when p.step+1<jsonb_array_length(s.steps) then 'active' else 'done' end,
  why=case when p.step+1<jsonb_array_length(s.steps) then null else 'All follow-ups done, no reply' end, ended_at=case when p.step+1<jsonb_array_length(s.steps) then null else now() end
 from public.sequences s where p.id=p_id and s.id=p.sequence_id and p.state='active' $$;
create function public.seq_stop(p_firm bigint, p_contact bigint, p_since timestamptz, p_why text) returns void language sql set search_path to '' as $$
 update public.sequence_people set state='stopped',why=p_why,ended_at=now(),due=null where state='active' and started_at<=p_since and (firm_id=p_firm or contact_id=p_contact) $$;

create function public.seq_on_history() returns trigger language plpgsql security definer set search_path to '' as $$
declare t timestamptz:=coalesce(new.at,case when new.happened_on<public.london(now()) then new.happened_on::timestamptz else now() end); begin
 if new.channel in ('Reply','Call','Meeting') then
  perform public.seq_stop(new.firm_id,new.contact_id,t,case new.channel when 'Reply' then 'They replied' when 'Call' then 'You had a call' else 'You had a meeting' end);
 elsif new.channel='Email' and new.contact_id is not null then
  -- Someone wrote to them by hand, so count the gap from that email instead.
  update public.sequence_people p set due=greatest(p.due,public.follow_due(s.steps,p.step,public.london(t))) from public.sequences s
   where s.id=p.sequence_id and p.contact_id=new.contact_id and p.state='active' and p.email_id is null and p.step>=0 and t>=p.started_at; end if;
 return null; end $$;
create trigger seq_history after insert on public.outreach for each row execute function public.seq_on_history();
create function public.seq_on_meeting() returns trigger language plpgsql security definer set search_path to '' as $$ begin
 if new.status='booked' and new.firm_id is not null and new.starts_at>now() then perform public.seq_stop(new.firm_id,new.contact_id,now(),'A meeting is booked'); end if; return null; end $$;
create trigger seq_meeting after insert or update of firm_id,status on public.meetings for each row execute function public.seq_on_meeting();
create function public.seq_on_contact() returns trigger language plpgsql security definer set search_path to '' as $$ begin
 perform public.seq_stop(null,new.id,now(),'Marked do not contact'); return null; end $$;
create trigger seq_contact after update of do_not_contact on public.contacts for each row when (new.do_not_contact and not old.do_not_contact) execute function public.seq_on_contact();
create function public.seq_on_firm() returns trigger language plpgsql security definer set search_path to '' as $$ begin
 perform public.seq_stop(new.id,null,now(),'The firm passed'); return null; end $$;
create trigger seq_firm after update of status on public.firms for each row when (new.status in ('Passed','Competitor') and old.status is distinct from new.status) execute function public.seq_on_firm();
create function public.seq_on_email() returns trigger language plpgsql security definer set search_path to '' as $$ declare i bigint; begin
 if tg_op='DELETE' then delete from public.sequence_people where email_id=old.id and step=-1; return old; end if;
 select id into i from public.sequence_people where email_id=new.id and state='active'; if i is not null then perform public.seq_next(i,public.london(new.sent_at)); end if; return new; end $$;
create trigger seq_sent after update of sent_at on public.tracked_emails for each row when (old.sent_at is null and new.sent_at is not null) execute function public.seq_on_email();
create trigger seq_dropped before delete on public.tracked_emails for each row execute function public.seq_on_email();
create function public.seq_on_edit() returns trigger language plpgsql security definer set search_path to '' as $$ begin
 update public.sequence_people set state='done',why='The sequence was shortened',ended_at=now(),due=null where sequence_id=new.id and state='active' and step>=jsonb_array_length(new.steps); return null; end $$;
create trigger seq_edit after update of steps on public.sequences for each row execute function public.seq_on_edit();

-- Starts people on a sequence. With p_email it hangs on an email being written now; without, on the last email this person sent them.
create function public.start_sequence(p_seq bigint, p_contacts bigint[], p_email uuid default null) returns jsonb language plpgsql security definer set search_path to '' as $$
declare me text:=lower(auth.jwt()->>'email'); s public.sequences; c record; n int:=0; skip jsonb:='[]'; y text; l date; begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 select * into s from public.sequences where id=p_seq; if s.id is null then raise exception 'That sequence has been deleted'; end if;
 if cardinality(p_contacts)>100 or (p_email is not null and cardinality(p_contacts)<>1) then raise exception 'Choose up to 100 people'; end if;
 if p_email is not null and not exists(select 1 from public.tracked_emails where id=p_email and lower(owner)=me and contact_id=p_contacts[1] and sent_at is null) then raise exception 'That email could not be found'; end if;
 for c in select x.id,x.name,x.firm_id,x.email,x.do_not_contact,f.status from public.contacts x left join public.firms f on f.id=x.firm_id where x.id=any(p_contacts) order by x.id loop
  l:=(select max(happened_on) from public.outreach where contact_id=c.id and channel='Email' and lower(by_email)=me);
  y:=case when c.do_not_contact then 'marked do not contact' when c.email is null then 'no email address' when c.status in ('Passed','Competitor') then 'the firm has passed'
   when exists(select 1 from public.sequence_people where contact_id=c.id and state='active') then 'already being followed up'
   when p_email is null and l is null then 'you haven''t emailed them yet'
   when p_email is null and exists(select 1 from public.outreach where firm_id=c.firm_id and channel in ('Reply','Call','Meeting') and happened_on>=l) then 'the firm has been in touch since'
   when exists(select 1 from public.meetings where firm_id=c.firm_id and status='booked' and starts_at>now()) then 'a meeting is booked' end;
  if y is not null then skip:=skip||jsonb_build_object('name',c.name,'why',y); continue; end if;
  insert into public.sequence_people(sequence_id,contact_id,firm_id,owner,step,due,email_id) values(s.id,c.id,c.firm_id,me,case when p_email is null then 0 else -1 end,
   case when p_email is null then greatest(public.london(now()),public.follow_due(s.steps,0,l)) end,p_email);
  n:=n+1; end loop;
 return jsonb_build_object('started',n,'skipped',skip); end $$;
create function public.sequence_act(p_id bigint, p_act text, p_email uuid default null) returns void language plpgsql security definer set search_path to '' as $$
declare me text:=lower(auth.jwt()->>'email'); p public.sequence_people; begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 select * into p from public.sequence_people where id=p_id for update;
 if p.id is null or p.state<>'active' then raise exception 'This follow-up has already stopped. Refresh the page.'; end if;
 if p.owner<>me and not (p_act='stop' and public.is_admin()) then raise exception 'Only the person following up can change this'; end if;
 if p_act='stop' then update public.sequence_people set state='stopped',why='Stopped by hand',ended_at=now(),due=null where id=p.id;
 elsif p_act='skip' and p.step>=0 and p.email_id is null then perform public.seq_next(p.id,public.london(now()));
 elsif p_act='again' and p.step>=0 then update public.sequence_people set email_id=null where id=p.id;
 elsif p_act='link' and p.step>=0 and p.email_id is null and exists(select 1 from public.tracked_emails where id=p_email and lower(owner)=me and contact_id=p.contact_id and sent_at is null) then
  update public.sequence_people set email_id=p_email where id=p.id;
 else raise exception 'That can''t be done now. Refresh the page.'; end if; end $$;

revoke execute on function public.seq_next(bigint,date),public.seq_stop(bigint,bigint,timestamptz,text),public.follow_due(jsonb,int,date),public.london(timestamptz),public.seq_on_history(),public.seq_on_meeting(),public.seq_on_contact(),public.seq_on_firm(),public.seq_on_email(),public.seq_on_edit(),public.start_sequence(bigint,bigint[],uuid),public.sequence_act(bigint,text,uuid) from public,anon,authenticated;
grant execute on function public.start_sequence(bigint,bigint[],uuid),public.sequence_act(bigint,text,uuid) to authenticated;
-- People on a sequence aren't "gone quiet": their next step is planned.
do $$ begin
 execute replace(pg_get_functiondef('public.crm_quiet'::regproc),'order by m.last_on desc, f.name limit 100','and not exists(select 1 from public.sequence_people z where z.contact_id=m.contact_id and z.state=''active'') order by m.last_on desc, f.name limit 100');
 execute replace(pg_get_functiondef('backup.snapshot'::regproc),'''calls'',','''calls'',''sequences'',''sequence_people'',');
end $$;
-- Two short templates to go with the follow-up already there, and a sequence that uses all three. People can change any of it.
insert into public.email_templates(name,subject,body,created_by) values
 ('Second follow-up, short','Following up',E'Hi {{first_name}},\n\nI know how busy things get, so I''ll keep this short. Is this something you''d like to hear more about, or is it not the right fit for {{firm}} at the moment? Either answer is really helpful.\n\nIf it''s easier to talk, would you have time for a quick call next week?\n\n{{signature}}\n\nThis is for professional and institutional investors only. Capital is at risk and nothing here is advice.',null),
 ('Last follow-up','Following up',E'Hi {{first_name}},\n\nI haven''t heard back, so I''ll leave it there for now. If the timing changes, or a different kind of deal would suit {{firm}} better, just let me know. I''d be glad to pick it up again.\n\n{{signature}}\n\nThis is for professional and institutional investors only. Capital is at risk and nothing here is advice.',null)
 on conflict do nothing;
insert into public.sequences(name,steps,created_by) select 'Three gentle follow-ups',jsonb_build_array(jsonb_build_object('d',5,'t',a.id),jsonb_build_object('d',7,'t',b.id),jsonb_build_object('d',14,'t',c.id)),null
 from public.email_templates a,public.email_templates b,public.email_templates c where a.name='Follow-up, no reply yet' and b.name='Second follow-up, short' and c.name='Last follow-up';
