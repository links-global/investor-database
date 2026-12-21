-- Outreach campaigns: a planned sequence of touches (LinkedIn, email, call, intro...) for one
-- person at a firm, with due dates. Steps live in a jsonb array so the plan can be edited freely:
--   [{"k":"li_connect","label":"...","ch":"LinkedIn","due":"2026-12-22","done":null,"skip":false}]
create table if not exists public.campaigns(
  id bigint generated always as identity primary key,
  firm_id bigint not null references public.firms(id) on delete cascade,
  contact_id bigint references public.contacts(id) on delete set null,
  pitch text,
  steps jsonb not null default '[]',
  status text not null default 'active' check (status in ('active','stopped','done')),
  created_by text default (auth.jwt()->>'email'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now());
create index if not exists campaigns_firm on public.campaigns(firm_id);
create index if not exists campaigns_owner on public.campaigns(created_by) where status='active';
alter table public.campaigns enable row level security;
create policy "team read campaigns" on public.campaigns for select to authenticated using ((select public.is_team()));
create policy "team insert campaigns" on public.campaigns for insert to authenticated with check ((select public.is_team()));
create policy "team update campaigns" on public.campaigns for update to authenticated using ((select public.is_team()));
create policy "team delete campaigns" on public.campaigns for delete to authenticated using ((select public.is_team()));
revoke all on public.campaigns from anon;

-- The routes in: has anyone at Links been in touch, who on the team is connected to people at
-- this firm (LinkedIn file or Gmail), and which co-investors (firms that backed the same
-- companies) the team already talks to and could ask for an introduction.
-- Security definer with one is_team() check, like db_stats, so RLS isn't run per row.
create or replace function public.outreach_paths(p_firm bigint)
 returns jsonb language sql stable security definer set search_path to ''
as $function$
  select case when not public.is_team() then null else jsonb_build_object(
    'history', (select coalesce(jsonb_agg(j order by d desc),'[]') from (
        select x.happened_on d, jsonb_build_object('by',x.by_email,'on',x.happened_on,'ch',x.channel,'person',c.name,'notes',left(x.notes,140)) j
        from public.outreach x left join public.contacts c on c.id=x.contact_id
        where x.firm_id=p_firm and (x.channel<>'Claimed' or x.happened_on>current_date-14)
        order by x.happened_on desc, x.id desc limit 20) h),
    'known', (select coalesce(jsonb_agg(jsonb_build_object('by',k.owner,'source',k.source,'person',c.name,'contact_id',c.id,'title',c.title)),'[]')
        from public.connections k join public.contacts c on c.id=k.contact_id where c.firm_id=p_firm),
    'coinvestors', (select coalesce(jsonb_agg(j),'[]') from (
        select jsonb_build_object('id',f2.id,'name',f2.name,'status',f2.status,'deal',min(d1.counterparty),
          'known_by',(select string_agg(distinct k.owner,',') from public.connections k join public.contacts c on c.id=k.contact_id where c.firm_id=f2.id),
          'talked',(select max(x.happened_on) from public.outreach x where x.firm_id=f2.id and x.channel in ('Email','Call','Meeting','Reply','Intro','LinkedIn'))) j
        from public.deals d1 join public.deals d2 on lower(d2.counterparty)=lower(d1.counterparty) and d2.firm_id<>d1.firm_id
        join public.firms f2 on f2.id=d2.firm_id
        where d1.firm_id=p_firm
        group by f2.id, f2.name, f2.status
        order by (f2.status in ('In progress','Meeting booked','Data room','Existing relationship')) desc, f2.name
        limit 12) co)
  ) end
$function$;
revoke execute on function public.outreach_paths(bigint) from anon, public;
grant execute on function public.outreach_paths(bigint) to authenticated;
