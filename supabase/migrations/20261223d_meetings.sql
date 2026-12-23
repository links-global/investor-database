-- Meetings from Google Calendar, and a booking page for each teammate. Only meetings with someone at a known firm, or booked
-- through the app, are kept: everything else in a person's calendar is left alone.
create table public.meetings(
 id bigint generated always as identity primary key, uid text not null, event_id text,
 firm_id bigint references public.firms(id) on delete cascade, contact_id bigint references public.contacts(id) on delete set null,
 title text not null default '', starts_at timestamptz not null, ends_at timestamptz not null,
 status text not null default 'booked' check (status in ('held','booked','cancelled')),
 join_url text, event_url text, owner text not null, guests jsonb not null default '[]',
 source text not null check (source in ('google','app','booking')),
 guest_name text, guest_email text, guest_firm text, guest_phone text, guest_note text, guest_tz text, manage uuid not null default gen_random_uuid(),
 outcome text check (length(outcome)<=2000), followed_at timestamptz, logged boolean not null default false, created_at timestamptz not null default now(),
 check (ends_at>starts_at), unique nulls not distinct (uid,firm_id));
create index meetings_when on public.meetings(owner,starts_at); create index meetings_firm on public.meetings(firm_id); create index meetings_contact on public.meetings(contact_id);
create unique index meetings_manage on public.meetings(manage);
alter table public.meetings enable row level security;
create policy "team read" on public.meetings for select to authenticated using ((select public.is_team()));
create policy "team update" on public.meetings for update to authenticated using ((select public.is_team())) with check ((select public.is_team()));
-- Times and guests come from the calendar, so people can only change who it was with and how it went.
revoke all on public.meetings from anon, authenticated; grant select on public.meetings to authenticated; grant update(firm_id,contact_id,outcome,followed_at) on public.meetings to authenticated;

create table public.booking_pages(
 owner text primary key default lower(auth.jwt()->>'email'), slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,39}$'), active boolean not null default false,
 name text not null check (length(name) between 1 and 80), intro text check (length(intro)<=400),
 minutes int not null default 30 check (minutes in (15,30,45,60)), place text not null default 'meet' check (place in ('meet','phone')),
 days jsonb not null default '{"1":["09:00","17:00"],"2":["09:00","17:00"],"3":["09:00","17:00"],"4":["09:00","17:00"],"5":["09:00","17:00"]}',
 tz text not null default 'Europe/London' check (length(tz)<=60), notice_hours int not null default 12 check (notice_hours between 1 and 168), gap_minutes int not null default 15 check (gap_minutes between 0 and 120),
 ahead_days int not null default 30 check (ahead_days between 1 and 90), per_day int not null default 4 check (per_day between 1 and 20));
alter table public.booking_pages enable row level security;
create policy "team read" on public.booking_pages for select to authenticated using ((select public.is_team()));
create policy "own page add" on public.booking_pages for insert to authenticated with check ((select public.is_team()) and owner=(select lower(auth.jwt()->>'email')));
create policy "own page change" on public.booking_pages for update to authenticated using ((select public.is_team()) and owner=(select lower(auth.jwt()->>'email'))) with check (owner=(select lower(auth.jwt()->>'email')));
revoke all on public.booking_pages from anon, authenticated; grant select,insert,update on public.booking_pages to authenticated;

-- Who has tried to book, so one visitor can't fill a calendar or use it to send invitations to strangers. Addresses are stored scrambled.
create table public.booking_tries(id bigint generated always as identity primary key, owner text not null, who text not null, at timestamptz not null default now());
create index booking_tries_who on public.booking_tries(who,at); alter table public.booking_tries enable row level security; revoke all on public.booking_tries from anon, authenticated;

alter table public.gmail_accounts add column calendar_sync timestamptz, add column calendar_error text;
create trigger zz_log after insert or update or delete on public.meetings for each row execute function public.log_change();
create trigger zz_log after insert or update or delete on public.booking_pages for each row execute function public.log_change();

create function public.guest_match(p_email text) returns table(firm bigint, contact bigint) language sql stable set search_path to '' as $$
 select * from (select c.firm_id,c.id from public.contacts c where lower(c.email)=lower(p_email)
  union all select f.id,null from public.firms f where f.domain=split_part(lower(p_email),'@',2)) x limit 1 $$;
