-- Investments: what each investor committed, what has cleared, when it matures, and the commission on it. Links never holds client
-- money, so the investment amounts are a record of payments made elsewhere. Only commission comes to Links.

-- Rates. A row with no introducer is Links' gross rate on that deal, and says who pays the introducers: Links, out of what it
-- receives, or the company, which then pays Links the difference. Other rows are what one introducer has agreed. Admins set them.
create table public.fee_terms(id bigint generated always as identity primary key, product_id bigint not null references public.products(id) on delete cascade,
 introducer_id bigint references public.firms(id) on delete cascade, pct numeric(6,3) not null check (pct between 0 and 100), pays text check (pays in ('links','company')),
 updated_at timestamptz not null default now(), unique nulls not distinct(product_id,introducer_id), check ((introducer_id is null)=(pays is not null)));
create index fee_terms_introducer on public.fee_terms(introducer_id);
-- The rates are copied onto each investment, so a new rate never changes a past one. Empty means nobody has agreed one yet.
create table public.investments(id bigint generated always as identity primary key, product_id bigint not null references public.products(id) on delete restrict,
 investor text not null check (length(investor) between 1 and 160), firm_id bigint references public.firms(id) on delete restrict, introducer_id bigint references public.firms(id) on delete restrict,
 raise_id bigint references public.raise_firms(id) on delete set null, introduced_id bigint references public.introduced_investors(id) on delete set null,
 committed numeric(14,2) not null check (committed>0), gross_pct numeric(6,3) check (gross_pct between 0 and 100), intro_pct numeric(6,3) check (intro_pct between 0 and 100),
 pays text check (pays in ('links','company')), no_fee boolean not null default false, matures_on date, rolled_from bigint references public.investments(id) on delete restrict,
 note text check (length(note)<=500), owner text not null default lower(auth.jwt()->>'email'), created_at timestamptz not null default now(), constraint introducer_within_gross check (intro_pct<=gross_pct));
create unique index investments_raise on public.investments(raise_id); create unique index investments_introduced on public.investments(introduced_id);
create index investments_product on public.investments(product_id); create index investments_firm on public.investments(firm_id);
create index investments_introducer on public.investments(introducer_id); create index investments_rolled on public.investments(rolled_from);
create table public.invest_money(id bigint generated always as identity primary key, investment_id bigint not null references public.investments(id) on delete restrict,
 kind text not null check (kind in ('cleared','repaid','rolled','fee_in','fee_out')), amount numeric(14,2) not null check (amount>0), on_date date not null, note text check (length(note)<=300),
 child_id bigint references public.investments(id) on delete restrict, by_email text not null default lower(auth.jwt()->>'email'), created_at timestamptz not null default now());
create index invest_money_investment on public.invest_money(investment_id); create index invest_money_child on public.invest_money(child_id);
alter table public.fee_terms enable row level security; alter table public.investments enable row level security; alter table public.invest_money enable row level security;
revoke all on public.fee_terms,public.investments,public.invest_money from anon,authenticated;
grant select,insert,update,delete on public.fee_terms to authenticated; grant select,insert,delete on public.investments to authenticated; grant select on public.invest_money to authenticated;
grant update(investor,introducer_id,committed,matures_on,note,owner,gross_pct,intro_pct,pays) on public.investments to authenticated;
grant select,insert,update,delete on public.fee_terms,public.investments,public.invest_money to service_role;
create policy "team read" on public.fee_terms for select to authenticated using ((select public.is_team()));
create policy "admin add" on public.fee_terms for insert to authenticated with check ((select public.is_admin()));
create policy "admin change" on public.fee_terms for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admin remove" on public.fee_terms for delete to authenticated using ((select public.is_admin()));
create policy "team read" on public.investments for select to authenticated using ((select public.is_team()));
create policy "team add" on public.investments for insert to authenticated with check ((select public.is_team()));
create policy "team change" on public.investments for update to authenticated using ((select public.is_team())) with check ((select public.is_team()));
-- Only ones with no money on them: the payments hold the record in place.
create policy "own or admin remove" on public.investments for delete to authenticated using ((select public.is_team()) and (lower(owner)=(select lower(auth.jwt()->>'email')) or (select public.is_admin())));
create policy "team read" on public.invest_money for select to authenticated using ((select public.is_team()));

