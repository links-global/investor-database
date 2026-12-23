-- Signing before a data room opens. When someone is given access we choose whether they must sign an NDA, state what kind of investor
-- they are, or both. They do it on their own link, nothing about the raise shows until it is done, and what they signed is kept, so
-- the same firm or person isn't asked again while it lasts. The investor statement can also be sent on its own.

-- What is signed. The NDA can be general or for one raise. "cert" holds the approval of the investor statements below. Off until an admin
-- switches it on, and any change to the words switches it off again.
create table public.sign_words(id bigint generated always as identity primary key, key text not null check (key in ('nda','cert')), product_id bigint references public.products(id) on delete cascade,
 title text check (length(title)<=160), body text check (length(body)<=60000), party text check (length(party)<=160), signer_name text check (length(signer_name)<=120), signer_title text check (length(signer_title)<=120),
 details text check (length(details)<=1000), approved_by text check (length(approved_by)<=160), is_on boolean not null default false, on_by text, on_at timestamptz, updated_at timestamptz not null default now(),
 check (key='nda' or product_id is null), unique nulls not distinct (key,product_id));
create index sign_words_product on public.sign_words(product_id);
create function public.sign_words_check() returns trigger language plpgsql set search_path to '' as $$ begin
 if tg_op='UPDATE' and old.is_on and (new.title,new.body,new.party,new.signer_name,new.signer_title,new.details,new.approved_by) is distinct from (old.title,old.body,old.party,old.signer_name,old.signer_title,old.details,old.approved_by) then new.is_on:=false; end if;
 new.updated_at:=case when tg_op='UPDATE' and new.is_on then old.updated_at else clock_timestamp() end;
 if not new.is_on then new.on_by:=null; new.on_at:=null; return new; end if;
 if new.key='nda' then
  if btrim(coalesce(new.title,''))='' or btrim(coalesce(new.body,''))='' or btrim(coalesce(new.party,''))='' or btrim(coalesce(new.signer_name,''))='' or btrim(coalesce(new.signer_title,''))='' then raise exception 'Add the wording, and who signs for our side, first'; end if;
  if new.body ~ '\[[^\]]*\]|_{4,}' then raise exception 'The NDA still has a gap to fill in: %',left(substring(new.body from '\[[^\]]*\]|_{4,}'),60); end if;
  if new.body not like '%{{company}}%' or new.body not like '%{{address}}%' then raise exception 'Put {{company}} and {{address}} in the NDA where their details go'; end if;
 elsif btrim(coalesce(new.details,''))='' or btrim(coalesce(new.approved_by,''))='' then raise exception 'Add who approved the statements, and our company details, first'; end if;
 if tg_op='INSERT' or not old.is_on then new.on_by:=lower(auth.jwt()->>'email'); new.on_at:=now(); else new.on_by:=old.on_by; new.on_at:=old.on_at; end if; return new; end $$;
create trigger sign_words_check before insert or update on public.sign_words for each row execute function public.sign_words_check();

-- The statements an investor can make. The first two are the words of Schedule 5 to the Financial Promotion Order 2005, as replaced on
-- 27 March 2024 by S.I. 2024/301, bold included. The third is ours, following articles 19 and 49. **x** is bold.
create table public.sign_forms(key text primary key check (key in ('hnw','soph','pro')), status text not null, basis text not null, form jsonb not null);
insert into public.sign_forms values
('hnw','High net worth','Signed high net worth statement',$j${"pick":"I have a high income or high net assets","title":"High net worth individual investor statement","intro":"If you meet **condition A or B below**, you may choose to be classified as a high net worth individual for the purposes of the Financial Services and Markets Act 2000 (Financial Promotion) Order 2005.","lead":"In the last financial year, did you have:",
 "options":[{"k":"A","text":"An annual **income of £100,000 or more**? Income does NOT include any one-off pension withdrawals.","ask":"If yes, please specify your income (as defined above) to the nearest £10,000 in the last financial year","min":100000,"step":10000,"unit":"£"},
 {"k":"B","text":"**Net assets of £250,000 or more**? Net assets do NOT include: your home (primary residence), any loan secured on it or any equity released from it; your pension (or any pension withdrawals) or any rights under insurance contracts. Net assets are total assets minus any debts you owe.","ask":"If yes, please specify your net assets (as defined above) to the nearest £100,000 in the last financial year","min":250000,"step":100000,"unit":"£"}],
 "none":"None of these apply to me.","declare":"I declare that I have answered yes to A and/or B, and wish to be treated as a high net worth individual.","means":["I can receive financial promotions where the contents may not comply with rules made by the Financial Conduct Authority (FCA);","I can expect **no protection** from the FCA, the Financial Ombudsman Service or the Financial Services Compensation Scheme."],"aware":"I am aware that it is open to me to seek advice from someone who specialises in advising on investments.","accept":"**I accept that I could lose all of the money I invest.**"}$j$),
