-- Introducer outreach: a 21-day set of LinkedIn and email messages to one adviser or introducer, with a meeting as its goal.
-- The database decides who may be contacted, on which channel and when, and stops everything as soon as there is a reply.
-- Nothing here sends anything: each message shows up on its day and a person sends it. The wording lives in approach_words, not in code.
create table public.approach_rules(country text primary key, linkedin boolean not null default true,
 email text not null default 'yes' check (email in ('yes','no','company','published')), letter boolean not null default true,
 paused boolean not null default false, note text check (length(note)<=500), updated_at timestamptz not null default now());
create table public.approach_setup(id boolean primary key default true check (id), rules_ok_by text, rules_ok_at timestamptz,
 free_ok boolean not null default false, clients_ok boolean not null default false,
 briefing_title text check (length(briefing_title)<=200), briefing_topic text check (length(briefing_topic)<=200), briefing_url text check (briefing_url ~ '^https://'), overview_url text check (overview_url ~ '^https://'),
 website text check (website ~ '^https://'), daily_email int not null default 20 check (daily_email between 1 and 100), daily_linkedin int not null default 15 check (daily_linkedin between 1 and 30),
 quiet_from text not null default '12-22' check (quiet_from ~ '^\d\d-\d\d$'), quiet_to text not null default '01-04' check (quiet_to ~ '^\d\d-\d\d$'));
create table public.approach_words(key text not null, segment text not null default 'all' check (segment in ('all','intl','uk','ref')), subject text, body text not null check (length(body)<=5000), updated_at timestamptz not null default now(), primary key(key,segment));
create table public.holidays(country text not null, day date not null, primary key(country,day));

-- step: the next message. s0 warm-up, m1 to m7 as in the plan, wake after a pause, n3 and n8 when they agreed but haven't booked,
-- cf and rm around a meeting, ns and ns2 after a no-show. m2 can wait beside the others, because it depends on them accepting.
create table public.approaches(id bigint generated always as identity primary key,
 contact_id bigint not null references public.contacts(id) on delete cascade, firm_id bigint not null references public.firms(id) on delete cascade, owner text not null,
 state text not null default 'prep' check (state in ('prep','active','asleep','replied','talking','booked','quiet','closed')),
 segment text check (segment in ('intl','uk','ref')), tier text check (tier in ('A','B','C')), email_ok boolean not null default false, li_ok boolean not null default false,
 hook jsonb not null default '{}', connected_on date, asked_on date, withdrawn boolean not null default false,
 step text, due date, m2_due date, email_id uuid references public.tracked_emails(id) on delete set null, draft_step text,
 talk_ch text check (talk_ch in ('email','linkedin')), reply_type text, replied_at timestamptz, meeting_id bigint references public.meetings(id) on delete set null, meeting_at timestamptz,
 briefing boolean not null default true, again_on date, why text, created_at timestamptz not null default now(), started_at timestamptz, touched_at timestamptz not null default now(), ended_at timestamptz);
create unique index approaches_one on public.approaches(contact_id) where state not in ('quiet','closed');
create index approaches_owner on public.approaches(owner,due) where state not in ('quiet','closed');
create index approaches_firm on public.approaches(firm_id); create index approaches_contact on public.approaches(contact_id);
create index approaches_email on public.approaches(email_id); create index approaches_meeting on public.approaches(meeting_id);
create table public.approach_log(id bigint generated always as identity primary key, approach_id bigint not null references public.approaches(id) on delete cascade,
 at timestamptz not null default now(), kind text not null check (kind in ('sent','skipped','reply','answer','meeting')), step text, ch text, type text, by_email text);
create index approach_log_one on public.approach_log(approach_id,at);
insert into public.approach_setup default values;
insert into public.approach_rules(country,email,note) values
 ('*','yes','To confirm with your adviser before the first live campaign.'),
 ('United Kingdom','company','Email is fine to a company or LLP with a clear opt-out. Sole traders and ordinary partnerships need to agree first.'),
 ('Canada','published','Only if they published the address themselves and the message fits their role.'),
 ('Australia','published','Same as Canada until your adviser confirms.');
insert into public.approach_rules(country,email,note) select c,'no','Off until confirmed. Several EU countries need consent for business email.'
 from unnest(array['Austria','Belgium','Bulgaria','Croatia','Cyprus','Czechia','Denmark','Estonia','Finland','France','Germany','Greece','Hungary','Ireland','Italy','Latvia','Lithuania','Luxembourg','Malta','Netherlands','Poland','Portugal','Romania','Slovakia','Slovenia','Spain','Sweden']) c;
insert into public.approach_rules(country,linkedin,email,letter,paused,note) values ('United States',false,'no',false,true,'Outreach to US firms is paused.');

-- A whole firm can ask to be left alone. Everyone there now, and anyone added later, is then do not contact.
alter table public.firms add column do_not_contact boolean not null default false;
create function public.firm_dnc() returns trigger language plpgsql security definer set search_path to '' as $$ begin
 update public.contacts set do_not_contact=true where firm_id=new.id and not do_not_contact; return null; end $$;