create function public.inv_check() returns trigger language plpgsql security definer set search_path to '' as $$
declare adm boolean:=public.is_admin() or auth.jwt()->>'email' is null; g public.fee_terms; got numeric; ip numeric; begin
 select * into g from public.fee_terms where product_id=new.product_id and introducer_id is null;
 ip:=case when new.introducer_id is null then 0 else (select pct from public.fee_terms where product_id=new.product_id and introducer_id=new.introducer_id) end;
 if tg_op='INSERT' then
  if new.no_fee then new.gross_pct:=0; new.intro_pct:=0; new.pays:=coalesce(g.pays,'links');
  else new.gross_pct:=case when adm then coalesce(new.gross_pct,g.pct) else g.pct end; new.pays:=case when adm then coalesce(new.pays,g.pays) else g.pays end;
   new.intro_pct:=case when adm and new.introducer_id is not null then coalesce(new.intro_pct,ip) else ip end; end if;
 else
  if not adm and (new.gross_pct is distinct from old.gross_pct or new.pays is distinct from old.pays or (new.intro_pct is distinct from old.intro_pct and new.introducer_id is not distinct from old.introducer_id)) then raise exception 'Only an admin can change the rates'; end if;
  select coalesce(sum(amount),0) into got from public.invest_money where investment_id=new.id and kind='cleared';
  if new.committed<got then raise exception 'More than that has already cleared'; end if; end if;
 if new.introducer_id is null then new.intro_pct:=0; end if;
 if new.intro_pct>new.gross_pct then raise exception 'The introducer''s rate is higher than Links'' own rate on this deal'; end if;
 return new; end $$;
-- A person changing the introducer gets that introducer's rate. Runs as the caller, so merging two firms leaves the rates as they were.
create function public.inv_introducer() returns trigger language plpgsql set search_path to '' as $$ begin
 if current_user='authenticated' and new.introducer_id is distinct from old.introducer_id then
  if exists(select 1 from public.invest_money where investment_id=new.id and kind='fee_out') then raise exception 'Commission has already been paid to this introducer, so it can''t be changed'; end if;
  if new.intro_pct is not distinct from old.intro_pct and not new.no_fee then new.intro_pct:=(select pct from public.fee_terms where product_id=new.product_id and introducer_id=new.introducer_id); end if; end if;
 return new; end $$;
create trigger inv_a_introducer before update on public.investments for each row execute function public.inv_introducer();
create trigger inv_check before insert or update on public.investments for each row execute function public.inv_check();

create function public.terms_check() returns trigger language plpgsql security definer set search_path to '' as $$ declare g numeric; begin
 if new.introducer_id is null then
  if exists(select 1 from public.fee_terms where product_id=new.product_id and introducer_id is not null and pct>new.pct) then raise exception 'An introducer on this deal has a higher rate than that'; end if;
 else select pct into g from public.fee_terms where product_id=new.product_id and introducer_id is null;
  if g is null then raise exception 'Set Links'' own rate on this deal first'; end if;
  if new.pct>g then raise exception 'That is higher than Links'' own rate on this deal'; end if; end if;
 new.updated_at:=now(); return new; end $$;
create trigger terms_check before insert or update on public.fee_terms for each row execute function public.terms_check();
-- A rate agreed after the investment was recorded fills the gap, and leaves every other investment alone.
create function public.terms_fill() returns trigger language plpgsql security definer set search_path to '' as $$ begin
 if new.introducer_id is null then update public.investments set gross_pct=new.pct, pays=new.pays where product_id=new.product_id and gross_pct is null;
 else update public.investments set intro_pct=new.pct where product_id=new.product_id and introducer_id=new.introducer_id and intro_pct is null; end if; return null; end $$;
create trigger terms_fill after insert or update on public.fee_terms for each row execute function public.terms_fill();

