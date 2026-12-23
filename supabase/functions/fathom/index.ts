// Call notes from Fathom. Each teammate pastes their own Fathom key; it is encrypted, only ever used here, and only to read.
// The database decides which firm a call belongs to. Deployed with verify_jwt off so the timer can call it; every route does
// its own check (signed-in teammate or cron key).
import { createClient } from "jsr:@supabase/supabase-js@2";
const ORIGIN = "https://links-global.github.io", DOMAIN = "@linksglobalpartners.com", API = "https://api.fathom.ai/external/v1/meetings?";
const env = (k: string) => Deno.env.get(k) ?? "";
const cors = { "Access-Control-Allow-Origin": ORIGIN, "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Cache-Control": "no-store" };
const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)), un64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function key() {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("fathom-key:" + env("SUPABASE_SERVICE_ROLE_KEY")));
  return crypto.subtle.importKey("raw", h, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function seal(t: string) { const iv = crypto.getRandomValues(new Uint8Array(12)); return b64(iv) + "." + b64(new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(), new TextEncoder().encode(t)))); }
async function open(s: string) { const [iv, d] = s.split(".").map(un64); return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, await key(), d)); }

class Oops extends Error { constructor(m: string, public again = false) { super(m); } }
const REFUSED = "Fathom didn't accept the key. Please connect Fathom again.";
async function meetings(k: string, q: Record<string, string>) {
  const r = await fetch(API + new URLSearchParams(q), { headers: { "X-Api-Key": k }, signal: AbortSignal.timeout(40000) }).catch(() => null);
  if (r?.ok) return r.json();
  console.error("fathom", r?.status);
  if (r?.status === 401 || r?.status === 403) throw new Oops(REFUSED, true);
  throw new Oops(r?.status === 429 ? "Fathom is busy. We will try again shortly." : "Fathom is not responding. We will try again shortly.");
}

