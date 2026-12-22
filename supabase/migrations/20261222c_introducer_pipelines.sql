-- Two introducer pipelines (signing firms up, then the investors each one brings) and a do-not-contact flag the database enforces.
create table public.introducer_firms(
 id bigint generated always as identity primary key,
 firm_id bigint not null unique references public.firms(id) on delete cascade,
 stage text not null default 'To contact' check (stage in ('To contact','Contacted','Meeting','Agreement sent','Signed','Passed')),
 owner text not null default (auth.jwt()->>'email'), note text check (length(note)<=500),
 stage_since timestamptz not null default now(), created_at timestamptz not null default now());
create table public.introduced_investors(
 id bigint generated always as identity primary key,
 firm_id bigint not null references public.introducer_firms(firm_id) on delete restrict,
 name text not null check (length(name) between 1 and 160),
 amount numeric check (amount>=0), product_id bigint references public.products(id) on delete set null,
 stage text not null default 'Introduced' check (stage in ('Introduced','Suitability check','Reviewing','Committed','Invested','Not going ahead')),
 status text not null default 'Not confirmed' check (status in ('Not confirmed','High net worth','Sophisticated','Professional')),
 owner text not null default (auth.jwt()->>'email'), note text check (length(note)<=500),
 stage_since timestamptz not null default now(), created_at timestamptz not null default now(),
 constraint status_before_review check (status<>'Not confirmed' or stage in ('Introduced','Suitability check','Not going ahead')));
create index introduced_investors_firm on public.introduced_investors(firm_id);
create index introduced_investors_product on public.introduced_investors(product_id);
create trigger introducer_stage_since before update on public.introducer_firms for each row execute function public.raise_stage_since();
create trigger investor_stage_since before update on public.introduced_investors for each row execute function public.raise_stage_since();
alter table public.introducer_firms enable row level security;
alter table public.introduced_investors enable row level security;
revoke all on public.introducer_firms, public.introduced_investors from anon, public;
grant select,insert,update,delete on public.introducer_firms, public.introduced_investors to authenticated;
create policy "team all" on public.introducer_firms for all to authenticated using ((select public.is_team())) with check ((select public.is_team()));
create policy "team all" on public.introduced_investors for all to authenticated using ((select public.is_team())) with check ((select public.is_team()));

alter table public.contacts add column do_not_contact boolean not null default false, add column attio_id text;
alter table public.firms add column attio_id text;
create unique index contacts_attio on public.contacts(attio_id) where attio_id is not null;
create unique index firms_attio on public.firms(attio_id) where attio_id is not null;
create function public.block_do_not_contact() returns trigger language plpgsql set search_path to '' as $$
begin
 if new.contact_id is not null and exists(select 1 from public.contacts c where c.id=new.contact_id and c.do_not_contact) then
  raise exception 'This person is marked do not contact'; end if;
 return new;
end $$;
create trigger no_dnc_email before insert on public.tracked_emails for each row execute function public.block_do_not_contact();
create trigger no_dnc_campaign before insert on public.campaigns for each row execute function public.block_do_not_contact();
do $$ declare d text:=pg_get_functiondef('public.crm_quiet(integer)'::regprocedure); n text;
begin n:=replace(d,'where m.last_on<=current_date-p_days and','where not c.do_not_contact and m.last_on<=current_date-p_days and');
 if n=d then raise exception 'crm_quiet not patched'; end if; execute n; end $$;
