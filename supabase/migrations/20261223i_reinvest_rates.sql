-- Reinvested money earns commission again for Links and for the introducer, at the rates the original investment had. Going into a
-- different deal, it takes that deal's rates. Totals still keep it apart from new money.
do $$ declare d text:=pg_get_functiondef('public.inv_check'::regproc); n text; begin
 n:=replace(d,'else new.gross_pct:=case when adm then','else
   if new.rolled_from is not null then
    select coalesce(o.gross_pct,g.pct),coalesce(o.pays,g.pays),case when new.introducer_id is null then 0 else coalesce(o.intro_pct,ip) end into g.pct,g.pays,ip
     from public.investments o where o.id=new.rolled_from and o.product_id=new.product_id and o.introducer_id is not distinct from new.introducer_id and not o.no_fee;
    if not found then select * into g from public.fee_terms where product_id=new.product_id and introducer_id is null;
     ip:=case when new.introducer_id is null then 0 else (select pct from public.fee_terms where product_id=new.product_id and introducer_id=new.introducer_id) end; end if; end if;
   new.gross_pct:=case when adm then');
 if n=d then raise exception 'inv_check has changed'; end if; execute n;
 d:=pg_get_functiondef('public.roll_over'::regproc); n:=replace(d,'p_fee boolean DEFAULT false','p_fee boolean DEFAULT true'); if n=d then raise exception 'roll_over has changed'; end if; execute n; end $$;
