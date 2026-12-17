-- People search also returns phone numbers (for the Get phone button).
create or replace function public.search_people(p jsonb default '{}', p_limit int default 50, p_offset int default 0) returns jsonb language sql stable set search_path to '' as $$
with pf as materialized (select distinct firm_id from public.deals), w as materialized (select distinct contact_id from public.connections), m as materialized (
 select c.id, c.name, (pf.firm_id is not null) proven, (w.contact_id is not null) warm, array_position(array['founder','partner','c-suite','vice president','director'],c.seniority) r
 from public.contacts c left join public.firms f on f.id=c.firm_id left join pf on pf.firm_id=c.firm_id left join w on w.contact_id=c.id
 where (nullif(btrim(p->>'q'),'') is null or concat_ws(' ',c.name,c.title,c.email,c.phone,f.name) ilike (select public.likep(p->>'q')))
 and (nullif(btrim(p->>'title'),'') is null or c.title ilike any((select array(select public.likep(t) from unnest(string_to_array(p->>'title',',')) t where btrim(t)<>''))::text[]))
 and (nullif(btrim(p->>'firm'),'') is null or f.name ilike (select public.likep(p->>'firm')) or f.domain ilike (select public.likep(p->>'firm')))
 and ((select public.jarr(p,'seniority')) is null or c.seniority=any((select public.jarr(p,'seniority'))::text[]))
 and ((select public.jarr(p,'countries')) is null or coalesce(c.country,f.country)=any((select public.jarr(p,'countries'))::text[]))
 and (nullif(btrim(p->>'city'),'') is null or coalesce(c.city,f.city) ilike (select public.likep(p->>'city')))
 and ((select public.jarr(p,'types')) is null or f.firm_type=any((select public.jarr(p,'types'))::text[]))
 and ((select public.jarr(p,'statuses')) is null or c.status=any((select public.jarr(p,'statuses'))::text[]))
 and (nullif(p->>'staff_min','') is null or f.employees>=(p->>'staff_min')::int)
 and (nullif(p->>'staff_max','') is null or f.employees<=(p->>'staff_max')::int)
 and (coalesce(p->>'proven','')<>'1' or pf.firm_id is not null)
 and (coalesce(p->>'warm','')<>'1' or w.contact_id is not null)
 and (not (p ?| array['instruments','assets','deal_min','deal_max','deal_since']) or f.id in (select public.firms_by_deal(p)))
 and (coalesce(p->>'has_email','')<>'1' or c.email is not null)
 and (nullif(p->>'list','') is null or c.id in (select l.contact_id from public.list_items l where l.list_id=(p->>'list')::bigint))
), pg as (select *, row_number() over (order by warm desc, proven desc, r nulls last, name, id) rn from m order by rn limit least(p_limit,1000) offset p_offset)
select jsonb_build_object('total',(select count(*) from m),'rows',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'title',c.title,'seniority',c.seniority,'email',c.email,'email_confidence',c.email_confidence,'email_available',c.email_available,'phone',c.phone,'phone_type',c.phone_type,'linkedin',c.linkedin,'status',c.status,'country',coalesce(c.country,f.country),'city',coalesce(c.city,f.city),'firm_id',c.firm_id,'firm',f.name,'firm_domain',f.domain,'firm_type',f.firm_type,'proven',pg.proven,'warm',pg.warm) order by pg.rn) from pg join public.contacts c on c.id=pg.id left join public.firms f on f.id=c.firm_id),'[]')) $$;
