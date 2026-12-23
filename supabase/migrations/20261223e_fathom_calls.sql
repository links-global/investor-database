-- Call notes from Fathom. Each teammate connects their own Fathom; the fathom function reads new calls and hands them to sync_calls.
-- A call with exactly one known firm goes on that firm's history by itself. Anything else waits, visible only to the person
-- whose call it was, until they say which firm it belongs to or that it isn't one for the CRM.
create table public.fathom_accounts(owner text primary key, token text not null, connected_at timestamptz not null default now(), last_sync timestamptz, last_error text);
alter table public.fathom_accounts enable row level security; revoke all on public.fathom_accounts from anon, authenticated;

create table public.calls(
 id bigint generated always as identity primary key, recording_id text not null unique, owner text not null,
 title text not null default '', started_at timestamptz not null, ended_at timestamptz, url text check (url ~ '^https://fathom\.video/'),
 guests jsonb not null default '[]', brief text check (length(brief)<=2000), summary text check (length(summary)<=20000), actions jsonb not null default '[]',
 firm_id bigint references public.firms(id) on delete set null, contact_id bigint references public.contacts(id) on delete set null, meeting_id bigint references public.meetings(id) on delete set null,
 state text not null default 'new' check (state in ('new','filed','dropped')), checked_at timestamptz, created_at timestamptz not null default now());
create index calls_owner on public.calls(owner,started_at) where checked_at is null; create index calls_firm on public.calls(firm_id); create index calls_contact on public.calls(contact_id); create index calls_meeting on public.calls(meeting_id);
alter table public.calls enable row level security;
create policy "team read filed, owner read own" on public.calls for select to authenticated using ((select public.is_team()) and (state='filed' or owner=(select lower(auth.jwt()->>'email'))));
-- People change a call only through save_call. There is no activity-log trigger here, because the log would copy private notes.
revoke all on public.calls from anon, authenticated; grant select on public.calls to authenticated;

-- Puts a filed call on the firm's history: moves the entry if there is one, takes over the plain diary entry, or adds a new one.
create function public.call_to_history(p_id bigint) returns void language plpgsql set search_path to '' as $$
declare c public.calls; m bigint; t text; o bigint; begin
 select * into c from public.calls where id=p_id; if c.id is null or c.firm_id is null then return; end if;
 select x.id into m from public.meetings x where x.firm_id=c.firm_id and x.owner=c.owner and x.status='booked' and x.starts_at between c.started_at-interval '45 minutes' and c.started_at+interval '45 minutes'
  order by abs(extract(epoch from x.starts_at-c.started_at)) limit 1;
 update public.calls set meeting_id=m where id=c.id;
 update public.meetings set followed_at=coalesce(followed_at,now()), logged=true where id=m;
 t:=concat_ws(E'\n',c.title,nullif(c.brief,''),'Recording: '||c.url);
 select id into o from public.outreach where source='fathom' and external_id=c.recording_id limit 1;
 if o is null then select id into o from public.outreach where source='calendar' and external_id='meeting:'||m limit 1; 
 else delete from public.outreach where source='calendar' and external_id='meeting:'||m; end if;
 if o is null then insert into public.outreach(firm_id,contact_id,happened_on,channel,by_email,source,external_id,notes,at)
   values(c.firm_id,c.contact_id,(c.started_at at time zone 'Europe/London')::date,'Call',c.owner,'fathom',c.recording_id,t,c.started_at);
 else update public.outreach set firm_id=c.firm_id,contact_id=c.contact_id,source='fathom',external_id=c.recording_id,notes=t,at=c.started_at where id=o; end if;
 perform public.meeting_status(c.firm_id,c.contact_id); end $$;

