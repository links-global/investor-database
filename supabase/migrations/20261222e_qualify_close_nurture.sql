-- Qualifying and closing a firm on a raise, and a list of warm people who are due some contact.
alter table public.raise_firms
 add column amount numeric check (amount>=0),
 add column close_on date,
 add column checks jsonb not null default '{}' check (jsonb_typeof(checks)='object' and length(checks::text)<1000),
 add column closing jsonb not null default '{}' check (jsonb_typeof(closing)='object' and length(closing::text)<1000),
 add column lost_reason text check (length(lost_reason)<=60),
 -- Deal documents and terms are for professional investors only, so the database insists that somebody has confirmed it.
 add constraint professional_before_data_room check (stage not in ('Data room','Term sheet','Closed') or coalesce(checks->>'investor','')='yes');

-- People who have replied, spoken or met with us, with nothing in either direction for a while and nothing planned.
create function public.crm_nurture(p_days int default 30) returns jsonb language sql stable security definer set search_path to '' as $$
 select case when not (select public.is_team()) then null else coalesce((select jsonb_agg(to_jsonb(q) order by q.raise is null, q.last_on desc) from (
  select w.contact_id, w.firm_id, c.name person, f.name firm, w.last_on, w.how, w.owner, (c.phone is not null) has_phone, (c.linkedin is not null) has_linkedin,
   (select p.name from public.raise_firms r join public.products p on p.id=r.product_id where r.firm_id=w.firm_id and r.stage not in ('Closed','Passed') order by r.stage_since desc limit 1) raise
  from (select o.contact_id, max(o.firm_id) firm_id, max(o.happened_on) last_on,
     (array_agg(o.channel order by o.happened_on desc, o.id desc) filter (where o.channel in ('Reply','Call','Meeting')))[1] how,
     (array_agg(o.by_email order by o.happened_on desc, o.id desc) filter (where o.channel<>'Claimed'))[1] owner
    from public.outreach o where o.contact_id is not null and o.channel<>'Claimed' group by o.contact_id
    having bool_or(o.channel in ('Reply','Call','Meeting')) and max(o.happened_on)<=current_date-greatest(p_days,1)) w
  join public.contacts c on c.id=w.contact_id join public.firms f on f.id=w.firm_id
  where not c.do_not_contact and f.status not in ('Passed','Competitor')
   and not exists(select 1 from public.raise_firms r where r.firm_id=w.firm_id having count(*)>0 and bool_and(r.stage='Passed'))
   and not exists(select 1 from public.tasks k where k.firm_id=w.firm_id and (k.done_at is null or k.done_at>now()-make_interval(days=>p_days)))
   and not exists(select 1 from public.campaigns p where p.contact_id=w.contact_id and p.status='active')
  order by w.last_on desc limit 50) q),'[]') end $$;
revoke execute on function public.crm_nurture(int) from public, anon;
grant execute on function public.crm_nurture(int) to authenticated, service_role;
