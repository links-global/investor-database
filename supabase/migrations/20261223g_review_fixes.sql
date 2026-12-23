-- 1. "Answer these first" always shows a new question. Only something done about that reply takes it off the list: an answer to that
-- person, a reminder set for them after it came in, or a meeting booked with them since. An older reminder at the firm no longer hides it.
create or replace function public.crm_missed() returns jsonb language sql stable security definer set search_path to '' as $$
 select case when not public.is_team() then null else coalesce((select jsonb_agg(to_jsonb(q) order by q.at desc) from (
  select z.kind, z.at, z.owner, z.firm_id, f.name firm, z.contact_id, c.name person, z.what from (
   -- since: the moment it came in, or the end of that day when only the date is known.
   select 'reply' kind, r.at, coalesce(r.exact,r.happened_on+interval '1 day') since, r.owner, r.firm_id, r.contact_id, null::text what from (select distinct on (x.contact_id) x.contact_id, x.firm_id, x.by_email owner, x.at exact, coalesce(x.at,x.happened_on::timestamptz) at, x.happened_on from public.outreach x where x.channel='Reply' and x.happened_on>current_date-45 order by x.contact_id, x.happened_on desc, x.id desc) r
    where r.at<now()-interval '1 day' and not exists(select 1 from public.outreach a where a.contact_id=r.contact_id and a.channel not in ('Reply','Claimed') and case when a.at is not null and r.exact is not null then a.at>r.exact else a.happened_on>=r.happened_on end)
   union all
   select 'view', v.at, v.at, v.owner, v.firm_id, v.contact_id, v.what from (select distinct on (l.contact_id, l.doc_id) l.contact_id, l.firm_id, l.created_by owner, w.last_at at, d.title what from public.doc_views w join public.doc_links l on l.token=w.token join public.crm_docs d on d.id=l.doc_id where w.seconds>=30 and l.contact_id is not null and w.last_at>now()-interval '45 days' order by l.contact_id, l.doc_id, w.last_at desc) v
    where v.at<now()-interval '1 day' and not exists(select 1 from public.outreach a where a.contact_id=v.contact_id and a.channel<>'Claimed' and coalesce(a.at,a.happened_on::timestamptz)>v.at)
  ) z join public.firms f on f.id=z.firm_id left join public.contacts c on c.id=z.contact_id
  where f.status not in ('Passed','Competitor') and not exists(select 1 from public.tasks k where k.contact_id=z.contact_id and k.created_at>z.since)
   and not exists(select 1 from public.meetings m where m.contact_id=z.contact_id and m.status='booked' and m.created_at>z.since)
  order by z.at desc limit 100) q),'[]') end $$;

-- 2. Marking someone do-not-contact stops their campaign, as it already does their follow-ups. Its steps stay as they were, for the record.
create or replace function public.seq_on_contact() returns trigger language plpgsql security definer set search_path to '' as $$ begin
 perform public.seq_stop(null,new.id,now(),'Marked do not contact');
 update public.campaigns set status='stopped',updated_at=now() where contact_id=new.id and status='active'; return null; end $$;
-- A page left open could still save the old campaign as running, so it is held at stopped.
create function public.hold_campaign() returns trigger language plpgsql security definer set search_path to '' as $$ begin
 if exists(select 1 from public.contacts c where c.id=new.contact_id and c.do_not_contact) then new.status:='stopped'; end if; return new; end $$;
create trigger no_dnc_campaign_restart before update on public.campaigns for each row when (new.status='active' and new.contact_id is not null) execute function public.hold_campaign();
revoke execute on function public.hold_campaign() from public,anon,authenticated;