-- p: [{rec, host, title, start, end, url, brief, summary, guests:[{e,n}], actions:[{t,who,mine}]}]
create function public.sync_calls(p_owner text, p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare x jsonb; f bigint; c bigint; k int; i bigint; o text; n int:=0; w int:=0; begin
 for x in select * from jsonb_array_elements(p) loop
  -- Notes loaded by hand before this existed are already on the firm.
  if exists(select 1 from public.outreach where source='fathom' and external_id=x->>'rec') or exists(select 1 from public.calls where recording_id=x->>'rec') then continue; end if;
  select coalesce((select t.email from public.team_members t where t.email=lower(x->>'host') and t.active),p_owner) into o;
  select count(distinct m.firm),min(m.firm) into k,f from jsonb_array_elements(x->'guests') g, public.guest_match(g->>'e') m where m.firm is not null;
  -- No guest we recognise: use the diary, if one firm was booked for that time.
  if k=0 then select count(distinct m.firm_id),min(m.firm_id) into k,f from public.meetings m where m.owner=o and m.status='booked' and m.firm_id is not null
    and m.starts_at between (x->>'start')::timestamptz-interval '20 minutes' and (x->>'start')::timestamptz+interval '20 minutes'; end if;
  c:=null; if k=1 then select m.contact into c from jsonb_array_elements(x->'guests') g, public.guest_match(g->>'e') m where m.firm=f and m.contact is not null limit 1; else f:=null; end if;
  insert into public.calls(recording_id,owner,title,started_at,ended_at,url,guests,brief,summary,actions,firm_id,contact_id,state)
   values(x->>'rec',o,left(coalesce(x->>'title',''),300),(x->>'start')::timestamptz,(x->>'end')::timestamptz,x->>'url',x->'guests',x->>'brief',x->>'summary',x->'actions',f,c,case when f is null then 'new' else 'filed' end)
   on conflict (recording_id) do nothing returning id into i;
  if i is null then continue; end if;
  if f is null then w:=w+1; else n:=n+1; perform public.call_to_history(i); end if;
 end loop;
 return jsonb_build_object('filed',n,'waiting',w); end $$;

-- The person whose call it was confirms the firm and picks the next steps, or takes it out of the CRM.
create function public.save_call(p_call bigint, p_firm bigint, p_contact bigint, p_guest text, p_tasks jsonb, p_drop boolean default false) returns void language plpgsql security definer set search_path to '' as $$
declare me text:=lower(auth.jwt()->>'email'); c public.calls; i bigint:=p_contact; g jsonb; t jsonb; begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 select * into c from public.calls where id=p_call and (owner=me or state='filed') for update;
 if c.id is null then raise exception 'These call notes are no longer here'; end if;
 if c.owner<>me and not public.is_admin() then raise exception 'Only the person on the call, or an admin, can change these notes'; end if;
 if p_drop then
  delete from public.outreach where source='fathom' and external_id=c.recording_id;
  update public.meetings set logged=false where id=c.meeting_id;
  update public.calls set state='dropped',brief=null,summary=null,actions='[]',guests='[]',title='',firm_id=null,contact_id=null,meeting_id=null,checked_at=now() where id=c.id; return; end if;
 if c.state='dropped' then raise exception 'These call notes are no longer here'; end if;
 if not exists(select 1 from public.firms where id=p_firm) then raise exception 'Choose a firm'; end if;
 -- Someone on the call we don't have yet: add them to the firm, unless their address is already on someone.
 if i is null and p_guest is not null then
  select x into g from jsonb_array_elements(c.guests) x where lower(x->>'e')=lower(p_guest) limit 1;
  if g is null then raise exception 'That person was not on the call'; end if;
  select id into i from public.contacts where lower(email)=lower(p_guest);
  if i is null then insert into public.contacts(firm_id,name,email,source,status) values(p_firm,left(coalesce(nullif(btrim(g->>'n'),''),p_guest),200),lower(p_guest),'Fathom call','Meeting booked') returning id into i; end if; end if;
 if i is not null and not exists(select 1 from public.contacts where id=i and firm_id=p_firm) then raise exception 'That person is recorded at a different firm'; end if;
 update public.calls set firm_id=p_firm,contact_id=i,state='filed',checked_at=now() where id=c.id;
 perform public.call_to_history(c.id);
 for t in select * from jsonb_array_elements(coalesce(p_tasks,'[]')) limit 30 loop
  insert into public.tasks(firm_id,contact_id,title,due,owner,created_by) values(p_firm,i,left(btrim(t->>'title'),300),(t->>'due')::date,me,me); end loop; end $$;

revoke execute on function public.call_to_history(bigint),public.sync_calls(text,jsonb),public.save_call(bigint,bigint,bigint,text,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.sync_calls(text,jsonb) to service_role; grant execute on function public.save_call(bigint,bigint,bigint,text,jsonb,boolean) to authenticated;
grant select,insert,update,delete on public.calls,public.fathom_accounts to service_role;
do $$ begin execute replace(pg_get_functiondef('backup.snapshot'::regproc),'''booking_pages'',','''booking_pages'',''calls'','); end $$;
select cron.schedule('fathom-sync','3-59/15 * * * *',$$select net.http_post(url:='https://mufmcxwekkpwwhbnlqgo.supabase.co/functions/v1/fathom', headers:=jsonb_build_object('Content-Type','application/json','x-cron-key',(select value from public.app_secrets where name='gmail_cron')), body:='{"action":"cron"}'::jsonb, timeout_milliseconds:=120000) where exists(select 1 from public.fathom_accounts)$$);
