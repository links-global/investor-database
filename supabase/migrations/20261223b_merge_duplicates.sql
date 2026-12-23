-- Finding and merging duplicate firms and people. A merge moves everything onto the record you keep and saves what it
-- replaced, so it can be undone. Only an admin can merge, because it removes a record.
create table public.merges(
 id bigint generated always as identity primary key, kind text not null check (kind in ('firm','person')),
 kept_id bigint not null, gone_id bigint not null, kept_name text, gone_name text,
 before jsonb not null, after jsonb not null, gone jsonb not null, moved jsonb not null, dropped jsonb not null,
 by_email text not null, at timestamptz not null default now(), undone_at timestamptz);
create table public.not_duplicates(kind text not null, a bigint not null, b bigint not null, by_email text, at timestamptz not null default now(), primary key(kind,a,b), check (a<b));
alter table public.merges enable row level security; alter table public.not_duplicates enable row level security;
revoke all on public.merges, public.not_duplicates from anon, authenticated, public;

-- Every ordinary column of a table, for writing a saved row back.
create function public.merge_cols(t text) returns text[] language sql stable set search_path to '' as $$
 select array_agg(attname::text order by attnum) from pg_catalog.pg_attribute where attrelid=('public.'||t)::regclass and attnum>0 and not attisdropped and attgenerated='' $$;
create function public.merge_put(t text, r jsonb) returns void language plpgsql set search_path to '' as $$
declare c text; begin
 select string_agg(quote_ident(x),',') into c from unnest(public.merge_cols(t)) x;
 execute format('insert into public.%I (%s) overriding system value select %s from jsonb_populate_record(null::public.%I,$1)',t,c,c,t) using r; end $$;
create function public.merge_set(t text, p_id bigint, r jsonb) returns void language plpgsql set search_path to '' as $$
declare c text; begin
 select string_agg(format('%I=r.%I',x,x),',') into c from unnest(public.merge_cols(t)) x where x<>'id' and r ? x;
 if c is null then return; end if;
 execute format('update public.%I k set %s from jsonb_populate_record(null::public.%I,$2) r where k.id=$1',t,c,t) using p_id,r; end $$;

create function public.merge_records(p_kind text, p_keep bigint, p_gone bigint) returns bigint language plpgsql security definer set search_path to '' as $$
declare t text:=case p_kind when 'firm' then 'firms' when 'person' then 'contacts' end; k jsonb; g jsonb; n jsonb; f record; r record; key text; v jsonb;
 moved jsonb:='[]'; dropped jsonb:='[]'; extra text:=''; mid bigint;
