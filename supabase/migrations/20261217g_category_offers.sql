-- Category (introducer, wealth manager, fund manager...) and "what they offer or introduce" filters. Applied 17 Dec 2026.
alter table public.firms add column if not exists category text generated always as (
  case
    when firm_type ~* '(introducer|placement agent|capital advisor|corporate finance)' then 'Introducer'
    when firm_type ~* '(wealth manag|\mIFA\M|financial advis|financial planner|private bank)' then 'Wealth manager'
    when firm_type ~* 'family office' then 'Family office'
    when firm_type ~* '(fund manag|asset manag|investment manag)' then 'Fund manager'
    when firm_type ~* '(private equity|\mVC\M|venture)' then 'Private equity / VC'
    when firm_type ~* '(lender|lending|bank|credit|building society)' then 'Lender / private credit'
    when firm_type ~* '(real estate|property|housebuilder|rent-to-own|shared ownership)' then 'Real estate investor'
    when firm_type ~* '(pension|insurer|endowment|sovereign|government)' then 'Institution'
    else 'Other investor' end) stored;
create index if not exists firms_category_idx on public.firms(category);
create index if not exists firms_asset_classes_gin on public.firms using gin(asset_classes);

-- Introducers' offers (stored in asset_classes) are added from their source list and type; nothing set by hand is removed.
create or replace function public.firm_offers(t text) returns text[] language sql immutable set search_path to '' as $$
  select array_remove(array[
    case when t ~* '(property|real estate)' then 'Real estate' end,
    case when t ~* '(alternative|sophisticated|high net worth|introducer\M.*worldwide)' then 'Alternative investments' end,
    case when t ~* '(loan note|bond|fixed income)' then 'Loan notes & bonds' end,
    case when t ~* '(whisky|wine)' then 'Wine & whisky' end,
    case when t ~* '(private equity|venture)' then 'Private equity' end,
    case when t ~* '(private credit|lend)' then 'Private credit' end
  ], null) $$;
create or replace function public.firms_set_offers() returns trigger language plpgsql set search_path to '' as $$
declare add text[];
begin
  if new.kind = 'Introducer' or new.firm_type ~* 'introducer' then
    add := public.firm_offers(concat_ws(' ', new.firm_type, array_to_string(new.segment, ' ')));
    if cardinality(add) > 0 then
      new.asset_classes := (select coalesce(array_agg(distinct x), '{}') from unnest(coalesce(new.asset_classes,'{}') || add) x);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists firms_set_offers on public.firms;
create trigger firms_set_offers before insert or update of segment, firm_type on public.firms for each row execute function public.firms_set_offers();

-- Applied in place: search_firms / search_people take 'categories' (f.category) and 'offers' (f.asset_classes overlap);
-- search_firms rows return 'category' and 'offers'.
