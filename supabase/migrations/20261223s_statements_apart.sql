-- The high net worth and sophisticated statements use the wording set in law, so they switch on with only our company details.
-- The professional statement is our own wording: it has its own switch, and still needs the name of the adviser who checked it.
alter table public.sign_words add column pro_on boolean not null default false check (key='cert' or not pro_on);
grant update(pro_on) on public.sign_words to authenticated;
create or replace function public.sign_words_check() returns trigger language plpgsql set search_path to '' as $$ declare was boolean:=tg_op='UPDATE' and old.is_on; begin
 if new.key='cert' then
  if tg_op='UPDATE' and old.pro_on and new.approved_by is distinct from old.approved_by then new.pro_on:=false; end if;
  if (new.is_on or new.pro_on) and btrim(coalesce(new.details,''))='' then raise exception 'Add our company details first'; end if;
  if new.pro_on and btrim(coalesce(new.approved_by,''))='' then raise exception 'Add who checked the professional statement first'; end if;
  if new.pro_on and not new.is_on then new.pro_on:=false; end if;
 elsif was and (new.title,new.body,new.party,new.signer_name,new.signer_title) is distinct from (old.title,old.body,old.party,old.signer_name,old.signer_title) then new.is_on:=false; end if;
 new.updated_at:=case when tg_op='UPDATE' and new.is_on then old.updated_at else clock_timestamp() end;
 if not new.is_on then new.on_by:=null; new.on_at:=null; return new; end if;
 if new.key='nda' then
  if btrim(coalesce(new.title,''))='' or btrim(coalesce(new.body,''))='' or btrim(coalesce(new.party,''))='' or btrim(coalesce(new.signer_name,''))='' or btrim(coalesce(new.signer_title,''))='' then raise exception 'Add the wording, and who signs for our side, first'; end if;
  if new.body ~ '\[[^\]]*\]|_{4,}' then raise exception 'The NDA still has a gap to fill in: %',left(substring(new.body from '\[[^\]]*\]|_{4,}'),60); end if;
  if new.body not like '%{{company}}%' or new.body not like '%{{address}}%' then raise exception 'Put {{company}} and {{address}} in the NDA where their details go'; end if; end if;
 if not was then new.on_by:=lower(auth.jwt()->>'email'); new.on_at:=now(); else new.on_by:=old.on_by; new.on_at:=old.on_at; end if; return new; end $$;
create or replace trigger zz_log after insert or delete or update of is_on,pro_on,approved_by,signer_name on public.sign_words for each row execute function public.log_change();
do $$ declare d text; n text; begin
 d:=pg_get_functiondef('public.cert_open'::regproc); n:=replace(d,'where w.key=''cert'' and w.is_on','where w.key=''cert'' and w.is_on and (x.key<>''pro'' or w.pro_on)'); if n=d then raise exception 'cert_open has changed'; end if; execute n;
 d:=pg_get_functiondef('public.room_open'::regproc); n:=replace(d,'from public.sign_forms x) end)','from public.sign_forms x where x.key<>''pro'' or s.pro_on) end)'); if n=d then raise exception 'room_open has changed'; end if; execute n;
 d:=pg_get_functiondef('public.sign_cert'::regproc); n:=replace(d,'(select is_on from public.sign_words where key=''cert'') is not true','(select is_on and (f.key<>''pro'' or pro_on) from public.sign_words where key=''cert'') is not true'); if n=d then raise exception 'sign_cert has changed'; end if; execute n; end $$;
