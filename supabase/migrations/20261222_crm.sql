-- CRM: hosted documents with tracked links, email templates, tracked emails, follow-up tasks and
-- a stage per raise. Additive only. The public never touches these tables: the "track" function
-- (service role) serves document links and records opens and views.

alter table public.products add column if not exists brand text; -- the name that must not appear in cold emails
alter table public.gmail_accounts add column if not exists scopes text;

create table if not exists public.crm_docs(
  id bigint generated always as identity primary key,
  title text not null check (length(title) between 1 and 160),
  kind text not null default 'file' check (kind in ('file','video','link')),
  path text, mime text, size bigint,
  url text check (url is null or url ~ '^https://'),
  product_id bigint references public.products(id) on delete set null,
  allow_download boolean not null default true,
  archived boolean not null default false,
  created_by text not null default (auth.jwt()->>'email'),
  created_at timestamptz not null default now(),
  check (path is not null or url is not null));

create table if not exists public.email_templates(
  id bigint generated always as identity primary key,
  name text not null unique check (length(name) between 1 and 120),
  subject text not null default '', body text not null default '',
  created_by text default (auth.jwt()->>'email'),
  updated_at timestamptz not null default now());

create table if not exists public.tracked_emails(
  id uuid primary key default gen_random_uuid(),
  owner text not null default (auth.jwt()->>'email'),
  firm_id bigint references public.firms(id) on delete cascade,
  contact_id bigint references public.contacts(id) on delete cascade,
  to_email text not null, subject text not null default '',
  template_id bigint references public.email_templates(id) on delete set null,
  track boolean not null default true,
  gmail_thread_id text,
  created_at timestamptz not null default now(), sent_at timestamptz);
create index if not exists tracked_emails_contact on public.tracked_emails(contact_id);
create index if not exists tracked_emails_firm on public.tracked_emails(firm_id);
create index if not exists tracked_emails_unsent on public.tracked_emails(owner) where sent_at is null;

create table if not exists public.email_opens(
  id bigint generated always as identity primary key,
  email_id uuid not null references public.tracked_emails(id) on delete cascade,
  at timestamptz not null default now());
create index if not exists email_opens_email on public.email_opens(email_id, at);

create table if not exists public.doc_links(
  token text primary key default encode(extensions.gen_random_bytes(16),'hex'),
  doc_id bigint not null references public.crm_docs(id) on delete cascade,
  firm_id bigint references public.firms(id) on delete cascade,
  contact_id bigint references public.contacts(id) on delete cascade,
  email_id uuid references public.tracked_emails(id) on delete set null,
  label text, revoked boolean not null default false,
  created_by text not null default (auth.jwt()->>'email'),
  created_at timestamptz not null default now());
create index if not exists doc_links_doc on public.doc_links(doc_id);
create index if not exists doc_links_contact on public.doc_links(contact_id);
create index if not exists doc_links_firm on public.doc_links(firm_id);
create index if not exists doc_links_email on public.doc_links(email_id);

create table if not exists public.doc_views(
  id uuid primary key default gen_random_uuid(),
  token text not null references public.doc_links(token) on delete cascade,
  started_at timestamptz not null default now(), last_at timestamptz not null default now(),
  seconds int not null default 0, pages jsonb not null default '{}', pct int not null default 0);
create index if not exists doc_views_token on public.doc_views(token, started_at desc);

create table if not exists public.tasks(
  id bigint generated always as identity primary key,
  firm_id bigint references public.firms(id) on delete cascade,
  contact_id bigint references public.contacts(id) on delete set null,
  product_id bigint references public.products(id) on delete set null,
  title text not null check (length(title) between 1 and 300),
  due date not null default current_date,
  owner text not null default (auth.jwt()->>'email'),
  done_at timestamptz,
  created_by text not null default (auth.jwt()->>'email'),
  created_at timestamptz not null default now());
