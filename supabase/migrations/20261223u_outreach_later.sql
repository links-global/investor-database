-- The rest of introducer outreach: emails that go out at a chosen time, the monthly briefing, and a fresh two-message approach after a quiet spell.
-- A person still writes, checks and approves every email. Choosing a time only delays the send, and the send is checked again first.

/* ---------- sending at a chosen time ---------- */
-- The words are kept only until the email goes, and only the person sending it can read them.
create table public.outbox(email_id uuid primary key references public.tracked_emails(id) on delete cascade, owner text not null, body text not null check (length(body) between 1 and 20000), reply boolean not null default false,
 send_at timestamptz not null, state text not null default 'waiting' check (state in ('waiting','sending','stopped')), why text, created_at timestamptz not null default now(), claimed_at timestamptz);
create index outbox_due on public.outbox(send_at) where state<>'stopped';
create function public.send_later(p_email uuid, p_body text, p_reply boolean, p_at timestamptz) returns void language plpgsql security definer set search_path to '' as $$
declare me text:=lower(auth.jwt()->>'email'); e public.tracked_emails; a public.approaches; d date:=public.london(p_at); cap int; begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 select * into e from public.tracked_emails where id=p_email and lower(owner)=me and sent_at is null and gmail_thread_id is null for update; if e.id is null then raise exception 'That email could not be found'; end if;
 if p_at is null or p_at<now()+interval '2 minutes' then raise exception 'Choose a time that hasn''t passed'; end if;
 if p_at>now()+interval '60 days' then raise exception 'Choose a day in the next 60 days'; end if;
 if not exists(select 1 from public.gmail_accounts where owner=me and scopes like '%gmail.compose%') then raise exception 'Connect Gmail first'; end if;
 select * into a from public.approaches where email_id=p_email;
 if a.draft_step ~ '^[mr]\d$' or exists(select 1 from public.briefing_sends where email_id=p_email) then
  if public.appr_day(d,'email',coalesce(public.appr_where(a),(select coalesce(c.country,f.country) from public.contacts c left join public.firms f on f.id=c.firm_id where c.id=e.contact_id))) is distinct from d then raise exception 'Outreach emails go Tuesday to Thursday, and not on a holiday there. Choose another day.'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('outbox:'||me)); select daily_email into cap from public.approach_setup;
  if (select count(*) from public.outbox o where o.owner=me and o.state='waiting' and public.london(o.send_at)=d and (exists(select 1 from public.approaches x where x.email_id=o.email_id) or exists(select 1 from public.briefing_sends x where x.email_id=o.email_id)))
   +(select count(*) from public.approach_log l where d=public.london(now()) and l.by_email=me and l.kind='sent' and l.ch='email' and public.london(l.at)=d)
   +(select count(*) from public.briefing_sends s join public.tracked_emails t on t.id=s.email_id where d=public.london(now()) and s.owner=me and public.london(t.sent_at)=d)>=cap then raise exception 'That day already has % outreach emails, which is your daily limit. Choose another day.',cap; end if; end if;
 insert into public.outbox(email_id,owner,body,reply,send_at) values(p_email,me,p_body,coalesce(p_reply,false),p_at); end $$;
-- What is due, for the gmail function. Anything that missed its time by three hours waits for a person, and nothing is ever tried twice.
create function public.outbox_owners() returns text[] language plpgsql security definer set search_path to '' as $$ begin
 update public.outbox set state='stopped',why='It couldn''t go at the time you chose' where state='waiting' and send_at<now()-interval '3 hours';
 update public.outbox set state='stopped',why='It may already have gone. Look in your Sent folder before you send it again' where state='sending' and claimed_at<now()-interval '15 minutes';
 return array(select distinct owner from public.outbox where state='waiting' and send_at<=now()); end $$;