('soph','Sophisticated','Signed sophisticated investor statement',$j${"pick":"I have experience of investing in private companies","title":"Self-certified sophisticated investor statement","intro":"If you meet **condition A, B, C or D below**, you may choose to be classified as a self-certified sophisticated investor for the purposes of the Financial Services and Markets Act 2000 (Financial Promotion) Order 2005.","lead":"Have you:",
 "options":[{"k":"A","text":"Worked in a professional capacity in the private equity sector, or in the provision of finance for small and medium enterprises, in the last two years?","ask":"If yes, what is/was the name of the business/organisation?"},
 {"k":"B","text":"Been the director of a company with an annual turnover of at least £1 million, in the last two years?","ask":"If yes, what is/was the name of the company, and its Companies House number (or international equivalent)?"},
 {"k":"C","text":"Made two or more investments in an unlisted company, in the last two years?","ask":"If yes, how many investments in unlisted companies have you made in the last two years?","min":2,"step":1},
 {"k":"D","text":"Been a member of a network or syndicate of business angels for more than six months, and are still a member?","ask":"If yes, what is the name of the network or syndicate?"}],
 "none":"None of these apply to me.","declare":"I declare that I have answered yes to A and/or B and/or C and/or D, and wish to be treated as a self-certified sophisticated investor.","means":["I can receive financial promotions where the contents may not comply with rules made by the Financial Conduct Authority (FCA);","I can expect **no protection** from the FCA, the Financial Ombudsman Service, or the Financial Services Compensation Scheme."],"aware":"I am aware that it is open to me to seek advice from someone who specialises in advising on investments.","accept":"**I accept that I could lose all of the money I invest.**"}$j$),
('pro','Professional','Signed professional investor statement',$j${"pick":"I invest for a firm, fund, company or trust","title":"Professional investor statement","intro":"For investment professionals and larger organisations, as described in articles 19 and 49 of the Financial Services and Markets Act 2000 (Financial Promotion) Order 2005.","lead":"Is the organisation you act for:",
 "options":[{"k":"A","text":"Authorised or regulated to carry on investment business?","ask":"If yes, who is it regulated by, and what is its reference number?"},
 {"k":"B","text":"A business whose ordinary activities involve investing, or are reasonably expected to?","ask":"If yes, what does it invest in?"},
 {"k":"C","text":"A company or partnership with net assets of at least £5 million, or a company with share capital or net assets of at least £500,000 that has more than 20 members or belongs to a group whose parent does?","ask":"If yes, what is its name and company number?"},
 {"k":"D","text":"A trust with assets of at least £10 million, now or in the last year?","ask":"If yes, what is the name of the trust?"}],
 "none":"None of these apply.","declare":"I declare that I have answered yes to A and/or B and/or C and/or D, that I have professional experience in matters relating to investments, and that I make this statement for the organisation with its authority.","means":["we can receive financial promotions that have not been approved by a person authorised by the Financial Conduct Authority (FCA);","we may not have the protections given to retail investors, including from the Financial Ombudsman Service or the Financial Services Compensation Scheme."],"aware":"We can take our own professional advice before investing.","accept":"**We accept that all of the money invested could be lost.**"}$j$);

-- What was signed, exactly as shown, with who, when and from where. Nobody can change or remove one from the app.
create table public.signatures(id bigint generated always as identity primary key, what text not null check (what in ('nda','hnw','soph','pro')), firm_id bigint not null references public.firms(id) on delete restrict,
 contact_id bigint references public.contacts(id) on delete set null, introduced_id bigint references public.introduced_investors(id) on delete restrict, product_id bigint references public.products(id) on delete set null, guest_id bigint references public.room_guests(id) on delete set null,
 name text not null, title text, company text, address text, doc jsonb not null, email text, ip text, agent text, signed_at timestamptz not null default now());
create index signatures_firm on public.signatures(firm_id); create index signatures_contact on public.signatures(contact_id); create index signatures_introduced on public.signatures(introduced_id); create index signatures_product on public.signatures(product_id); create index signatures_guest on public.signatures(guest_id);
insert into public.sign_words(key) values('cert');
do $$ declare t text; begin foreach t in array array['sign_words','sign_forms','signatures'] loop
 execute format('alter table public.%I enable row level security',t); execute format('revoke all on public.%I from anon,authenticated',t); execute format('grant select on public.%I to authenticated',t); execute format('grant select,insert,update,delete on public.%I to service_role',t);
 execute format('create policy "team read" on public.%I for select to authenticated using ((select public.is_team()))',t); end loop; end $$;