create trigger firm_dnc after update of do_not_contact on public.firms for each row when (new.do_not_contact and not old.do_not_contact) execute function public.firm_dnc();
create function public.contact_dnc() returns trigger language plpgsql security definer set search_path to '' as $$ begin
 if exists(select 1 from public.firms where id=new.firm_id and do_not_contact) then new.do_not_contact:=true; end if; return new; end $$;
create trigger contact_dnc before insert or update of firm_id on public.contacts for each row when (new.firm_id is not null) execute function public.contact_dnc();

-- What goes in each person's own messages: full name, role, city, LinkedIn page and phone.
alter table public.mail_settings add column outreach jsonb not null default '{}';

/* ---------- days and channels ---------- */
-- The first day on or after p when this may go: email Tuesday to Thursday, the rest on weekdays, never on a holiday there or in the closed weeks.
create function public.appr_day(p date, p_ch text, p_country text) returns date language sql stable set search_path to '' as $$
 select min(d)::date from pg_catalog.generate_series(p::timestamp,p::timestamp+interval '60 days',interval '1 day') d, public.approach_setup s
 where case when p_ch='email' then extract(isodow from d) between 2 and 4 else extract(isodow from d)<6 end
  and not case when s.quiet_from<=s.quiet_to then to_char(d,'MM-DD') between s.quiet_from and s.quiet_to else to_char(d,'MM-DD')>=s.quiet_from or to_char(d,'MM-DD')<=s.quiet_to end
  and not exists(select 1 from public.holidays h where h.country=p_country and h.day=d::date) $$;
create function public.appr_ch(a public.approaches, p_step text) returns text language sql immutable set search_path to '' as $$
 select case when p_step in ('s0','m1','m2') then 'linkedin' when p_step='m3' then 'email'
  when p_step in ('m4','m6') then case when a.connected_on is not null and a.li_ok then 'linkedin' when a.email_ok then 'email' end
  when p_step in ('m5','m7') then case when a.email_ok then 'email' when a.connected_on is not null then 'linkedin' end
  else coalesce(a.talk_ch,case when a.email_ok then 'email' else 'linkedin' end) end $$;
create function public.appr_where(a public.approaches) returns text language sql stable set search_path to '' as $$
 select coalesce(c.country,f.country) from public.contacts c join public.firms f on f.id=a.firm_id where c.id=a.contact_id $$;
-- Moves on from p_step, done on p_on. The gap runs from the day it was really done, so a late message never bunches up the next one.
create function public.appr_next(p_id bigint, p_step text, p_on date) returns void language plpgsql set search_path to '' as $$
declare a public.approaches; n text:=p_step; g int:=0; duo boolean; w text; begin
 select * into a from public.approaches where id=p_id; w:=public.appr_where(a); duo:=a.li_ok and not a.withdrawn;
 if p_step='cf' then
  update public.approaches set step=case when public.london(meeting_at)-1>p_on then 'rm' end, due=case when public.london(meeting_at)-1>p_on then public.london(meeting_at)-1 end where id=p_id; return;
 elsif p_step='rm' then update public.approaches set step=null,due=null where id=p_id; return; end if;
 loop
  g:=g+case n when 's0' then 1 when 'm1' then 3 when 'm2' then 4 when 'm3' then 4 when 'm4' then case when duo then 3 else 4 end when 'm5' then case when duo then 4 else 5 end
   when 'm6' then case when duo then 6 else 7 end when 'wake' then 7 else 5 end;
  n:=case n when 's0' then case when a.connected_on is null then 'm1' when a.email_ok then 'm3' else 'm2' end when 'm1' then case when a.email_ok then 'm3' else 'm2' end
   when 'm2' then 'm4' when 'm3' then 'm4' when 'm4' then 'm5' when 'm5' then 'm6' when 'm6' then 'm7' when 'wake' then 'm7' when 'n3' then 'n8' when 'ns' then 'ns2' end;
  exit when n is null or public.appr_ch(a,n) is not null;
 end loop;
 if n is null then
  update public.approaches set state='quiet',step=null,due=null,m2_due=null,why=case p_step when 'n8' then 'Agreed to meet but didn''t book' when 'ns2' then 'Missed the meeting' else 'No reply to any message' end,again_on=p_on+90,ended_at=now() where id=p_id;
 else
  update public.approaches set step=n,due=case when n='m2' and a.connected_on is null then null when n='m2' then public.appr_day(greatest(p_on,a.connected_on)+2,'linkedin',w)
    else public.appr_day(greatest(p_on+g,case when n='m4' then a.m2_due+3 end),public.appr_ch(a,n),w) end where id=p_id; end if; end $$;
