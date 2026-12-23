-- One private data room per raise: its documents, an NDA step and the next milestones. Each investor gets their own link, and every
-- document inside opens through their own tracked link, so views show up like any other. The public only reaches this through the
-- track function, which asks room_open and room_doc_ok.
create table public.rooms(product_id bigint primary key references public.products(id) on delete cascade, title text not null check (length(btrim(title)) between 1 and 160), intro text check (length(intro)<=1500),
 is_on boolean not null default false, updated_at timestamptz not null default now());
create table public.room_docs(product_id bigint not null references public.rooms(product_id) on delete cascade, doc_id bigint not null references public.crm_docs(id) on delete cascade, needs_nda boolean not null default true,
 added_at timestamptz not null default now(), primary key(product_id,doc_id));
create index room_docs_doc on public.room_docs(doc_id);
create table public.room_steps(id bigint generated always as identity primary key, product_id bigint not null references public.rooms(product_id) on delete cascade, title text not null check (length(btrim(title)) between 1 and 160), due date, done_on date);
create index room_steps_room on public.room_steps(product_id);
create table public.room_guests(id bigint generated always as identity primary key, token text not null unique default encode(extensions.gen_random_bytes(16),'hex'), product_id bigint not null references public.rooms(product_id) on delete cascade,
 firm_id bigint not null references public.firms(id) on delete cascade, contact_id bigint not null references public.contacts(id) on delete cascade, revoked boolean not null default false,
 ends_on date not null default public.london(now())+90, opens int not null default 0, last_open timestamptz, asked_at timestamptz, created_by text not null default lower(auth.jwt()->>'email'), created_at timestamptz not null default now(), unique(product_id,contact_id));
create index room_guests_firm on public.room_guests(firm_id); create index room_guests_contact on public.room_guests(contact_id);
alter table public.doc_links add column room bigint references public.room_guests(id) on delete cascade;
create unique index doc_links_room on public.doc_links(room,doc_id) where room is not null;

do $$ declare t text; begin foreach t in array array['rooms','room_docs','room_steps','room_guests'] loop
 execute format('alter table public.%I enable row level security',t); execute format('revoke all on public.%I from anon,authenticated',t); execute format('grant select on public.%I to authenticated',t); execute format('grant select,insert,update,delete on public.%I to service_role',t);
 execute format('create policy "team all" on public.%I for all to authenticated using ((select public.is_team())) with check ((select public.is_team()))',t);
 execute format('create trigger zz_log after insert or delete or update %s on public.%I for each row execute function public.log_change()',case t when 'room_guests' then 'of revoked,ends_on' else '' end,t); end loop; end $$;
grant insert,update on public.rooms to authenticated; grant insert,update,delete on public.room_docs,public.room_steps to authenticated;
grant insert(product_id,firm_id,contact_id),update(revoked,ends_on) on public.room_guests to authenticated;

-- Only professional investors on the raise get in, the same rule the board has.
create function public.room_guest_check() returns trigger language plpgsql set search_path to '' as $$ begin
 if current_user<>'authenticated' then return new; end if; -- undoing a merge puts rows back as they were
 if not exists(select 1 from public.contacts where id=new.contact_id and firm_id=new.firm_id) then raise exception 'That person isn''t at this firm'; end if;
 if not exists(select 1 from public.raise_firms where firm_id=new.firm_id and product_id=new.product_id and stage<>'Passed') then raise exception 'Add the firm to this raise first'; end if;
 if not exists(select 1 from public.raise_firms where firm_id=new.firm_id and product_id=new.product_id and checks->>'investor'='yes') then raise exception 'Confirm they are a professional investor first'; end if;
 return new; end $$;
create trigger room_guest_check before insert on public.room_guests for each row execute function public.room_guest_check();

-- Still allowed in: switched on, not ended, and the firm is still a confirmed professional investor on the raise.
create function public.room_live(g public.room_guests) returns boolean language sql stable set search_path to '' as $$
 select not g.revoked and g.ends_on>=public.london(now()) and exists(select 1 from public.rooms where product_id=g.product_id and is_on)
  and exists(select 1 from public.raise_firms r where r.firm_id=g.firm_id and r.product_id=g.product_id and r.stage<>'Passed' and r.checks->>'investor'='yes') $$;
-- Signed for this raise, or a general NDA with the firm, and not ended.
create function public.room_nda(p_firm bigint, p_product bigint) returns boolean language sql stable set search_path to '' as $$
 select exists(select 1 from public.agreements where firm_id=p_firm and kind='nda' and state='signed' and (product_id=p_product or product_id is null) and (expires_on is null or expires_on>=public.london(now()))) $$;