grant insert(key,product_id,title,body,party,signer_name,signer_title),update(title,body,party,signer_name,signer_title,details,approved_by,is_on),delete on public.sign_words to authenticated;
create policy "admin add" on public.sign_words for insert to authenticated with check ((select public.is_team()) and (select public.is_admin()));
create policy "admin change" on public.sign_words for update to authenticated using ((select public.is_team()) and (select public.is_admin())) with check ((select public.is_team()) and (select public.is_admin()));
create policy "admin remove" on public.sign_words for delete to authenticated using ((select public.is_team()) and (select public.is_admin()) and product_id is not null);
create trigger zz_log after insert or delete or update of is_on,approved_by,signer_name on public.sign_words for each row execute function public.log_change();

alter table public.agreements add column signature_id bigint references public.signatures(id) on delete restrict; create unique index agreements_signature on public.agreements(signature_id);
alter table public.investor_evidence add column signature_id bigint references public.signatures(id) on delete restrict, add column contact_id bigint references public.contacts(id) on delete restrict;
create unique index investor_evidence_signature on public.investor_evidence(signature_id); create index investor_evidence_contact on public.investor_evidence(contact_id);
grant insert(contact_id) on public.investor_evidence to authenticated;
-- A high net worth or sophisticated statement is about one person, so it needs their name. Proof can now be a statement signed here.
do $$ declare c record; begin for c in select conname,pg_get_constraintdef(oid) d from pg_constraint where conrelid='public.investor_evidence'::regclass and contype='c' loop
 if c.d ~ 'path IS NOT NULL' or (c.d ~ 'firm_id IS NULL' and c.d ~ 'Professional') then execute format('alter table public.investor_evidence drop constraint %I',c.conname); end if; end loop; end $$;
alter table public.investor_evidence add constraint evidence_has_proof check (url is not null or path is not null or signature_id is not null), add constraint evidence_personal check (firm_id is null or status='Professional' or contact_id is not null);
create or replace function public.evidence_check() returns trigger language plpgsql set search_path to '' as $$ begin
 if new.contact_id is not null and not exists(select 1 from public.contacts where id=new.contact_id and firm_id=new.firm_id) then raise exception 'That person isn''t at this firm'; end if;
 if new.dated_on>public.london(now()) then raise exception 'Use today or an earlier date'; end if;
 if current_user='authenticated' and new.expires_on<=public.london(now()) then raise exception 'That proof has already run out. Ask them for a newer one'; end if; return new; end $$;
-- A personal statement only answers for the whole record when that person is the only one on it, as with a private investor.
create function public.evidence_for_firm(e public.investor_evidence) returns boolean language sql stable security definer set search_path to '' as $$ select e.firm_id is not null and (e.status='Professional' or (select count(*) from public.contacts where firm_id=e.firm_id)=1) $$;
create or replace function public.evidence_applies() returns trigger language plpgsql security definer set search_path to '' as $$ begin
 if new.firm_id is not null then if public.evidence_for_firm(new) then update public.raise_firms set checks=coalesce(checks,'{}')||'{"investor":"yes"}' where firm_id=new.firm_id and coalesce(checks->>'investor','')<>'yes'; end if;
 else update public.introduced_investors set status=new.status where id=new.introduced_id and status<>new.status; end if; return null; end $$;
create or replace function public.raise_has_evidence() returns trigger language plpgsql security definer set search_path to '' as $$ begin
 if coalesce(new.checks->>'investor','')='' and exists(select 1 from public.investor_evidence e where e.firm_id=new.firm_id and e.expires_on>=public.london(now()) and public.evidence_for_firm(e)) then new.checks:=coalesce(new.checks,'{}')||'{"investor":"yes"}'; end if; return new; end $$;

-- A link of its own for the investor statement, with no data room behind it. One per person, for anyone at a firm or anyone an
-- introducer brought. Asking again, when a year is nearly up, reuses the link.
create table public.cert_links(id bigint generated always as identity primary key, token text not null unique default encode(extensions.gen_random_bytes(16),'hex'), firm_id bigint not null references public.firms(id) on delete cascade,
 contact_id bigint unique references public.contacts(id) on delete cascade, introduced_id bigint unique references public.introduced_investors(id) on delete cascade, asked_at timestamptz not null default now(), ends_on date not null default public.london(now())+30,
 revoked boolean not null default false, opens int not null default 0, last_open timestamptz, created_by text not null default lower(auth.jwt()->>'email'), created_at timestamptz not null default now(), check (num_nonnulls(contact_id,introduced_id)=1));
create index cert_links_firm on public.cert_links(firm_id);
alter table public.cert_links enable row level security; revoke all on public.cert_links from anon,authenticated; grant select,update(revoked) on public.cert_links to authenticated; grant select,insert,update,delete on public.cert_links to service_role;
create policy "team read" on public.cert_links for select to authenticated using ((select public.is_team())); create policy "team change" on public.cert_links for update to authenticated using ((select public.is_team())) with check ((select public.is_team()));
create trigger zz_log after insert or delete or update of revoked,asked_at on public.cert_links for each row execute function public.log_change();
-- What they signed since they were last asked, on this link or in a data room.
create function public.cert_signed(l public.cert_links) returns bigint language sql stable set search_path to '' as $$
 select max(id) from public.signatures where what<>'nda' and signed_at>=l.asked_at and (contact_id=l.contact_id or introduced_id=l.introduced_id) $$;
