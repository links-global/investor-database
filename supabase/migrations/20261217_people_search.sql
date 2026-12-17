-- People search, shared lists, saved searches and the Find people log. Additive only.
alter table public.contacts add column if not exists country text, add column if not exists city text, add column if not exists seniority text, add column if not exists departments text[] not null default '{}', add column if not exists lusha_id text, add column if not exists email_available boolean not null default false;
create index if not exists contacts_seniority on public.contacts(seniority);
alter table public.firms add column if not exists people_checked_at timestamptz;

create table if not exists public.lists(id bigint generated always as identity primary key, name text not null, created_by text default (auth.jwt()->>'email'), created_at timestamptz not null default now());
create unique index if not exists lists_name on public.lists(lower(name));
create table if not exists public.list_items(id bigint generated always as identity primary key, list_id bigint not null references public.lists(id) on delete cascade, firm_id bigint references public.firms(id) on delete cascade, contact_id bigint references public.contacts(id) on delete cascade, added_by text default (auth.jwt()->>'email'), created_at timestamptz not null default now(), check (num_nonnulls(firm_id,contact_id)=1), constraint list_items_uniq unique nulls not distinct (list_id,firm_id,contact_id));
create index if not exists list_items_f on public.list_items(firm_id);
create index if not exists list_items_c on public.list_items(contact_id);
create table if not exists public.saved_searches(id bigint generated always as identity primary key, name text not null, kind text not null check (kind in ('firms','people')), filters jsonb not null default '{}', created_by text default (auth.jwt()->>'email'), created_at timestamptz not null default now());
create table if not exists public.people_lookups(id bigint generated always as identity primary key, firm_id bigint references public.firms(id) on delete cascade, by_email text, found int, credits numeric, created_at timestamptz not null default now());
alter table public.lists enable row level security;
alter table public.list_items enable row level security;
alter table public.saved_searches enable row level security;
alter table public.people_lookups enable row level security;
create policy "team lists" on public.lists for all to authenticated using ((select public.is_team())) with check ((select public.is_team()));
create policy "team list items" on public.list_items for all to authenticated using ((select public.is_team())) with check ((select public.is_team()));
create policy "team saved searches" on public.saved_searches for all to authenticated using ((select public.is_team())) with check ((select public.is_team()));
create policy "team read lookups" on public.people_lookups for select to authenticated using ((select public.is_team()));
revoke all on public.lists, public.list_items, public.saved_searches, public.people_lookups from anon;

-- Warm connections, fit feedback and the 'who funded this company' research queue
create table if not exists public.connections(id bigint generated always as identity primary key, contact_id bigint not null references public.contacts(id) on delete cascade, owner text not null default (auth.jwt()->>'email'), connected_on date, created_at timestamptz not null default now(), unique(contact_id,owner));
create table if not exists public.fit_feedback(id bigint generated always as identity primary key, firm_id bigint not null references public.firms(id) on delete cascade, deal text, verdict text not null check (verdict in ('good','bad')), reason text, note text, created_by text default (auth.jwt()->>'email'), created_at timestamptz not null default now(), constraint fit_feedback_uniq unique nulls not distinct (firm_id,deal));
create table if not exists public.funder_requests(id bigint generated always as identity primary key, company text not null check (length(company) between 2 and 120), notes text check (length(notes)<=500), status text not null default 'waiting' check (status in ('waiting','done','nothing found')), result text, requested_by text default (auth.jwt()->>'email'), created_at timestamptz not null default now(), done_at timestamptz);
alter table public.connections enable row level security;
alter table public.fit_feedback enable row level security;
alter table public.funder_requests enable row level security;
create policy "team connections" on public.connections for all to authenticated using ((select public.is_team())) with check ((select public.is_team()) and owner=(select auth.jwt()->>'email'));
create policy "team fit feedback" on public.fit_feedback for all to authenticated using ((select public.is_team())) with check ((select public.is_team()));
create policy "team funder requests" on public.funder_requests for all to authenticated using ((select public.is_team())) with check ((select public.is_team()));
revoke all on public.connections, public.fit_feedback, public.funder_requests from anon;

create or replace function public.norm_firm(t text) returns text language sql immutable set search_path to '' as $$
 select btrim(regexp_replace(regexp_replace(lower(coalesce(t,'')),'[^a-z0-9& ]',' ','g'),'(\s+(ltd|limited|llp|plc|lp|inc|llc|group|holdings|uk|the))*\s*$','')) $$;