// Fathom writes its notes in Markdown with a link on nearly every line. The app shows plain text, so keep only the words.
export function plain(md: string) {
  return md.replace(/\r/g, "").replace(/!?\[((?:[^\[\]]|\[[^\[\]]*\])*)\]\([^()\s]*(?:\([^()]*\)[^()\s]*)*\)/g, "$1").replace(/\\([\\`*_{}\[\]()#+.!~<>&|-])/g, "$1").replace(/\*\*|__/g, "")
    .split("\n").map((l) => l.replace(/^(\s*)[*+-]\s+/, "$1- ").trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
const cut = (s: string, n: number) => { if (s.length <= n) return s; const t = s.slice(0, n - 1), i = t.lastIndexOf("\n"); return (i > n / 2 ? t.slice(0, i) : t).trimEnd() + "…"; };
// For the firm's history: why they met and the key points. The full notes are one press away.
export function brief(text: string) {
  const parts = text.split(/^#{1,2} +/m).filter((x) => x.trim()), pick = parts.filter((x) => /^(meeting purpose|key takeaways)/i.test(x)).map((x) => x.replace(/^.*\n+/, "").trim());
  return cut((pick.length ? pick.join("\n") : text).replace(/^#+ */gm, "").replace(/\n{2,}/g, "\n").trim(), 1200);
}
const mail = (s: unknown) => { const e = String(s ?? "").trim().toLowerCase(); return /^[^\s@<>,;:"']+@[^\s@<>,;:"']+\.[a-z]{2,24}$/.test(e) ? e : ""; };

export function shape(m: any) {
  const all = m.calendar_invitees ?? [], guests = all.filter((g: any) => g.is_external !== false && !mail(g.email).endsWith(DOMAIN)).slice(0, 40).map((g: any) => ({ e: mail(g.email), n: String(g.name ?? g.matched_speaker_display_name ?? "").slice(0, 120) })).filter((g: any) => g.e || g.n);
  // Our own team calls stay out. A call with no invitation at all might be with anyone, so its owner is asked.
  if (all.length && !guests.length) return null;
  const s = m.default_summary?.markdown_formatted; if (!s || !m.recording_id) return null; // notes not written yet: the next look picks it up
  const summary = cut(plain(String(s)), 20000), url = [m.url, m.share_url].find((u) => /^https:\/\/fathom\.video\/\S+$/.test(String(u))) ?? null, host = mail(m.recorded_by?.email);
  const actions = (m.action_items ?? []).filter((a: any) => !a.completed && a.description).slice(0, 30).map((a: any) => { const e = mail(a.assignee?.email); return { t: cut(plain(String(a.description)).replace(/\s+/g, " "), 300), who: String(a.assignee?.name ?? "").slice(0, 80), mine: !!e && (e === host || e.endsWith(DOMAIN)) }; });
  return { rec: String(m.recording_id), host, title: String(m.meeting_title || m.title || "Call"), start: m.recording_start_time ?? m.scheduled_start_time ?? m.created_at, end: m.recording_end_time ?? null, url, brief: brief(summary), summary: summary.replace(/^#+ */gm, ""), guests, actions };
}

async function sync(acc: any) {
  try {
    let k = ""; try { k = await open(acc.token); } catch { throw new Oops(REFUSED, true); }
    // Notes can land well after the call, so each look goes back three days. Calls already seen are skipped by the database.
    const since = new Date(acc.last_sync ? Date.parse(acc.last_sync) - 3 * 864e5 : Date.now() - 14 * 864e5).toISOString(), total = { filed: 0, waiting: 0 };
    let cursor = "";
    for (let i = 0; i < 20; i++) {
      const l = await meetings(k, { created_after: since, include_summary: "true", include_action_items: "true", ...(cursor ? { cursor } : {}) });
      const rows = (l.items ?? []).map(shape).filter(Boolean);
      if (rows.length) {
        const { data, error } = await sb.rpc("sync_calls", { p_owner: acc.owner, p: rows });
        if (error) { console.error("sync_calls", error.message); throw new Oops("The call notes could not be saved. We will try again."); }
        total.filed += data.filed; total.waiting += data.waiting;
      }
      cursor = l.next_cursor ?? ""; if (!cursor) break;
    }
    if (cursor) throw new Oops("There were too many calls to read at once. We will carry on shortly.");
    await sb.from("fathom_accounts").update({ last_sync: new Date().toISOString(), last_error: null }).eq("owner", acc.owner);
    return total;
  } catch (e) {
    const error = e instanceof Oops ? e.message : "The call notes could not be read. We will try again."; if (!(e instanceof Oops)) console.error(String(e));
    await sb.from("fathom_accounts").update({ last_error: error }).eq("owner", acc.owner);
    return { error };
  }
}

// The site answers on GitHub's address and on Links' own, so the reply names whichever one asked.
const OURS = /^https:\/\/(links-global\.github\.io|[a-z0-9-]+\.linksglobalpartners\.com)$/;
const serve = (h: (req: Request) => Promise<Response>) => Deno.serve(async (req) => { const r = await h(req), o = req.headers.get("Origin") ?? ""; if (OURS.test(o)) r.headers.set("Access-Control-Allow-Origin", o); r.headers.set("Vary", "Origin"); return r; });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Unknown request." }, 405);
  const input = await req.json().catch(() => ({})), action = input?.action;
  if (action === "cron") {
    const { data: k } = await sb.from("app_secrets").select("value").eq("name", "gmail_cron").single();
    if (!k?.value || req.headers.get("x-cron-key") !== k.value) return reply({ error: "no" }, 401);
    const { data: all } = await sb.from("fathom_accounts").select("*"), due = (all ?? []).filter((a: any) => a.last_error !== REFUSED);
    await Promise.all(due.map(sync));
    return reply({ accounts: due.length });
  }
  const auth = req.headers.get("Authorization") ?? "", { data: u } = await sb.auth.getUser(auth.replace(/^Bearer /i, "")), email = u?.user?.email?.toLowerCase();
  if (!email || !u.user!.email_confirmed_at || !email.endsWith(DOMAIN)) return reply({ error: "Please sign in again." }, 401);
  const { data: team } = await createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), { global: { headers: { Authorization: auth } } }).rpc("is_team");
  if (team !== true) return reply({ error: "Please sign in again." }, 401);
  const { data: acc } = await sb.from("fathom_accounts").select("*").eq("owner", email).maybeSingle();
  if (action === "status") return reply({ connected: !!acc, last_sync: acc?.last_sync ?? null, error: acc?.last_error ?? null });
  if (action === "connect") {
    const k = String(input.key ?? "").trim();
    if (!/^[\x21-\x7e]{16,300}$/.test(k)) return reply({ error: "That doesn't look like a Fathom key. Copy the whole key and paste it again." });
    try { await meetings(k, { created_after: new Date().toISOString() }); } catch (e) { return reply({ error: e instanceof Oops && e.again ? "Fathom didn't accept that key. Copy it again, or make a new one." : "Fathom is not responding. Please try again in a minute." }); }
    const { data: row, error } = await sb.from("fathom_accounts").upsert({ owner: email, token: await seal(k), connected_at: new Date().toISOString(), last_error: null }).select("*").single();
    if (error) { console.error(error.message); return reply({ error: "The key could not be saved. Please try again." }); }
    return reply({ ok: true, ...(await sync(row)) });
  }
  if (action === "sync") return acc ? reply(await sync(acc)) : reply({ error: "Connect Fathom first." });
  if (action === "disconnect") { await sb.from("fathom_accounts").delete().eq("owner", email); return reply({ ok: true }); }
  return reply({ error: "Unknown request." }, 400);
});