create function public.cert_link(p_contact bigint default null, p_introduced bigint default null) returns text language plpgsql security definer set search_path to '' as $$ declare l public.cert_links; f bigint; me text:=lower(auth.jwt()->>'email'); begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 if num_nonnulls(p_contact,p_introduced)<>1 then raise exception 'Choose one person'; end if;
 if not (select is_on from public.sign_words where key='cert') then raise exception 'The investor statements are not switched on yet. An admin can do that under Documents, Signing and approval'; end if;
 if p_contact is not null then
  if exists(select 1 from public.contacts where id=p_contact and do_not_contact) then raise exception 'This person is marked do not contact'; end if;
  select firm_id into f from public.contacts where id=p_contact; else select firm_id into f from public.introduced_investors where id=p_introduced; end if;
 if f is null then raise exception 'That person isn''t here any more'; end if;
 select * into l from public.cert_links where contact_id=p_contact or introduced_id=p_introduced for update;
 if l.id is null then insert into public.cert_links(firm_id,contact_id,introduced_id,created_by) values(f,p_contact,p_introduced,me) returning * into l;
 elsif public.cert_signed(l) is not null or l.revoked or l.ends_on<public.london(now()) then update public.cert_links set asked_at=now(),ends_on=public.london(now())+30,revoked=false,firm_id=f,created_by=me where id=l.id;
 else update public.cert_links set ends_on=public.london(now())+30 where id=l.id; end if;
 return l.token; end $$;
create function public.cert_open(p_token text, p_quiet boolean) returns jsonb language plpgsql security definer set search_path to '' as $$ declare l public.cert_links; q bigint; begin
 select * into l from public.cert_links where token=p_token; if l.id is null or l.revoked or l.ends_on<public.london(now()) then return null; end if; q:=public.cert_signed(l);
 if not p_quiet then update public.cert_links set opens=opens+case when last_open is null or last_open<now()-interval '30 minutes' then 1 else 0 end,last_open=now() where id=l.id; end if;
 return jsonb_build_object('solo',true,'person',coalesce((select name from public.contacts where id=l.contact_id),(select name from public.introduced_investors where id=l.introduced_id)),'firm',case when l.contact_id is not null then (select name from public.firms where id=l.firm_id) end,'host',l.created_by)
  ||case when q is null then jsonb_build_object('sign','["cert"]'::jsonb,'forms',(select jsonb_agg(x.form||jsonb_build_object('key',x.key) order by array_position(array['hnw','soph','pro'],x.key)) from public.sign_forms x,public.sign_words w where w.key='cert' and w.is_on))
   else (select jsonb_build_object('signed',jsonb_build_array(jsonb_build_object('id',id,'what',what,'name',name,'title',title,'company',company,'address',address,'doc',doc,'at',signed_at))) from public.signatures where id=q) end; end $$;

-- What each person was asked for, and whether they are there as an investor or as the introducer.
alter table public.room_guests add column ask_nda boolean not null default true, add column ask_cert boolean not null default false, add column introducer boolean not null default false;
grant insert(ask_nda,ask_cert,introducer),update(ask_nda,ask_cert) on public.room_guests to authenticated;
drop trigger zz_log on public.room_guests; create trigger zz_log after insert or delete or update of revoked,ends_on,ask_nda,ask_cert on public.room_guests for each row execute function public.log_change();
create or replace function public.room_guest_check() returns trigger language plpgsql set search_path to '' as $$ begin
 if current_user<>'authenticated' then return new; end if; -- undoing a merge puts rows back as they were
 if tg_op='UPDATE' and (new.ask_nda,new.ask_cert)=(old.ask_nda,old.ask_cert) then return new; end if;
 if not exists(select 1 from public.contacts where id=new.contact_id and firm_id=new.firm_id) then raise exception 'That person isn''t at this firm'; end if;
 if new.introducer then
  if not exists(select 1 from public.firms where id=new.firm_id and kind='Introducer') then raise exception 'This firm isn''t an introducer'; end if;
  new.ask_cert:=false; return new; end if;
 if not exists(select 1 from public.raise_firms where firm_id=new.firm_id and product_id=new.product_id and stage<>'Passed') then raise exception 'Add the firm to this raise first'; end if;
 if not new.ask_cert and not exists(select 1 from public.raise_firms where firm_id=new.firm_id and product_id=new.product_id and checks->>'investor'='yes') then raise exception 'Confirm they are a professional investor first, or ask them to state it'; end if;
 return new; end $$;
