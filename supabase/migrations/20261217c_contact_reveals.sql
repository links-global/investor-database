-- One-click Lusha email and phone lookups: a log of every lookup (who, what, credits). Additive only.
alter table public.contacts add column if not exists phone_type text, add column if not exists email_checked_at timestamptz, add column if not exists phone_checked_at timestamptz;
create table if not exists public.contact_reveals(id bigint generated always as identity primary key, contact_id bigint not null references public.contacts(id) on delete cascade, kind text not null check (kind in ('email','phone')), status text not null check (status in ('found','not found','waiting','failed')), credits numeric, by_email text, created_at timestamptz not null default now());
create index if not exists contact_reveals_c on public.contact_reveals(contact_id);
create index if not exists contact_reveals_t on public.contact_reveals(created_at);
alter table public.contact_reveals enable row level security;
create policy "team read reveals" on public.contact_reveals for select to authenticated using ((select public.is_team()));
revoke all on public.contact_reveals from anon;