-- Money. Investors' payments, repayments and reinvestments, commission in to Links, and commission out to the introducer.
create function public.add_money(p_id bigint, p_kind text, p_amount numeric, p_on date, p_note text default null) returns jsonb language plpgsql security definer set search_path to '' as $$
declare i public.investments; c numeric; o numeric; moved text; begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 select * into i from public.investments where id=p_id for update; if i.id is null then raise exception 'That investment has been removed'; end if;
 if p_kind not in ('cleared','repaid','fee_in','fee_out') or coalesce(p_amount,0)<=0 then raise exception 'Enter an amount'; end if;
 if p_on is null or p_on>public.london(now()) then raise exception 'Use the date it happened, not a future one'; end if;
 select coalesce(sum(amount) filter (where kind='cleared'),0),coalesce(sum(amount) filter (where kind in ('repaid','rolled')),0) into c,o from public.invest_money where investment_id=i.id;
 if p_kind='cleared' and c+p_amount>i.committed then raise exception 'That is more than they committed. Change the commitment first.'; end if;
 if p_kind='repaid' and o+p_amount>c then raise exception 'That is more than they still have invested'; end if;
 if p_kind='fee_out' and i.introducer_id is null then raise exception 'This investment has no introducer'; end if;
 insert into public.invest_money(investment_id,kind,amount,on_date,note) values(i.id,p_kind,round(p_amount,2),p_on,nullif(btrim(p_note),''));
 -- Once it has all cleared, the pipeline card follows, unless the investor check that stage needs is missing.
 if p_kind='cleared' and c+p_amount>=i.committed then
  update public.introduced_investors set stage='Invested' where id=i.introduced_id and status<>'Not confirmed' and stage<>'Invested'; if found then moved:='Invested'; end if;
  update public.raise_firms set stage='Closed',closing=coalesce(closing,'{}')||jsonb_build_object('funds',p_on) where id=i.raise_id and checks->>'investor'='yes' and stage<>'Closed'; if found then moved:='Closed'; end if; end if;
 return jsonb_build_object('moved',moved); end $$;
create function public.roll_over(p_id bigint, p_amount numeric, p_on date, p_product bigint, p_matures date default null, p_fee boolean default false) returns bigint language plpgsql security definer set search_path to '' as $$
declare i public.investments; h numeric; k bigint; begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 select * into i from public.investments where id=p_id for update; if i.id is null then raise exception 'That investment has been removed'; end if;
 if coalesce(p_amount,0)<=0 then raise exception 'Enter an amount'; end if; if p_on is null or p_on>public.london(now()) then raise exception 'Use the date it happened, not a future one'; end if;
 select coalesce(sum(case kind when 'cleared' then amount when 'repaid' then -amount when 'rolled' then -amount else 0 end),0) into h from public.invest_money where investment_id=i.id;
 if p_amount>h then raise exception 'That is more than they still have invested'; end if;
 insert into public.investments(product_id,investor,firm_id,introducer_id,committed,no_fee,matures_on,rolled_from,owner) values(p_product,i.investor,i.firm_id,i.introducer_id,round(p_amount,2),not coalesce(p_fee,false),p_matures,i.id,i.owner) returning id into k;
 insert into public.invest_money(investment_id,kind,amount,on_date,child_id) values(i.id,'rolled',round(p_amount,2),p_on,k);
 insert into public.invest_money(investment_id,kind,amount,on_date,note) values(k,'cleared',round(p_amount,2),p_on,'Reinvested'); return k; end $$;
create function public.undo_money(p_id bigint) returns void language plpgsql security definer set search_path to '' as $$
declare m public.invest_money; h numeric; begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 select * into m from public.invest_money where id=p_id; if m.id is null then raise exception 'That entry has already gone'; end if;
 perform 1 from public.investments where id=m.investment_id for update;
 if m.by_email<>lower(auth.jwt()->>'email') and not public.is_admin() then raise exception 'Only an admin or the person who added this can remove it'; end if;
 if m.kind='cleared' then
  if exists(select 1 from public.investments where id=m.investment_id and rolled_from is not null) then raise exception 'This was reinvested. Remove the reinvestment on the original investment.'; end if;
  select coalesce(sum(case kind when 'cleared' then amount when 'repaid' then -amount when 'rolled' then -amount else 0 end),0) into h from public.invest_money where investment_id=m.investment_id;
  if h<m.amount then raise exception 'Some of this has been repaid or reinvested. Remove that first.'; end if; end if;
 delete from public.invest_money where id=m.id;
 if m.kind='rolled' then
  if (select count(*) from public.invest_money where investment_id=m.child_id)>1 then raise exception 'The new investment already has other payments on it. Remove those first.'; end if;
  delete from public.invest_money where investment_id=m.child_id; delete from public.investments where id=m.child_id; end if; end $$;