drop trigger room_guest_check on public.room_guests; create trigger room_guest_check before insert or update of ask_nda,ask_cert on public.room_guests for each row execute function public.room_guest_check();

create or replace function public.room_live(g public.room_guests) returns boolean language sql stable set search_path to '' as $$
 select not g.revoked and g.ends_on>=public.london(now()) and exists(select 1 from public.rooms where product_id=g.product_id and is_on)
  and case when g.introducer then exists(select 1 from public.firms where id=g.firm_id and kind='Introducer')
   else exists(select 1 from public.raise_firms r where r.firm_id=g.firm_id and r.product_id=g.product_id and r.stage<>'Passed' and (g.ask_cert or r.checks->>'investor'='yes')) end $$;
-- The proof that covers this person today: the firm's, or their own.
create function public.room_cert(p_firm bigint, p_contact bigint) returns public.investor_evidence language sql stable set search_path to '' as $$
 select e from public.investor_evidence e where e.firm_id=p_firm and e.expires_on>=public.london(now()) and (e.status='Professional' or e.contact_id=p_contact) order by (e.contact_id is not distinct from p_contact) desc,e.expires_on desc limit 1 $$;
create function public.room_waiting(g public.room_guests) returns text[] language sql stable set search_path to '' as $$
 select array_remove(array[case when g.ask_nda and not public.room_nda(g.firm_id,g.product_id) then 'nda' end,case when g.ask_cert and (public.room_cert(g.firm_id,g.contact_id)).id is null then 'cert' end],null) $$;
-- The raise's own NDA when it has one, otherwise the general one.
create function public.room_words(p_product bigint) returns public.sign_words language sql stable set search_path to '' as $$ select w from public.sign_words w where w.key='nda' and (w.product_id=p_product or w.product_id is null) order by w.product_id nulls last limit 1 $$;

create or replace function public.room_open(p_token text, p_quiet boolean default false) returns jsonb language plpgsql security definer set search_path to '' as $$
declare g public.room_guests; nda boolean; d record; l public.doc_links; docs jsonb:='[]'; free boolean; w text[]; n public.sign_words; c public.investor_evidence; s public.sign_words; begin
 select * into g from public.room_guests where token=p_token; if g.id is null then return public.cert_open(p_token,p_quiet); end if; if not public.room_live(g) then return null; end if;
 w:=public.room_waiting(g); nda:=public.room_nda(g.firm_id,g.product_id); n:=public.room_words(g.product_id); select * into s from public.sign_words where key='cert';
 if not p_quiet then update public.room_guests set opens=opens+case when last_open is null or last_open<now()-interval '30 minutes' then 1 else 0 end,last_open=now() where id=g.id; end if;
 -- Until they have signed, say nothing about the raise: no title, no documents, no milestones.
 if w<>'{}' then return (select jsonb_build_object('sign',to_jsonb(w),'person',c1.name,'firm',f.name,'host',g.created_by,
  'nda',case when 'nda'=any(w) then case when n.is_on then jsonb_build_object('v',n.updated_at,'title',n.title,'body',n.body,'party',n.party,'signer',n.signer_name,'role',n.signer_title)
   else jsonb_build_object('sent',exists(select 1 from public.agreements where firm_id=g.firm_id and kind='nda' and state='sent' and (product_id=g.product_id or product_id is null))) end end,
  'forms',case when 'cert'=any(w) and s.is_on then (select jsonb_agg(x.form||jsonb_build_object('key',x.key) order by array_position(array['pro','hnw','soph'],x.key)) from public.sign_forms x) end)
  from public.firms f,public.contacts c1 where f.id=g.firm_id and c1.id=g.contact_id); end if;
 for d in select x.doc_id,x.needs_nda,c2.title,c2.kind from public.room_docs x join public.crm_docs c2 on c2.id=x.doc_id where x.product_id=g.product_id and not c2.archived order by x.needs_nda,c2.title loop
  l:=null; free:=nda or not d.needs_nda;
  if free then
   insert into public.doc_links(doc_id,firm_id,contact_id,room,created_by) values(d.doc_id,g.firm_id,g.contact_id,g.id,g.created_by) on conflict (room,doc_id) where room is not null do nothing;
   select * into l from public.doc_links where room=g.id and doc_id=d.doc_id; continue when l.revoked; end if;
  docs:=docs||jsonb_build_object('title',d.title,'kind',d.kind,'k',case when free then l.token end); end loop;
 if not p_quiet and not g.introducer and (nda or not g.ask_nda) then
  update public.raise_firms set stage=case when stage in ('To contact','Contacted','Call or meeting','NDA') then 'Data room' else stage end,closing=case when coalesce(closing->>'room','')='' then coalesce(closing,'{}')||jsonb_build_object('room',public.london(now())) else closing end
   where firm_id=g.firm_id and product_id=g.product_id and checks->>'investor'='yes' and (stage in ('To contact','Contacted','Call or meeting','NDA') or coalesce(closing->>'room','')=''); end if;
 c:=public.room_cert(g.firm_id,g.contact_id);
 return (select jsonb_build_object('title',r.title,'intro',r.intro,'nda',nda,'sent',exists(select 1 from public.agreements where firm_id=g.firm_id and kind='nda' and state='sent' and (product_id=g.product_id or product_id is null)),'asked',g.asked_at is not null,'docs',docs,'firm',f.name,'person',c3.name,'host',g.created_by,'ends',g.ends_on,
  -- The Order asks for a warning, and who is behind the offer, ahead of anything shown to these two kinds of investor.
  'warn',case when not g.introducer and c.status in ('High net worth','Sophisticated') then jsonb_build_object('status',c.status,'details',s.details) end,
  'signed',(select jsonb_agg(jsonb_build_object('id',q.id,'what',q.what,'name',q.name,'title',q.title,'company',q.company,'address',q.address,'doc',q.doc,'at',q.signed_at) order by q.id) from public.signatures q where q.guest_id=g.id),
  'steps',(select coalesce(jsonb_agg(jsonb_build_object('title',t.title,'due',t.due,'done',t.done_on) order by coalesce(t.done_on,t.due) nulls last,t.id),'[]') from public.room_steps t where t.product_id=r.product_id))
  from public.rooms r,public.firms f,public.contacts c3 where r.product_id=g.product_id and f.id=g.firm_id and c3.id=g.contact_id); end $$;

