// Google Calendar: brings in meetings with known firms, books meetings for the team, and runs the public booking page.
// calendar.events.owned lets it see and change events on the person's own calendar only. The connection is the one made by the
// gmail function, and the secrets are the same. Deployed with verify_jwt off because investors aren't signed in; every route
// does its own check (signed-in teammate, cron key, or a booking page that its owner has switched on).
import { createClient } from "jsr:@supabase/supabase-js@2";
import { busyFrom, slots, type Page } from "./slots.ts";
const ORIGIN = "https://links-global.github.io", APP = ORIGIN + "/investor-database/", DOMAIN = "@linksglobalpartners.com";
const env = (k: string) => Deno.env.get(k) ?? "";
const cors = { "Access-Control-Allow-Origin": ORIGIN, "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Cache-Control": "no-store" };
const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const un64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), iso = (ms: number) => new Date(ms).toISOString();
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, EMAIL = /^[^\s@<>,;:"']+@[^\s@<>,;:"']+\.[a-z]{2,24}$/i;
class Oops extends Error { constructor(m: string, public link = "", public reconnect = false) { super(m); } }
// Google is connected once for email and calendar together. The gmail function receives the answer and stores it.
const SCOPE = "openid email https://www.googleapis.com/auth/gmail.metadata https://www.googleapis.com/auth/gmail.compose https://www.googleapis.com/auth/calendar.events.owned";
// Somebody who lets the app show replies from people in their outreach has gmail.readonly in place of gmail.metadata, and keeps it when they reconnect.
const scopes = (a: any, read: unknown) => read === true || String(a?.scopes ?? "").includes("gmail.readonly") ? SCOPE.replace("gmail.metadata", "gmail.readonly") : SCOPE;
const canMeet = (a: any) => String(a?.scopes ?? "").includes("calendar.events");

// Same encryption as the gmail function, which stores the connection.
async function auth(acc: any) {
  if (!canMeet(acc)) throw new Oops("Reconnect Google so the app can use your calendar.", "", true);
  let rt = "";
  try {
    const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("gmail-token:" + env("GOOGLE_CLIENT_SECRET"))), key = await crypto.subtle.importKey("raw", h, "AES-GCM", false, ["decrypt"]), [iv, d] = acc.token.split(".").map(un64);
    rt = new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, d));
  } catch { throw new Oops("Please reconnect Google.", "", true); }
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: env("GOOGLE_CLIENT_ID"), client_secret: env("GOOGLE_CLIENT_SECRET"), grant_type: "refresh_token", refresh_token: rt }) }), j = await r.json();
  if (!r.ok) throw new Oops(j.error === "invalid_grant" ? "Please reconnect Google." : "Google is not responding. Please try again.", "", j.error === "invalid_grant");
  return { Authorization: "Bearer " + j.access_token, "Content-Type": "application/json" };
}
async function google(h: Record<string, string>, path: string, method = "GET", body?: unknown) {
  const r = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events" + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  if (r.ok) return r.status === 204 ? {} : r.json();
  if ((r.status === 404 || r.status === 410) && method === "DELETE") return {};
  const why = (await r.text()).slice(0, 1500); console.error("calendar", method, r.status, why.slice(0, 300));
  if (/accessNotConfigured|SERVICE_DISABLED|has not been used/.test(why)) throw new Oops("The Google Calendar API is not switched on for this app's Google project.", why.match(/https:\/\/console\.[^\s"\\]+/)?.[0] ?? "");
  if (r.status === 401 || r.status === 403) throw new Oops("Google didn't allow that. Reconnect Google and tick every box.", "", true);
  throw new Oops("Google Calendar is not responding. Please try again.");
}
async function events(h: Record<string, string>, from: number, to: number, deleted = false) {
  const out: any[] = []; let page = "";
  for (let i = 0; i < 12; i++) {
    const l = await google(h, "?" + new URLSearchParams({ singleEvents: "true", maxResults: "1000", timeMin: iso(from), timeMax: iso(to), showDeleted: String(deleted), fields: "nextPageToken,items(id,iCalUID,status,summary,start,end,transparency,visibility,eventType,hangoutLink,location,htmlLink,originalStartTime,recurringEventId,organizer(self),attendees(email,displayName,self,resource,responseStatus))", ...(page ? { pageToken: page } : {}) }));
    out.push(...(l.items ?? [])); page = l.nextPageToken ?? ""; if (!page) return out;
  }
  // A part-read calendar would show busy times as free, so stop rather than guess.
  throw new Oops("There is too much in this calendar to read at once.");
}
const joinUrl = (e: any) => e.hangoutLink ?? String(e.location ?? "").match(/https:\/\/[\w.-]*(?:zoom\.us|teams\.microsoft\.com|teams\.live\.com|meet\.google\.com|webex\.com)\/\S+/)?.[0] ?? null;
// Every occurrence of a repeating meeting shares one calendar id, so its original time is added to tell them apart.
const uidOf = (e: any) => e.iCalUID + (e.recurringEventId ? "_" + (e.originalStartTime?.dateTime ?? e.originalStartTime?.date ?? "") : "");

async function sync(acc: any) {
  try {
    const h = await auth(acc), all = await events(h, Date.now() - (acc.calendar_sync ? 14 : 365) * 864e5, Date.now() + 180 * 864e5, true);
    const rows = all.filter((e) => e.eventType === undefined || e.eventType === "default" || e.eventType === "fromGmail").flatMap((e): any[] => {
      const me = e.attendees?.find((a: any) => a.self);
      if (e.status === "cancelled" || me?.responseStatus === "declined") return [{ id: e.id, off: true }];
      const guests = (e.attendees ?? []).filter((a: any) => !a.self && !a.resource && a.email && !a.email.toLowerCase().endsWith(DOMAIN) && !a.email.endsWith("calendar.google.com")).slice(0, 40).map((a: any) => ({ e: a.email.toLowerCase(), n: a.displayName ?? "", r: a.responseStatus }));
      if (!e.start?.dateTime || !e.iCalUID || Date.parse(e.end.dateTime) <= Date.parse(e.start.dateTime)) return [];
      return [{ uid: uidOf(e), id: e.id, title: e.summary ?? "", start: e.start.dateTime, end: e.end.dateTime, private: ["private", "confidential"].includes(e.visibility), mine: e.organizer?.self === true, url: e.htmlLink ?? null, join: joinUrl(e), guests }];
    });
    let added = 0;
    for (let i = 0; i < Math.max(1, rows.length); i += 300) {
      const { data, error } = await sb.rpc("sync_meetings", { p_owner: acc.owner, p: rows.slice(i, i + 300) });
      if (error) { console.error(error.message); throw new Oops("The meetings could not be saved. We will retry."); } added += data.added;
    }
    await sb.from("gmail_accounts").update({ calendar_sync: iso(Date.now()), calendar_error: null }).eq("owner", acc.owner);
    return { added };
  } catch (e) {
    if (!(e instanceof Oops)) console.error(acc.owner, String(e));
    const m = e instanceof Oops ? e.message : "Your calendar could not be read. We will retry.";
    await sb.from("gmail_accounts").update({ calendar_error: m }).eq("owner", acc.owner); return { error: m, link: e instanceof Oops ? e.link : "" };
  }
}
const account = async (owner: string) => (await sb.from("gmail_accounts").select("*").eq("owner", owner).maybeSingle()).data;

/* ---------- the public booking page ---------- */
const PUBLIC = (p: any) => ({ name: p.name, intro: p.intro ?? "", minutes: p.minutes, place: p.place, tz: p.tz });
const recent = new Map<string, { at: number; list: number[] }>();
async function free(p: Page & { owner: string }, h: Record<string, string> | null, skip = 0) {
  const c = recent.get(p.owner); if (!h && c && Date.now() - c.at < 60000) return c.list;
  h ??= await auth(await account(p.owner));
  const now = Date.now(), to = now + (p.ahead_days + 2) * 864e5;
  const [ev, { data: m, error }] = await Promise.all([events(h, now - 864e5, to), sb.from("meetings").select("id,event_id,starts_at,ends_at,status,source,created_at").eq("owner", p.owner).neq("status", "cancelled").gt("ends_at", iso(now)).limit(1000)]);
  if (error) throw new Error(error.message);
  const mine = m.filter((x: any) => x.id !== skip && (x.status === "booked" || Date.now() - Date.parse(x.created_at) < 180000)), moved = m.find((x: any) => x.id === skip)?.event_id;
  const busy = [...busyFrom(ev.filter((e) => !moved || e.id !== moved), p.tz), ...mine.map((x: any) => [Date.parse(x.starts_at), Date.parse(x.ends_at)] as [number, number])];
  const list = slots(p, busy, mine.filter((x: any) => x.source === "booking").map((x: any) => Date.parse(x.starts_at)), now);
  if (!skip) recent.set(p.owner, { at: now, list });
  return list;
}
// Names go into the invitation, so anything that could carry a link or a message is taken out.
const clean = (s: unknown, n: number) => String(s ?? "").normalize("NFKC").replace(/[^\p{L}\p{M}\p{N} .,'’&()\-]/gu, " ").replace(/\.(?=\S)/g, ". ").replace(/\s+/g, " ").trim().slice(0, n);
const note = (s: unknown, n: number) => String(s ?? "").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim().slice(0, n);
const zone = (s: unknown) => { try { new Intl.DateTimeFormat("en", { timeZone: String(s) }); return String(s).slice(0, 60); } catch { return null; } };
const describe = (req: Request, mk: string) => { const o = req.headers.get("Origin") ?? ""; return `Need to change the time or cancel?\n${o !== ORIGIN && OURS.test(o) ? o + "/" : APP}book?m=${mk}`; };
const NOPE = { error: "This booking page isn't available. Please ask your contact at Links Global Partners for a new link." };
const GONE = "Sorry, that time has just been taken. Please choose another.";
// Who is booking is kept only as a scrambled code, to stop one place filling the diary.
const scramble = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(env("SUPABASE_SERVICE_ROLE_KEY").slice(-24) + s))).slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join("");

async function visitor(b: any, req: Request) {
  if (typeof b.k === "string") {
    const { data: p } = await sb.from("booking_pages").select("*").eq("slug", b.k.toLowerCase()).eq("active", true).maybeSingle();
    if (!p) return reply(NOPE, 404);
    if (b.start === undefined) return reply({ page: PUBLIC(p), slots: (await free(p, null)).map(iso) });
    if (b.website) return reply({ ok: true }); // a field people can't see, which only form-filling robots complete
    const name = clean(b.name, 60), firm = clean(b.firm, 80), email = String(b.email ?? "").trim(), phone = String(b.phone ?? "").replace(/[^+\d ()-]/g, "").trim().slice(0, 24), at = Date.parse(b.start);
    if (name.length < 2) return reply({ error: "Please enter your name." }, 400);
    if (email.length > 160 || !EMAIL.test(email)) return reply({ error: "Please check your email address." }, 400);
    if (p.place === "phone" && phone.replace(/\D/g, "").length < 7) return reply({ error: "Please enter the number to call you on." }, 400);
    const h = await auth(await account(p.owner));
    if (!(await free(p, h)).includes(at)) return reply({ error: GONE, taken: true }, 409);
    const end = at + p.minutes * 60000, title = `${name} and ${p.name}, Links Global Partners`, who = await scramble((req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim());
    const { data: hold, error } = await sb.rpc("hold_slot", { p_owner: p.owner, p_start: iso(at), p_end: iso(end), p_who: who, p: { name, email, firm, phone, note: note(b.note, 600), tz: zone(b.tz), title } });
    if (error) throw new Error(error.message);
    if (hold.error) return hold.error === "taken" ? reply({ error: GONE, taken: true }, 409) : hold.error === "limit" ? reply({ error: "That's as many bookings as we can take from here today. Please email your contact at Links Global Partners." }, 429) : reply(NOPE, 404);
    let e: any;
    try {
      e = await google(h, "?conferenceDataVersion=1&sendUpdates=all", "POST", { summary: title, description: describe(req, hold.manage), start: { dateTime: iso(at), timeZone: p.tz }, end: { dateTime: iso(end), timeZone: p.tz }, attendees: [{ email, displayName: name }], guestsCanInviteOthers: true,
        ...(p.place === "meet" ? { conferenceData: { createRequest: { requestId: hold.manage, conferenceSolutionKey: { type: "hangoutsMeet" } } } } : { location: `${p.name} will call ${phone}` }) });
    } catch (x) { await sb.from("meetings").delete().eq("id", hold.id).eq("status", "held"); throw x; }
    recent.delete(p.owner);
    const { error: e2 } = await sb.rpc("finish_booking", { p_id: hold.id, p_uid: e.iCalUID, p_event: e.id, p_url: e.htmlLink ?? null, p_join: e.hangoutLink ?? null }); if (e2) console.error(e2.message);
    return reply({ ok: true, start: iso(at), end: iso(end), join: e.hangoutLink ?? null, manage: hold.manage, email });
  }
  if (!UUID.test(b.m ?? "")) return reply(NOPE, 404);
  const { data: m } = await sb.from("meetings").select("id,event_id,starts_at,ends_at,status,owner,guest_name").eq("manage", b.m).eq("source", "booking").maybeSingle();
  if (!m || m.status === "held") return reply(NOPE, 404);
  const { data: p } = await sb.from("booking_pages").select("*").eq("owner", m.owner).single(), gone = m.status === "cancelled", past = Date.parse(m.starts_at) < Date.now();
  if (b.cancel) {
    if (gone || past) return reply({ error: gone ? "This meeting is already cancelled." : "This meeting has already started." }, 409);
    await google(await auth(await account(m.owner)), `/${encodeURIComponent(m.event_id)}?sendUpdates=all`, "DELETE");
    await sb.from("meetings").update({ status: "cancelled" }).eq("id", m.id); recent.delete(m.owner); return reply({ ok: true });
  }
  if (b.start !== undefined) {
    if (gone || past) return reply({ error: "This meeting can no longer be moved. Please book a new one." }, 409);
    const at = Date.parse(b.start), h = await auth(await account(m.owner));
    if (!(await free(p, h, m.id)).includes(at)) return reply({ error: GONE, taken: true }, 409);
    const end = at + p.minutes * 60000, { data: ok, error } = await sb.rpc("move_booking", { p_id: m.id, p_start: iso(at), p_end: iso(end) }); if (error) throw new Error(error.message);
    if (!ok) return reply({ error: GONE, taken: true }, 409);
    try { await google(h, `/${encodeURIComponent(m.event_id)}?sendUpdates=all`, "PATCH", { start: { dateTime: iso(at), timeZone: p.tz }, end: { dateTime: iso(end), timeZone: p.tz } }); }
    catch (x) { await sb.from("meetings").update({ starts_at: m.starts_at, ends_at: m.ends_at }).eq("id", m.id); throw x; }
    recent.delete(m.owner); return reply({ ok: true, start: iso(at), end: iso(end) });
  }
  return reply({ page: PUBLIC(p), meeting: { start: m.starts_at, end: m.ends_at, cancelled: gone, past }, slots: gone || past || !p.active ? [] : (await free(p, null, m.id)).map(iso) });
}

/* ---------- the team ---------- */
async function create(email: string, acc: any, b: any) {
  const at = Date.parse(b.start), mins = [15, 30, 45, 60, 90].includes(+b.minutes) ? +b.minutes : 30, end = at + mins * 60000, title = note(b.title, 200).replace(/\s+/g, " ");
  if (!(at > Date.now())) return { error: "Choose a time in the future." };
  if (!title) return { error: "Give the meeting a title." };
  const { data: c }: { data: any } = b.contact_id ? await sb.from("contacts").select("id,name,email,firm_id,do_not_contact").eq("id", +b.contact_id).maybeSingle() : { data: null };
  const { data: f } = await sb.from("firms").select("id,name").eq("id", +(c?.firm_id ?? b.firm_id)).maybeSingle(); if (!f) return { error: "That firm can't be found." };
  if (b.invite && (!c?.email || !EMAIL.test(c.email))) return { error: "There's no email address to invite." };
  if (b.invite && c.do_not_contact) return { error: `${c.name} is marked do not contact.` };
  const h = await auth(acc), clash = b.force ? [] : (await events(h, at - 864e5, end + 864e5)).filter((e) => busyFrom([e], "Europe/London").some(([s, x]) => s < end && x > at));
  if (clash.length) return { clash: clash.slice(0, 3).map((e) => e.summary ?? "Something in your calendar") };
  const e = await google(h, `?conferenceDataVersion=1&sendUpdates=${b.invite ? "all" : "none"}`, "POST", { summary: title, start: { dateTime: iso(at) }, end: { dateTime: iso(end) }, ...(b.invite ? { attendees: [{ email: c.email, displayName: c.name }] } : {}), ...(b.meet ? { conferenceData: { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: "hangoutsMeet" } } } } : {}) });
  const { error } = await sb.from("meetings").insert({ uid: e.iCalUID, event_id: e.id, firm_id: f.id, contact_id: c?.id ?? null, title, starts_at: iso(at), ends_at: iso(end), join_url: e.hangoutLink ?? null, event_url: e.htmlLink ?? null, owner: email, source: "app", guests: b.invite ? [{ e: c.email.toLowerCase(), n: c.name, r: "needsAction" }] : [] });
  if (error) { console.error(error.message); return { error: "It's in your calendar, but couldn't be saved here." }; }
  recent.delete(email); await sb.rpc("meeting_status", { p_firm: f.id, p_contact: c?.id ?? null }); return { ok: true };
}

// The site answers on GitHub's address and on Links' own, so the reply names whichever one asked.
const OURS = /^https:\/\/(links-global\.github\.io|[a-z0-9-]+\.linksglobalpartners\.com)$/;
const serve = (h: (req: Request) => Promise<Response>) => Deno.serve(async (req) => { const r = await h(req), o = req.headers.get("Origin") ?? ""; if (OURS.test(o)) r.headers.set("Access-Control-Allow-Origin", o); r.headers.set("Vary", "Origin"); return r; });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "no" }, 405);
  const text = await req.text(); if (text.length > 6000) return reply({ error: "no" }, 413);
  let b: any; try { b = JSON.parse(text); } catch { return reply({ error: "no" }, 400); }
  if (!b || typeof b !== "object") return reply({ error: "no" }, 400);
  try {
    if (b.action === undefined) {
      try { return await visitor(b, req); }
      // Visitors never see what went wrong inside.
      catch (e) { console.error("booking", String(e)); return reply({ error: "Booking isn't working just now. Please try again in a few minutes, or reply to your contact's email." }, 503); }
    }
    if (b.action === "cron") {
      const { data: k } = await sb.from("app_secrets").select("value").eq("name", "gmail_cron").single();
      if (!k?.value || req.headers.get("x-cron-key") !== k.value) return reply({ error: "no" }, 401);
      const { data: all } = await sb.from("gmail_accounts").select("*").like("scopes", "%calendar.events%").limit(20);
      await Promise.all((all ?? []).filter((a: any) => a.calendar_error !== "Please reconnect Google.").map(sync)); return reply({ accounts: all?.length ?? 0 });
    }
    const head = req.headers.get("Authorization") || "", { data: u } = await sb.auth.getUser(head.replace(/^Bearer /i, "")), email = u?.user?.email?.toLowerCase();
    if (!email || !u.user!.email_confirmed_at || !email.endsWith(DOMAIN)) return reply({ error: "Please sign in again." }, 401);
    const { data: team } = await createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), { global: { headers: { Authorization: head } } }).rpc("is_team");
    if (team !== true) return reply({ error: "Please sign in again." }, 401);
    const acc = await account(email);
    if (b.action === "status") return reply({ connected: !!acc, can_meet: canMeet(acc), last_sync: acc?.calendar_sync ?? null, error: acc?.calendar_error ?? null });
    if (b.action === "start") {
      const { data: s, error } = await sb.from("gmail_states").insert({ owner: email }).select("state").single();
      if (error || !env("GOOGLE_CLIENT_ID")) return reply({ error: "Couldn't start the Google connection." });
      return reply({ url: "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({ client_id: env("GOOGLE_CLIENT_ID"), redirect_uri: env("SUPABASE_URL") + "/functions/v1/gmail", response_type: "code", scope: scopes(acc, b.read), access_type: "offline", prompt: "consent", login_hint: email, state: s.state }) });
    }
    if (!acc) return reply({ error: "Connect Google first.", reconnect: true });
    if (b.action === "sync") return reply(canMeet(acc) ? await sync(acc) : { error: "Reconnect Google so the app can use your calendar.", reconnect: true });
    if (b.action === "create") return reply(await create(email, acc, b));
    if (b.action === "cancel") {
      const { data: m } = await sb.from("meetings").select("id,event_id,owner").eq("id", +b.id).eq("status", "booked").maybeSingle();
      if (!m || m.owner !== email) return reply({ error: "Only the person whose meeting it is can cancel it." });
      await google(await auth(acc), `/${encodeURIComponent(m.event_id)}?sendUpdates=all`, "DELETE"); await sb.from("meetings").update({ status: "cancelled" }).eq("event_id", m.event_id).eq("owner", email); recent.delete(email); return reply({ ok: true });
    }
    return reply({ error: "Unknown request." }, 400);
  } catch (e) {
    if (e instanceof Oops) return reply({ error: e.message, link: e.link, reconnect: e.reconnect });
    console.error(String(e)); return reply({ error: "Something went wrong. Please try again." });
  }
});