create function public.outbox_claim(p_owner text) returns jsonb language plpgsql security definer set search_path to '' as $$
declare o public.outbox; e public.tracked_emails; a public.approaches; w text; r jsonb:='[]'; begin
 for o in select * from public.outbox where owner=p_owner and state='waiting' and send_at<=now() order by send_at limit 10 for update skip locked loop
  select * into e from public.tracked_emails where id=o.email_id; if e.sent_at is not null then delete from public.outbox where email_id=o.email_id; continue; end if;
  select * into a from public.approaches where email_id=o.email_id;
  select case when not exists(select 1 from public.team_members m where m.email=p_owner and m.active) then 'Your access is switched off'
   when c.do_not_contact or f.do_not_contact then 'They are marked do not contact'
   when lower(c.email) is distinct from lower(e.to_email) then 'Their email address has changed'
   when exists(select 1 from public.outreach x where x.contact_id=c.id and x.channel in ('Reply','Call','Meeting') and case when x.at is null then x.happened_on>public.london(o.created_at) else x.at>o.created_at end) then 'They''ve been in touch since you wrote it'
   when a.id is not null and a.state not in ('active','asleep','talking','booked') then coalesce(a.why,'Their outreach has stopped')
   when exists(select 1 from public.sequence_people s where s.email_id=o.email_id and s.state<>'active') then 'Their follow-ups have stopped'
   when a.id is not null or exists(select 1 from public.briefing_sends s where s.email_id=o.email_id) then case when (select rules_ok_at from public.approach_setup) is null then 'The country rules are no longer signed off'
    when (select r.paused or r.email='no' and (a.id is null or a.draft_step ~ '^[mr]\d$') from public.approach_rules r where r.country in (coalesce(c.country,f.country),'*') order by r.country='*' limit 1) then 'Email there has been switched off' end end
   into w from (select 1) z left join public.contacts c on c.id=e.contact_id left join public.firms f on f.id=c.firm_id;
  if w is not null then update public.outbox set state='stopped',why=w where email_id=o.email_id; continue; end if;
  update public.outbox set state='sending',claimed_at=now() where email_id=o.email_id; r:=r||jsonb_build_object('id',o.email_id,'body',o.body,'reply',o.reply); end loop;
 return r; end $$;
create function public.outbox_done(p_email uuid, p_error text) returns void language plpgsql security definer set search_path to '' as $$ begin
 if p_error is null then delete from public.outbox where email_id=p_email; else update public.outbox set state='stopped',why=left(p_error,300) where email_id=p_email; end if; end $$;
-- A reply, a stop or starting again takes the waiting email away with it.
create function public.appr_unschedule() returns trigger language plpgsql security definer set search_path to '' as $$ begin
 delete from public.tracked_emails t using public.outbox o where t.id=old.email_id and o.email_id=t.id and o.state='waiting' and t.sent_at is null; return null; end $$;
create trigger appr_unschedule after update of email_id,state on public.approaches for each row when (old.email_id is not null and (new.email_id is distinct from old.email_id or new.state in ('replied','quiet','closed'))) execute function public.appr_unschedule();
create trigger seq_unschedule after update of email_id,state on public.sequence_people for each row when (old.email_id is not null and (new.email_id is distinct from old.email_id or new.state<>'active')) execute function public.appr_unschedule();

/* ---------- the monthly briefing ---------- */
create table public.briefings(id bigint generated always as identity primary key, title text not null check (length(title) between 1 and 200), topic text not null check (length(topic) between 1 and 200), url text not null check (url ~ '^https://'), created_by text not null default (auth.jwt()->>'email'), created_at timestamptz not null default now());
-- Deleting a draft or a waiting email takes its line away too, so that person can be sent it after all.
create table public.briefing_sends(briefing_id bigint not null references public.briefings(id) on delete cascade, contact_id bigint not null references public.contacts(id) on delete cascade, email_id uuid not null references public.tracked_emails(id) on delete cascade, owner text not null, at timestamptz not null default now(), primary key(briefing_id,contact_id));
create index briefing_sends_contact on public.briefing_sends(contact_id); create index briefing_sends_email on public.briefing_sends(email_id);
-- The newest one is also what the main messages share.
create function public.briefing_new() returns trigger language plpgsql security definer set search_path to '' as $$ begin
 update public.approach_setup set briefing_title=new.title,briefing_topic=new.topic,briefing_url=new.url; return null; end $$;