begin
 if auth.jwt()->>'role'='authenticated' and not public.is_admin() then raise exception 'Only an admin can merge records'; end if;
 if t is null or p_keep=p_gone then raise exception 'Choose two different records'; end if;
 perform pg_catalog.pg_advisory_xact_lock(727401);
 execute format('select to_jsonb(x) from public.%I x where id=$1 for update',t) into k using p_keep;
 execute format('select to_jsonb(x) from public.%I x where id=$1 for update',t) into g using p_gone;
 if k is null or g is null then raise exception 'One of these records has already gone. Refresh the page.'; end if;
 if p_kind='person' and k->>'firm_id'<>g->>'firm_id' then raise exception 'These people are at different firms, so merging them would lose one of their roles'; end if;
 -- Move everything that points at the record being removed, whichever table it is in.
 for f in select c.conrelid::regclass::text tab, a.attname col, pa.attname pk from pg_catalog.pg_constraint c
   join pg_catalog.pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
   join pg_catalog.pg_constraint p on p.conrelid=c.conrelid and p.contype='p' join pg_catalog.pg_attribute pa on pa.attrelid=p.conrelid and pa.attnum=p.conkey[1]
   where c.contype='f' and c.confrelid=('public.'||t)::regclass order by 1,2 loop
  for r in execute format('select to_jsonb(x) j from %s x where %I=$1',f.tab,f.col) using p_gone loop
   begin
    execute format('update %s set %I=$1 where %I::text=$2',f.tab,f.col,f.pk) using p_keep,r.j->>f.pk;
    moved:=moved||jsonb_build_object('t',f.tab,'c',f.col,'k',f.pk,'v',r.j->>f.pk);
   exception when unique_violation then
    if f.tab in ('public.raise_firms','public.introducer_firms') then raise exception 'Both firms are on the same pipeline. Take one off first, so no notes or investors are lost.'; end if;
    execute format('delete from %s where %I::text=$1',f.tab,f.pk) using r.j->>f.pk;
    dropped:=dropped||jsonb_build_object('t',f.tab,'r',r.j);
   end;
  end loop;
 end loop;
 -- Fill the gaps in the kept record. Where both have something different, the kept one wins and the other goes in the notes.
 n:=k;
 for key,v in select * from jsonb_each(g) loop
  if key in ('id','firm_id','name','created_at','updated_at','status','do_not_contact','notes','research_claimed_at') then continue; end if;
  if coalesce(k->key,'null') in ('null','""','[]') then n:=jsonb_set(n,array[key],v);
  elsif key in ('email','phone','domain') and v not in ('null','""') and lower(v#>>'{}')<>lower(k->>key) then extra:=extra||format(E'\nAlso has %s: %s',case key when 'domain' then 'website' else key end,v#>>'{}'); end if;
 end loop;
 if k->>'status' in ('Not contacted','new') and g->>'status' not in ('Not contacted','new') then n:=jsonb_set(n,'{status}',g->'status'); end if;
 if (g->>'do_not_contact')::boolean then n:=jsonb_set(n,'{do_not_contact}','true'); end if;
 if btrim(coalesce(g->>'notes',''))<>'' and position(g->>'notes' in coalesce(k->>'notes',''))=0 then extra:=E'\n'||(g->>'notes')||extra; end if;
 if extra<>'' then n:=jsonb_set(n,'{notes}',to_jsonb(btrim(coalesce(k->>'notes','')||extra,E'\n'))); end if;
 execute format('delete from public.%I where id=$1',t) using p_gone;
 select coalesce(jsonb_object_agg(e.key,e.value),'{}') into n from jsonb_each(n) e where e.value is distinct from k->e.key;
 perform public.merge_set(t,p_keep,n);
 insert into public.merges(kind,kept_id,gone_id,kept_name,gone_name,before,after,gone,moved,dropped,by_email)
 values(p_kind,p_keep,p_gone,k->>'name',g->>'name',(select coalesce(jsonb_object_agg(x,k->x),'{}') from jsonb_object_keys(n) x),n,g,moved,dropped,coalesce(lower(auth.jwt()->>'email'),'Claude')) returning id into mid;
 return mid;
end $$;

create function public.undo_merge(p_id bigint) returns void language plpgsql security definer set search_path to '' as $$
declare m public.merges; t text; cur jsonb; back jsonb; x jsonb;
begin
 if auth.jwt()->>'role'='authenticated' and not public.is_admin() then raise exception 'Only an admin can undo a merge'; end if;
 perform pg_catalog.pg_advisory_xact_lock(727401);
 select * into m from public.merges where id=p_id and undone_at is null; if m.id is null then raise exception 'That merge has already been undone'; end if;
 if exists(select 1 from public.merges z where z.kind=m.kind and z.id>m.id and z.undone_at is null and (z.kept_id in (m.kept_id,m.gone_id) or z.gone_id in (m.kept_id,m.gone_id))) then raise exception 'Undo the newer merge of this record first'; end if;
 t:=case m.kind when 'firm' then 'firms' else 'contacts' end;
 execute format('select to_jsonb(x) from public.%I x where id=$1 for update',t) into cur using m.kept_id;
 if cur is null then raise exception 'The record you kept has since been deleted, so this can''t be undone here'; end if;
 -- Only put back what nobody has changed since.
 select coalesce(jsonb_object_agg(e.key,m.before->e.key),'{}') into back from jsonb_each(m.after) e where cur->e.key=e.value;
 perform public.merge_set(t,m.kept_id,back);
 perform public.merge_put(t,m.gone);
 for x in select * from jsonb_array_elements(m.moved) loop
  execute format('update %s set %I=$1 where %I::text=$2 and %I=$3',x->>'t',x->>'c',x->>'k',x->>'c') using m.gone_id,x->>'v',m.kept_id; end loop;
 for x in select * from jsonb_array_elements(m.dropped) loop perform public.merge_put(replace(x->>'t','public.',''),x->'r'); end loop;
 update public.merges set undone_at=now() where id=p_id;
exception when foreign_key_violation then raise exception 'The firm this person was at has since been merged. Undo that merge first.';
end $$;

-- Pairs worth looking at. "sure" pairs are the same record entered twice; the rest need a person to decide.
create function public.find_duplicates() returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare out jsonb; begin
 if auth.jwt()->>'role'='authenticated' and not public.is_team() then return null; end if;
 with f as materialized (select id,name,domain,city,country,status,nullif(regexp_replace(regexp_replace(lower(name),'\m(the|ltd|limited|llp|llc|inc|plc|gmbh|pte|pty)\M','','g'),'[^[:alnum:]]','','g'),'') n from public.firms),
 fp as (select a.id x,b.id y,(a.domain is null)<>(b.domain is null) and lower(a.city)=lower(b.city) and lower(a.name)=lower(b.name) sure from f a join f b on a.n=b.n and a.country=b.country and a.id<b.id),
 c as materialized (select id,firm_id,name,lower(regexp_replace(name,'[^[:alnum:]]','','g')) n,nullif(lower(rtrim(linkedin,'/')),'') li from public.contacts),
 cp as (select a.id x,b.id y from c a join c b on a.firm_id=b.firm_id and a.n=b.n and a.n<>'' and a.id<b.id union select a.id,b.id from c a join c b on a.li=b.li and a.firm_id=b.firm_id and a.id<b.id),
 al as (select 'firm' kind,x,y,sure from fp union all select 'person',x,y,true from cp),
 s as (select al.* from al where not exists(select 1 from public.not_duplicates d where d.kind=al.kind and d.a=al.x and d.b=al.y)),
 side as (select 'firm' kind,f.id,jsonb_build_object('id',f.id,'name',f.name,'info',concat_ws(' · ',coalesce(f.domain,'no website'),f.city,f.country),'status',f.status,'firm_id',f.id) j,(select count(*) from public.outreach o where o.firm_id=f.id) h,(select count(*) from public.contacts o where o.firm_id=f.id) p,f.domain is not null good from f where f.id in (select x from s where kind='firm' union select y from s where kind='firm')
  union all select 'person',k.id,jsonb_build_object('id',k.id,'name',k.name,'info',concat_ws(' · ',k.title,g.name,k.email),'status',k.status,'firm_id',k.firm_id),(select count(*) from public.outreach o where o.contact_id=k.id),0,k.name ~ '\s' from public.contacts k join public.firms g on g.id=k.firm_id where k.id in (select x from s where kind='person' union select y from s where kind='person'))
 select jsonb_build_object('pairs',coalesce((select jsonb_agg(jsonb_build_object('kind',s.kind,'sure',s.sure,
    'keep',case when (b.good,b.h,b.p,-b.id)>(a.good,a.h,a.p,-a.id) then b.j||jsonb_build_object('history',b.h,'people',b.p) else a.j||jsonb_build_object('history',a.h,'people',a.p) end,
    'gone',case when (b.good,b.h,b.p,-b.id)>(a.good,a.h,a.p,-a.id) then a.j||jsonb_build_object('history',a.h,'people',a.p) else b.j||jsonb_build_object('history',b.h,'people',b.p) end) order by s.sure desc,s.kind,(a.good<>b.good) desc,a.h+b.h desc,s.x)
   from s join side a on a.kind=s.kind and a.id=s.x join side b on b.kind=s.kind and b.id=s.y),'[]'),
  'merged',coalesce((select jsonb_agg(z) from (select id,kind,kept_id,kept_name,gone_name,by_email,at from public.merges where undone_at is null order by id desc limit 50) z),'[]')) into out;
 return out;
end $$;
create function public.keep_both(p_kind text, p_a bigint, p_b bigint) returns void language plpgsql security definer set search_path to '' as $$
begin
 if not public.is_team() or p_kind not in ('firm','person') or p_a=p_b then raise exception 'You don''t have access to do that'; end if;
 insert into public.not_duplicates(kind,a,b,by_email) values(p_kind,least(p_a,p_b),greatest(p_a,p_b),lower(auth.jwt()->>'email')) on conflict do nothing;
end $$;
revoke execute on function public.merge_cols(text),public.merge_put(text,jsonb),public.merge_set(text,bigint,jsonb) from public,anon,authenticated;
revoke execute on function public.merge_records(text,bigint,bigint),public.undo_merge(bigint),public.find_duplicates(),public.keep_both(text,bigint,bigint) from public,anon;
grant execute on function public.merge_records(text,bigint,bigint),public.undo_merge(bigint),public.find_duplicates(),public.keep_both(text,bigint,bigint) to authenticated;