-- Everything the screens need, with the sums done once, here. pay_now: what the introducer can be paid today. Where Links pays,
-- that is only their share of the commission Links has received so far.
create function public.investments_list(p_firm bigint default null) returns jsonb language sql stable set search_path to '' as $$
 select coalesce(jsonb_agg(to_jsonb(z) order by z.created_at desc, z.id desc),'[]') from (
  select y.*, case when y.gross_due is null or y.intro_due is null then null when y.pays='links' then y.gross_due else y.gross_due-y.intro_due end fee_in_due,
   case when y.gross_due is null or y.intro_due is null then null else y.gross_due-y.intro_due end links_keeps,
   case when y.intro_due is null or y.gross_due is null then null when y.pays='links' then greatest(0,least(y.intro_due,case when y.gross_pct>0 then round(y.fee_in*y.intro_pct/y.gross_pct,2) else 0 end)-y.fee_out) else greatest(0,y.intro_due-y.fee_out) end pay_now
  from (select i.*, p.name product, f.name firm, n.name introducer, m.cleared, i.committed-m.cleared to_come, m.repaid, m.rolled, m.cleared-m.repaid-m.rolled held, m.fee_in, m.fee_out,
    round(m.cleared*i.gross_pct/100,2) gross_due, round(m.cleared*i.intro_pct/100,2) intro_due, m.money
   from public.investments i join public.products p on p.id=i.product_id left join public.firms f on f.id=i.firm_id left join public.firms n on n.id=i.introducer_id
   cross join lateral (select coalesce(sum(x.amount) filter (where x.kind='cleared'),0) cleared, coalesce(sum(x.amount) filter (where x.kind='repaid'),0) repaid, coalesce(sum(x.amount) filter (where x.kind='rolled'),0) rolled,
     coalesce(sum(x.amount) filter (where x.kind='fee_in'),0) fee_in, coalesce(sum(x.amount) filter (where x.kind='fee_out'),0) fee_out,
     coalesce(jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'amount',x.amount,'on',x.on_date,'note',x.note,'child',x.child_id,'by',x.by_email) order by x.on_date desc,x.id desc) filter (where x.id is not null),'[]') money
     from public.invest_money x where x.investment_id=i.id) m
   where p_firm is null or i.firm_id=p_firm or i.introducer_id=p_firm) y) z $$;

revoke execute on function public.inv_check(),public.inv_introducer(),public.terms_check(),public.terms_fill(),public.add_money(bigint,text,numeric,date,text),public.roll_over(bigint,numeric,date,bigint,date,boolean),public.undo_money(bigint),public.investments_list(bigint) from public,anon,authenticated;
grant execute on function public.add_money(bigint,text,numeric,date,text),public.roll_over(bigint,numeric,date,bigint,date,boolean),public.undo_money(bigint),public.investments_list(bigint) to authenticated;
create trigger zz_log after insert or update or delete on public.fee_terms for each row execute function public.log_change();
create trigger zz_log after insert or update or delete on public.investments for each row execute function public.log_change();
create trigger zz_log after insert or update or delete on public.invest_money for each row execute function public.log_change();
do $$ declare a text:=pg_get_functiondef('backup.snapshot'::regproc); b text; c text:=pg_get_functiondef('public.log_change'::regproc); d text; begin
 b:=replace(a,'''sequences'',','''sequences'',''fee_terms'',''investments'',''invest_money'','); d:=replace(c,'n->>''channel''),200)','n->>''channel'',n->>''investor'',n->>''kind''),200),''amount'',n->>''amount''');
 if a=b or c=d then raise exception 'Not patched'; end if; execute b; execute d; end $$;
