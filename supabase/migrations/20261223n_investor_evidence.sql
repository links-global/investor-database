-- Proof that an investor is who we say they are: what was checked, by whom, and when it runs out. For a firm on a raise, or for a
-- person an introducer brings. Records aren't edited: a newer check is added beside the old one, so there is always a history.
create table public.investor_evidence(id bigint generated always as identity primary key, firm_id bigint references public.firms(id) on delete restrict, introduced_id bigint references public.introduced_investors(id) on delete restrict,
 status text not null check (status in ('Professional','High net worth','Sophisticated')), basis text not null check (length(btrim(basis)) between 1 and 200), url text check (url ~ '^https://' and length(url)<=500),
 path text check (path ~ '^evidence/[0-9a-f-]{36}\.[a-z0-9]{1,5}$'), note text check (length(note)<=500), dated_on date not null default public.london(now()), expires_on date not null,
 checked_by text not null default lower(auth.jwt()->>'email'), created_at timestamptz not null default now(),
 check (num_nonnulls(firm_id,introduced_id)=1), check (expires_on>dated_on), check (url is not null or path is not null),
 -- A firm on a raise has to be professional. Signed statements from individuals only count for twelve months.
 check (firm_id is null or status='Professional'), check (expires_on<=dated_on+case status when 'Professional' then interval '5 years' else interval '1 year' end));
create index investor_evidence_firm on public.investor_evidence(firm_id); create index investor_evidence_introduced on public.investor_evidence(introduced_id); create unique index investor_evidence_path on public.investor_evidence(path);
alter table public.investor_evidence enable row level security; revoke all on public.investor_evidence from anon,authenticated;
grant select,delete on public.investor_evidence to authenticated; grant insert(firm_id,introduced_id,status,basis,url,path,note,dated_on,expires_on) on public.investor_evidence to authenticated;
grant select,insert,update,delete on public.investor_evidence to service_role;
create policy "team read" on public.investor_evidence for select to authenticated using ((select public.is_team()));
create policy "team add" on public.investor_evidence for insert to authenticated with check ((select public.is_team()));
create policy "admin remove" on public.investor_evidence for delete to authenticated using ((select public.is_team()) and (select public.is_admin()));

create function public.evidence_check() returns trigger language plpgsql set search_path to '' as $$ begin
 if new.dated_on>public.london(now()) then raise exception 'Use today or an earlier date'; end if;
 if current_user='authenticated' and new.expires_on<=public.london(now()) then raise exception 'That proof has already run out. Ask them for a newer one'; end if; return new; end $$;
create trigger evidence_check before insert on public.investor_evidence for each row execute function public.evidence_check();
-- Saving proof answers the question everywhere it is asked.
create function public.evidence_applies() returns trigger language plpgsql security definer set search_path to '' as $$ begin
 if new.firm_id is not null then update public.raise_firms set checks=coalesce(checks,'{}')||'{"investor":"yes"}' where firm_id=new.firm_id and coalesce(checks->>'investor','')<>'yes';
 else update public.introduced_investors set status=new.status where id=new.introduced_id and status<>new.status; end if; return null; end $$;
create trigger evidence_applies after insert on public.investor_evidence for each row execute function public.evidence_applies();
create trigger zz_log after insert or update or delete on public.investor_evidence for each row execute function public.log_change();
-- A firm we already hold current proof for doesn't get asked again on its next raise.
create function public.raise_has_evidence() returns trigger language plpgsql security definer set search_path to '' as $$ begin
 if coalesce(new.checks->>'investor','')='' and exists(select 1 from public.investor_evidence where firm_id=new.firm_id and expires_on>=public.london(now())) then new.checks:=coalesce(new.checks,'{}')||'{"investor":"yes"}'; end if; return new; end $$;
create trigger raise_has_evidence before insert on public.raise_firms for each row execute function public.raise_has_evidence();
revoke execute on function public.evidence_check(),public.evidence_applies(),public.raise_has_evidence() from public,anon,authenticated;
create or replace function public.doc_in_use(p_path text) returns boolean language sql stable security definer set search_path to '' as $$ select exists(select 1 from public.crm_docs where path=p_path) or exists(select 1 from public.agreements where path=p_path) or exists(select 1 from public.investor_evidence where path=p_path) $$;
do $$ declare d text; n text; begin d:=pg_get_functiondef('backup.snapshot'::regproc); n:=replace(d,'''agreements'',','''agreements'',''investor_evidence'','); if n=d then raise exception 'snapshot has changed'; end if; execute n; end $$;