create or replace function public.li_slug(t text) returns text language sql immutable set search_path to '' as $$
 select substring(lower(t) from '/in/([^/?#]+)') $$;

create or replace function public.jarr(p jsonb, k text) returns text[] language sql immutable set search_path to '' as $$
 select case when jsonb_typeof(p->k)='array' and jsonb_array_length(p->k)>0 then array(select jsonb_array_elements_text(p->k)) end $$;
create or replace function public.likep(t text) returns text language sql immutable set search_path to '' as $$
 select '%'||replace(replace(replace(btrim(t),'\','\\'),'%','\%'),'_','\_')||'%' $$;

-- Firms with a recorded deal of the kind asked for (instrument, asset class, size, year)
create or replace function public.firms_by_deal(p jsonb) returns setof bigint language sql stable set search_path to '' as $$
 select distinct d.firm_id from public.deals d where
 (public.jarr(p,'instruments') is null or exists(select 1 from unnest(public.jarr(p,'instruments')) i where d.role ~* case i when 'Senior debt' then 'senior|debt|loan|credit facility' when 'Mezzanine' then 'mezz|stretch' when 'Equity' then 'equity|shareholder|LP commitment' when 'Funding line to lenders' then 'funding line' when 'Guarantee' then 'guarantee' else '^$' end))
 and (public.jarr(p,'assets') is null or d.asset_class=any(public.jarr(p,'assets')))
 and (nullif(p->>'deal_min','') is null or d.amount_m>=(p->>'deal_min')::numeric)
 and (nullif(p->>'deal_max','') is null or d.amount_m<=(p->>'deal_max')::numeric)
 and (nullif(p->>'deal_since','') is null or d.year>=(p->>'deal_since')::int) $$;

-- Optional filters make row estimates too low, so nested loops are switched off for this search only.
create or replace function public.search_firms(p jsonb default '{}', p_limit int default 50, p_offset int default 0) returns jsonb language sql stable set search_path to '' set enable_nestloop to off as $$
with d as materialized (select firm_id, count(*) n from public.deals group by 1),
c as materialized (select firm_id, count(*) n, count(email) e from public.contacts group by 1),
w as materialized (select x.firm_id, count(distinct x.id) n from public.connections k join public.contacts x on x.id=k.contact_id group by 1),
m as materialized (
 select f.id, f.name, f.priority, f.deal_history, d.n deals, c.n people, w.n warm from public.firms f
 left join d on d.firm_id=f.id
 left join c on c.firm_id=f.id
 left join w on w.firm_id=f.id
 where (nullif(btrim(p->>'q'),'') is null or concat_ws(' ',f.name,f.domain,f.why_fit,f.deal_history,f.notes,f.city) ilike (select public.likep(p->>'q'))
        or f.id in (select x.firm_id from public.deals x where concat_ws(' ',x.counterparty,x.summary,array_to_string(x.tags,' ')) ilike (select public.likep(p->>'q'))))
 and ((select public.jarr(p,'types')) is null or f.firm_type=any((select public.jarr(p,'types'))::text[]))
 and ((select public.jarr(p,'countries')) is null or f.country=any((select public.jarr(p,'countries'))::text[]))
 and (nullif(btrim(p->>'city'),'') is null or f.city ilike (select public.likep(p->>'city')))
 and ((select public.jarr(p,'segments')) is null or f.segment && (select public.jarr(p,'segments')))
 and ((select public.jarr(p,'statuses')) is null or f.status=any((select public.jarr(p,'statuses'))::text[]))
 and ((select public.jarr(p,'scales')) is null or f.scale=any((select public.jarr(p,'scales'))::text[]))
 and (nullif(p->>'staff_min','') is null or f.employees>=(p->>'staff_min')::int)
 and (nullif(p->>'staff_max','') is null or f.employees<=(p->>'staff_max')::int)
 and (coalesce(p->>'proven','')<>'1' or d.n>0)
 and (coalesce(p->>'has_people','')<>'1' or c.n>0)
 and (coalesce(p->>'warm','')<>'1' or w.n>0)
 and (not (p ?| array['instruments','assets','deal_min','deal_max','deal_since']) or f.id in (select public.firms_by_deal(p)))
 and (coalesce(p->>'has_email','')<>'1' or c.e>0)
 and (nullif(p->>'list','') is null or f.id in (select l.firm_id from public.list_items l where l.list_id=(p->>'list')::bigint))
), pg as (select *, row_number() over (order by priority nulls last, (deals is null), (deal_history is null), name, id) rn from m order by rn limit least(p_limit,1000) offset p_offset)
select jsonb_build_object('total',(select count(*) from m),'rows',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'domain',f.domain,'firm_type',f.firm_type,'country',f.country,'city',f.city,'employees',f.employees,'status',f.status,'priority',f.priority,'segment',f.segment,'scale',f.scale,'linkedin',f.linkedin,'why_fit',f.why_fit,'deal_history',f.deal_history,'deals',coalesce(pg.deals,0),'people',coalesce(pg.people,0),'warm',coalesce(pg.warm,0)) order by pg.rn) from pg join public.firms f on f.id=pg.id),'[]')) $$;

