-- Questions in plain English. Claude is sent the question and nothing else, and answers with a search to run (what to show and which
-- conditions to meet). The search runs here, as the person asking, so no record ever leaves the database.
create table public.ask_log(id bigint generated always as identity primary key, by_email text not null, question text not null check (length(question)<=500), plan jsonb, tokens_in int, tokens_out int, at timestamptz not null default now());
create index ask_log_at on public.ask_log(at);
alter table public.ask_log enable row level security; revoke all on public.ask_log from anon,authenticated; grant select,insert,update,delete on public.ask_log to service_role;

-- Everything that has happened with a firm or person, one line each.
create function public.ask_events() returns table(firm_id bigint, contact_id bigint, what text, d date, who text) language sql stable set search_path to '' as $$
 select o.firm_id,o.contact_id,case o.channel when 'Email' then 'email' when 'Reply' then 'reply' when 'Call' then 'call' when 'Meeting' then 'meeting' when 'LinkedIn' then 'linkedin' when 'WhatsApp' then 'whatsapp' else 'other' end,o.happened_on,lower(o.by_email) from public.outreach o where o.channel<>'Claimed'
 union all select t.firm_id,t.contact_id,'opened_email',public.london(e.at),lower(t.owner) from public.email_opens e join public.tracked_emails t on t.id=e.email_id where e.at>t.sent_at+interval '5 seconds'
 union all select l.firm_id,l.contact_id,'read_document',public.london(v.last_at),lower(l.created_by) from public.doc_views v join public.doc_links l on l.token=v.token where v.seconds>0
 union all select g.firm_id,g.contact_id,'data_room_access',public.london(g.created_at),lower(g.created_by) from public.room_guests g where not g.revoked
 union all select g.firm_id,g.contact_id,'opened_data_room',public.london(g.last_open),lower(g.created_by) from public.room_guests g where g.last_open is not null
 union all select a.firm_id,a.contact_id,case a.kind when 'nda' then 'nda' else 'introducer_agreement' end||case a.state when 'signed' then '_signed' else '_sent' end,case a.state when 'signed' then a.signed_on else coalesce(a.sent_on,public.london(a.created_at)) end,lower(a.owner) from public.agreements a where a.kind in ('nda','introducer') and a.state in ('sent','signed')
 union all select m.firm_id,m.contact_id,'meeting_booked',public.london(m.starts_at),lower(m.owner) from public.meetings m where m.status='booked' and m.starts_at>=now()
 union all select t.firm_id,t.contact_id,'reminder',t.due,lower(t.owner) from public.tasks t where t.done_at is null
 union all select i.firm_id,null,'invested',public.london(i.created_at),lower(i.owner) from public.investments i where i.firm_id is not null $$;

