-- Security foundations: roles and an off switch per person, two-step sign-in, an activity log, nightly copies, and tighter grants.
create table public.team_members(
 email text primary key check (email=lower(email)),
 role text not null default 'staff' check (role in ('admin','staff')),
 active boolean not null default true, updated_at timestamptz not null default now());
create table public.team_settings(id boolean primary key default true check (id), require_two_step boolean not null default false);
insert into public.team_settings default values;
-- The first account created is the admin.
insert into public.team_members(email,role) select lower(email),'admin' from auth.users order by created_at limit 1;
create table public.activity_log(
 id bigint generated always as identity primary key, at timestamptz not null default now(),
 who text not null, action text not null, tab text, row_id text, firm_id bigint, detail jsonb);
create index activity_log_at on public.activity_log(at desc);
create index activity_log_who on public.activity_log(who, at desc);
alter table public.team_members enable row level security;
alter table public.team_settings enable row level security;
alter table public.activity_log enable row level security;
revoke all on public.team_members, public.team_settings, public.activity_log from anon, authenticated, public;

-- What stands between this person and the data: null means they are in. Checked against the live account, not just the token.
create function public.access_block() returns text language sql stable security definer set search_path to '' as $$
 select coalesce((select case
   when lower(u.email) not like '%@linksglobalpartners.com' or u.email_confirmed_at is null then 'no'
   when u.banned_until>now() or exists(select 1 from public.team_members m where m.email=lower(u.email) and not m.active) then 'off'
   when auth.jwt()->>'aal'='aal2' then ''
   when exists(select 1 from auth.mfa_factors f where f.user_id=u.id and f.status='verified') then 'code'
   when (select s.require_two_step from public.team_settings s) then 'enrol'
   else '' end from auth.users u where u.id=(select auth.uid())),'no') $$;
create or replace function public.is_team() returns boolean language sql stable security definer set search_path to '' as $$ select public.access_block()='' $$;
create function public.is_admin() returns boolean language sql stable security definer set search_path to '' as $$
 select public.access_block()='' and exists(select 1 from public.team_members m where m.email=lower(auth.jwt()->>'email') and m.role='admin' and m.active) $$;
create function public.my_access() returns jsonb language sql stable security definer set search_path to '' as $$
 select jsonb_build_object('block',nullif(public.access_block(),''),'admin',public.is_admin(),'required',(select require_two_step from public.team_settings)) $$;
revoke execute on function public.access_block(), public.is_admin(), public.my_access() from public, anon;
grant execute on function public.access_block(), public.is_admin(), public.my_access() to authenticated, service_role;

-- is_team() now reads tables, so every rule must call it once per query rather than once per row.
do $$ declare p record; q text; c text; begin
 for p in select * from pg_policies where schemaname='public' and (qual='is_team()' or with_check='is_team()') loop
  q:=case when p.qual='is_team()' then ' using ((select public.is_team()))' else '' end;
  c:=case when p.with_check='is_team()' then ' with check ((select public.is_team()))' else '' end;
  execute format('alter policy %I on public.%I%s%s',p.policyname,p.tablename,q,c);
 end loop;
 if exists(select 1 from pg_policies where schemaname='public' and (qual='is_team()' or with_check='is_team()')) then raise exception 'some rules still run per row'; end if;
end $$;

-- Only an admin can delete firms, people, deals raised for, researched deals, contact history or introduced investors.
do $$ declare t text; p record; begin
 foreach t in array array['firms','contacts','products','deals','outreach','introducer_firms','introduced_investors','crm_docs'] loop
  execute format('create policy "admin only delete" on public.%I as restrictive for delete to authenticated using ((select public.is_admin()))',t);
 end loop; end $$;
create policy "admin log" on public.activity_log for select to authenticated using ((select public.is_admin()));
grant select on public.activity_log to authenticated;

-- Activity log. Work done by the app's own background jobs has no signed-in person and is not logged.
create function public.log_change() returns trigger language plpgsql security definer set search_path to '' as $$
declare w text:=lower(auth.jwt()->>'email'); o jsonb; n jsonb; d jsonb; r jsonb;
begin
 if w is null then return null; end if;
 if tg_op<>'INSERT' then o:=to_jsonb(old)-'token'; end if;
 if tg_op<>'DELETE' then n:=to_jsonb(new)-'token'; end if;
 r:=coalesce(n,o);
 if tg_op='UPDATE' then
  select jsonb_object_agg(k,jsonb_build_object('from',left(o->>k,400),'to',left(n->>k,400))) into d
   from jsonb_object_keys(n) k where o->k is distinct from n->k and k not in ('updated_at','stage_since','kind','category');
  if d is null then return null; end if;
 elsif tg_op='DELETE' then d:=o;
 else d:=jsonb_strip_nulls(jsonb_build_object('name',left(coalesce(n->>'name',n->>'title',n->>'subject',n->>'channel'),200),'stage',n->>'stage')); end if;
 insert into public.activity_log(who,action,tab,row_id,firm_id,detail)
 values(w,lower(tg_op),tg_table_name,coalesce(r->>'id',r->>'email'),
  case when tg_table_name='firms' then (r->>'id')::bigint when r->>'firm_id' ~ '^\d+$' then (r->>'firm_id')::bigint end,d);
 return null;