create or replace function public.search_people(p jsonb default '{}', p_limit int default 50, p_offset int default 0) returns jsonb language sql stable set search_path to '' as $$
with pf as materialized (select distinct firm_id from public.deals), w as materialized (select distinct contact_id from public.connections), m as materialized (
 select c.id, c.name, (pf.firm_id is not null) proven, (w.contact_id is not null) warm, array_position(array['founder','partner','c-suite','vice president','director'],c.seniority) r
 from public.contacts c left join public.firms f on f.id=c.firm_id left join pf on pf.firm_id=c.firm_id left join w on w.contact_id=c.id
 where (nullif(btrim(p->>'q'),'') is null or concat_ws(' ',c.name,c.title,c.email,f.name) ilike (select public.likep(p->>'q')))
 and (nullif(btrim(p->>'title'),'') is null or c.title ilike any((select array(select public.likep(t) from unnest(string_to_array(p->>'title',',')) t where btrim(t)<>''))::text[]))
 and (nullif(btrim(p->>'firm'),'') is null or f.name ilike (select public.likep(p->>'firm')) or f.domain ilike (select public.likep(p->>'firm')))
 and ((select public.jarr(p,'seniority')) is null or c.seniority=any((select public.jarr(p,'seniority'))::text[]))
 and ((select public.jarr(p,'countries')) is null or coalesce(c.country,f.country)=any((select public.jarr(p,'countries'))::text[]))
 and (nullif(btrim(p->>'city'),'') is null or coalesce(c.city,f.city) ilike (select public.likep(p->>'city')))
 and ((select public.jarr(p,'types')) is null or f.firm_type=any((select public.jarr(p,'types'))::text[]))
 and ((select public.jarr(p,'statuses')) is null or c.status=any((select public.jarr(p,'statuses'))::text[]))
 and (nullif(p->>'staff_min','') is null or f.employees>=(p->>'staff_min')::int)
 and (nullif(p->>'staff_max','') is null or f.employees<=(p->>'staff_max')::int)
 and (coalesce(p->>'proven','')<>'1' or pf.firm_id is not null)
 and (coalesce(p->>'warm','')<>'1' or w.contact_id is not null)
 and (not (p ?| array['instruments','assets','deal_min','deal_max','deal_since']) or f.id in (select public.firms_by_deal(p)))
 and (coalesce(p->>'has_email','')<>'1' or c.email is not null)
 and (nullif(p->>'list','') is null or c.id in (select l.contact_id from public.list_items l where l.list_id=(p->>'list')::bigint))
), pg as (select *, row_number() over (order by warm desc, proven desc, r nulls last, name, id) rn from m order by rn limit least(p_limit,1000) offset p_offset)
select jsonb_build_object('total',(select count(*) from m),'rows',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'title',c.title,'seniority',c.seniority,'email',c.email,'email_confidence',c.email_confidence,'email_available',c.email_available,'linkedin',c.linkedin,'status',c.status,'country',coalesce(c.country,f.country),'city',coalesce(c.city,f.city),'firm_id',c.firm_id,'firm',f.name,'firm_domain',f.domain,'firm_type',f.firm_type,'proven',pg.proven,'warm',pg.warm) order by pg.rn) from pg join public.contacts c on c.id=pg.id left join public.firms f on f.id=c.firm_id),'[]')) $$;

