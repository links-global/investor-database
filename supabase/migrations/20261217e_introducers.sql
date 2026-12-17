-- Introducers (wealth managers, IFAs, placement agents) live in public.firms alongside investors.
-- kind is derived from firm_type, so typing "Wealth manager" or "IFA" as a firm's type makes it an introducer.
alter table public.firms add column if not exists kind text generated always as (
  case when firm_type ~* '(wealth manag|introducer|placement agent|financial advis|financial planner|\mIFA\M|capital advisor|corporate finance|private bank)' then 'Introducer' else 'Investor' end) stored;
create index if not exists firms_kind_idx on public.firms(kind);

-- Applied in place to the live functions (see migration introducers_kind in Supabase):
-- search_firms and search_people: new filter
--   and ((select public.jarr(p,'kinds')) is null or coalesce(f.kind,'Investor')=any((select public.jarr(p,'kinds'))::text[]))
-- search_firms rows also return 'kind'.
-- match_profile: introducers are left out of deal matching (where f.status <> 'Competitor' and f.kind <> 'Introducer').
-- db_stats: adds 'introducers' (count of firms where kind = 'Introducer').

-- Load jobs for tools/RUNBOOK.md
insert into public.pull_jobs(id, label, segment, firm_type, search, next_page, last_page, done) values
 (3, 'Wealth managers & IFAs (UK), 3-1000 staff', 'Wealth managers & IFAs (UK)', 'Wealth manager',
  '{"locations":[{"country":"United Kingdom"}],"keywords":["wealth management","wealth manager","private wealth","independent financial adviser","financial planning","private client investment"],"subIndustriesIds":[37,40,38],"employeesInLinkedIn":{"min":3,"max":1000}}', 0, 67, false),
 (4, 'Investment introducers & placement agents (UK), 2-500 staff', 'Investment introducers (UK)', 'Investment introducer',
  '{"locations":[{"country":"United Kingdom"}],"keywords":["placement agent","capital introduction","investment introducer","capital raising","fund placement","private placement","introducer","corporate finance advisory"],"subIndustriesIds":[37,40,38,97],"employeesInLinkedIn":{"min":2,"max":500}}', 0, 14, false)
on conflict (id) do nothing;
