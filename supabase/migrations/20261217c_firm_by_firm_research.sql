-- Firm-by-firm deal research worldwide.
-- Sector sweeps only reach firms that show up in UK trade press, so most of the
-- 44k firms (Thailand, India, Gulf, US...) never get deals. This adds a queue that
-- works through every investor firm, country by country, and records what was checked.

alter table public.firms
  add column if not exists deals_checked_at timestamptz,
  add column if not exists deals_checked_note text;
create index if not exists firms_deals_checked_idx on public.firms (country, deals_checked_at);

-- add_deal now takes the deal currency (defaults to GBP, so old calls still work).
drop function if exists public.add_deal(text,text,text,text,text,text,text,text,numeric,integer,text,text,text[]);
create or replace function public.add_deal(p_firm text, p_domain text, p_country text, p_firm_type text, p_counterparty text, p_role text, p_asset text, p_geo text, p_amount numeric, p_year integer, p_summary text, p_url text, p_tags text[], p_currency text default 'GBP')
returns bigint language plpgsql security definer set search_path to '' as $$
declare fid bigint;
begin
  select id into fid from public.firms where (p_domain is not null and domain = p_domain) or lower(name) = lower(p_firm) order by (domain = p_domain) desc nulls last limit 1;
  if fid is null then
    insert into public.firms(name, domain, country, firm_type, source, segment, tags)
    values (p_firm, p_domain, p_country, p_firm_type, 'Deal research Dec 2026', array['Researched backers'], array[coalesce(p_firm_type,'Investor')])
    returning id into fid;
  end if;
  insert into public.deals(firm_id, counterparty, role, asset_class, geography, amount_m, currency, year, summary, source_url, tags)
  values (fid, p_counterparty, p_role, p_asset, p_geo, p_amount, upper(coalesce(p_currency,'GBP')), p_year, p_summary, p_url, coalesce(p_tags,'{}'))
  on conflict (firm_id, counterparty, role) do update set summary = excluded.summary, source_url = coalesce(excluded.source_url, public.deals.source_url),
    amount_m = coalesce(excluded.amount_m, public.deals.amount_m), currency = excluded.currency, year = coalesce(excluded.year, public.deals.year), tags = excluded.tags;
  update public.firms set deals_checked_at = now() where id = fid and deals_checked_at is null;
  return fid;
end $$;
revoke all on function public.add_deal(text,text,text,text,text,text,text,text,numeric,integer,text,text,text[],text) from public, anon, authenticated;

-- Next batch of firms to research. Picks the country with the smallest share of
-- researched firms (countries with 10+ investor firms), unless p_country is given.
-- Real estate investors and family offices first, then PE/VC; bigger firms first.
create or replace function public.next_firms_to_research(p_limit integer default 25, p_country text default null)
returns table(id bigint, name text, domain text, country text, city text, firm_type text, employees integer, linkedin text)
language sql stable security definer set search_path to '' as $$
  with cov as (
    select f.country, count(*) n, count(f.deals_checked_at) checked
    from public.firms f where f.kind = 'Investor' and f.country is not null group by f.country
  ), pick as (
    select coalesce(p_country, (select cov.country from cov where cov.n >= 10 and cov.checked < cov.n
      order by cov.checked::numeric / cov.n, cov.n desc limit 1)) as c
  )
  select f.id, f.name, f.domain, f.country, f.city, f.firm_type, f.employees, f.linkedin
  from public.firms f, pick
  where f.kind = 'Investor' and f.deals_checked_at is null and f.country = pick.c
  order by case when f.firm_type ilike '%real estate%' then 0 when f.firm_type ilike '%family office%' then 1 else 2 end,
    f.employees desc nulls last, f.id
  limit p_limit
$$;
revoke all on function public.next_firms_to_research(integer, text) from public, anon, authenticated;

-- Mark firms as researched (with or without deals found).
create or replace function public.mark_firms_researched(p_ids bigint[], p_note text default null)
returns integer language sql security definer set search_path to '' as $$
  with u as (update public.firms set deals_checked_at = now(), deals_checked_note = coalesce(p_note, deals_checked_note)
    where id = any(p_ids) returning 1) select count(*)::int from u