-- Checks and stores one investor statement, and saves it as their proof for twelve months.
create function public.sign_cert(p jsonb, p_firm bigint, p_contact bigint, p_introduced bigint, p_guest bigint, p_owner text, nm text, ti text, co text, mail text, p_ip text, p_agent text) returns jsonb language plpgsql security definer set search_path to '' as $$
declare f public.sign_forms; o jsonb; a jsonb:='{}'; v text; yes int:=0; sid bigint; today date:=public.london(now()); begin
 select * into f from public.sign_forms where key=p->>'what'; if f.key is null then return '{"error":"Please choose the statement that fits you."}'; end if;
 if (select is_on from public.sign_words where key='cert') is not true then return '{"error":"This can''t be signed here just now. Please ask your contact at Links Global Partners."}'; end if;
 for o in select * from jsonb_array_elements(f.form->'options') loop
  v:=left(btrim(coalesce(p->'answers'->>(o->>'k'),'')),200);
  if v='' then a:=a||jsonb_build_object(o->>'k',null); continue; end if;
  if o ? 'min' then v:=regexp_replace(v,'[£, ]','','g'); if v !~ '^\d{1,12}$' or v::bigint<(o->>'min')::bigint then return jsonb_build_object('error',format('For %s, please give a whole number of %s or more, or answer no.',o->>'k',coalesce(o->>'unit','')||trim(to_char((o->>'min')::bigint,'999,999,999')))); end if; end if;
  a:=a||jsonb_build_object(o->>'k',v); yes:=yes+1; end loop;
 if yes=0 then return '{"error":"Please answer yes to at least one, with the detail it asks for."}'; end if;
 if f.key='pro' and (length(co)<2 or length(ti)<2) then return '{"error":"Please add the organisation and your job title."}'; end if;
 insert into public.signatures(what,firm_id,contact_id,introduced_id,guest_id,name,title,company,doc,email,ip,agent)
  values(f.key,p_firm,p_contact,p_introduced,p_guest,nm,nullif(ti,''),nullif(co,''),jsonb_build_object('form',f.form,'answers',a),mail,left(p_ip,60),left(p_agent,300)) returning id into sid;
 -- Counts for twelve months, the signing day included.
 insert into public.investor_evidence(firm_id,contact_id,introduced_id,status,basis,dated_on,expires_on,checked_by,signature_id)
  values(case when p_introduced is null then p_firm end,p_contact,p_introduced,f.status,f.basis,today,(today+interval '1 year'-interval '1 day')::date,p_owner,sid);
 return '{"ok":true}'; end $$;