create function public.ask_run(p jsonb) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare me text:=lower(auth.jwt()->>'email'); shw text:=p->>'show'; people boolean:=p->>'show'='people'; c jsonb; inc bigint[]; exc bigint[]:='{}'; hit bigint[]; anch bigint[]; wh text[]; an text[]; prods bigint[]; own text; byw text; res jsonb; tot bigint; k int;
 cats text[]:=array(select jsonb_array_elements_text(coalesce(nullif(p->'categories','null'),'[]'))); ctry text[]:=array(select lower(jsonb_array_elements_text(coalesce(nullif(p->'countries','null'),'[]'))));
 rs text[]:=array(select jsonb_array_elements_text(coalesce(nullif(p->'raise_stages','null'),'[]'))); its text[]:=array(select jsonb_array_elements_text(coalesce(nullif(p->'introducer_stages','null'),'[]'))); ivs text[]:=array(select jsonb_array_elements_text(coalesce(nullif(p->'investor_stages','null'),'[]')));
 nm text:=nullif(btrim(p->>'name'),''); cty text:=nullif(btrim(p->>'city'),''); rn text:=nullif(btrim(p->>'raise'),''); onr boolean:=(p->>'on_raise')::boolean; days int:=(p->>'stage_for_days')::int; appr boolean:=(p->>'approved')::boolean; srt text:=coalesce(p->>'sort','newest'); begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 if shw is null or shw not in ('firms','people','introduced') then raise exception 'That question couldn''t be turned into a search'; end if;
 if rn is not null then prods:=array(select id from public.products where name ilike public.likep(rn)); if prods='{}' then raise exception 'There is no raise called "%"',left(rn,60); end if; end if;
 own:=public.ask_who(p->>'owner',me);
 for c in select * from jsonb_array_elements(coalesce(nullif(p->'conditions','null'),'[]')) loop
  wh:=public.ask_whats(c->>'what'); an:=case when c->>'after' is not null then public.ask_whats(c->>'after') end; byw:=public.ask_who(c->>'by',me); k:=greatest(coalesce((c->>'min_times')::int,1),1); anch:=null;
  with ev as materialized (select case when people then e.contact_id else e.firm_id end id,e.what,e.d,e.who from public.ask_events() e),
   a as (select ev.id,case when c->>'after_which'='last' then max(ev.d) else min(ev.d) end d from ev where an is not null and ev.what=any(an) and ev.id is not null group by ev.id),
   h as (select ev.id from ev left join a on a.id=ev.id where ev.id is not null and ev.what=any(wh) and (c->>'from' is null or ev.d>=(c->>'from')::date) and (c->>'to' is null or ev.d<=(c->>'to')::date) and (byw is null or ev.who=byw)
     -- Dates have no times, so something they did on the same day counts as coming after what we did.
     and (an is null or ev.d>a.d or (ev.d=a.d and ev.what in ('reply','opened_email','read_document','opened_data_room','nda_signed') and not ev.what=any(an))) group by ev.id having count(*)>=k)
  select array(select id from h),case when an is not null then array(select id from a) end into hit,anch;
  if (c->>'happened')::boolean then inc:=case when inc is null then hit else array(select unnest(inc) intersect select unnest(hit)) end;
  else exc:=exc||hit; if anch is not null then inc:=case when inc is null then anch else array(select unnest(inc) intersect select unnest(anch)) end; end if; end if;
 end loop;
 if shw='introduced' then
  with q as (select i.id,i.name,i.firm_id,f.name firm,i.stage,i.status,i.amount,i.owner,i.stage_since,(select name from public.products where id=i.product_id) raise from public.introduced_investors i join public.firms f on f.id=i.firm_id
   where (nm is null or i.name ilike public.likep(nm) or f.name ilike public.likep(nm)) and (ivs='{}' or i.stage=any(ivs)) and (prods is null or i.product_id=any(prods)) and (own is null or lower(i.owner)=own) and (days is null or i.stage_since<=now()-make_interval(days=>days))
    and (appr is null or appr=(i.status<>'Not confirmed')) and (ctry='{}' or lower(f.country)=any(ctry)) and (inc is null or i.firm_id=any(inc)) and i.firm_id<>all(exc))
  select (select count(*) from q),(select jsonb_agg(to_jsonb(z)) from (select * from q order by case when srt='name' then name end,case when srt='largest' then amount end desc nulls last,case when srt='oldest' then stage_since end,stage_since desc,id limit 200) z) into tot,res;
  return jsonb_build_object('show',shw,'total',tot,'rows',coalesce(res,'[]')); end if;
 with last as materialized (select distinct on (x.id) x.* from (select case when people then e.contact_id else e.firm_id end id,e.what,e.d,e.who from public.ask_events() e where e.what in ('email','reply','call','meeting','linkedin','whatsapp') and e.d<=public.london(now())) x where x.id is not null order by x.id,x.d desc,(x.what='reply') desc),
 q as (select f.id firm_id,f.name firm,f.firm_type,f.country,f.kind,ct.id contact_id,ct.name person,ct.title,(ct.email is not null and not ct.do_not_contact) can_email,(coalesce(ct.do_not_contact,false) or f.do_not_contact) dnc,l.what last_what,l.d last_on,l.who last_by,
   (select max(r.amount) from public.raise_firms r where r.firm_id=f.id and (prods is null or r.product_id=any(prods))) amount
  from public.firms f left join public.contacts ct on people and ct.firm_id=f.id left join last l on l.id=case when people then ct.id else f.id end
  where (not people or ct.id is not null) and (inc is null or case when people then ct.id else f.id end=any(inc)) and case when people then ct.id else f.id end<>all(exc)
   and (p->>'kind' is null or f.kind=p->>'kind') and (cats='{}' or f.category=any(cats)) and (ctry='{}' or lower(f.country)=any(ctry)) and (cty is null or f.city ilike public.likep(cty))
   and (nm is null or f.name ilike public.likep(nm) or (people and ct.name ilike public.likep(nm)))
   and ((onr is null and prods is null and rs='{}' and days is null) or (its<>'{}' and onr is null and prods is null and rs='{}') or coalesce(onr,true)=exists(select 1 from public.raise_firms r where r.firm_id=f.id and (prods is null or r.product_id=any(prods)) and (rs='{}' or r.stage=any(rs)) and (days is null or r.stage_since<=now()-make_interval(days=>days))))
   and (its='{}' or exists(select 1 from public.introducer_firms n where n.firm_id=f.id and n.stage=any(its) and (days is null or n.stage_since<=now()-make_interval(days=>days))))
   and (own is null or exists(select 1 from public.raise_firms r where r.firm_id=f.id and lower(r.owner)=own and (prods is null or r.product_id=any(prods))) or exists(select 1 from public.introducer_firms n where n.firm_id=f.id and lower(n.owner)=own))
   and (appr is null or appr=exists(select 1 from public.investor_evidence v where v.firm_id=f.id and v.expires_on>=public.london(now()) and (v.status='Professional' or not people or v.contact_id=ct.id))))
 select (select count(*) from q),(select jsonb_agg(to_jsonb(z)||jsonb_build_object('stages',(select jsonb_agg(jsonb_build_object('raise',x.name,'stage',r.stage,'owner',r.owner) order by x.name) from public.raise_firms r join public.products x on x.id=r.product_id where r.firm_id=z.firm_id),'intro',(select n.stage from public.introducer_firms n where n.firm_id=z.firm_id limit 1)))
  from (select * from q order by case when srt='name' then coalesce(person,firm) end,case when srt='largest' then amount end desc nulls last,case when srt='oldest' then last_on end nulls last,last_on desc nulls last,firm,contact_id limit 200) z) into tot,res;
 return jsonb_build_object('show',shw,'total',tot,'rows',coalesce(res,'[]')); end $$;

