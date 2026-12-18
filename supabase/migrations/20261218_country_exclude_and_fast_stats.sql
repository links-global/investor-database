-- 1) db_stats timed out for signed-in users once firms passed ~50k rows: the RLS check
--    is_team() ran per row across six scans (about 4s, near the 8s limit), so the Country
--    and Type filter lists came back empty. Check the team once, then read as owner.
create or replace function public.db_stats()
 returns jsonb language sql stable security definer set search_path to ''
as $function$
  select case when not public.is_team() then null else jsonb_build_object(
    'firms', (select count(*) from public.firms),
    'introducers', (select count(*) from public.firms where kind = 'Introducer'),
    'contacts', (select count(*) from public.contacts),
    'with_email', (select count(*) from public.contacts where email is not null),
    'countries', (select count(distinct country) from public.firms),
    'by_status', (select coalesce(jsonb_object_agg(status, n),'{}') from (select status, count(*) n from public.firms group by status) s),
    'by_type', (select coalesce(jsonb_object_agg(coalesce(firm_type,'Other'), n),'{}') from (select firm_type, count(*) n from public.firms group by firm_type order by 2 desc limit 12) s),
    'segments', (select coalesce(jsonb_agg(seg order by seg),'[]') from (select distinct unnest(segment) seg from public.firms) s),
    'country_list', (select coalesce(jsonb_agg(country order by n desc),'[]') from (select country, count(*) n from public.firms where country is not null group by country) s)
  ) end
$function$;
revoke execute on function public.db_stats() from anon, public;
grant execute on function public.db_stats() to authenticated;

-- 2) Country filter can include or exclude: p->>'countries_mode' = 'exclude' drops the
--    ticked countries (firms with no country stay in).
do $$
declare d text;
begin
  d := pg_get_functiondef('public.search_firms'::regproc);
  d := replace(d, $o$((select public.jarr(p,'countries')) is null or f.country=any((select public.jarr(p,'countries'))::text[]))$o$,
    $n$((select public.jarr(p,'countries')) is null or (case when p->>'countries_mode'='exclude' then f.country is null or not f.country=any((select public.jarr(p,'countries'))::text[]) else f.country=any((select public.jarr(p,'countries'))::text[]) end))$n$);
  if d not like '%countries_mode%' then raise exception 'search_firms pattern not found'; end if;
  execute d;
  d := pg_get_functiondef('public.search_people'::regproc);
  d := replace(d, $o$((select public.jarr(p,'countries')) is null or coalesce(c.country,f.country)=any((select public.jarr(p,'countries'))::text[]))$o$,
    $n$((select public.jarr(p,'countries')) is null or (case when p->>'countries_mode'='exclude' then coalesce(c.country,f.country) is null or not coalesce(c.country,f.country)=any((select public.jarr(p,'countries'))::text[]) else coalesce(c.country,f.country)=any((select public.jarr(p,'countries'))::text[]) end))$n$);
  if d not like '%countries_mode%' then raise exception 'search_people pattern not found'; end if;
  execute d;
end $$;