-- They sign. Says what is wrong in words they can act on, and does nothing twice.
create function public.room_sign(p_token text, p jsonb, p_ip text default null, p_agent text default null) returns jsonb language plpgsql security definer set search_path to '' as $$
declare g public.room_guests; c public.cert_links; w text[]; n public.sign_words; v text; sid bigint; today date:=public.london(now()); mail text; res jsonb;
 nm text:=left(btrim(regexp_replace(coalesce(p->>'name',''),'\s+',' ','g')),120); ti text:=left(btrim(coalesce(p->>'title','')),120); co text:=left(btrim(coalesce(p->>'company','')),200); ad text:=left(btrim(coalesce(p->>'address','')),400); begin
 select * into g from public.room_guests where token=p_token for update;
 if g.id is null then select * into c from public.cert_links where token=p_token for update; if c.id is null or c.revoked or c.ends_on<today then return null; end if;
 elsif not public.room_live(g) then return null; end if;
 w:=public.room_waiting(g); if length(nm)<3 or nm !~ '[[:alpha:]]' then return '{"error":"Please type your full name."}'; end if;
 if p->>'agree' is distinct from 'true' then return '{"error":"Please tick the box to show you agree."}'; end if;
 select email into mail from public.contacts where id=coalesce(g.contact_id,c.contact_id);
 if c.id is not null then
  if public.cert_signed(c) is not null then return '{"ok":true}'; end if;
  res:=public.sign_cert(p,c.firm_id,c.contact_id,c.introduced_id,null,c.created_by,nm,ti,co,mail,p_ip,p_agent);
  if res ? 'ok' then insert into public.tasks(firm_id,contact_id,title,due,owner,created_by) values(c.firm_id,c.contact_id,left(nm,80)||' has signed their investor statement',today,c.created_by,c.created_by); end if; return res; end if;
 if p->>'what'='nda' then
  if not 'nda'=any(w) then return '{"ok":true}'; end if;
  n:=public.room_words(g.product_id); if n.is_on is not true then return '{"error":"This can''t be signed here just now. Please ask your contact at Links Global Partners."}'; end if;
  if (p->>'v')::timestamptz is distinct from n.updated_at then return '{"error":"The wording has changed since you opened this page. Please refresh it and read it again."}'; end if;
  if length(co)<2 or length(ad)<5 then return '{"error":"Please add the company name and address, or your own if you are signing for yourself."}'; end if;
  -- Split first, so nothing they type can be mistaken for one of the gaps.
  v:=(select string_agg(case t.m when '{{company}}' then co when '{{address}}' then ad when '{{name}}' then nm when '{{title}}' then ti when '{{date}}' then to_char(today,'FMDD FMMonth YYYY') else t.m end,'' order by t.i) from regexp_split_to_table(regexp_replace(n.body,'(\{\{\w+\}\})',E'\x01\\1\x01','g'),E'\x01') with ordinality t(m,i));
  insert into public.signatures(what,firm_id,contact_id,product_id,guest_id,name,title,company,address,doc,email,ip,agent)
   values('nda',g.firm_id,g.contact_id,n.product_id,g.id,nm,nullif(ti,''),co,ad,jsonb_build_object('title',n.title,'body',v,'party',n.party,'signer',n.signer_name,'role',n.signer_title,'version',n.updated_at),mail,left(p_ip,60),left(p_agent,300)) returning id into sid;
  -- One already recorded as sent is the same agreement, now signed.
  update public.agreements set state='signed',signed_on=today,contact_id=g.contact_id,signature_id=sid where id=(select id from public.agreements where firm_id=g.firm_id and kind='nda' and state='sent' and product_id is not distinct from n.product_id order by id desc limit 1);
  if not found then insert into public.agreements(firm_id,contact_id,product_id,kind,state,sent_on,signed_on,owner,signature_id) values(g.firm_id,g.contact_id,n.product_id,'nda','signed',today,today,g.created_by,sid); end if;
  update public.raise_firms set stage=case when stage in ('To contact','Contacted','Call or meeting') then 'NDA' else stage end,closing=coalesce(closing,'{}')||case when coalesce(closing->>'nda','')='' then jsonb_build_object('nda',today) else '{}' end
   where firm_id=g.firm_id and product_id=g.product_id and not g.introducer;
  return '{"ok":true}'; end if;
 if not 'cert'=any(w) then return '{"ok":true}'; end if;
 return public.sign_cert(p,g.firm_id,g.contact_id,null,g.id,g.created_by,nm,ti,co,mail,p_ip,p_agent); end $$;

create or replace function public.room_ask(p_token text) returns boolean language plpgsql security definer set search_path to '' as $$ declare g public.room_guests; begin
 select * into g from public.room_guests where token=p_token for update; if g.id is null or not public.room_live(g) then return false; end if;
 if g.asked_at is null and (public.room_waiting(g)<>'{}' or not public.room_nda(g.firm_id,g.product_id)) then
  insert into public.tasks(firm_id,contact_id,product_id,title,due,owner,created_by) values(g.firm_id,g.contact_id,g.product_id,case when public.room_waiting(g)='{cert}' then 'Send the investor statement: they asked for it in the data room' else 'Send the NDA: they asked for it in the data room' end,public.london(now()),g.created_by,g.created_by);
  update public.room_guests set asked_at=now() where id=g.id; end if; return true; end $$;