-- What a word in the search means. "contact" is any touch, "conversation" is when they spoke or wrote to us.
create function public.ask_whats(p text) returns text[] language plpgsql immutable set search_path to '' as $$ begin
 if p='contact' then return array['email','reply','call','meeting','linkedin','whatsapp']; elsif p='conversation' then return array['reply','call','meeting'];
 elsif p in ('email','reply','call','meeting','linkedin','whatsapp','opened_email','read_document','data_room_access','opened_data_room','nda_sent','nda_signed','introducer_agreement_sent','introducer_agreement_signed','meeting_booked','reminder','invested') then return array[p]; end if;
 raise exception 'That question couldn''t be turned into a search'; end $$;
-- "me", or a colleague by name.
create function public.ask_who(p text, me text) returns text language plpgsql stable security definer set search_path to '' as $$ declare l text[]; begin
 if nullif(btrim(p),'') is null then return null; elsif lower(btrim(p))='me' then return me; end if;
 l:=array(select lower(email) from public.team_members where split_part(lower(email),'@',1) like replace(replace(lower(split_part(btrim(p),' ',1)),'%',''),'_','')||'%');
 if cardinality(l)<>1 then raise exception 'I don''t know which colleague "%" is',left(p,60); end if; return l[1]; end $$;
revoke execute on function public.ask_events(),public.ask_run(jsonb),public.ask_whats(text),public.ask_who(text,text) from public,anon,authenticated;
grant execute on function public.ask_run(jsonb) to authenticated;
