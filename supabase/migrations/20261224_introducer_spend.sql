-- What Links spends on each introducer, so it can be set against what they bring in. Records only: nothing is paid from here.
create table public.introducer_spend(id bigint generated always as identity primary key, firm_id bigint not null references public.firms(id) on delete restrict,
 kind text not null check (kind in ('Entertainment','Marketing support','Travel','Gift','Other')), amount numeric(12,2) not null check (amount>0), on_date date not null, note text check (length(note)<=300),
 by_email text not null default lower(auth.jwt()->>'email'), created_at timestamptz not null default now());
create index introducer_spend_firm on public.introducer_spend(firm_id);
alter table public.introducer_spend enable row level security; revoke all on public.introducer_spend from anon,authenticated;
grant select,delete on public.introducer_spend to authenticated; grant insert(firm_id,kind,amount,on_date,note),update(kind,amount,on_date,note) on public.introducer_spend to authenticated;
grant select,insert,update,delete on public.introducer_spend to service_role;
create policy "team read" on public.introducer_spend for select to authenticated using ((select public.is_team()));
create policy "team add" on public.introducer_spend for insert to authenticated with check ((select public.is_team()));
create policy "own or admin change" on public.introducer_spend for update to authenticated using ((select public.is_team()) and (by_email=(select lower(auth.jwt()->>'email')) or (select public.is_admin()))) with check ((select public.is_team()));
create policy "own or admin remove" on public.introducer_spend for delete to authenticated using ((select public.is_team()) and (by_email=(select lower(auth.jwt()->>'email')) or (select public.is_admin())));
create function public.spend_check() returns trigger language plpgsql set search_path to '' as $$ begin
 if new.on_date>public.london(now()) then raise exception 'Use the date it happened, not a future one'; end if; return new; end $$;
create trigger spend_check before insert or update of on_date on public.introducer_spend for each row execute function public.spend_check();
revoke execute on function public.spend_check() from public,anon,authenticated;
create trigger zz_log after insert or update or delete on public.introducer_spend for each row execute function public.log_change();
do $$ declare d text; n text; begin d:=pg_get_functiondef('backup.snapshot'::regproc); n:=replace(d,'''invest_money'',','''invest_money'',''introducer_spend'','); if n=d then raise exception 'snapshot has changed'; end if; execute n; end $$;