create or replace function public.room_doc_ok(p_token text) returns boolean language sql stable security definer set search_path to '' as $$
 select coalesce((select l.room is null or (public.room_live(g) and public.room_waiting(g)='{}' and exists(select 1 from public.room_docs x where x.product_id=g.product_id and x.doc_id=l.doc_id and (not x.needs_nda or public.room_nda(g.firm_id,g.product_id))))
  from public.doc_links l left join public.room_guests g on g.id=l.room where l.token=p_token),false) $$;
create or replace function public.room_list(p_firm bigint default null) returns jsonb language plpgsql stable security definer set search_path to '' as $$ begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 return coalesce((select jsonb_agg(to_jsonb(q) order by q.last_open desc nulls last,q.person) from (select g.*,f.name firm,c.name person,c.email,(select r.is_on from public.rooms r where r.product_id=g.product_id) is_on,public.room_live(g) live,public.room_nda(g.firm_id,g.product_id) nda,public.room_waiting(g) waiting,
  (select count(distinct l.doc_id) from public.doc_links l join public.doc_views v on v.token=l.token where l.room=g.id and v.seconds>0) docs_read,(select coalesce(sum(v.seconds),0) from public.doc_links l join public.doc_views v on v.token=l.token where l.room=g.id) seconds
  from public.room_guests g join public.firms f on f.id=g.firm_id join public.contacts c on c.id=g.contact_id where p_firm is null or g.firm_id=p_firm) q),'[]'); end $$;
-- Who may be sent something that promotes an investment: proof that is current today, theirs or their firm's. "yes" is only our own tick.
create function public.promo_status(p_contacts bigint[]) returns jsonb language plpgsql stable security definer set search_path to '' as $$ begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'status',e.status,'until',e.expires_on,'yes',exists(select 1 from public.raise_firms r where r.firm_id=c.firm_id and r.checks->>'investor'='yes')))
  from public.contacts c left join lateral public.room_cert(c.firm_id,c.id) e on true where c.id=any(p_contacts[1:500])),'[]'); end $$;
-- For the Give access box: what this person already has on record.
create function public.room_has(p_product bigint, p_firm bigint, p_contact bigint) returns jsonb language plpgsql stable security definer set search_path to '' as $$ declare c public.investor_evidence; begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if; c:=public.room_cert(p_firm,p_contact);
 return jsonb_build_object('nda',(select jsonb_build_object('on',a.signed_on,'by',k.name) from public.agreements a left join public.contacts k on k.id=a.contact_id where a.firm_id=p_firm and a.kind='nda' and a.state='signed' and (a.product_id=p_product or a.product_id is null) and (a.expires_on is null or a.expires_on>=public.london(now())) order by a.signed_on desc limit 1),
  'cert',case when c.id is not null then jsonb_build_object('status',c.status,'until',c.expires_on) end,'nda_on',coalesce((public.room_words(p_product)).is_on,false),'cert_on',(select is_on from public.sign_words where key='cert'),
  'yes',exists(select 1 from public.raise_firms where firm_id=p_firm and product_id=p_product and checks->>'investor'='yes'),'locked',(select count(*) from public.room_docs x join public.crm_docs d on d.id=x.doc_id where x.product_id=p_product and x.needs_nda and not d.archived)); end $$;
revoke execute on function public.sign_words_check(),public.evidence_for_firm(public.investor_evidence),public.room_cert(bigint,bigint),public.room_waiting(public.room_guests),public.room_words(bigint),public.room_sign(text,jsonb,text,text),public.room_has(bigint,bigint,bigint),public.cert_signed(public.cert_links),public.cert_link(bigint,bigint),public.cert_open(text,boolean),public.promo_status(bigint[]),public.sign_cert(jsonb,bigint,bigint,bigint,bigint,text,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.room_sign(text,jsonb,text,text) to service_role; grant execute on function public.room_has(bigint,bigint,bigint),public.cert_link(bigint,bigint),public.promo_status(bigint[]) to authenticated;

-- The morning email names each meeting that needs notes, instead of counting them.
do $$ declare d text; n text; begin d:=pg_get_functiondef('public.morning_list'::regproc);
 n:=replace(d,'''notes'',(select count(*) from public.meetings m where','''notes'',(select coalesce(jsonb_agg(jsonb_build_object(''who'',coalesce((select c.name from public.contacts c where c.id=m.contact_id),m.guest_name,m.title),''firm'',coalesce((select f.name from public.firms f where f.id=m.firm_id),m.guest_firm),''on'',public.london(m.starts_at)) order by m.starts_at desc),''[]'') from public.meetings m where');
 if n=d then raise exception 'morning_list has changed'; end if; execute n;
 d:=pg_get_functiondef('backup.snapshot'::regproc); n:=replace(d,'''agreements'',','''agreements'',''sign_words'',''signatures'',''cert_links'','); if n=d then raise exception 'snapshot has changed'; end if; execute n; end $$;