$$;
revoke all on function public.mark_firms_researched(bigint[], text) from public, anon, authenticated;

-- Coverage by country, for reports.
create or replace function public.research_coverage()
returns table(country text, firms bigint, researched bigint, with_deals bigint)
language sql stable security definer set search_path to '' as $$
  select f.country, count(*), count(f.deals_checked_at), count(*) filter (where exists (select 1 from public.deals d where d.firm_id = f.id))
  from public.firms f where f.kind = 'Investor' group by f.country order by count(*) desc
$$;
revoke all on function public.research_coverage() from public, anon, authenticated;
grant execute on function public.research_coverage() to authenticated;

-- International sector sweeps alongside the UK ones.
insert into public.research_sweeps (id, sector, tags, queries) values
 (10, 'Southeast Asia real estate, property funds and PE (Thailand, Vietnam, Malaysia, Singapore, Indonesia, Philippines)',
  array['Real estate','Southeast Asia','Property development','private equity'],
  array['Thailand property fund invests residential developer','Thailand private equity investment real estate deal','Vietnam residential developer raises equity from fund','Malaysia property development financing private credit fund','Singapore family office invests real estate deal','Indonesia property developer investment from private equity']),
 (11, 'Gulf and Middle East real estate investors and private credit (UAE, Saudi, Qatar, Kuwait, Bahrain)',
  array['Real estate','Middle East','Private credit','family office'],
  array['UAE family office invests UK residential property','Saudi investor acquires real estate portfolio Europe','Kuwait investment company real estate deal UK','Qatar family office property investment','Gulf investor private credit real estate fund commitment','Dubai real estate developer financing private credit']),
 (12, 'India and South Asia real estate PE and credit',
  array['Real estate','India','Private credit','Property development'],
  array['India real estate private equity investment residential project','India real estate structured credit fund invests developer','India family office invests real estate','affordable housing finance India private equity']),
 (13, 'Continental Europe residential, build to rent and housing finance',
  array['Real estate','Europe','build to rent','residential development'],
  array['Spain build to rent investor acquires portfolio','Germany residential development financing mezzanine fund','Netherlands residential portfolio acquisition investor','Ireland build to rent funding deal','Nordic residential investor deal','France residential real estate fund acquisition']),
 (14, 'US single-family rental, build to rent and homeownership fintech',
  array['Real estate','United States','single family rental','rent to own','build to rent'],
  array['build to rent community financing US 2025','single-family rental platform raises equity','rent to own startup raises funding US','shared equity homeownership company raises capital','home equity investment platform forward flow','family office invests build to rent US']),
 (15, 'Australia and New Zealand residential, BTR and private credit',
  array['Real estate','Australia','Private credit','build to rent'],
  array['Australia build to rent investor deal','Australia real estate private credit fund development loan','New Zealand residential development funding investor','Australia family office property investment']),
 (16, 'Canada, Latin America and Africa real estate investors',
  array['Real estate','Canada','Latin America','Africa'],
  array['Canada purpose-built rental financing investor','Brazil real estate fund invests residential','Mexico real estate private equity investment housing','South Africa property fund invests residential','Nigeria Kenya affordable housing investment fund'])
on conflict (id) do nothing;

-- Show each deal's currency in match results.
do $do$ declare d text; begin
  d := pg_get_functiondef('public.match_profile(text[],text[],text[],text[],numeric,text[],text[],integer)'::regprocedure);
  d := replace(d, 'd.amount_m, d.summary, d.source_url,', 'd.amount_m, d.currency, d.summary, d.source_url,');
  d := replace(d, '''amount_m'', amount_m,', '''amount_m'', amount_m, ''currency'', currency,');
  execute d;
end $do$;

-- firms that already have deals count as researched
update public.firms f set deals_checked_at = coalesce(f.deals_checked_at, now()) where exists (select 1 from public.deals d where d.firm_id = f.id);