create function public.appr_sent(p_id bigint, p_step text, p_ch text, p_at timestamptz, p_kind text default 'sent') returns void language plpgsql set search_path to '' as $$
declare a public.approaches; d date:=public.london(p_at); begin
 select * into a from public.approaches where id=p_id for update; if a.id is null then return; end if;
 insert into public.approach_log(approach_id,at,kind,step,ch,by_email) values(a.id,p_at,p_kind,p_step,p_ch,a.owner);
 update public.approaches set touched_at=now(),email_id=null,draft_step=null,asked_on=case when p_step='m1' and p_kind='sent' then d else asked_on end where id=a.id;
 if p_kind='sent' and p_step<>'s0' then update public.introducer_firms set stage='Contacted' where firm_id=a.firm_id and stage='To contact'; end if;
 if a.state in ('quiet','closed','replied') then return; end if;
 -- The question that waits for them to accept sits beside the main run.
 if p_step='m2' and a.step is distinct from 'm2' then
  update public.approaches set m2_due=null,due=case when step='m4' then greatest(due,public.appr_day(d+3,'linkedin',public.appr_where(a))) else due end where id=a.id; return; end if;
 if a.step is distinct from p_step then return; end if;
 if p_step='m4' then update public.approaches set m2_due=null where id=a.id; end if;
 if a.state='asleep' then update public.approaches set state='active' where id=a.id; end if;
 perform public.appr_next(a.id,p_step,d); end $$;

/* ---------- who may be approached ---------- */
create function public.appr_check(p_contact bigint) returns jsonb language plpgsql stable set search_path to '' as $$
declare c public.contacts; f public.firms; r public.approach_rules; me text:=lower(auth.jwt()->>'email'); b text[]:='{}'; w text[]:='{}'; ctry text; d date:=public.london(now()); x text; seg text; y record; begin
 select * into c from public.contacts where id=p_contact; if c.id is null then raise exception 'That person has been removed'; end if;
 select * into f from public.firms where id=c.firm_id; ctry:=coalesce(c.country,f.country);
 select * into r from public.approach_rules where country=ctry; if r.country is null then select * into r from public.approach_rules where country='*'; end if;
 if f.id is null then b:=b||'They aren''t linked to a firm'::text;
 elsif f.kind is distinct from 'Introducer' then b:=b||'This is for introducers and advisers, and their firm is listed as an investor'::text; end if;
 if ctry is null then b:=b||'Their country isn''t known, so the rules for contacting them aren''t either'::text;
 elsif r.paused then b:=b||('Outreach in '||ctry||' is paused'); end if;
 if c.do_not_contact or f.do_not_contact then b:=b||'Marked do not contact'::text; end if;
 if f.status in ('Passed','Competitor') then b:=b||('The firm is marked '||lower(f.status)); end if;
 if exists(select 1 from public.introducer_firms i where i.firm_id=f.id and i.stage in ('Agreement sent','Signed')) then b:=b||'The firm is already signed up, or has the agreement'::text; end if;
 if exists(select 1 from public.raise_firms i where i.firm_id=f.id and i.stage not in ('To contact','Closed','Passed')) then b:=b||'The firm is in an open deal'::text; end if;
 select o.by_email,o.happened_on into y from public.outreach o where o.contact_id=c.id and o.channel<>'Claimed' and o.happened_on>d-90 order by o.happened_on desc limit 1;
 if found then b:=b||(case when lower(y.by_email)=me then 'You were' else initcap(split_part(split_part(coalesce(y.by_email,'someone'),'@',1),'.',1))||' was' end||' in touch with them on '||to_char(y.happened_on,'FMDD Mon')||', which is less than 90 days ago'); end if;
 if exists(select 1 from public.sequence_people s where s.contact_id=c.id and s.state='active') or exists(select 1 from public.campaigns s where s.contact_id=c.id and s.status='active') then b:=b||'They are already in another campaign or sequence'::text; end if;
 if exists(select 1 from public.meetings m where (m.contact_id=c.id or m.firm_id=f.id) and m.status='booked' and m.starts_at>now()) then b:=b||'A meeting with the firm is already booked'::text; end if;
 select initcap(split_part(split_part(o.by_email,'@',1),'.',1)) into x from public.outreach o where o.firm_id=f.id and o.contact_id is distinct from c.id and o.channel<>'Claimed' and o.happened_on>d-90 order by o.happened_on desc limit 1;
 if x is not null then w:=w||(x||' was in touch with someone else at the firm in the last 90 days'); end if;
 select z.name into x from public.approaches a join public.contacts z on z.id=a.contact_id where a.firm_id=f.id and a.contact_id<>c.id and a.state not in ('prep','quiet','closed') limit 1;
 if found then w:=w||(x||' at the same firm is being approached too'); end if;
 -- A UK firm that isn't known to be unregulated gets the wording that never mentions fees.
 seg:=case when ctry='United Kingdom' and f.regulated is distinct from 'Unregulated' then 'uk' when f.firm_type ~* 'account|law|solicitor|legal|property consult|estate agent' or ctry='United Kingdom' then 'ref' else 'intl' end;
 return jsonb_build_object('blocks',to_jsonb(b),'warns',to_jsonb(w),'country',ctry,'city',coalesce(c.city,f.city),'rule',to_jsonb(r),'segment',seg,'uk_only',seg='uk',
  'company',f.name ~* '\y(ltd|limited|llp|plc)\y\.?','connected',(select coalesce(k.connected_on,'2000-01-01') from public.connections k where k.contact_id=c.id and lower(k.owner)=me and k.source is distinct from 'gmail' limit 1)); end $$;
