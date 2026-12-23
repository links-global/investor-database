-- Agreements: NDAs, introducer agreements and anything else sent for signing, from sent to signed. Signing itself happens elsewhere;
-- this records where each one is, keeps the signed copy, and moves the pipelines along.
grant execute on function public.london(timestamptz) to authenticated;
create table public.agreements(id bigint generated always as identity primary key, firm_id bigint not null references public.firms(id) on delete restrict,
 contact_id bigint references public.contacts(id) on delete set null, product_id bigint references public.products(id) on delete set null,
 kind text not null check (kind in ('nda','introducer','other')), title text check (length(title)<=160), state text not null default 'sent' check (state in ('sent','signed','declined')),
 sent_on date not null default public.london(now()), signed_on date, expires_on date, chase_on date, path text check (path ~ '^agreements/[0-9a-f-]{36}\.[a-z0-9]{1,5}$'),
 note text check (length(note)<=500), owner text not null default lower(auth.jwt()->>'email'), created_at timestamptz not null default now(),
 check ((state='signed')=(signed_on is not null)), check (signed_on>=sent_on), check (expires_on>sent_on), check (kind<>'other' or btrim(coalesce(title,''))<>''));
create index agreements_firm on public.agreements(firm_id); create index agreements_contact on public.agreements(contact_id); create index agreements_product on public.agreements(product_id);
create unique index agreements_path on public.agreements(path);
alter table public.agreements enable row level security; revoke all on public.agreements from anon,authenticated;
grant select,insert,delete on public.agreements to authenticated; grant update(contact_id,product_id,title,state,sent_on,signed_on,expires_on,chase_on,path,note,owner) on public.agreements to authenticated;
grant select,insert,update,delete on public.agreements to service_role;
create policy "team read" on public.agreements for select to authenticated using ((select public.is_team()));
create policy "team add" on public.agreements for insert to authenticated with check ((select public.is_team()));
create policy "team change" on public.agreements for update to authenticated using ((select public.is_team())) with check ((select public.is_team()));
-- A signed agreement is evidence, so only an admin can remove one.
create policy "own or admin remove" on public.agreements for delete to authenticated using ((select public.is_team()) and ((select public.is_admin()) or (state<>'signed' and lower(owner)=(select lower(auth.jwt()->>'email')))));

create function public.agreement_check() returns trigger language plpgsql set search_path to '' as $$ begin
 if new.contact_id is not null and not exists(select 1 from public.contacts where id=new.contact_id and firm_id=new.firm_id) then new.contact_id:=null; end if;
 if greatest(new.sent_on,new.signed_on)>public.london(now()) then raise exception 'Use today or an earlier date'; end if;
 if tg_op='UPDATE' and current_user='authenticated' and old.state='signed' and not public.is_admin() and (new.state<>'signed' or new.signed_on is distinct from old.signed_on or (old.path is not null and new.path is distinct from old.path)) then raise exception 'Only an admin can change a signed agreement'; end if;
 if new.state='sent' then new.chase_on:=coalesce(new.chase_on,new.sent_on+7); else new.chase_on:=null; end if; return new; end $$;
create trigger agreement_check before insert or update on public.agreements for each row execute function public.agreement_check();
-- Sending or signing moves the firm forward on its board, never back.
create function public.agreement_moves() returns trigger language plpgsql security definer set search_path to '' as $$ begin
 if tg_op='UPDATE' and new.state=old.state and new.product_id is not distinct from old.product_id then return null; end if;
 if new.kind='introducer' and new.state in ('sent','signed') then
  insert into public.introducer_firms(firm_id,owner) values(new.firm_id,new.owner) on conflict (firm_id) do nothing;
  update public.introducer_firms set stage=case new.state when 'signed' then 'Signed' else 'Agreement sent' end where firm_id=new.firm_id and stage<>'Signed' and stage<>case new.state when 'signed' then 'Signed' else 'Agreement sent' end;
 elsif new.kind='nda' and new.product_id is not null and new.state in ('sent','signed') then
  update public.raise_firms set stage='NDA' where firm_id=new.firm_id and product_id=new.product_id and stage in ('To contact','Contacted','Call or meeting');
  if new.state='signed' then update public.raise_firms set closing=coalesce(closing,'{}')||jsonb_build_object('nda',new.signed_on) where firm_id=new.firm_id and product_id=new.product_id and coalesce(closing->>'nda','')=''; end if; end if;
 return null; end $$;
create trigger agreement_moves after insert or update of state,product_id on public.agreements for each row execute function public.agreement_moves();
create trigger zz_log after insert or update or delete on public.agreements for each row execute function public.log_change();
revoke execute on function public.agreement_check(),public.agreement_moves() from public,anon,authenticated;
-- A signed copy can't be deleted while its record is there.
create or replace function public.doc_in_use(p_path text) returns boolean language sql stable security definer set search_path to '' as $$ select exists(select 1 from public.crm_docs where path=p_path) or exists(select 1 from public.agreements where path=p_path) $$;
do $$ declare d text; n text; begin d:=pg_get_functiondef('backup.snapshot'::regproc); n:=replace(d,'''approaches'',','''agreements'',''approaches'','); if n=d then raise exception 'snapshot has changed'; end if; execute n; end $$;