-- A meeting in the diary moves an untouched firm on, and never moves one back.
create function public.meeting_status(p_firm bigint, p_contact bigint) returns void language sql set search_path to '' as $$
 update public.firms set status='Meeting booked' where id=p_firm and status in ('Not contacted','Emailed');
 update public.contacts set status='Meeting booked' where id=p_contact and status in ('Not contacted','new','Emailed') $$;

-- p: [{uid, id, title, start, end, off, private, mine, url, join, guests:[{e,n,r}]}]
create function public.sync_meetings(p_owner text, p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare x jsonb; g jsonb; r record; n int:=0; k int; ups boolean; begin
 for x in select * from jsonb_array_elements(p) loop
  if (x->>'off')::boolean then
   update public.meetings set status='cancelled' where event_id=x->>'id' and status<>'cancelled' and owner=p_owner; continue; end if;
  ups:=(x->>'end')::timestamptz>now();
  update public.meetings set event_id=x->>'id', starts_at=(x->>'start')::timestamptz, ends_at=(x->>'end')::timestamptz, status='booked', guests=x->'guests', join_url=x->>'join', event_url=x->>'url',
   title=left(coalesce(x->>'title',''),300), owner=case when (x->>'mine')::boolean then p_owner else owner end where uid=x->>'uid';
  if (x->>'private')::boolean then continue; end if;
  for r in select distinct on (m.firm) m.firm, m.contact from jsonb_array_elements(x->'guests') e, public.guest_match(e->>'e') m where m.firm is not null order by m.firm, m.contact nulls last loop
   if exists(select 1 from public.meetings where uid=x->>'uid' and firm_id=r.firm) then continue; end if;
   -- A booking from someone we didn't know, whose firm has since been added.
   update public.meetings set firm_id=r.firm, contact_id=r.contact where uid=x->>'uid' and firm_id is null; get diagnostics k=row_count;
   if k=0 then insert into public.meetings(uid,event_id,firm_id,contact_id,title,starts_at,ends_at,join_url,event_url,owner,guests,source)
    values(x->>'uid',x->>'id',r.firm,r.contact,left(coalesce(x->>'title',''),300),(x->>'start')::timestamptz,(x->>'end')::timestamptz,x->>'join',x->>'url',p_owner,x->'guests','google') on conflict do nothing; end if;
   n:=n+1; if ups then perform public.meeting_status(r.firm,r.contact); end if;
  end loop;
 end loop;
 delete from public.meetings where status='held' and created_at<now()-interval '10 minutes';
 -- Once a meeting has happened it joins the contact history, unless a call or meeting was already logged with them that day.
 for r in select m.* from public.meetings m where m.owner=p_owner and m.status='booked' and not m.logged and m.ends_at<now() and m.firm_id is not null loop
  update public.meetings set logged=true where id=r.id;
  if jsonb_array_length(r.guests)>0 and not exists(select 1 from jsonb_array_elements(r.guests) e where e->>'r'<>'declined') then continue; end if;
  if exists(select 1 from public.outreach o where o.firm_id=r.firm_id and o.channel in ('Call','Meeting') and o.happened_on=r.starts_at::date) then continue; end if;
  insert into public.outreach(firm_id,contact_id,happened_on,channel,by_email,source,external_id,notes,at) values(r.firm_id,r.contact_id,r.starts_at::date,'Meeting',r.owner,'calendar','meeting:'||r.id,r.title,r.starts_at);
 end loop;
 return jsonb_build_object('added',n); end $$;

-- Takes a time for a visitor, or says why not. One booking at a time for each person, so two visitors can't take the same time.
create function public.hold_slot(p_owner text, p_start timestamptz, p_end timestamptz, p_who text, p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare b public.booking_pages; i bigint; mk uuid; begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('booking:'||p_owner));
 select * into b from public.booking_pages where owner=p_owner and active; if b.owner is null then return jsonb_build_object('error','off'); end if;
 if (select count(*) from public.booking_tries where who=p_who and at>now()-interval '1 day')>=5 or (select count(*) from public.booking_tries where owner=p_owner and at>now()-interval '1 day')>=25
  or (select count(*) from public.meetings where owner=p_owner and status='booked' and source='booking' and lower(guest_email)=lower(p->>'email') and starts_at>now())>=2 then return jsonb_build_object('error','limit'); end if;
 if exists(select 1 from public.meetings where owner=p_owner and (status='booked' or (status='held' and created_at>now()-interval '3 minutes'))
   and starts_at<p_end+make_interval(mins=>b.gap_minutes) and ends_at>p_start-make_interval(mins=>b.gap_minutes)) then return jsonb_build_object('error','taken'); end if;
 insert into public.booking_tries(owner,who) values(p_owner,p_who);
 insert into public.meetings(uid,title,starts_at,ends_at,status,owner,source,guest_name,guest_email,guest_firm,guest_phone,guest_note,guest_tz)
 values('held:'||gen_random_uuid(),p->>'title',p_start,p_end,'held',p_owner,'booking',p->>'name',lower(p->>'email'),p->>'firm',p->>'phone',p->>'note',p->>'tz') returning id,manage into i,mk;
 return jsonb_build_object('id',i,'manage',mk); end $$;
create function public.finish_booking(p_id bigint, p_uid text, p_event text, p_url text, p_join text) returns void language plpgsql security definer set search_path to '' as $$
declare m public.meetings; f bigint; c bigint; begin
 select * into m from public.meetings where id=p_id for update; if m.id is null then return; end if;
 select g.firm,g.contact into f,c from public.guest_match(m.guest_email) g;
 update public.meetings set uid=p_uid,event_id=p_event,event_url=p_url,join_url=p_join,status='booked',firm_id=coalesce(m.firm_id,f),contact_id=coalesce(m.contact_id,c),
  guests=case when m.guest_email is null then '[]' else jsonb_build_array(jsonb_build_object('e',m.guest_email,'n',m.guest_name,'r','needsAction')) end where id=p_id;
 perform public.meeting_status(coalesce(m.firm_id,f),coalesce(m.contact_id,c)); end $$;
create function public.move_booking(p_id bigint, p_start timestamptz, p_end timestamptz) returns boolean language plpgsql security definer set search_path to '' as $$
declare m public.meetings; g int; begin
 select * into m from public.meetings where id=p_id and status='booked'; if m.id is null then return false; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('booking:'||m.owner));
 select gap_minutes into g from public.booking_pages where owner=m.owner;
 if exists(select 1 from public.meetings where owner=m.owner and id<>p_id and event_id is distinct from m.event_id and (status='booked' or (status='held' and created_at>now()-interval '3 minutes')) and starts_at<p_end+make_interval(mins=>coalesce(g,0)) and ends_at>p_start-make_interval(mins=>coalesce(g,0))) then return false; end if;
 update public.meetings set starts_at=p_start,ends_at=p_end where id=p_id; return true; end $$;