create function public.room_open(p_token text, p_quiet boolean default false) returns jsonb language plpgsql security definer set search_path to '' as $$
declare g public.room_guests; nda boolean; d record; l public.doc_links; docs jsonb:='[]'; free boolean; begin
 select * into g from public.room_guests where token=p_token; if g.id is null or not public.room_live(g) then return null; end if;
 nda:=public.room_nda(g.firm_id,g.product_id);
 for d in select x.doc_id,x.needs_nda,c.title,c.kind from public.room_docs x join public.crm_docs c on c.id=x.doc_id where x.product_id=g.product_id and not c.archived order by x.needs_nda,c.title loop
  l:=null; free:=nda or not d.needs_nda;
  if free then
   insert into public.doc_links(doc_id,firm_id,contact_id,room,created_by) values(d.doc_id,g.firm_id,g.contact_id,g.id,g.created_by) on conflict (room,doc_id) where room is not null do nothing;
   select * into l from public.doc_links where room=g.id and doc_id=d.doc_id; continue when l.revoked; end if;
  docs:=docs||jsonb_build_object('title',d.title,'kind',d.kind,'k',case when free then l.token end); end loop;
 if not p_quiet then
  update public.room_guests set opens=opens+case when last_open is null or last_open<now()-interval '30 minutes' then 1 else 0 end,last_open=now() where id=g.id;
  if nda then update public.raise_firms set stage=case when stage in ('To contact','Contacted','Call or meeting','NDA') then 'Data room' else stage end,closing=case when coalesce(closing->>'room','')='' then coalesce(closing,'{}')||jsonb_build_object('room',public.london(now())) else closing end
   where firm_id=g.firm_id and product_id=g.product_id and (stage in ('To contact','Contacted','Call or meeting','NDA') or coalesce(closing->>'room','')=''); end if; end if;
 return (select jsonb_build_object('title',r.title,'intro',r.intro,'nda',nda,'sent',exists(select 1 from public.agreements where firm_id=g.firm_id and kind='nda' and state='sent' and (product_id=g.product_id or product_id is null)),'asked',g.asked_at is not null,'docs',docs,'firm',f.name,'person',c.name,'host',g.created_by,'ends',g.ends_on,
  'steps',(select coalesce(jsonb_agg(jsonb_build_object('title',s.title,'due',s.due,'done',s.done_on) order by coalesce(s.done_on,s.due) nulls last,s.id),'[]') from public.room_steps s where s.product_id=r.product_id))
  from public.rooms r,public.firms f,public.contacts c where r.product_id=g.product_id and f.id=g.firm_id and c.id=g.contact_id); end $$;
-- The investor asks for the NDA. One reminder for whoever invited them, however often it is pressed.
create function public.room_ask(p_token text) returns boolean language plpgsql security definer set search_path to '' as $$ declare g public.room_guests; begin
 select * into g from public.room_guests where token=p_token for update; if g.id is null or not public.room_live(g) then return false; end if;
 if g.asked_at is null and not public.room_nda(g.firm_id,g.product_id) then
  insert into public.tasks(firm_id,contact_id,product_id,title,due,owner,created_by) values(g.firm_id,g.contact_id,g.product_id,'Send the NDA: they asked for it in the data room',public.london(now()),g.created_by,g.created_by);
  update public.room_guests set asked_at=now() where id=g.id; end if; return true; end $$;
-- A document link from a room stops working as soon as the room does, the document is taken out, or the NDA ends.
create function public.room_doc_ok(p_token text) returns boolean language sql stable security definer set search_path to '' as $$
 select coalesce((select l.room is null or (public.room_live(g) and exists(select 1 from public.room_docs x where x.product_id=g.product_id and x.doc_id=l.doc_id and (not x.needs_nda or public.room_nda(g.firm_id,g.product_id))))
  from public.doc_links l left join public.room_guests g on g.id=l.room where l.token=p_token),false) $$;
-- Who has access, with how much each has read, for the app.
create function public.room_list(p_firm bigint default null) returns jsonb language plpgsql stable security definer set search_path to '' as $$ begin
 if public.is_team() is not true then raise exception 'Please sign in again'; end if;
 return coalesce((select jsonb_agg(to_jsonb(q) order by q.last_open desc nulls last,q.person) from (select g.*,f.name firm,c.name person,c.email,(select r.is_on from public.rooms r where r.product_id=g.product_id) is_on,public.room_live(g) live,public.room_nda(g.firm_id,g.product_id) nda,
  (select count(distinct l.doc_id) from public.doc_links l join public.doc_views v on v.token=l.token where l.room=g.id and v.seconds>0) docs_read,(select coalesce(sum(v.seconds),0) from public.doc_links l join public.doc_views v on v.token=l.token where l.room=g.id) seconds
  from public.room_guests g join public.firms f on f.id=g.firm_id join public.contacts c on c.id=g.contact_id where p_firm is null or g.firm_id=p_firm) q),'[]'); end $$;
revoke execute on function public.room_guest_check(),public.room_live(public.room_guests),public.room_nda(bigint,bigint),public.room_open(text,boolean),public.room_ask(text),public.room_doc_ok(text),public.room_list(bigint) from public,anon,authenticated;
grant execute on function public.room_list(bigint) to authenticated; grant execute on function public.room_open(text,boolean),public.room_ask(text),public.room_doc_ok(text) to service_role;
do $$ declare d text; n text; begin d:=pg_get_functiondef('backup.snapshot'::regproc); n:=replace(d,'''agreements'',','''agreements'',''rooms'',''room_docs'',''room_steps'',''room_guests'','); if n=d then raise exception 'snapshot has changed'; end if; execute n; end $$;
