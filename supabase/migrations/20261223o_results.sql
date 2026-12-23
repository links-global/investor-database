-- What leads to meetings and money. Every figure starts from firms first contacted in the period, so a group is judged on the same people
-- all the way through. Replies, calls and meetings only count from the first contact onwards.
create function public.crm_results(p_days int default null) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare since date:=case when p_days is null then '-infinity'::date else public.london(now())-p_days end; begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 return (with touch as materialized (select x.firm_id,x.happened_on,x.channel,x.at,x.id from public.outreach x where x.firm_id is not null and x.channel not in ('Reply','Claimed')),
  first as (select distinct on (firm_id) firm_id,happened_on d,channel from touch order by firm_id,happened_on,(channel in ('Call','Meeting')),at nulls last,id),
  money as (select z.f,sum(m.amount) amount from public.investments i join public.invest_money m on m.investment_id=i.id and m.kind='cleared' cross join lateral (select distinct v f from unnest(array[i.firm_id,i.introducer_id]) v where v is not null) z where i.rolled_from is null group by 1),
  base as materialized (select a.firm_id,a.channel,f.country,coalesce(nullif(f.category,''),'Not known') category,
    case when f.source ilike 'lusha%' then 'Lusha' when f.source ilike '%gmail%' then 'Already emailing them' when f.source ilike '%research%' or f.source ~* '^https?:' then 'Our own research' when f.source ilike '%fathom%' then 'Calls we had' when f.source ilike '%attio%' then 'Attio' when coalesce(f.source,'')='' then 'Not recorded' else 'Other' end src,
    exists(select 1 from public.outreach r where r.firm_id=a.firm_id and r.channel='Reply' and r.happened_on>=a.d) replied,
    exists(select 1 from touch t where t.firm_id=a.firm_id and t.channel in ('Call','Meeting') and t.happened_on>=a.d) or exists(select 1 from public.meetings g where g.firm_id=a.firm_id and g.status<>'cancelled' and g.starts_at<now() and public.london(g.starts_at)>=a.d) met,
    exists(select 1 from public.raise_firms r where r.firm_id=a.firm_id and r.stage in ('NDA','Data room','Term sheet','Closed')) or exists(select 1 from public.introducer_firms i where i.firm_id=a.firm_id and i.stage='Signed') far,
    coalesce(y.amount,0) money
   from first a join public.firms f on f.id=a.firm_id left join money y on y.f=a.firm_id where a.d>=since),
  grp as (select g.k,g.v,count(*) firms,count(*) filter (where b.replied) replied,count(*) filter (where b.met) met,count(*) filter (where b.far) far,count(*) filter (where b.money>0) invested,sum(b.money) money
   from base b cross join lateral (values('src',b.src),('type',b.category),('first',b.channel),('country',coalesce(b.country,'Not known'))) g(k,v)
   where g.k='first' or b.channel not in ('Call','Meeting') group by 1,2) -- a firm we first met on a call says nothing about what leads to calls
  select jsonb_build_object(
   'total',(select jsonb_build_object('firms',count(*),'replied',count(*) filter (where replied),'met',count(*) filter (where met),'far',count(*) filter (where far),'invested',count(*) filter (where money>0)) from base),
   'raised',(select coalesce(sum(m.amount),0) from public.investments i join public.invest_money m on m.investment_id=i.id and m.kind='cleared' where i.rolled_from is null and m.on_date>=since),
   'groups',(select coalesce(jsonb_object_agg(k,l),'{}') from (select k,jsonb_agg(to_jsonb(grp)-'k' order by firms desc,v) l from grp group by k) q),
   'messages',(select coalesce(jsonb_agg(to_jsonb(q) order by q.sent desc,q.name),'[]') from (select coalesce(t.name,'Written from scratch') name,count(*) sent,
      count(*) filter (where exists(select 1 from public.outreach r where r.contact_id=e.contact_id and r.channel='Reply' and case when r.at is not null then r.at>e.sent_at else r.happened_on>=public.london(e.sent_at) end and r.happened_on<=public.london(e.sent_at)+30)) replied,
      count(*) filter (where exists(select 1 from touch x where x.firm_id=e.firm_id and x.channel in ('Call','Meeting') and x.happened_on between public.london(e.sent_at) and public.london(e.sent_at)+60)) met
      from public.tracked_emails e left join public.email_templates t on t.id=e.template_id where e.sent_at is not null and public.london(e.sent_at)>=since group by 1) q),
   'introducers',(select coalesce(jsonb_agg(to_jsonb(q) order by q.cleared desc,q.committed desc,q.people desc,q.name),'[]') from (select f.id,f.name,i.stage,(select count(*) from public.introduced_investors p where p.firm_id=f.id) people,
      (select count(*) from public.introduced_investors p where p.firm_id=f.id and p.stage='Not going ahead') lost,(select coalesce(sum(v.committed),0) from public.investments v where v.introducer_id=f.id and v.rolled_from is null) committed,
      (select coalesce(sum(m.amount),0) from public.investments v join public.invest_money m on m.investment_id=v.id and m.kind='cleared' where v.introducer_id=f.id and v.rolled_from is null) cleared
      from public.introducer_firms i join public.firms f on f.id=i.firm_id where i.stage='Signed') q),
   'no',(select coalesce(jsonb_agg(to_jsonb(q) order by q.n desc,q.why),'[]') from (select coalesce(r.lost_reason,'No reason given') why,count(*) n,(array_agg(jsonb_build_object('id',f.id,'name',f.name) order by r.stage_since desc))[1:5] firms from public.raise_firms r join public.firms f on f.id=r.firm_id where r.stage='Passed' and public.london(r.stage_since)>=since group by 1) q))); end $$;
revoke execute on function public.crm_results(int) from public,anon; grant execute on function public.crm_results(int) to authenticated;