revoke execute on function public.guest_match(text),public.meeting_status(bigint,bigint),public.sync_meetings(text,jsonb),public.hold_slot(text,timestamptz,timestamptz,text,jsonb),public.finish_booking(bigint,text,text,text,text),public.move_booking(bigint,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.sync_meetings(text,jsonb),public.hold_slot(text,timestamptz,timestamptz,text,jsonb),public.finish_booking(bigint,text,text,text,text),public.move_booking(bigint,timestamptz,timestamptz),public.meeting_status(bigint,bigint),public.guest_match(text) to service_role;

-- Tables made by a migration belong to postgres, so the server key needs these spelled out.
grant select,insert,update,delete on public.meetings,public.booking_pages,public.booking_tries to service_role;
do $$ begin execute replace(pg_get_functiondef('backup.snapshot'::regproc),'''mail_settings'',','''mail_settings'',''meetings'',''booking_pages'','); end $$;
select cron.schedule('calendar-sync','7-59/15 * * * *',$$select net.http_post(url:='https://mufmcxwekkpwwhbnlqgo.supabase.co/functions/v1/calendar', headers:=jsonb_build_object('Content-Type','application/json','x-cron-key',(select value from public.app_secrets where name='gmail_cron')), body:='{"action":"cron"}'::jsonb, timeout_milliseconds:=120000) where exists(select 1 from public.gmail_accounts where scopes like '%calendar.events%')$$);
select cron.schedule('trim-booking-tries','45 2 * * *','delete from public.booking_tries where at<now()-interval ''7 days''');