create function public.approach_check(p_contact bigint) returns jsonb language plpgsql security definer set search_path to '' as $$ begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if; return public.appr_check(p_contact); end $$;

-- Lines people up to be prepared. Nobody is contacted until each one has been given a reason and approved.
create function public.approach_add(p_contacts bigint[]) returns jsonb language plpgsql security definer set search_path to '' as $$
declare me text:=lower(auth.jwt()->>'email'); c record; k jsonb; n int:=0; skip jsonb:='[]'; i bigint; begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 if cardinality(p_contacts)>100 then raise exception 'Choose up to 100 people'; end if;
 for c in select id,name,firm_id from public.contacts where id=any(p_contacts) order by id loop
  if exists(select 1 from public.approaches where contact_id=c.id and state not in ('quiet','closed')) then skip:=skip||jsonb_build_object('name',c.name,'why','They are already in introducer outreach'); continue; end if;
  k:=public.appr_check(c.id); if jsonb_array_length(k->'blocks')>0 then skip:=skip||jsonb_build_object('name',c.name,'why',k->'blocks'->>0); continue; end if;
  insert into public.approaches(contact_id,firm_id,owner) values(c.id,c.firm_id,me) returning id into i; n:=n+1; end loop;
 return jsonb_build_object('added',n,'skipped',skip,'id',i); end $$;

create function public.approach_start(p_id bigint, p jsonb) returns void language plpgsql security definer set search_path to '' as $$
declare me text:=lower(auth.jwt()->>'email'); a public.approaches; k jsonb; e text; mail boolean; li boolean; con date; h jsonb:=p->'hook'; begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 select * into a from public.approaches where id=p_id for update; if a.id is null or a.state<>'prep' then raise exception 'This has already been started or taken off. Refresh the page.'; end if;
 if a.owner<>me then raise exception 'Only the person preparing this can start it'; end if;
 if (select rules_ok_at from public.approach_setup) is null then raise exception 'The country rules and wording need to be marked as signed off first, under Set-up'; end if;
 k:=public.appr_check(a.contact_id); if jsonb_array_length(k->'blocks')>0 then raise exception '%',k->'blocks'->>0; end if;
 if p->>'segment' is null or p->>'segment' not in ('intl','uk','ref') or p->>'tier' is null or p->>'tier' not in ('A','B','C') then raise exception 'Choose the kind of firm and how much effort they get'; end if;
 if (k->>'uk_only')::boolean and p->>'segment'<>'uk' then raise exception 'UK firms that are regulated, or may be, get the UK wording, which never mentions fees'; end if;
 if coalesce(h->>'kind','') not in ('post','firm') or btrim(coalesce(h->>'phrase',''))='' then raise exception 'Say what made you pick them first'; end if;
 if h->>'kind'='post' and (btrim(coalesce(h->>'topic',''))='' or btrim(coalesce(h->>'point',''))='') then raise exception 'Say what their post was about'; end if;
 if h->>'kind'='firm' and btrim(coalesce(h->>'clients',''))='' then raise exception 'Say who their clients are'; end if;
 if btrim(coalesce(h->>'region',''))='' or btrim(coalesce(h->>'city',''))='' then raise exception 'Add their city and region'; end if;
 e:=k->'rule'->>'email'; li:=(k->'rule'->>'linkedin')::boolean and coalesce((p->>'linkedin')::boolean,false);
 mail:=coalesce((p->>'email')::boolean,false) and p->>'tier'<>'C';
 if mail then
  if e='no' then raise exception 'Cold email isn''t allowed in %',k->>'country'; end if;
  if e in ('company','published') and p->>'basis' is distinct from e then raise exception 'Confirm that email is allowed for them first'; end if;
  if not exists(select 1 from public.contacts where id=a.contact_id and email is not null) then raise exception 'They have no email address yet'; end if;
  if btrim(coalesce(h->>'source',''))='' then raise exception 'Say where their details came from. The first email has to tell them.'; end if; end if;
 if not li and not mail then raise exception 'Choose at least one channel'; end if;
 con:=case when li then (k->>'connected')::date end;
 update public.approaches set state='active',segment=p->>'segment',tier=p->>'tier',email_ok=mail,li_ok=li,hook=h||jsonb_build_object('basis',p->>'basis'),connected_on=con,started_at=now(),touched_at=now(),
  step=case when li then 's0' else 'm3' end,due=public.appr_day(public.london(now())+case when li then 0 else 1 end,case when li then 'linkedin' else 'email' end,k->>'country') where id=a.id;
 insert into public.introducer_firms(firm_id,owner) values(a.firm_id,me) on conflict (firm_id) do nothing; end $$;

