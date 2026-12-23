-- WhatsApp messages on a firm's record, and the Today list by email each morning for anyone who switches it on.
-- WhatsApp can't be read by the app, so people save what was said. The number is only kept once they have given it to us.
alter table public.contacts add column whatsapp text check (whatsapp ~ '^\+[1-9][0-9]{7,14}$');
create table public.wa_messages(id bigint generated always as identity primary key,
 firm_id bigint references public.firms(id) on delete cascade, contact_id bigint not null references public.contacts(id) on delete cascade,
 way text not null check (way in ('in','out')), at timestamptz not null, body text not null check (length(body) between 1 and 5000),
 by_email text not null, created_at timestamptz not null default now());
create index wa_messages_contact on public.wa_messages(contact_id,at); create index wa_messages_firm on public.wa_messages(firm_id,at);
alter table public.wa_messages enable row level security;
create policy "team read" on public.wa_messages for select to authenticated using ((select public.is_team()));
revoke all on public.wa_messages from anon,authenticated; grant select on public.wa_messages to authenticated; -- written by the functions below only

-- One line of history a day for each direction, so replies, follow-ups and the team page all count WhatsApp too.
create function public.wa_day(p_contact bigint, p_day date, p_way text, p_by text) returns void language plpgsql set search_path to '' as $$
declare n int; t timestamptz; f bigint; k text:='wa:'||p_day||':'||p_way||':'||p_by; begin
 select count(*),max(m.at) into n,t from public.wa_messages m where m.contact_id=p_contact and m.way=p_way and m.by_email=p_by and public.london(m.at)=p_day;
 -- Written afresh rather than changed, so a second reply on the same day still stops whatever is running.
 delete from public.outreach where contact_id=p_contact and external_id=k; if n=0 then return; end if;
 select firm_id into f from public.contacts where id=p_contact;
 insert into public.outreach(firm_id,contact_id,happened_on,channel,by_email,source,external_id,notes,at)
  values(f,p_contact,p_day,case p_way when 'in' then 'Reply' else 'WhatsApp' end,p_by,'whatsapp',k,n||case when n=1 then ' WhatsApp message' else ' WhatsApp messages' end,t); end $$;

create function public.save_whatsapp(p_contact bigint, p jsonb, p_number text default null, p_sending boolean default false) returns int language plpgsql security definer set search_path to '' as $$
declare c public.contacts; f public.firms; me text:=lower(auth.jwt()->>'email'); n int; r record; begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 select * into c from public.contacts where id=p_contact; if c.id is null then raise exception 'That person has been removed'; end if;
 select * into f from public.firms where id=c.firm_id;
 if p_sending and (c.do_not_contact or coalesce(f.do_not_contact,false)) then raise exception 'This person is marked do not contact'; end if;
 if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) not between 1 and 5000 then raise exception 'Save between 1 and 5,000 messages at a time'; end if;
 if exists(select 1 from jsonb_array_elements(p) x where (x->>'t')::timestamptz not between '2009-01-01' and now()+interval '10 minutes') then raise exception 'One of the dates is in the future'; end if;
 perform pg_catalog.pg_advisory_xact_lock(727402,p_contact::int);
 if p_number is not null then update public.contacts set whatsapp=p_number where id=c.id and whatsapp is distinct from p_number; end if;
 -- A chat is often saved more than once. Skip anything already here with the same words at about the same time.
 insert into public.wa_messages(firm_id,contact_id,way,at,body,by_email)
  select c.firm_id,c.id,x->>'w',(x->>'t')::timestamptz,left(btrim(x->>'b'),5000),me from jsonb_array_elements(p) x
  where btrim(coalesce(x->>'b',''))<>'' and not exists(select 1 from public.wa_messages m where m.contact_id=c.id and m.way=x->>'w' and m.body=left(btrim(x->>'b'),5000)
   and m.created_at<now() and m.at between (x->>'t')::timestamptz-interval '15 minutes' and (x->>'t')::timestamptz+interval '15 minutes');
 get diagnostics n=row_count;
 -- Oldest first, so a follow-up stops at the first reply.
 for r in select distinct public.london(m.at) d,m.way from public.wa_messages m where m.contact_id=c.id and m.by_email=me and m.created_at=now() order by 1,2 desc loop perform public.wa_day(c.id,r.d,r.way,me); end loop;
 if exists(select 1 from public.wa_messages m where m.contact_id=c.id and m.way='out' and m.created_at=now()) then
  update public.contacts set status='Emailed' where id=c.id and status in ('Not contacted','new'); update public.firms set status='Emailed' where id=c.firm_id and status='Not contacted'; end if;
 return n; end $$;

