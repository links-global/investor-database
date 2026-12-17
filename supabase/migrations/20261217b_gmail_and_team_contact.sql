-- Gmail connection and "a teammate already contacted them". Additive only: nothing existing is removed.
create extension if not exists pg_cron;

alter table public.outreach add column if not exists by_email text default (auth.jwt()->>'email'), add column if not exists source text not null default 'app', add column if not exists external_id text;
create unique index if not exists outreach_ext on public.outreach(external_id, contact_id);
create index if not exists outreach_contact on public.outreach(contact_id);
alter table public.connections add column if not exists source text not null default 'linkedin';

-- Gmail accounts. The browser can never read these tables; only the gmail function can.
create table if not exists public.gmail_accounts(owner text primary key, token text not null, connected_at timestamptz not null default now(), last_sync timestamptz, last_mail timestamptz, last_error text);
create table if not exists public.gmail_states(state uuid primary key default gen_random_uuid(), owner text not null, created_at timestamptz not null default now(), used boolean not null default false);
create table if not exists public.app_secrets(name text primary key, value text not null default encode(extensions.gen_random_bytes(32),'hex'));
insert into public.app_secrets(name) values ('gmail_cron') on conflict do nothing;
alter table public.gmail_accounts enable row level security;
alter table public.gmail_states enable row level security;
alter table public.app_secrets enable row level security;
revoke all on public.gmail_accounts, public.gmail_states, public.app_secrets from anon, authenticated;

-- Latest contact for the firms and people on screen, teammates before yourself. Claims lapse after 14 days.
create or replace function public.team_contact(p_firms bigint[] default '{}', p_people bigint[] default '{}') returns jsonb language sql stable set search_path to '' as $$
with o as (select x.*, c.name person from public.outreach x left join public.contacts c on c.id=x.contact_id
  where (x.firm_id=any(p_firms) or x.contact_id=any(p_people)) and x.by_email is not null and x.channel<>'Reply' and (x.channel<>'Claimed' or x.happened_on>current_date-14))
select jsonb_build_object(
 'people',coalesce((select jsonb_object_agg(contact_id,j) from (select distinct on (contact_id) contact_id, jsonb_build_object('by',by_email,'on',happened_on,'ch',channel) j from o where contact_id=any(p_people) order by contact_id,(by_email=(select auth.jwt()->>'email')),(channel='Claimed'),happened_on desc,id desc) a),'{}'),
 'firms',coalesce((select jsonb_object_agg(firm_id,j) from (select distinct on (firm_id) firm_id, jsonb_build_object('by',by_email,'on',happened_on,'ch',channel,'person',person) j from o where firm_id=any(p_firms) order by firm_id,(by_email=(select auth.jwt()->>'email')),(channel='Claimed'),happened_on desc,id desc) b),'{}')) $$;

-- Reserve a person. If a teammate got there first, says who instead of reserving.
create or replace function public.claim_person(p_contact bigint, p_force boolean default false) returns jsonb language plpgsql set search_path to '' as $$
declare me text := auth.jwt()->>'email'; r record; begin
 perform pg_advisory_xact_lock(p_contact);
 select x.by_email, x.happened_on, x.channel into r from public.outreach x where x.contact_id=p_contact and x.by_email<>me and x.channel<>'Reply' and (x.channel<>'Claimed' or x.happened_on>current_date-14) order by x.happened_on desc, x.id desc limit 1;
 if found and not p_force then return jsonb_build_object('ok',false,'by',r.by_email,'on',r.happened_on,'ch',r.channel); end if;
 if not exists(select 1 from public.outreach x where x.contact_id=p_contact and x.by_email=me and x.channel='Claimed' and x.happened_on>current_date-14) then
  insert into public.outreach(firm_id,contact_id,channel) select c.firm_id,c.id,'Claimed' from public.contacts c where c.id=p_contact;
 end if;
 return jsonb_build_object('ok',true); end $$;