/* ---------- what a person does with each one ---------- */
create function public.approach_act(p_id bigint, p_act text, p jsonb default '{}') returns void language plpgsql security definer set search_path to '' as $$
declare me text:=lower(auth.jwt()->>'email'); a public.approaches; d date:=public.london(now()); s text:=p->>'step'; ch text; t text; u date:=(p->>'until')::date; w text; begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 select * into a from public.approaches where id=p_id for update; if a.id is null then raise exception 'This has been taken off. Refresh the page.'; end if;
 if a.owner<>me and not (p_act='stop' and public.is_admin()) then raise exception 'Only the person running this can change it'; end if;
 w:=public.appr_where(a);
 if p_act='stop' then
  if a.state in ('quiet','closed') then return; end if;
  if a.state='prep' then delete from public.approaches where id=a.id; return; end if;
  update public.approaches set state='closed',why='Stopped by hand',step=null,due=null,m2_due=null,ended_at=now(),touched_at=now() where id=a.id; return; end if;
 if a.state in ('prep','quiet','closed') and not (p_act='reply' and a.state='quiet') then raise exception 'This has already stopped. Refresh the page.'; end if;
 if p_act in ('sent','skip','draft') then
  if a.state not in ('active','asleep','talking','booked') or s is null or not (s is not distinct from a.step or (s='m2' and a.m2_due is not null)) then raise exception 'That message is no longer next. Refresh the page.'; end if;
  if exists(select 1 from public.contacts where id=a.contact_id and do_not_contact) then raise exception 'This person is marked do not contact'; end if;
  if p_act='draft' then
   if not exists(select 1 from public.tracked_emails where id=(p->>'email')::uuid and lower(owner)=me and contact_id=a.contact_id and sent_at is null) then raise exception 'That email could not be found'; end if;
   update public.approaches set email_id=(p->>'email')::uuid,draft_step=s,touched_at=now() where id=a.id; return; end if;
  ch:=coalesce(p->>'ch',public.appr_ch(a,s)); if ch not in ('linkedin','email','letter','voice') then raise exception 'Unknown channel'; end if;
  if p_act='sent' and s<>'s0' then insert into public.outreach(firm_id,contact_id,channel,notes,by_email,at) values(a.firm_id,a.contact_id,case ch when 'email' then 'Email' when 'letter' then 'Letter' else 'LinkedIn' end,case when s='m1' then 'LinkedIn connection request' else 'Introducer outreach, '||case ch when 'voice' then 'voice note' when 'letter' then 'letter' when 'email' then 'email' else 'LinkedIn message' end end,me,now()); end if;
  -- Skipping the request means there is nothing for them to accept, so only email is left.
  if p_act='skip' and s='m1' then update public.approaches set withdrawn=true where id=a.id; if not a.email_ok then update public.approaches set state='closed',why='Not asked to connect',step=null,due=null,ended_at=now() where id=a.id; return; end if; end if;
  perform public.appr_sent(a.id,s,ch,now(),case p_act when 'sent' then 'sent' else 'skipped' end);
 elsif p_act='again' then update public.approaches set email_id=null,draft_step=null where id=a.id;
 elsif p_act='accepted' and a.connected_on is null then
  insert into public.connections(contact_id,owner,connected_on,source) values(a.contact_id,me,d,'linkedin') on conflict do nothing;
  perform public.appr_joined(a.id,d);
 elsif p_act='withdraw' and a.connected_on is null then
  update public.approaches set withdrawn=true,touched_at=now() where id=a.id;
  if not a.email_ok then update public.approaches set state='quiet',why='They didn''t accept',step=null,due=null,again_on=d+90,ended_at=now() where id=a.id; end if;
 elsif p_act='forward' and a.state='active' and a.step in ('m3','m4') and a.asked_on is distinct from d then
  update public.approaches set step='m5',m2_due=null,due=public.appr_day(d,public.appr_ch(a,'m5'),w),touched_at=now() where id=a.id and public.appr_ch(a,'m5') is not null;
 elsif p_act='reply' then
  insert into public.outreach(firm_id,contact_id,channel,notes,by_email,at) values(a.firm_id,a.contact_id,'Reply','Replied '||case when p->>'ch'='email' then 'by email' else 'on LinkedIn' end,me,now());
  update public.approaches set talk_ch=case when p->>'ch'='email' then 'email' else 'linkedin' end where id=a.id;
 elsif p_act='answer' then
  t:=p->>'type'; if t is null or t !~ '^(A[1-3]|B([1-9]|10)|C[12]|D[1-5]|D1F|D2B|E[12])$' then raise exception 'Choose what kind of reply it was'; end if;
  if t='C2' and (u is null or u<d) then raise exception 'Add the date they are back'; end if; if t='C1' and u is not null and u<=d then raise exception 'Use a date in the future'; end if;
  insert into public.approach_log(approach_id,kind,type,ch,by_email) values(a.id,'answer',t,a.talk_ch,me);
  update public.approaches set reply_type=t,touched_at=now() where id=a.id;
  -- Emails are picked up from Gmail. An answer on LinkedIn is only known because someone says so.
  if a.talk_ch='linkedin' and t not in ('C2','E1') and coalesce((p->>'wrote')::boolean,false) then insert into public.outreach(firm_id,contact_id,channel,notes,by_email,at) values(a.firm_id,a.contact_id,'LinkedIn','Introducer outreach, answer',me,now()); end if;
  if t='C2' then update public.approaches set state=case when a.step is null then 'talking' else 'active' end,due=public.appr_day(u+2,coalesce(public.appr_ch(a,a.step),'linkedin'),w) where id=a.id;
  elsif t='C1' and u is not null then update public.approaches set state='asleep',step='wake',due=public.appr_day(u,public.appr_ch(a,'wake'),w),m2_due=null where id=a.id;
  elsif t='A1' then update public.approaches set state='talking',step='n3',due=public.appr_day(d+3,public.appr_ch(a,'n3'),w),m2_due=null where id=a.id;
  elsif t in ('D1F','D2B','D4','D5') then
   update public.approaches set state='closed',step=null,due=null,m2_due=null,briefing=t='D1F' and coalesce((p->>'briefing')::boolean,false),ended_at=now(),
    why=case t when 'D1F' then 'Not a fit' when 'D2B' then 'Their compliance rules it out' when 'D4' then 'The wrong person' else 'Left the firm' end where id=a.id;
   if t='D5' then insert into public.tasks(title,due,firm_id,contact_id,owner) values('Find where they work now, and start again if it fits',d+30,a.firm_id,a.contact_id,me); end if;
  elsif t='E1' then
   if coalesce((p->>'firm')::boolean,false) then update public.firms set do_not_contact=true where id=a.firm_id; end if;
   update public.contacts set do_not_contact=true where id=a.contact_id;
   update public.approaches set state='closed',why='Asked to be removed',briefing=false,step=null,due=null,m2_due=null,ended_at=coalesce(ended_at,now()) where id=a.id;
  else update public.approaches set state='talking',step=null,due=null,m2_due=null where id=a.id; end if;
 elsif p_act='noshow' and a.state='booked' and a.meeting_at<now() then update public.approaches set state='talking',step='ns',due=d,why=null,touched_at=now() where id=a.id;
 elsif p_act='met' and a.state='booked' then update public.approaches set state='closed',step=null,due=null,why='You met',ended_at=now(),touched_at=now() where id=a.id;
 elsif p_act='rest' and a.state in ('talking','replied') then update public.approaches set state='quiet',step=null,due=null,m2_due=null,why='The conversation went quiet',again_on=d+90,ended_at=now(),touched_at=now() where id=a.id;
 else raise exception 'That can''t be done now. Refresh the page.'; end if; end $$;