end $$;
revoke execute on function public.log_change() from public, anon, authenticated;
do $$ declare t text; begin
 foreach t in array array['firms','contacts','products','deals','outreach','raise_firms','introducer_firms','introduced_investors','crm_docs','doc_links','email_templates','tracked_emails','campaigns','tasks','lists','team_members','team_settings','team_targets'] loop
  execute format('create trigger zz_log after insert or update or delete on public.%I for each row execute function public.log_change()',t);
 end loop; end $$;
-- Things that aren't a change to a row.
create function public.log_event(p_action text, p_detail jsonb default '{}') returns void language plpgsql security definer set search_path to '' as $$
begin
 if not public.is_team() or p_action not in ('export','sign in','two-step on','two-step off') or length(p_detail::text)>1000 then return; end if;
 insert into public.activity_log(who,action,detail) values(lower(auth.jwt()->>'email'),p_action,p_detail);
end $$;
revoke execute on function public.log_event(text,jsonb) from public, anon; grant execute on function public.log_event(text,jsonb) to authenticated;

-- The admin's view of who has access.
create function public.team_access() returns jsonb language sql stable security definer set search_path to '' as $$
 select case when public.is_admin() then coalesce((select jsonb_agg(jsonb_build_object('email',lower(u.email),'role',coalesce(m.role,'staff'),'active',coalesce(m.active,true),
  'two_step',exists(select 1 from auth.mfa_factors f where f.user_id=u.id and f.status='verified'),'last_in',u.last_sign_in_at,'joined',u.created_at) order by u.created_at)
  from auth.users u left join public.team_members m on m.email=lower(u.email) where lower(u.email) like '%@linksglobalpartners.com'),'[]') end $$;
create function public.set_member(p_email text, p_role text, p_active boolean) returns void language plpgsql security definer set search_path to '' as $$
declare e text:=lower(p_email); u uuid;
begin
 if not public.is_admin() then raise exception 'Only an admin can do this'; end if;
 if e=lower(auth.jwt()->>'email') then raise exception 'You can''t change your own access'; end if;
 select id into u from auth.users where lower(email)=e; if u is null then raise exception 'Nobody has that account'; end if;
 insert into public.team_members(email,role,active) values(e,p_role,p_active) on conflict(email) do update set role=excluded.role,active=excluded.active,updated_at=now();
 if not p_active then delete from auth.sessions where user_id=u; end if;
end $$;
create function public.set_two_step_rule(p_on boolean) returns void language plpgsql security definer set search_path to '' as $$
begin
 if not public.is_admin() then raise exception 'Only an admin can do this'; end if;
 if p_on and auth.jwt()->>'aal' is distinct from 'aal2' then raise exception 'Turn on two-step sign-in for yourself first'; end if;
 update public.team_settings set require_two_step=p_on where id;
end $$;
revoke execute on function public.team_access(), public.set_member(text,text,boolean), public.set_two_step_rule(boolean) from public, anon;
grant execute on function public.team_access(), public.set_member(text,text,boolean), public.set_two_step_rule(boolean) to authenticated;

-- People who aren't signed in get nothing at all, now and for anything added later.
revoke all on all tables in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke execute on functions from anon;
alter default privileges revoke execute on functions from public;

-- Nightly copies inside the database, kept a week. They cover mistakes, not the loss of the whole project.
create schema backup; revoke all on schema backup from public, anon, authenticated;
create function backup.snapshot() returns text language plpgsql set search_path to '' as $$
declare t text; d text:=to_char(now(),'YYYYMMDD'); r record; n int:=0;
begin
 for r in select c.relname from pg_catalog.pg_class c where c.relnamespace='backup'::regnamespace and c.relkind='r' and right(c.relname,8)<to_char(now()-interval '7 days','YYYYMMDD') loop
  execute format('drop table backup.%I',r.relname); end loop;
 foreach t in array array['contacts','products','outreach','raise_firms','introducer_firms','introduced_investors','crm_docs','doc_links','doc_views','email_templates','tracked_emails','campaigns','tasks','lists','list_items','saved_searches','connections','mail_settings','team_members','team_targets']
   || case when extract(isodow from now())=7 or not exists(select 1 from pg_catalog.pg_class where relnamespace='backup'::regnamespace and relname like 'firms_%') then array['firms','deals','offerings'] else array[]::text[] end loop
  execute format('drop table if exists backup.%I',t||'_'||d);
  execute format('create table backup.%I as table public.%I',t||'_'||d,t); n:=n+1;
 end loop;
 return n||' tables copied';
end $$;
select cron.schedule('nightly-backup','20 2 * * *','select backup.snapshot()');
select cron.schedule('trim-activity-log','40 2 1 * *','delete from public.activity_log where at<now()-interval ''2 years''');

-- Only admins set targets.
drop policy "team all" on public.team_targets;
create policy "team read" on public.team_targets for select to authenticated using ((select public.is_team()));
create policy "admin write" on public.team_targets for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- Staff may only clear away a file that no document uses (a failed upload). Removing a real document's file is for admins.
create function public.doc_in_use(p_path text) returns boolean language sql stable security definer set search_path to '' as $$ select exists(select 1 from public.crm_docs where path=p_path) $$;
revoke execute on function public.doc_in_use(text) from public, anon; grant execute on function public.doc_in_use(text) to authenticated;
alter policy "team docs delete" on storage.objects using (bucket_id='docs' and (select public.is_team()) and ((select public.is_admin()) or not public.doc_in_use(name)));
