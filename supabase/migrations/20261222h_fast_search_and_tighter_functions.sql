-- The two big searches checked the access rule once for every row, which took over five seconds on People (the limit is eight).
-- They now check it once, inside the function, and return nothing to anyone who isn't on the team. Same pattern as db_stats.
do $$ declare f text; d text; n text; a text:='where (nullif(btrim(p->>''q''),'''') is null or concat_ws'; begin
 foreach f in array array['public.search_people(jsonb,integer,integer)','public.search_firms(jsonb,integer,integer)'] loop
  d:=pg_get_functiondef(f::regprocedure);
  if (length(d)-length(replace(d,a,'')))/length(a)<>1 then raise exception '% not patched',f; end if;
  n:=replace(d,a,'where (select public.is_team()) and '||substr(a,7));
  execute n; execute format('alter function %s security definer',f);
  execute format('revoke execute on function %s from public, anon',f);
 end loop; end $$;
-- Used only by the research jobs, which don't sign in to the app. Neither checked who was asking.
revoke execute on function public.add_offering(bigint,text,text,text), public.research_coverage() from public, anon, authenticated;