create function public.appr_joined(p_id bigint, p_on date) returns void language plpgsql set search_path to '' as $$ declare a public.approaches; w text; begin
 update public.approaches set connected_on=p_on,withdrawn=false,touched_at=now() where id=p_id returning * into a; w:=public.appr_where(a);
 if a.step='m2' then update public.approaches set due=public.appr_day(p_on+2,'linkedin',w) where id=p_id;
 elsif a.step in ('m3','m4') then update public.approaches set m2_due=public.appr_day(p_on+2,'linkedin',w) where id=p_id;
  if a.step='m4' and a.email_id is null then update public.approaches set due=public.appr_day(greatest(a.due,m2_due+3),'linkedin',w) where id=p_id; end if; end if; end $$;

/* ---------- things that stop or move it by themselves ---------- */
create function public.appr_on_history() returns trigger language plpgsql security definer set search_path to '' as $$
declare a public.approaches; t timestamptz:=coalesce(new.at,case when new.happened_on<public.london(now()) then new.happened_on::timestamptz else now() end); begin
 if new.channel in ('Reply','Call','Meeting') then
  for a in select * from public.approaches where (contact_id=new.contact_id or firm_id=new.firm_id) and state not in ('prep','closed') and started_at<=t loop
   if a.contact_id is distinct from new.contact_id then
    if a.state in ('active','asleep') then update public.approaches set state='closed',step=null,due=null,m2_due=null,ended_at=now(),touched_at=now(),why='Someone else at the firm is talking to us' where id=a.id; end if;
   elsif new.channel='Reply' then
    if a.state='booked' or t<=coalesce(a.replied_at,'-infinity') or (a.state='quiet' and exists(select 1 from public.approaches z where z.contact_id=a.contact_id and z.id>a.id)) then continue; end if;
    insert into public.approach_log(approach_id,at,kind,step,ch,by_email) values(a.id,t,'reply',(select l.step from public.approach_log l where l.approach_id=a.id and l.kind='sent' order by l.at desc,l.id desc limit 1),case when new.source='gmail' then 'email' else 'linkedin' end,a.owner);
    update public.approaches set state='replied',replied_at=t,reply_type=null,talk_ch=case when new.source='gmail' then 'email' else coalesce(talk_ch,'linkedin') end,m2_due=null,why=null,ended_at=null,again_on=null,touched_at=now() where id=a.id;
   elsif a.state<>'quiet' then
    update public.approaches set state=case new.channel when 'Meeting' then 'closed' else 'talking' end,step=null,due=null,m2_due=null,why=case new.channel when 'Meeting' then 'You met' end,ended_at=case new.channel when 'Meeting' then now() end,touched_at=now() where id=a.id; end if;
  end loop;
 elsif new.channel='Email' and new.contact_id is not null then
  -- Someone wrote to them by hand, so leave a gap before the next one.
  update public.approaches x set due=greatest(x.due,public.appr_day(public.london(t)+3,public.appr_ch(x,x.step),public.appr_where(x))) where x.contact_id=new.contact_id and x.state='active' and x.email_id is null and x.due is not null and t>=x.started_at; end if;
 return null; end $$;
