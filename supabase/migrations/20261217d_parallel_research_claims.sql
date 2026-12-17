-- Let several research helpers run at once without getting the same firms.
-- claim_firms_to_research works like next_firms_to_research but claims the firms
-- it hands out for 3 hours, so parallel helpers never get the same batch.
alter table public.firms add column if not exists research_claimed_at timestamptz;

create or replace function public.claim_firms_to_research(p_limit integer default 20, p_country text default null)
returns table(id bigint, name text, domain text, country text, city text, firm_type text, employees integer, linkedin text)
language plpgsql security definer set search_path to '' as $$
declare c text := p_country;
begin
  if c is null then
    select x.country into c from (
      select f.country, count(*) n,
        count(*) filter (where f.deals_checked_at is not null or f.research_claimed_at > now() - interval '3 hours') done
      from public.firms f where f.kind = 'Investor' and f.country is not null group by f.country
    ) x where x.n >= 10 and x.done < x.n
    order by x.done::numeric / x.n, x.n desc limit 1;
  end if;
  return query
  with pick as (
    select f.id from public.firms f
    where f.kind = 'Investor' and f.deals_checked_at is null and f.country = c
      and (f.research_claimed_at is null or f.research_claimed_at < now() - interval '3 hours')
    order by case when f.firm_type ilike '%real estate%' then 0 when f.firm_type ilike '%family office%' then 1 else 2 end,
      f.employees desc nulls last, f.id
    limit p_limit for update skip locked
  )
  update public.firms f set research_claimed_at = now() from pick where f.id = pick.id
  returning f.id, f.name, f.domain, f.country, f.city, f.firm_type, f.employees, f.linkedin;
end $$;
revoke all on function public.claim_firms_to_research(integer, text) from public, anon, authenticated;