create function public.drop_whatsapp(p_contact bigint, p_id bigint default null) returns int language plpgsql security definer set search_path to '' as $$
declare me text:=lower(auth.jwt()->>'email'); a boolean:=public.is_admin(); n int:=0; r record; begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 for r in with gone as (delete from public.wa_messages m where m.contact_id=p_contact and (p_id is null or m.id=p_id) and (a or m.by_email=me) returning m.at,m.way,m.by_email)
  select public.london(at) d,way,by_email,count(*) c from gone group by 1,2,3 loop n:=n+r.c; perform public.wa_day(p_contact,r.d,r.way,r.by_email); end loop;
 if n=0 then raise exception 'Only the person who saved it, or an admin, can remove it'; end if;
 insert into public.activity_log(who,action,firm_id,detail) select me,'removed WhatsApp messages from '||c.name,c.firm_id,jsonb_build_object('messages',n) from public.contacts c where c.id=p_contact;
 return n; end $$;
revoke all on function public.wa_day(bigint,date,text,text) from public,anon,authenticated;
revoke all on function public.save_whatsapp(bigint,jsonb,text,boolean),public.drop_whatsapp(bigint,bigint) from public,anon;
grant execute on function public.save_whatsapp(bigint,jsonb,text,boolean),public.drop_whatsapp(bigint,bigint) to authenticated;

-- An introducer who answers on WhatsApp shouldn't be shown as having answered on LinkedIn.
do $$ declare d text; n text; begin d:=pg_get_functiondef('public.appr_on_history'::regproc);
 n:=replace(replace(d,'case when new.source=''gmail'' then ''email'' else ''linkedin'' end,a.owner)','case new.source when ''gmail'' then ''email'' when ''whatsapp'' then ''whatsapp'' else ''linkedin'' end,a.owner)'),'m2_due=null,why=null,ended_at=null','m2_due=null,why=case new.source when ''whatsapp'' then ''WhatsApp'' end,ended_at=null');
 if n=d or n not like '%''whatsapp'' then ''whatsapp''%' or n not like '%then ''WhatsApp'' end%' then raise exception 'appr_on_history has changed'; end if; execute n; end $$;

/* ---------- the morning email ---------- */
alter table public.mail_settings add column morning boolean not null default false, add column morning_sent date;
-- The people waiting to hear back, for the app (which checks who is asking) and for the morning email (which has nobody signed in).
do $$ declare d text; n text; begin d:=pg_get_functiondef('public.crm_missed'::regproc);
 n:=replace(replace(d,'FUNCTION public.crm_missed()','FUNCTION public.missed_all()'),'case when not public.is_team() then null else coalesce(','coalesce(');
 n:=replace(n,',''[]'') end $function$',',''[]'') $function$');
 if n like '%is_team%' or n like '%crm_missed%' or n like '%''[]'') end%' then raise exception 'crm_missed has changed'; end if; execute n; end $$;
revoke all on function public.missed_all() from public,anon,authenticated;
create or replace function public.crm_missed() returns jsonb language sql stable security definer set search_path to '' as $$ select case when public.is_team() then public.missed_all() end $$;