create trigger appr_history after insert on public.outreach for each row execute function public.appr_on_history();
create function public.appr_on_connection() returns trigger language plpgsql security definer set search_path to '' as $$ declare i bigint; begin
 for i in select id from public.approaches where contact_id=new.contact_id and owner=lower(new.owner) and connected_on is null and asked_on is not null and state='active' loop perform public.appr_joined(i,greatest(coalesce(new.connected_on,public.london(now())),public.london(now())-2)); end loop; return null; end $$;
create trigger appr_connection after insert on public.connections for each row when (new.source is distinct from 'gmail') execute function public.appr_on_connection();
create function public.appr_on_meeting() returns trigger language plpgsql security definer set search_path to '' as $$ declare a public.approaches; begin
 if new.status='booked' and new.starts_at>now() and new.firm_id is not null then
  for a in select * from public.approaches where state not in ('prep','closed') and (contact_id=new.contact_id or firm_id=new.firm_id) and not (state='quiet' and exists(select 1 from public.approaches z where z.contact_id=approaches.contact_id and z.id>approaches.id)) loop
   if a.contact_id=new.contact_id or new.contact_id is null then
    if a.meeting_id=new.id and a.state='booked' then
     if a.meeting_at<>new.starts_at then update public.approaches set meeting_at=new.starts_at,step=case when step='cf' or public.london(new.starts_at)-1<=public.london(now()) then step else 'rm' end,due=case when step='cf' then due when public.london(new.starts_at)-1<=public.london(now()) then due else public.london(new.starts_at)-1 end,touched_at=now() where id=a.id; end if;
    else insert into public.approach_log(approach_id,kind,by_email) values(a.id,'meeting',a.owner);
     update public.approaches set state='booked',meeting_id=new.id,meeting_at=new.starts_at,step='cf',due=public.london(now()),m2_due=null,why=null,ended_at=null,again_on=null,touched_at=now() where id=a.id;
     update public.introducer_firms set stage='Meeting' where firm_id=a.firm_id and stage in ('To contact','Contacted'); end if;
   elsif a.state in ('active','asleep') then update public.approaches set state='closed',step=null,due=null,m2_due=null,ended_at=now(),touched_at=now(),why='A meeting is booked with someone else there' where id=a.id; end if;
  end loop;
 elsif new.status='cancelled' then update public.approaches set state='talking',step=null,due=null,meeting_id=null,meeting_at=null,touched_at=now() where meeting_id=new.id and state='booked'; end if; return null; end $$;
create trigger appr_meeting after insert or update of firm_id,contact_id,status,starts_at on public.meetings for each row execute function public.appr_on_meeting();
create function public.appr_on_contact() returns trigger language plpgsql security definer set search_path to '' as $$ begin
 delete from public.approaches where contact_id=new.id and state='prep';
 update public.approaches set state='closed',step=null,due=null,m2_due=null,briefing=false,ended_at=now(),touched_at=now(),why='Marked do not contact' where contact_id=new.id and state<>'closed'; return null; end $$;
create trigger appr_contact after update of do_not_contact on public.contacts for each row when (new.do_not_contact and not old.do_not_contact) execute function public.appr_on_contact();
create function public.appr_on_firm() returns trigger language plpgsql security definer set search_path to '' as $$ begin
 update public.approaches set state='closed',step=null,due=null,m2_due=null,briefing=false,ended_at=now(),touched_at=now(),why='The firm passed' where firm_id=new.id and state not in ('prep','closed'); delete from public.approaches where firm_id=new.id and state='prep'; return null; end $$;
create trigger appr_firm after update of status on public.firms for each row when (new.status in ('Passed','Competitor') and old.status is distinct from new.status) execute function public.appr_on_firm();
create function public.appr_on_email() returns trigger language plpgsql security definer set search_path to '' as $$ declare i bigint; s text; begin
 select id,draft_step into i,s from public.approaches where email_id=new.id; if i is not null then perform public.appr_sent(i,s,'email',new.sent_at); end if; return null; end $$;
create trigger appr_email after update of sent_at on public.tracked_emails for each row when (old.sent_at is null and new.sent_at is not null) execute function public.appr_on_email();
-- Nobody gets two campaigns at once.
create function public.appr_one() returns trigger language plpgsql security definer set search_path to '' as $$ begin
 if exists(select 1 from public.approaches where contact_id=new.contact_id and state not in ('prep','quiet','closed')) then raise exception 'They are already in introducer outreach'; end if; return new; end $$;
create trigger appr_one before insert on public.campaigns for each row execute function public.appr_one();
create trigger appr_one before insert on public.sequence_people for each row execute function public.appr_one();

