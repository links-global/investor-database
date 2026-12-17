-- Regulated vs unregulated introducers (Carl, 17 Dec 2026).
alter table public.firms add column if not exists regulated text check (regulated in ('Regulated','Unregulated'));

-- Filled from the firm type when nobody has set it.
create or replace function public.firms_set_regulated() returns trigger language plpgsql set search_path to '' as $$
begin
  if new.regulated is null and (tg_op = 'INSERT' or new.firm_type is distinct from old.firm_type) then
    new.regulated := case
      when new.firm_type ~* '(unregulated|property investment introducer)' then 'Unregulated'
      when new.firm_type ~* '(wealth manag|\mIFA\M|financial advis|financial planner|private bank|placement agent)' then 'Regulated'
    end;
  end if;
  return new;
end $$;
drop trigger if exists firms_set_regulated on public.firms;
create trigger firms_set_regulated before insert or update of firm_type on public.firms for each row execute function public.firms_set_regulated();

update public.firms set regulated = 'Regulated' where regulated is null and firm_type ~* '(wealth manag|\mIFA\M|financial advis|financial planner|private bank|placement agent)';

-- Applied in place: search_firms / search_people take filter 'regs' (Regulated, Unregulated, Not checked):
--   and ((select public.jarr(p,'regs')) is null or coalesce(f.regulated,'Not checked')=any((select public.jarr(p,'regs'))::text[]))
-- search_firms rows also return 'regulated'.