-- What one person has to do today. Follows the same rules as the Today page. Only the server can ask for it.
create function public.morning_list(p_owner text) returns jsonb language sql stable security definer set search_path to '' as $$
 with d as (select public.london(now()) t), camp as (select c.*,(select bool_and(s->>'k' like 'li\_%') from jsonb_array_elements(c.steps) s) li from public.campaigns c where c.status='active' and c.created_by=p_owner)
 select jsonb_build_object(
  'meetings',(select coalesce(jsonb_agg(jsonb_build_object('at',to_char(m.starts_at at time zone 'Europe/London','HH24:MI'),'who',coalesce(c.name,m.guest_name,m.title),'firm',coalesce(f.name,m.guest_firm)) order by m.starts_at),'[]') from public.meetings m left join public.contacts c on c.id=m.contact_id left join public.firms f on f.id=m.firm_id,d
   where m.owner=p_owner and m.status='booked' and public.london(m.starts_at)=d.t),
  'missed',(select coalesce(jsonb_agg(jsonb_build_object('who',x->>'person','firm',x->>'firm','kind',x->>'kind','what',x->>'what','on',public.london((x->>'at')::timestamptz)) order by x->>'at' desc),'[]') from jsonb_array_elements(public.missed_all()) x
   where x->>'owner'=p_owner and not exists(select 1 from public.approaches a where a.owner=p_owner and a.contact_id=(x->>'contact_id')::bigint and a.state not in ('quiet','closed'))
    and (x->>'kind'='reply' or not exists(select 1 from public.meetings m where m.firm_id=(x->>'firm_id')::bigint and m.status='booked' and m.starts_at>now()))),
  'answers',(select coalesce(jsonb_agg(jsonb_build_object('who',c.name,'firm',f.name) order by a.replied_at desc),'[]') from public.approaches a join public.contacts c on c.id=a.contact_id left join public.firms f on f.id=a.firm_id where a.owner=p_owner and a.state='replied'),
  'reminders',(select coalesce(jsonb_agg(jsonb_build_object('title',q.title,'who',q.who,'firm',q.firm,'due',q.due) order by q.due,q.title),'[]') from (
    select k.title,c.name who,f.name firm,k.due from public.tasks k left join public.contacts c on c.id=k.contact_id left join public.firms f on f.id=k.firm_id,d where k.owner=p_owner and k.done_at is null and k.due<=d.t
    union all select s.v->>'label',c.name,f.name,(s.v->>'due')::date from camp p cross join lateral (select v from jsonb_array_elements(p.steps) with ordinality e(v,n) where not coalesce((v->>'done')::boolean,false) and not coalesce((v->>'skip')::boolean,false) order by n limit 1) s left join public.contacts c on c.id=p.contact_id left join public.firms f on f.id=p.firm_id,d
     where not coalesce(p.li,true) and (s.v->>'due')::date<=d.t) q),
  'followups',(select count(*) from public.sequence_people s,d where s.owner=p_owner and s.state='active' and s.step>=0 and s.due<=d.t),
  'outreach',(select coalesce(sum((a.m2_due is not null and a.m2_due<=d.t)::int+(a.step is not null and a.due is not null and a.due<=d.t)::int),0) from public.approaches a,d where a.owner=p_owner and a.state in ('active','asleep','talking','booked') and a.email_id is null),
  'linkedin',(select count(*) from camp p,d where coalesce(p.li,true) and exists(select 1 from jsonb_array_elements(p.steps) s where s->>'k'='li_connect' and not coalesce((s->>'done')::boolean,false) and not coalesce((s->>'skip')::boolean,false) and (s->>'due')::date<=d.t)),
  'agreements',(select count(*) from public.agreements a,d where a.owner=p_owner and a.state='sent' and a.chase_on<=d.t),
  'notes',(select count(*) from public.meetings m where m.owner=p_owner and m.status='booked' and m.ends_at between now()-interval '14 days' and now() and m.followed_at is null and not coalesce((select bool_and(g->>'r'='declined') from jsonb_array_elements(m.guests) g),false))) $$;

-- Who gets it now: 7am on a London working day, once a day, and only people who still have access. Marked before sending so nobody gets two.
create function public.morning_claim() returns setof text language sql security definer set search_path to '' as $$
 update public.mail_settings s set morning_sent=public.london(now()) where s.morning and coalesce(s.morning_sent,'-infinity')<public.london(now())
  and extract(hour from now() at time zone 'Europe/London')=7 and extract(isodow from public.london(now()))<6 and not exists(select 1 from public.holidays h where h.country='United Kingdom' and h.day=public.london(now()))
  and exists(select 1 from public.gmail_accounts g where g.owner=s.owner and g.scopes like '%gmail.compose%')
  and s.owner like '%@linksglobalpartners.com' and exists(select 1 from auth.users u where lower(u.email)=s.owner and u.email_confirmed_at is not null and coalesce(u.banned_until,'-infinity')<now())
  and not exists(select 1 from public.team_members t where t.email=s.owner and not t.active) returning s.owner $$;
revoke all on function public.morning_list(text),public.morning_claim() from public,anon,authenticated;
grant execute on function public.morning_list(text),public.morning_claim() to service_role;

do $$ declare d text; n text; begin d:=pg_get_functiondef('backup.snapshot'::regproc); n:=replace(d,'''agreements'',','''agreements'',''wa_messages'','); if n=d then raise exception 'snapshot has changed'; end if; execute n; end $$;
select cron.schedule('morning-email','*/20 6,7 * * 1-5',$$select net.http_post(url:='https://mufmcxwekkpwwhbnlqgo.supabase.co/functions/v1/gmail', headers:=jsonb_build_object('Content-Type','application/json','x-cron-key',(select value from public.app_secrets where name='gmail_cron')), body:='{"action":"morning_cron"}'::jsonb, timeout_milliseconds:=60000) where exists(select 1 from public.mail_settings where morning)$$);