create trigger briefing_new after insert on public.briefings for each row execute function public.briefing_new();
-- Who gets it: people who went quiet, and people who said no but asked for it. Never anyone who said no without asking, or where email isn't allowed.
create function public.appr_readers(p_owner text, p_briefing bigint) returns table(contact_id bigint, name text, firm text, firm_id bigint, source text, why text) language sql stable set search_path to '' as $$
 select c.id,c.name,f.name,f.id,a.hook->>'source',case
  when c.email is null then 'No email address' when r.paused or r.email='no' then 'Email isn''t allowed where they are'
  when r.email in ('company','published') and a.hook->>'basis' is distinct from r.email then 'Nobody has confirmed that email is allowed for them'
  when btrim(coalesce(a.hook->>'source',''))='' then 'We haven''t noted where their details came from, which the email has to say'
  when exists(select 1 from public.briefing_sends s where s.contact_id=c.id and s.briefing_id<>p_briefing and s.at>now()-interval '25 days') then 'They had one in the last month'
  when exists(select 1 from public.outreach o where o.contact_id=c.id and o.channel not in ('Claimed','Reply') and o.happened_on>public.london(now())-7) then 'You were in touch in the last week' end
 from (select distinct on (x.contact_id) x.* from public.approaches x order by x.contact_id,x.id desc) a join public.contacts c on c.id=a.contact_id join public.firms f on f.id=a.firm_id
  join lateral (select * from public.approach_rules q where q.country in (coalesce(c.country,f.country),'*') order by q.country='*' limit 1) r on true
 where a.owner=p_owner and a.briefing and not c.do_not_contact and not f.do_not_contact and f.status not in ('Passed','Competitor') and a.started_at is not null
  and (a.state='quiet' and coalesce(a.reply_type,'') !~ '^[DE]' or a.state='closed' and a.reply_type='D1F')
  and not exists(select 1 from public.introducer_firms i where i.firm_id=f.id and i.stage in ('Agreement sent','Signed'))
  and not exists(select 1 from public.briefing_sends s where s.contact_id=c.id and s.briefing_id=p_briefing) $$;
create function public.briefing_list(p_briefing bigint) returns jsonb language plpgsql stable security definer set search_path to '' as $$ begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 return (select coalesce(jsonb_agg(to_jsonb(x) order by x.why nulls first,x.name),'[]') from public.appr_readers(lower(auth.jwt()->>'email'),p_briefing) x); end $$;
create function public.briefing_link(p_briefing bigint, p_email uuid) returns void language plpgsql security definer set search_path to '' as $$ declare me text:=lower(auth.jwt()->>'email'); c bigint; r record; begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 if (select rules_ok_at from public.approach_setup) is null then raise exception 'The country rules and wording need to be marked as signed off first, under Set-up'; end if;
 select contact_id into c from public.tracked_emails where id=p_email and lower(owner)=me and sent_at is null; if c is null then raise exception 'That email could not be found'; end if;
 select * into r from public.appr_readers(me,p_briefing) x where x.contact_id=c; if not found then raise exception 'They have already had this one, or shouldn''t get it. Refresh the page.'; end if;
 if r.why is not null then raise exception '%',r.why; end if;
 insert into public.briefing_sends(briefing_id,contact_id,email_id,owner) values(p_briefing,c,p_email,me); end $$;