-- LinkedIn connections: rows [index, name, company, linkedin]. Only clear, unambiguous firm matches come back.
create or replace function public.match_connections(payload jsonb) returns jsonb language sql stable set search_path to '' set enable_nestloop to off as $$
with i as materialized (select (x->>0)::int n, btrim(x->>1) name, public.norm_firm(x->>2) co, public.li_slug(x->>3) slug from jsonb_array_elements(payload) x),
fn as materialized (select public.norm_firm(name) nm, min(id) id from public.firms group by 1 having count(*)=1 and length(public.norm_firm(name))>=3),
cs as materialized (select public.li_slug(linkedin) slug, min(id) id from public.contacts where linkedin is not null group by 1),
h as (select i.n, i.name, c.id cid, coalesce(c.firm_id,fn.id) fid from i left join cs on cs.slug=i.slug left join public.contacts c on c.id=cs.id left join fn on fn.nm=i.co)
select coalesce(jsonb_agg(jsonb_build_object('n',h.n,'firm_id',h.fid,'firm',f.name,'type',f.firm_type,'country',f.country,'contact_id',coalesce(h.cid,(select min(z.id) from public.contacts z where z.firm_id=h.fid and lower(z.name)=lower(h.name))),'proven',exists(select 1 from public.deals d where d.firm_id=h.fid)) order by h.n),'[]') from h join public.firms f on f.id=h.fid $$;
-- Rows: {firm_id, contact_id, name, title, linkedin, connected_on}
create or replace function public.save_connections(payload jsonb) returns int language plpgsql set search_path to '' as $$
declare x jsonb; cid bigint; k int:=0; begin
 for x in select * from jsonb_array_elements(payload) loop
  cid := (x->>'contact_id')::bigint;
  if cid is null then select min(id) into cid from public.contacts where firm_id=(x->>'firm_id')::bigint and lower(name)=lower(x->>'name'); end if;
  if cid is null then insert into public.contacts(firm_id,name,title,linkedin,source,status) values ((x->>'firm_id')::bigint,x->>'name',x->>'title',x->>'linkedin','LinkedIn connection','Not contacted') returning id into cid; end if;
  insert into public.connections(contact_id,connected_on) values (cid,(x->>'connected_on')::date) on conflict(contact_id,owner) do nothing;
  k:=k+1;
 end loop; return k; end $$;
revoke execute on function public.match_connections(jsonb), public.save_connections(jsonb), public.firms_by_deal(jsonb) from public, anon;
grant execute on function public.match_connections(jsonb), public.save_connections(jsonb), public.firms_by_deal(jsonb) to authenticated, service_role;

-- Rows: [lusha_id, domain, name, title, seniority, [departments], linkedin, country, city, email_available, firm_id?]
create or replace function public.load_people(payload jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare a int; u int; s int; begin
 create temp table if not exists _pp(lid text, firm_id bigint, name text, title text, seniority text, departments text[], linkedin text, country text, city text, ea boolean) on commit drop;
 delete from pg_temp._pp where true;
 insert into pg_temp._pp select distinct on (fid, lower(x->>2)) x->>0, fid, x->>2, x->>3, x->>4, array(select jsonb_array_elements_text(x->5)), x->>6, x->>7, x->>8, coalesce((x->>9)::boolean,false)
  from (select x, coalesce((x->>10)::bigint,f.id) fid from jsonb_array_elements(payload) x left join public.firms f on f.domain=x->>1) y
  where fid is not null and nullif(x->>2,'') is not null;
 get diagnostics s=row_count;
 update public.contacts c set lusha_id=coalesce(c.lusha_id,p.lid), title=coalesce(c.title,p.title), seniority=p.seniority, departments=p.departments, country=coalesce(c.country,p.country), city=coalesce(c.city,p.city), email_available=p.ea, linkedin=coalesce(c.linkedin,p.linkedin)
  from pg_temp._pp p where c.firm_id=p.firm_id and lower(c.name)=lower(p.name);
 get diagnostics u=row_count;
 insert into public.contacts(firm_id,name,title,seniority,departments,linkedin,country,city,email_available,lusha_id,source,status)
  select firm_id,name,title,seniority,departments,linkedin,country,city,ea,lid,'Lusha Dec 2026','Not contacted' from pg_temp._pp p
  where not exists(select 1 from public.contacts c where c.firm_id=p.firm_id and lower(c.name)=lower(p.name));
 get diagnostics a=row_count;
 update public.firms set people_checked_at=now() where id in (select firm_id from pg_temp._pp);
 return jsonb_build_object('matched',s,'added',a,'updated',u);
end $$;
revoke execute on function public.load_people(jsonb) from public, anon, authenticated;
revoke execute on function public.search_firms(jsonb,int,int), public.search_people(jsonb,int,int) from public, anon;
grant execute on function public.load_people(jsonb) to service_role;
grant execute on function public.search_firms(jsonb,int,int), public.search_people(jsonb,int,int) to authenticated, service_role;
