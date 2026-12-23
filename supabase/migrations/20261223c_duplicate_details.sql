-- The Duplicates page shows both records side by side, so send everything a person needs to tell two firms apart.
create or replace function public.find_duplicates() returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare out jsonb; begin
 if auth.jwt()->>'role'='authenticated' and not public.is_team() then return null; end if;
 with f as materialized (select id,name,domain,city,country,status,nullif(regexp_replace(regexp_replace(lower(name),'\m(the|ltd|limited|llp|llc|inc|plc|gmbh|pte|pty)\M','','g'),'[^[:alnum:]]','','g'),'') n from public.firms),
 fp as (select a.id x,b.id y,(a.domain is null)<>(b.domain is null) and lower(a.city)=lower(b.city) and lower(a.name)=lower(b.name) sure from f a join f b on a.n=b.n and a.country=b.country and a.id<b.id),
 c as materialized (select id,firm_id,name,lower(regexp_replace(name,'[^[:alnum:]]','','g')) n,nullif(lower(rtrim(linkedin,'/')),'') li from public.contacts),
 cp as (select a.id x,b.id y from c a join c b on a.firm_id=b.firm_id and a.n=b.n and a.n<>'' and a.id<b.id union select a.id,b.id from c a join c b on a.li=b.li and a.firm_id=b.firm_id and a.id<b.id),
 al as (select 'firm' kind,x,y,sure from fp union all select 'person',x,y,true from cp),
 s as (select al.* from al where not exists(select 1 from public.not_duplicates d where d.kind=al.kind and d.a=al.x and d.b=al.y)),
 side as (select 'firm' kind,f.id,jsonb_build_object('id',f.id,'name',f.name,'info',concat_ws(' · ',coalesce(f.domain,'no website'),f.city,f.country),'status',f.status,'firm_id',f.id,
    'listed',f.kind,'type',f.firm_type,'web',f.domain,'linkedin',f.linkedin,'city',f.city,'country',f.country,'staff',f.employees,'source',f.source,'about',left(coalesce(f.why_fit,f.notes),160),
    'names',(select jsonb_agg(concat_ws(', ',p.name,p.title)) from (select o.name,o.title from public.contacts o where o.firm_id=f.id order by o.id limit 4) p),
    'deals',(select count(*) from public.deals o where o.firm_id=f.id),'last_on',(select max(o.happened_on) from public.outreach o where o.firm_id=f.id)) j,
   (select count(*) from public.outreach o where o.firm_id=f.id) h,(select count(*) from public.contacts o where o.firm_id=f.id) p,f.domain is not null good from public.firms f where f.id in (select x from s where kind='firm' union select y from s where kind='firm')
  union all select 'person',k.id,jsonb_build_object('id',k.id,'name',k.name,'info',concat_ws(' · ',k.title,g.name,k.email),'status',k.status,'firm_id',k.firm_id,
    'title',k.title,'firm',g.name,'email',k.email,'phone',k.phone,'linkedin',k.linkedin,'city',k.city,'country',k.country,'source',k.source,'last_on',(select max(o.happened_on) from public.outreach o where o.contact_id=k.id)),
   (select count(*) from public.outreach o where o.contact_id=k.id),0,k.name ~ '\s' from public.contacts k join public.firms g on g.id=k.firm_id where k.id in (select x from s where kind='person' union select y from s where kind='person'))
 select jsonb_build_object('pairs',coalesce((select jsonb_agg(jsonb_build_object('kind',s.kind,'sure',s.sure,
    'keep',case when (b.good,b.h,b.p,-b.id)>(a.good,a.h,a.p,-a.id) then b.j||jsonb_build_object('history',b.h,'people',b.p) else a.j||jsonb_build_object('history',a.h,'people',a.p) end,
    'gone',case when (b.good,b.h,b.p,-b.id)>(a.good,a.h,a.p,-a.id) then a.j||jsonb_build_object('history',a.h,'people',a.p) else b.j||jsonb_build_object('history',b.h,'people',b.p) end) order by s.sure desc,s.kind,(a.good<>b.good) desc,a.h+b.h desc,s.x)
   from s join side a on a.kind=s.kind and a.id=s.x join side b on b.kind=s.kind and b.id=s.y),'[]'),
  'merged',coalesce((select jsonb_agg(z) from (select id,kind,kept_id,kept_name,gone_name,by_email,at from public.merges where undone_at is null order by id desc limit 50) z),'[]')) into out;
 return out;
end $$;