/* ---------- a fresh approach after a quiet spell ---------- */
-- r1 opens with what has changed, and m5 asks for the meeting a week later. Then it goes quiet for another 90 days.
alter table public.approaches add column mini boolean not null default false;
do $$ declare d text; n text; begin
 d:=pg_get_functiondef('public.appr_next'::regproc); n:=replace(replace(replace(d,'when ''wake'' then 7 else 5 end','when ''wake'' then 7 when ''r1'' then 7 else 5 end'),'when ''m5'' then ''m6''','when ''m5'' then case when not a.mini then ''m6'' end'),'when ''wake'' then ''m7''','when ''wake'' then ''m7'' when ''r1'' then ''m5''');
 if length(n)<>length(d)+length(' when ''r1'' then 7')+length('case when not a.mini then  end')+length(' when ''r1'' then ''m5''') then raise exception 'appr_next has changed'; end if; execute n;
 d:=pg_get_functiondef('public.appr_ch'::regproc); n:=replace(d,'p_step in (''m4'',''m6'')','p_step in (''m4'',''m6'',''r1'')'); if n=d then raise exception 'appr_ch has changed'; end if; execute n;
 d:=pg_get_functiondef('public.approach_results'::regproc); n:=replace(d,'l.step ~ ''^m''','l.step ~ ''^[mr]\d'''); if n=d then raise exception 'approach_results has changed'; end if; execute n;
 -- Coming back to someone you already know is the point here, so your own last message doesn't block it. A teammate's still does. A briefing never counts.
 d:=pg_get_functiondef('public.appr_check'::regproc); n:=replace(replace(d,'appr_check(p_contact bigint)','appr_check(p_contact bigint, p_again boolean DEFAULT false)'),'where o.contact_id=c.id and o.channel<>''Claimed'' and o.happened_on>d-90 order by',
  'where o.contact_id=c.id and o.channel<>''Claimed'' and o.happened_on>d-90 and not (p_again and lower(o.by_email)=me) and not (o.channel=''Email'' and exists(select 1 from public.briefing_sends bs join public.tracked_emails te on te.id=bs.email_id where bs.contact_id=c.id and public.london(te.sent_at)=o.happened_on)) order by');
 if n not like '%p_again and lower%' or n not like '%DEFAULT false)%' then raise exception 'appr_check has changed'; end if; drop function public.appr_check(bigint); execute n;
 revoke execute on function public.appr_check(bigint,boolean) from public,anon,authenticated;
 d:=pg_get_functiondef('backup.snapshot'::regproc); n:=replace(d,'''approaches'',','''briefings'',''briefing_sends'',''approaches'','); if n=d then raise exception 'snapshot has changed'; end if; execute n; end $$;
create function public.approach_again() returns setof bigint language plpgsql stable security definer set search_path to '' as $$ begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 return query select a.id from public.approaches a join public.contacts c on c.id=a.contact_id where a.owner=lower(auth.jwt()->>'email') and a.state='quiet' and a.again_on<=public.london(now()) and not c.do_not_contact
  and not exists(select 1 from public.approaches z where z.contact_id=a.contact_id and z.id>a.id) order by a.again_on limit 200; end $$;
create function public.approach_restart(p_id bigint, p jsonb) returns bigint language plpgsql security definer set search_path to '' as $$
declare me text:=lower(auth.jwt()->>'email'); a public.approaches; n public.approaches; k jsonb; t text:=p->>'kind'; d date:=public.london(now()); i bigint; begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 select * into a from public.approaches where id=p_id for update;
 if a.id is null or a.state<>'quiet' or exists(select 1 from public.approaches z where z.contact_id=a.contact_id and z.id>a.id) then raise exception 'This has already moved on. Refresh the page.'; end if;
 if a.owner<>me then raise exception 'Only the person running this can change it'; end if;
 if t='later' then update public.approaches set again_on=d+90,touched_at=now() where id=a.id; return null; end if;
 if t is null or t not in ('move','post','news','new') then raise exception 'Say what has changed first'; end if;
 if t='post' and (btrim(coalesce(p->>'topic',''))='' or btrim(coalesce(p->>'point',''))='') then raise exception 'Say what their post was about'; end if;
 if t='news' and btrim(coalesce(p->>'event',''))='' then raise exception 'Say what the news was'; end if;
 if (select rules_ok_at from public.approach_setup) is null then raise exception 'The country rules and wording need to be marked as signed off first, under Set-up'; end if;
 k:=public.appr_check(a.contact_id,true); if jsonb_array_length(k->'blocks')>0 then raise exception '%',k->'blocks'->>0; end if;
 n:=a; n.li_ok:=a.li_ok and (k->'rule'->>'linkedin')::boolean; n.connected_on:=case when n.li_ok then coalesce((k->>'connected')::date,a.connected_on) end;
 n.email_ok:=a.email_ok and exists(select 1 from public.contacts where id=a.contact_id and email is not null) and (k->'rule'->>'email'='yes' or k->'rule'->>'email'=a.hook->>'basis');
 if public.appr_ch(n,'r1') is null then raise exception 'There''s no way to reach them. You aren''t connected on LinkedIn, and email isn''t allowed or there''s no address.'; end if;
 insert into public.approaches(contact_id,firm_id,owner,state,segment,tier,email_ok,li_ok,hook,connected_on,step,due,mini,briefing,started_at)
  values(a.contact_id,(select firm_id from public.contacts where id=a.contact_id),me,'active',case when (k->>'uk_only')::boolean then 'uk' else a.segment end,a.tier,n.email_ok,n.li_ok,
   a.hook||jsonb_strip_nulls(jsonb_build_object('again',t,'topic',nullif(btrim(p->>'topic'),''),'point',nullif(btrim(p->>'point'),''),'event',nullif(btrim(p->>'event'),''))),n.connected_on,'r1',public.appr_day(d,public.appr_ch(n,'r1'),k->>'country'),true,a.briefing,now()) returning id into i;
 update public.approaches set again_on=null where id=a.id; return i; end $$;

/* ---------- access ---------- */
do $$ declare t text; begin
 foreach t in array array['outbox','briefings','briefing_sends'] loop
  execute format('alter table public.%I enable row level security',t); execute format('revoke all on public.%I from anon,authenticated',t); execute format('grant select on public.%I to authenticated',t); execute format('grant select,insert,update,delete on public.%I to service_role',t); end loop;
 for t in select p.oid::regprocedure::text from pg_catalog.pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('send_later','outbox_owners','outbox_claim','outbox_done','appr_unschedule','briefing_new','appr_readers','briefing_list','briefing_link','approach_again','approach_restart') loop
  execute 'revoke execute on function '||t||' from public,anon,authenticated'; end loop; end $$;
create policy "own read" on public.outbox for select to authenticated using ((select public.is_team()) and owner=(select lower(auth.jwt()->>'email')));
create policy "team read" on public.briefings for select to authenticated using ((select public.is_team()));
create policy "team read" on public.briefing_sends for select to authenticated using ((select public.is_team()));
grant insert(title,topic,url) on public.briefings to authenticated;
create policy "admin add" on public.briefings for insert to authenticated with check ((select public.is_admin()));
grant execute on function public.send_later(uuid,text,boolean,timestamptz),public.briefing_list(bigint),public.briefing_link(bigint,uuid),public.approach_again(),public.approach_restart(bigint,jsonb) to authenticated;
grant execute on function public.outbox_owners(),public.outbox_claim(text),public.outbox_done(uuid,text) to service_role;
create trigger zz_log after insert or update or delete on public.briefings for each row execute function public.log_change();
-- Every five minutes, but only when something is due.
select cron.schedule('outbox','2-59/5 * * * *',$$select net.http_post(url:='https://mufmcxwekkpwwhbnlqgo.supabase.co/functions/v1/gmail', headers:=jsonb_build_object('Content-Type','application/json','x-cron-key',(select value from public.app_secrets where name='gmail_cron')), body:='{"action":"outbox_cron"}'::jsonb, timeout_milliseconds:=120000) where exists(select 1 from public.outbox where state<>'stopped' and send_at<=now())$$);