create index if not exists tasks_open on public.tasks(owner, due) where done_at is null;
create index if not exists tasks_firm on public.tasks(firm_id);
create index if not exists tasks_contact on public.tasks(contact_id);

create table if not exists public.raise_firms(
  id bigint generated always as identity primary key,
  product_id bigint not null references public.products(id) on delete cascade,
  firm_id bigint not null references public.firms(id) on delete cascade,
  stage text not null default 'To contact' check (stage in ('To contact','Contacted','Call or meeting','NDA','Data room','Term sheet','Closed','Passed')),
  owner text not null default (auth.jwt()->>'email'),
  note text, stage_since timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique(product_id, firm_id));
create index if not exists raise_firms_firm on public.raise_firms(firm_id);

create table if not exists public.mail_settings(
  owner text primary key default (auth.jwt()->>'email'),
  signature text, track_opens boolean not null default true);

create or replace function public.raise_stage_since() returns trigger language plpgsql set search_path to '' as $$
begin if new.stage is distinct from old.stage then new.stage_since := now(); end if; return new; end $$;
drop trigger if exists raise_stage_since on public.raise_firms;
create trigger raise_stage_since before update on public.raise_firms for each row execute function public.raise_stage_since();

-- Access: signed-in Links staff only.
do $$ declare t text; begin
  foreach t in array array['crm_docs','email_templates','tracked_emails','email_opens','doc_links','doc_views','tasks','raise_firms','mail_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
  foreach t in array array['crm_docs','email_templates','doc_links','tasks','raise_firms'] loop
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy "team all" on public.%I for all to authenticated using ((select public.is_team())) with check ((select public.is_team()))', t);
  end loop;
  foreach t in array array['email_opens','doc_views'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy "team read" on public.%I for select to authenticated using ((select public.is_team()))', t);
  end loop;
end $$;
grant select, insert, delete on public.tracked_emails to authenticated;
create policy "team read" on public.tracked_emails for select to authenticated using ((select public.is_team()));
create policy "own insert" on public.tracked_emails for insert to authenticated with check ((select public.is_team()) and owner=(select auth.jwt()->>'email') and sent_at is null);
create policy "own delete" on public.tracked_emails for delete to authenticated using ((select public.is_team()) and owner=(select auth.jwt()->>'email'));
grant select, insert, update on public.mail_settings to authenticated;
create policy "own settings" on public.mail_settings for all to authenticated using ((select public.is_team()) and owner=(select auth.jwt()->>'email')) with check ((select public.is_team()) and owner=(select auth.jwt()->>'email'));

-- Private file store. Recipients only ever get a short-lived link from the track function.
insert into storage.buckets(id,name,public,file_size_limit) values ('docs','docs',false,52428800) on conflict (id) do nothing;
create policy "team docs read" on storage.objects for select to authenticated using (bucket_id='docs' and (select public.is_team()));
create policy "team docs add" on storage.objects for insert to authenticated with check (bucket_id='docs' and (select public.is_team()));
create policy "team docs delete" on storage.objects for delete to authenticated using (bucket_id='docs' and (select public.is_team()));

-- Called by the track function.
create or replace function public.log_open(p_email uuid) returns void language sql security definer set search_path to '' as $$
  insert into public.email_opens(email_id) select t.id from public.tracked_emails t where t.id=p_email and t.track
    and not exists(select 1 from public.email_opens o where o.email_id=t.id and o.at>now()-interval '1 minute')
    and (select count(*) from public.email_opens o where o.email_id=t.id)<200 $$;
create or replace function public.log_view(p_view uuid, p_seconds int, p_pages jsonb, p_pct int) returns void language sql security definer set search_path to '' as $$
  update public.doc_views set last_at=now(), seconds=least(greatest(seconds,p_seconds),14400,extract(epoch from now()-started_at)::int+5),
    pages=case when jsonb_typeof(p_pages)='object' and length(p_pages::text)<4000 then p_pages else pages end, pct=least(100,greatest(pct,p_pct))
  where id=p_view and started_at>now()-interval '12 hours' $$;
revoke execute on function public.log_open(uuid), public.log_view(uuid,int,jsonb,int) from public, anon, authenticated;
grant execute on function public.log_open(uuid), public.log_view(uuid,int,jsonb,int) to service_role;

-- Emails written in the app, with opens after sending, documents viewed and whether they replied.
create or replace function public.crm_emails(p_firm bigint default null, p_limit int default 200) returns jsonb language sql stable security definer set search_path to '' as $$
 select case when not public.is_team() then null else coalesce((select jsonb_agg(to_jsonb(q)) from (
  select t.id, t.owner, t.to_email, t.subject, t.template_id, t.track, t.created_at, t.sent_at, t.firm_id, t.contact_id, c.name person, f.name firm,
   coalesce(o.n,0) opens, o.last last_open, coalesce(v.n,0) views, coalesce(v.secs,0) view_seconds,
   exists(select 1 from public.outreach x where x.contact_id=t.contact_id and x.channel='Reply' and x.happened_on>=t.sent_at::date) replied
  from public.tracked_emails t left join public.contacts c on c.id=t.contact_id left join public.firms f on f.id=t.firm_id
  left join lateral (select count(*) n, max(e.at) last from public.email_opens e where e.email_id=t.id and e.at>t.sent_at+interval '5 seconds') o on true
  left join lateral (select count(*) n, sum(w.seconds) secs from public.doc_links l join public.doc_views w on w.token=l.token where l.email_id=t.id and w.seconds>0) v on true
  where p_firm is null or t.firm_id=p_firm order by t.created_at desc limit least(p_limit,500)) q),'[]') end $$;

-- What investors have been doing: replies, documents viewed, emails opened.
create or replace function public.crm_feed(p_limit int default 40) returns jsonb language sql stable security definer set search_path to '' as $$
 select case when not public.is_team() then null else coalesce((select jsonb_agg(to_jsonb(q) order by q.at desc) from (
  select * from (
   select 'view' kind, w.last_at at, l.firm_id, f.name firm, l.contact_id, coalesce(c.name,l.label) person, d.title what, w.seconds, w.pct, d.kind doc_kind, 1::bigint n, l.created_by owner
     from public.doc_views w join public.doc_links l on l.token=w.token join public.crm_docs d on d.id=l.doc_id left join public.firms f on f.id=l.firm_id left join public.contacts c on c.id=l.contact_id where w.seconds>0
   union all
   select 'open', max(o.at), t.firm_id, f.name, t.contact_id, c.name, t.subject, 0, 0, null, count(*), t.owner
     from public.email_opens o join public.tracked_emails t on t.id=o.email_id left join public.firms f on f.id=t.firm_id left join public.contacts c on c.id=t.contact_id
     where o.at>t.sent_at+interval '5 seconds' group by t.id, f.name, c.name
   union all
   select * from (select 'reply', x.happened_on::timestamptz, x.firm_id, f.name, x.contact_id, c.name, null, 0, 0, null, 1::bigint, x.by_email
     from public.outreach x left join public.firms f on f.id=x.firm_id left join public.contacts c on c.id=x.contact_id where x.channel='Reply' order by x.happened_on desc limit 100) r
  ) a order by at desc limit least(p_limit,200)) q),'[]') end $$;

-- People you emailed who haven't answered, with nothing planned for them yet. Newest silence first.
create or replace function public.crm_quiet(p_days int default 7) returns jsonb language sql stable security definer set search_path to '' as $$
 select case when not public.is_team() then null else coalesce((select jsonb_agg(to_jsonb(q)) from (
  select m.contact_id, m.firm_id, c.name person, c.email, f.name firm, m.last_on, m.n emails
  from (select x.contact_id, max(x.firm_id) firm_id, max(x.happened_on) last_on, count(*) n from public.outreach x
        where x.by_email=(auth.jwt()->>'email') and x.channel='Email' and x.contact_id is not null and x.happened_on>current_date-60 group by x.contact_id) m
  join public.contacts c on c.id=m.contact_id join public.firms f on f.id=m.firm_id
  where m.last_on<=current_date-p_days and f.status not in ('Passed','Competitor')
   and not exists(select 1 from public.outreach r where r.firm_id=m.firm_id and r.channel in ('Reply','Call','Meeting') and r.happened_on>=m.last_on)
   and not exists(select 1 from public.outreach r where r.contact_id=m.contact_id and r.channel in ('Reply') )
   and not exists(select 1 from public.tasks k where k.contact_id=m.contact_id and (k.done_at is null or k.done_at::date>=m.last_on))
   and not exists(select 1 from public.campaigns p where p.contact_id=m.contact_id and p.status='active')
  order by m.last_on desc, f.name limit 100) q),'[]') end $$;

create or replace function public.crm_team() returns text[] language sql stable security definer set search_path to '' as $$
 select case when public.is_team() then array(select lower(u.email::text) from auth.users u where u.email like '%@linksglobalpartners.com' and u.email_confirmed_at is not null order by 1) end $$;

revoke execute on function public.crm_emails(bigint,int), public.crm_feed(int), public.crm_quiet(int), public.crm_team() from public, anon;
grant execute on function public.crm_emails(bigint,int), public.crm_feed(int), public.crm_quiet(int), public.crm_team() to authenticated, service_role;

-- The exact time of each touch, so "did anyone answer them?" is right within a day. Older rows only have a date.
alter table public.outreach add column if not exists at timestamptz;
alter table public.outreach alter column at set default now();

-- Opportunities nobody has picked up: an unanswered reply, or a document read with no follow-up. A task counts as picked up.
-- Where only the date is known, anything sent that day is taken as the answer, so nobody is flagged unfairly.
create or replace function public.crm_missed() returns jsonb language sql stable security definer set search_path to '' as $$
 select case when not public.is_team() then null else coalesce((select jsonb_agg(to_jsonb(q) order by q.at desc) from (
  select z.kind, z.at, z.owner, z.firm_id, f.name firm, z.contact_id, c.name person, z.what from (
   select 'reply' kind, r.at, r.owner, r.firm_id, r.contact_id, null::text what from (select distinct on (x.contact_id) x.contact_id, x.firm_id, x.by_email owner, x.at exact, coalesce(x.at,x.happened_on::timestamptz) at, x.happened_on from public.outreach x where x.channel='Reply' and x.happened_on>current_date-45 order by x.contact_id, x.happened_on desc, x.id desc) r
    where r.at<now()-interval '1 day' and not exists(select 1 from public.outreach a where a.contact_id=r.contact_id and a.channel not in ('Reply','Claimed') and case when a.at is not null and r.exact is not null then a.at>r.exact else a.happened_on>=r.happened_on end)
   union all
   select 'view', v.at, v.owner, v.firm_id, v.contact_id, v.what from (select distinct on (l.contact_id, l.doc_id) l.contact_id, l.firm_id, l.created_by owner, w.last_at at, d.title what from public.doc_views w join public.doc_links l on l.token=w.token join public.crm_docs d on d.id=l.doc_id where w.seconds>=30 and l.contact_id is not null and w.last_at>now()-interval '45 days' order by l.contact_id, l.doc_id, w.last_at desc) v
    where v.at<now()-interval '1 day' and not exists(select 1 from public.outreach a where a.contact_id=v.contact_id and a.channel<>'Claimed' and coalesce(a.at,a.happened_on::timestamptz)>v.at)
  ) z join public.firms f on f.id=z.firm_id left join public.contacts c on c.id=z.contact_id
  where f.status not in ('Passed','Competitor') and not exists(select 1 from public.tasks k where k.firm_id=z.firm_id and (k.done_at is null or k.done_at>z.at))
  limit 100) q),'[]') end $$;

create or replace function public.crm_team_report(p_days int default 7) returns jsonb language sql stable security definer set search_path to '' as $$
 select case when not public.is_team() then null else coalesce((select jsonb_agg(to_jsonb(q) order by q.emails desc) from (
  select m.owner,
   (select count(*) from public.outreach x where x.by_email=m.owner and x.channel='Email' and x.happened_on>current_date-p_days) emails,
   (select count(distinct x.contact_id) from public.outreach x where x.by_email=m.owner and x.channel not in ('Reply','Claimed') and x.happened_on>current_date-p_days) people,
   (select count(*) from public.outreach x where x.by_email=m.owner and x.channel='Reply' and x.happened_on>current_date-p_days) replies,
   (select count(*) from public.outreach x where x.by_email=m.owner and x.channel in ('Call','Meeting') and x.happened_on>current_date-p_days) calls,
   (select count(*) from public.outreach x where x.by_email=m.owner and x.channel in ('LinkedIn','WhatsApp','Intro','Letter') and x.happened_on>current_date-p_days) other,
   (select count(*) from public.tasks k where k.owner=m.owner and k.done_at>now()-make_interval(days=>p_days)) done,
   (select count(*) from public.tasks k where k.owner=m.owner and k.done_at is null and k.due<current_date) overdue,
   exists(select 1 from public.gmail_accounts g where g.owner=m.owner) gmail
  from unnest(public.crm_team()) m(owner)) q),'[]') end $$;
revoke execute on function public.crm_missed(), public.crm_team_report(int) from public, anon;
grant execute on function public.crm_missed(), public.crm_team_report(int) to authenticated, service_role;

-- Rows: [message id, 'out' | 'in' | 'linkedin', email, name, time in ms, Gmail thread id]. Addresses, names and dates only, never subjects or content.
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
  -- An email written in the app has now been sent. Matched on its Gmail thread, or on the address when it was opened in Gmail by link.
  if x->>1='out' then
   update public.tracked_emails set sent_at=to_timestamp((x->>4)::numeric/1000) where id=(select t.id from public.tracked_emails t
    where t.owner=p_owner and t.sent_at is null and t.created_at<=to_timestamp((x->>4)::numeric/1000)
     and (t.gmail_thread_id=x->>5 or (t.gmail_thread_id is null and lower(t.to_email)=e)) order by (t.gmail_thread_id is null), t.created_at desc limit 1);
  end if;
  select c.id, c.firm_id into cid, fid from public.contacts c where lower(c.email)=e;
  if x->>1='in' then
   -- A reply only counts when this teammate has written to the same person.
   if cid is null or not exists(select 1 from public.outreach o where o.contact_id=cid and o.by_email=p_owner and o.channel='Email') then continue; end if;
   insert into public.outreach(firm_id,contact_id,happened_on,channel,by_email,source,external_id,at) values (fid,cid,dt,'Reply',p_owner,'gmail',x->>0,to_timestamp((x->>4)::numeric/1000)) on conflict do nothing; get diagnostics k=row_count; r:=r+k;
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
  insert into public.outreach(firm_id,contact_id,happened_on,channel,by_email,source,external_id,at) values (fid,cid,dt,'Email',p_owner,'gmail',x->>0,to_timestamp((x->>4)::numeric/1000)) on conflict do nothing; get diagnostics k=row_count; s:=s+k;
  if k>0 then
   update public.contacts set status='Emailed' where id=cid and status='Not contacted';
   update public.firms set status='Emailed' where id=fid and status='Not contacted';
  end if;
 end loop;
 return jsonb_build_object('sent',s,'replies',r,'warm',w); end $$;
revoke execute on function public.sync_email(text,jsonb) from public, anon, authenticated;
grant execute on function public.sync_email(text,jsonb) to service_role;