-- Rows: [message id, 'out' | 'in' | 'linkedin', email, name, time in ms]. Addresses, names and dates only, never subjects or content.
create or replace function public.sync_email(p_owner text, p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare x jsonb; e text; n text; d text; dt date; cid bigint; fid bigint; s int:=0; r int:=0; w int:=0; k int; begin
 for x in select v from jsonb_array_elements(p) v order by (v->>1='in'), (v->>4)::numeric loop
  e := lower(btrim(coalesce(x->>2,''))); n := nullif(btrim(coalesce(x->>3,'')),''); dt := to_timestamp((x->>4)::numeric/1000)::date; cid:=null; fid:=null;
  if x->>1='linkedin' then
   select min(c.id) into cid from public.contacts c where lower(c.name)=lower(n) having count(*)=1;
   if cid is not null then insert into public.connections(contact_id,owner,connected_on,source) values (cid,p_owner,dt,'linkedin') on conflict do nothing; get diagnostics k=row_count; w:=w+k; end if;
   continue;
  end if;
  d := split_part(e,'@',2);
  if d='' or d='linksglobalpartners.com' or e ~ '^(no-?reply|do-?not-?reply|mailer-daemon|notifications?|newsletter)' then continue; end if;
  select c.id, c.firm_id into cid, fid from public.contacts c where lower(c.email)=e;
  if x->>1='in' then
   -- A reply only counts when this teammate has written to the same person.
   if cid is null or not exists(select 1 from public.outreach o where o.contact_id=cid and o.by_email=p_owner and o.channel='Email') then continue; end if;
   insert into public.outreach(firm_id,contact_id,happened_on,channel,by_email,source,external_id) values (fid,cid,dt,'Reply',p_owner,'gmail',x->>0) on conflict do nothing; get diagnostics k=row_count; r:=r+k;
   insert into public.connections(contact_id,owner,connected_on,source) values (cid,p_owner,dt,'gmail') on conflict do nothing; get diagnostics k=row_count; w:=w+k;
   continue;
  end if;
  if cid is null then
   select f.id into fid from public.firms f where f.domain=d;
   if fid is null then continue; end if;
   select min(c.id) into cid from public.contacts c where c.firm_id=fid and lower(c.name)=lower(n) and c.email is null;
   if cid is not null then update public.contacts set email=e, email_confidence='Used by '||p_owner where id=cid;
   else insert into public.contacts(firm_id,name,email,email_confidence,source,status) values (fid,coalesce(n,split_part(e,'@',1)),e,'Used by '||p_owner,'Team Gmail','Emailed') returning id into cid; end if;
  end if;
  insert into public.outreach(firm_id,contact_id,happened_on,channel,by_email,source,external_id) values (fid,cid,dt,'Email',p_owner,'gmail',x->>0) on conflict do nothing; get diagnostics k=row_count; s:=s+k;
  if k>0 then
   update public.contacts set status='Emailed' where id=cid and status='Not contacted';
   update public.firms set status='Emailed' where id=fid and status='Not contacted';
  end if;
 end loop;
 return jsonb_build_object('sent',s,'replies',r,'warm',w); end $$;

revoke execute on function public.sync_email(text,jsonb) from public, anon, authenticated;
grant execute on function public.sync_email(text,jsonb) to service_role;
revoke execute on function public.team_contact(bigint[],bigint[]), public.claim_person(bigint,boolean) from public, anon;
grant execute on function public.team_contact(bigint[],bigint[]), public.claim_person(bigint,boolean) to authenticated, service_role;

-- Every 15 minutes, ask the gmail function to pick up new mail for everyone who has connected.
select cron.schedule('gmail-sync','*/15 * * * *',$$select net.http_post(url:='https://mufmcxwekkpwwhbnlqgo.supabase.co/functions/v1/gmail', headers:=jsonb_build_object('Content-Type','application/json','x-cron-key',(select value from public.app_secrets where name='gmail_cron')), body:='{"action":"cron"}'::jsonb, timeout_milliseconds:=120000) where exists(select 1 from public.gmail_accounts)$$);
