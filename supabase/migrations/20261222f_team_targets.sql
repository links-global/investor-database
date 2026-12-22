-- Weekly targets, and the figures behind "who needs a nudge" on the Team page.
create table public.team_targets(
 owner text primary key check (owner=lower(owner) and length(owner)<200),
 weekly_people int not null check (weekly_people between 1 and 500),
 set_by text not null default (auth.jwt()->>'email'), updated_at timestamptz not null default now());
alter table public.team_targets enable row level security;
revoke all on public.team_targets from anon, public;
grant select,insert,update,delete on public.team_targets to authenticated;
create policy "team all" on public.team_targets for all to authenticated using ((select public.is_team())) with check ((select public.is_team()));

create function public.crm_team_pace(p_days int default 7) returns jsonb language sql stable security definer set search_path to '' as $$
 select case when not (select public.is_team()) then null else coalesce((select jsonb_agg(to_jsonb(q)) from (
  select m.owner,
   (select t.weekly_people from public.team_targets t where t.owner=m.owner) target,
   -- The same length of time just before this one, so a quiet week shows up against their own normal.
   (select count(distinct x.contact_id) from public.outreach x where x.by_email=m.owner and x.channel not in ('Reply','Claimed') and x.happened_on>current_date-2*p_days and x.happened_on<=current_date-p_days) before,
   (select count(*) from public.outreach x where x.by_email=m.owner and x.channel='LinkedIn' and x.happened_on>current_date-p_days) linkedin,
   (select max(x.happened_on) from public.outreach x where x.by_email=m.owner and x.channel not in ('Reply','Claimed')) last_on,
   -- Live firms on a raise that nobody at Links has touched, moved or planned anything for in two weeks.
   coalesce((select jsonb_agg(jsonb_build_object('firm_id',s.firm_id,'firm',s.name,'stage',s.stage) order by s.stage_since) from (
     select r.firm_id, f.name, r.stage, r.stage_since from public.raise_firms r join public.firms f on f.id=r.firm_id
     where r.owner=m.owner and r.stage not in ('To contact','Closed','Passed') and r.stage_since<now()-interval '14 days'
      and not exists(select 1 from public.outreach x where x.firm_id=r.firm_id and x.channel<>'Claimed' and x.happened_on>current_date-14)
      and not exists(select 1 from public.tasks k where k.firm_id=r.firm_id and k.done_at is null)
     order by r.stage_since limit 50) s),'[]') stuck
  from unnest(public.crm_team()) m(owner)) q),'[]') end $$;
revoke execute on function public.crm_team_pace(int) from public, anon;
grant execute on function public.crm_team_pace(int) to authenticated, service_role;
