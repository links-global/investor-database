-- Match a deal took over 17 seconds on 54,000 firms, and signed-in users are cut off at eight. It worked out the same text and
-- pattern matches several times for every firm and deal. Now each is worked out once, and the access rule is checked once.
-- Scores are unchanged; deals that tie are now always listed in the same order.
do $$ declare d text:=pg_get_functiondef('public.match_profile'::regproc); r text[]; p text[][]:=array[
 [E'  f as (\n    select f.*,', E'  f as materialized (\n    select f.*,'],
 [E'  s as (\n    select f.*,', E'  s as materialized (\n    select f.*,'],
 ['from public.firms f left join evf on evf.firm_id = f.id'||E'\n    where f.status', 'from public.firms f left join evf on evf.firm_id = f.id'||E'\n    where (select public.is_team()) and f.status'],
 [E'exists (select 1 from syn, unnest(syn.words) w where syn.label = i and f.iblob ~ (''\\m'' || w || ''\\M''))', E'f.iblob ~ (select ''\\m('' || array_to_string(syn.words,''|'') || '')\\M'' from syn where syn.label = i)'],
 [E'  terms as (', E'  terms as materialized ('],
 [E'  evs as (', E'  evs as materialized ('],
 ['order by t_hits desc, year desc nulls last)', 'order by t_hits desc, year desc nulls last, id)']];
begin
 foreach r slice 1 in array p loop
  if (length(d)-length(replace(d,r[1],'')))/length(r[1])<>1 then raise exception 'not found: %',r[1]; end if;
  d:=replace(d,r[1],r[2]);
 end loop;
 execute d;
end $$;
alter function public.match_profile(text[],text[],text[],text[],numeric,text[],text[],integer) security definer;
revoke execute on function public.match_profile(text[],text[],text[],text[],numeric,text[],text[],integer) from public, anon;

-- 47,000 firms share about 670 distinct descriptions, so each description is scored once and joined back to its firms.
do $$ declare d text:=pg_get_functiondef('public.match_profile'::regproc); r text[]; p text[][]:=array[
 [E'  s as materialized (\n    select f.*,\n      array(select a from unnest(p_assets) a where lower(a) = any(select lower(x) from unnest(f.asset_classes) x) or f.blob like ''%'' || lower(a) || ''%'') hit_assets,\n      array(select i from unnest(p_instruments) i where lower(i) = any(select lower(x) from unnest(f.instruments) x)\n        or f.iblob ~ (select ''\\m('' || array_to_string(syn.words,''|'') || '')\\M'' from syn where syn.label = i)) hit_instr,',
  E'  hb as materialized (\n    select f.blob, f.arr,\n      array(select a from unnest(p_assets) a where lower(a) = any(select lower(x) from unnest(f.arr) x) or f.blob like ''%'' || lower(a) || ''%'') hit_assets,\n      array(select k from unnest(p_keywords) k where length(k) > 3 and f.blob like ''%'' || lower(k) || ''%'') hit_kw\n    from (select distinct blob, coalesce(asset_classes,''{}'') arr from f) f\n  ),\n  hi as materialized (\n    select f.iblob, f.arr,\n      array(select i from unnest(p_instruments) i where lower(i) = any(select lower(x) from unnest(f.arr) x)\n        or f.iblob ~ (select ''\\m('' || array_to_string(syn.words,''|'') || '')\\M'' from syn where syn.label = i)) hit_instr\n    from (select distinct iblob, coalesce(instruments,''{}'') arr from f) f\n  ),\n  s as materialized (\n    select f.*, hb.hit_assets, hi.hit_instr, hb.hit_kw,'],
 [E'      array(select k from unnest(p_keywords) k where length(k) > 3 and f.blob like ''%'' || lower(k) || ''%'') hit_kw,\n      (p_ticket_m', E'      (p_ticket_m'],
 [E' hit_type\n    from f\n', E' hit_type\n    from f join hb on hb.blob = f.blob and hb.arr = coalesce(f.asset_classes,''{}'') join hi on hi.iblob = f.iblob and hi.arr = coalesce(f.instruments,''{}'')\n']];
begin
 foreach r slice 1 in array p loop
  if (length(d)-length(replace(d,r[1],'')))/length(r[1])<>1 then raise exception 'not found: %',r[1]; end if;
  d:=replace(d,r[1],r[2]);
 end loop;
 execute d;
end $$;
