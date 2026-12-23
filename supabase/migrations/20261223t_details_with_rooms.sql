-- The investor statements switch on with nothing to fill in. The law wants our company details above the promotion itself, not on the form,
-- so they are asked for when a data room is first shared with somebody who signs as high net worth or sophisticated.
do $$ declare d text; n text; begin
 d:=pg_get_functiondef('public.sign_words_check()'::regprocedure);
 n:=replace(d,'if (new.is_on or new.pro_on) and btrim(coalesce(new.details,''''))='''' then raise exception ''Add our company details first''; end if;','if tg_op=''UPDATE'' and btrim(coalesce(old.details,''''))<>'''' and btrim(coalesce(new.details,''''))='''' then raise exception ''Our company details can be changed, but not left empty''; end if;');
 if n=d then raise exception 'sign_words_check has changed'; end if; execute n;
 d:=pg_get_functiondef('public.room_guest_check()'::regprocedure);
 n:=replace(d,' return new; end $function$',' if (new.ask_cert or exists(select 1 from public.investor_evidence where contact_id=new.contact_id and status in (''High net worth'',''Sophisticated'') and expires_on>=public.london(now())))
  and not exists(select 1 from public.sign_words where key=''cert'' and btrim(coalesce(details,''''))<>'''') then raise exception ''Add our company details first, under Documents, Signing and approval''; end if;
 return new; end $function$');
 if n=d then raise exception 'room_guest_check has changed'; end if; execute n; end $$;