-- How it is going, for the results tab: what was sent, what came back to each message, and what kind of replies.
create function public.approach_results(p_mine boolean default false) returns jsonb language plpgsql stable security definer set search_path to '' as $$ declare me text:=lower(auth.jwt()->>'email'); begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 return jsonb_build_object(
  'stages',(select coalesce(jsonb_object_agg(state,n),'{}') from (select state,count(*) n from public.approaches where not p_mine or owner=me group by 1) x),
  'steps',(select coalesce(jsonb_agg(to_jsonb(x) order by x.step),'[]') from (select l.step,l.ch,count(*) filter (where l.kind='sent') sent,count(*) filter (where l.kind='reply') replies from public.approach_log l join public.approaches a on a.id=l.approach_id where l.step ~ '^m' and l.kind in ('sent','reply') and (not p_mine or a.owner=me) group by 1,2) x),
  'types',(select coalesce(jsonb_object_agg(type,n),'{}') from (select l.type,count(*) n from public.approach_log l join public.approaches a on a.id=l.approach_id where l.kind='answer' and (not p_mine or a.owner=me) group by 1) x),
  'week',(select jsonb_build_object('sent',count(*) filter (where l.kind='sent' and l.step<>'s0'),'replies',count(*) filter (where l.kind='reply'),'meetings',count(*) filter (where l.kind='meeting')) from public.approach_log l join public.approaches a on a.id=l.approach_id where l.at>=date_trunc('week',now()) and (not p_mine or a.owner=me)),
  'meetings',(select count(*) from public.approach_log l join public.approaches a on a.id=l.approach_id where l.kind='meeting' and (not p_mine or a.owner=me))); end $$;

/* ---------- access ---------- */
do $$ declare t text; begin
 foreach t in array array['approaches','approach_log','approach_rules','approach_setup','approach_words','holidays'] loop
  execute format('alter table public.%I enable row level security',t); execute format('revoke all on public.%I from anon,authenticated',t); execute format('grant select on public.%I to authenticated',t);
  execute format('grant select,insert,update,delete on public.%I to service_role',t); execute format('create policy "team read" on public.%I for select to authenticated using ((select public.is_team()))',t); end loop;
 foreach t in array array['approach_rules','approach_setup','approach_words'] loop
  execute format('grant insert,update on public.%I to authenticated',t); execute format('create policy "admin add" on public.%I for insert to authenticated with check ((select public.is_admin()))',t);
  execute format('create policy "admin change" on public.%I for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))',t); end loop;
 foreach t in array array['approaches','approach_rules','approach_setup','approach_words'] loop execute format('create trigger zz_log after insert or update or delete on public.%I for each row execute function public.log_change()',t); end loop;
 for t in select p.oid::regprocedure::text from pg_catalog.pg_proc p where p.pronamespace='public'::regnamespace and (p.proname like 'appr\_%' or p.proname like 'approach\_%' or p.proname in ('firm_dnc','contact_dnc')) loop
  execute 'revoke execute on function '||t||' from public,anon,authenticated'; end loop; end $$;
grant execute on function public.approach_check(bigint),public.approach_add(bigint[]),public.approach_start(bigint,jsonb),public.approach_act(bigint,text,jsonb),public.approach_results(boolean) to authenticated;
-- Who signed the rules off is recorded by the database, not by the page.
create function public.approach_signed() returns trigger language plpgsql set search_path to '' as $$ begin
 if new.rules_ok_at is distinct from old.rules_ok_at then new.rules_ok_at:=case when new.rules_ok_at is not null then now() end; new.rules_ok_by:=case when new.rules_ok_at is not null then lower(auth.jwt()->>'email') end; else new.rules_ok_by:=old.rules_ok_by; end if; return new; end $$;
create trigger approach_signed before update on public.approach_setup for each row execute function public.approach_signed();
revoke execute on function public.approach_signed() from public,anon,authenticated;

-- People being approached have their next step planned, so they are not "gone quiet" or due a nudge. The new tables go in the nightly copy.
do $$ declare d text; n text; begin
 d:=pg_get_functiondef('public.crm_quiet'::regproc); n:=replace(d,'order by m.last_on desc, f.name limit 100','and not exists(select 1 from public.approaches z where z.contact_id=m.contact_id and z.state not in (''prep'',''quiet'',''closed'')) order by m.last_on desc, f.name limit 100'); if n=d then raise exception 'crm_quiet has changed'; end if; execute n;
 d:=pg_get_functiondef('public.crm_nurture'::regproc); n:=replace(d,'order by w.last_on desc limit 50','and not exists(select 1 from public.approaches z where z.contact_id=w.contact_id and z.state not in (''prep'',''quiet'',''closed'')) order by w.last_on desc limit 50'); if n=d then raise exception 'crm_nurture has changed'; end if; execute n;
 d:=pg_get_functiondef('backup.snapshot'::regproc); n:=replace(d,'''sequences'',','''sequences'',''approaches'',''approach_log'',''approach_rules'',''approach_setup'',''approach_words'','); if n=d then raise exception 'snapshot has changed'; end if; execute n;
 d:=pg_get_functiondef('public.start_sequence'::regproc); n:=replace(d,'when p_email is null and l is null then','when exists(select 1 from public.approaches where contact_id=c.id and state not in (''prep'',''quiet'',''closed'')) then ''in introducer outreach'' when p_email is null and l is null then'); if n=d then raise exception 'start_sequence has changed'; end if; execute n;
end $$;
