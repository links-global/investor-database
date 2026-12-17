// Gmail connection. Uses the gmail.metadata scope, so it can see addresses, dates and labels but never the text of an email.
// Secrets: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET. Deployed with verify_jwt off because Google calls it back directly;
// every route does its own check (signed-in teammate, one-time state, or cron key).
import { createClient } from "jsr:@supabase/supabase-js@2";
const APP = "https://links-global.github.io/investor-database/";
const ORIGIN = "https://links-global.github.io";
const DOMAIN = "@linksglobalpartners.com";
const SCOPE = "openid email https://www.googleapis.com/auth/gmail.metadata";
const env = (k: string) => Deno.env.get(k) ?? "";
const SELF = () => env("SUPABASE_URL") + "/functions/v1/gmail";
const cors = { "Access-Control-Allow-Origin": ORIGIN, "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const back = (r: string) => new Response(null, { status: 302, headers: { Location: `${APP}?gmail=${r}#warm` } });
const admin = () => createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));

// Refresh tokens are encrypted before they are stored.
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)), un64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function key() {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("gmail-token:" + env("GOOGLE_CLIENT_SECRET")));
  return crypto.subtle.importKey("raw", h, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function seal(t: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return b64(iv) + "." + b64(new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(), new TextEncoder().encode(t))));
}
async function open(s: string) {
  const [iv, d] = s.split(".").map(un64);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, await key(), d));
}
const token = async (body: Record<string, string>) => {
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: env("GOOGLE_CLIENT_ID"), client_secret: env("GOOGLE_CLIENT_SECRET"), ...body }) });
  return { ok: r.ok, j: await r.json() };
};

async function callback(url: URL) {
  const sb = admin(), code = url.searchParams.get("code"), state = url.searchParams.get("state") ?? "";
  if (!code || !/^[0-9a-f-]{36}$/.test(state)) return back("cancelled");
  // Marking the state as used in the same step means a link works once only.
  const { data: st } = await sb.from("gmail_states").update({ used: true }).eq("state", state).eq("used", false).gte("created_at", new Date(Date.now() - 6e5).toISOString()).select("owner").maybeSingle();
  if (!st) return back("expired");
  const { ok, j } = await token({ grant_type: "authorization_code", code, redirect_uri: SELF() });
  if (!ok || !j.refresh_token) { console.error("token", j.error); return back("failed"); }
  if (!String(j.scope ?? "").includes("gmail.metadata")) return back("noscope");
  const p = await (await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", { headers: { Authorization: "Bearer " + j.access_token } })).json();
  if (String(p.emailAddress ?? "").toLowerCase() !== st.owner) return back("wrongaccount");
  const { error } = await sb.from("gmail_accounts").upsert({ owner: st.owner, token: await seal(j.refresh_token), connected_at: new Date().toISOString(), last_error: null });
  return back(error ? "failed" : "connected");
}

// Split an address header on commas that are outside quotes, then read "Name <address>" or a bare address.
const people = (h: string) => (h.match(/(?:"(?:[^"\\]|\\.)*"|[^",])+/g) ?? []).map((x) => {
  const m = x.match(/^(.*)<([^<>\s]+@[^<>\s]+)>/);
  return { name: (m?.[1] ?? "").replace(/"/g, "").trim(), email: (m?.[2] ?? x).trim().toLowerCase() };
}).filter((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.email));
const tidy = (n: string) => (/^[^,]+, [^,]+$/.test(n) ? n.split(", ").reverse().join(" ") : n).replace(/^'|'$/g, "");

// Where a long read has got to. Kept in the server-only app_secrets table so a big mailbox can be read over several runs.
const pkey = (o: string) => "gmail_progress:" + o;
async function progress(sb: any, owner: string) {
  const { data } = await sb.from("app_secrets").select("value").eq("name", pkey(owner)).maybeSingle();
  try { return data ? JSON.parse(data.value) : null; } catch { return null; }
}
const keep = (sb: any, owner: string, v: unknown) => sb.from("app_secrets").upsert({ name: pkey(owner), value: JSON.stringify(v) }, { onConflict: "name" });
const pause = (ms: number) => new Promise((z) => setTimeout(z, ms));
class Slow extends Error {}

// Google allows 6,000 units a minute per mailbox and reading one message costs 20, so this stays near 240 messages a minute.
const BATCH = 10, GAP = 2500, PAGE = 50;

async function sync(sb: any, acc: any, budget = 70000) {
  const t0 = Date.now(), total = { sent: 0, replies: 0, warm: 0 };
  const fail = async (m: string) => { await sb.from("gmail_accounts").update({ last_error: m }).eq("owner", acc.owner); return { error: m }; };
  const since = acc.last_mail ? Date.parse(acc.last_mail) - 36e5 : Date.now() - 365 * 864e5, cap = acc.last_mail ? 500 : 2000;
  const st = (await progress(sb, acc.owner)) ?? { label: "SENT", page: "", seen: 0, read: 0, newest: 0, since };
  if (st.busy > t0) return { ...total, more: true, busy: true, read: st.read };
  let rt = ""; try { rt = await open(acc.token); } catch { return fail("Please connect Gmail again."); }
  const t = await token({ grant_type: "refresh_token", refresh_token: rt });
  if (!t.ok) return fail(t.j.error === "invalid_grant" ? "Please connect Gmail again." : "Google is not responding. We will retry.");
  await keep(sb, acc.owner, { ...st, busy: t0 + budget + 30000 });

  const G = async (path: string) => {
    for (let i = 0; i < 3; i++) {
      const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/" + path, { headers: { Authorization: "Bearer " + t.j.access_token } });
      if (r.ok) return r.json();
      const why = (await r.text()).slice(0, 400);
      if (r.status === 404 && path.startsWith("messages/")) return null; // deleted since it was listed
      if (!(r.status === 429 || r.status >= 500 || (r.status === 403 && /rate ?limit|quota/i.test(why)))) throw new Error(`gmail ${r.status} ${why}`);
      if (Date.now() - t0 > budget) break;
      await pause(8000 * (i + 1));
    }
    throw new Slow("rate limit");
  };

  let done = false;
  try {
    while (!done && Date.now() - t0 < budget) {
      const l = await G(`messages?labelIds=${st.label}&maxResults=${PAGE}${st.page ? "&pageToken=" + st.page : ""}`), ids = (l?.messages ?? []).map((m: any) => m.id), rows: any[] = [];
      let old = false;
      for (let i = 0; i < ids.length && !old; i += BATCH) {
        const b0 = Date.now();
        const ms = await Promise.all(ids.slice(i, i + BATCH).map((id: string) => G(`messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject`)));
        for (const m of ms) {
          if (!m) continue;
          const at = +m.internalDate; if (at < st.since) { old = true; continue; }
          st.newest = Math.max(st.newest, at); st.read++;
          const h = (n: string) => m.payload?.headers?.find((x: any) => x.name.toLowerCase() === n)?.value ?? "";
          if (st.label === "SENT") { for (const p of [...people(h("to")), ...people(h("cc"))].slice(0, 20)) rows.push([m.id, "out", p.email, tidy(p.name), at]); }
          else {
            const f = people(h("from"))[0]; if (!f) continue;
            const li = /@(?:[\w-]+\.)?linkedin\.com$/.test(f.email) && h("subject").match(/^(.{3,80}?) (?:has )?accepted your invitation/i);
            if (li) rows.push([m.id, "linkedin", "", li[1].trim(), at]);
            else if (!/linkedin\.com$/.test(f.email)) rows.push([m.id, "in", f.email, tidy(f.name), at]);
          }
        }
        await pause(Math.max(0, GAP - (Date.now() - b0)));
      }
      if (rows.length) {
        const { data, error } = await sb.rpc("sync_email", { p_owner: acc.owner, p: rows });
        if (error) { console.error(error); await keep(sb, acc.owner, { ...st, busy: 0 }); return fail("The emails could not be saved. We will retry."); }
        for (const k of ["sent", "replies", "warm"] as const) total[k] += data[k];
      }
      // Each page is saved before moving on, so nothing is read twice after a stop.
      st.seen += ids.length; st.page = l?.nextPageToken ?? "";
      if (old || !st.page || st.seen >= cap) { if (st.label === "SENT") Object.assign(st, { label: "INBOX", page: "", seen: 0 }); else done = true; }
      await keep(sb, acc.owner, { ...st, busy: t0 + budget + 30000 });
    }
  } catch (e) {
    await keep(sb, acc.owner, { ...st, busy: 0 });
    if (!(e instanceof Slow)) { console.error(acc.owner, String(e)); return fail(/accessNotConfigured|has not been used/.test(String(e)) ? "The Gmail API is not switched on in Google Cloud." : "Gmail could not be read. We will retry."); }
  }
  if (!done) { await keep(sb, acc.owner, { ...st, busy: 0 }); await sb.from("gmail_accounts").update({ last_error: null }).eq("owner", acc.owner); return { ...total, more: true, read: st.read }; }
  await sb.from("app_secrets").delete().eq("name", pkey(acc.owner));
  await sb.from("gmail_accounts").update({ last_sync: new Date().toISOString(), last_mail: st.newest ? new Date(Math.max(st.newest, acc.last_mail ? Date.parse(acc.last_mail) : 0)).toISOString() : acc.last_mail, last_error: null }).eq("owner", acc.owner);
  return { ...total, read: st.read };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method === "GET") return callback(new URL(req.url));
  const sb = admin(), { action } = await req.json().catch(() => ({}));
  if (action === "cron") {
    const { data: k } = await sb.from("app_secrets").select("value").eq("name", "gmail_cron").single();
    if (!k?.value || req.headers.get("x-cron-key") !== k.value) return reply({ error: "no" }, 401);
    const { data: all } = await sb.from("gmail_accounts").select("*").order("last_sync", { nullsFirst: true }).limit(20);
    const due = (all ?? []).filter((a: any) => a.last_error !== "Please connect Gmail again."), n = due.length;
    await Promise.all(due.map((a: any) => sync(sb, a).catch((e) => console.error(a.owner, String(e)))));
    return reply({ accounts: n });
  }
  const { data: u } = await sb.auth.getUser((req.headers.get("Authorization") || "").replace(/^Bearer /i, "")), email = u?.user?.email?.toLowerCase();
  if (!email || !u.user.email_confirmed_at || !email.endsWith(DOMAIN)) return reply({ error: "Please sign in again." }, 401);
  const { data: acc } = await sb.from("gmail_accounts").select("*").eq("owner", email).maybeSingle();
  if (action === "status") return reply({ ready: !!(env("GOOGLE_CLIENT_ID") && env("GOOGLE_CLIENT_SECRET")), connected: !!acc, last_sync: acc?.last_sync ?? null, reading: acc ? (await progress(sb, email))?.read ?? null : null, error: acc?.last_error ?? null });
  if (action === "start") {
    if (!env("GOOGLE_CLIENT_ID") || !env("GOOGLE_CLIENT_SECRET")) return reply({ error: "Gmail isn't set up yet. The one-time Google setup comes first." });
    const { data: s, error } = await sb.from("gmail_states").insert({ owner: email }).select("state").single();
    if (error) return reply({ error: "Couldn't start the Gmail connection." });
    return reply({ url: "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({ client_id: env("GOOGLE_CLIENT_ID"), redirect_uri: SELF(), response_type: "code", scope: SCOPE, access_type: "offline", prompt: "consent", login_hint: email, state: s.state }) });
  }
  if (action === "sync") return acc ? reply(await sync(sb, acc)) : reply({ error: "Connect Gmail first." });
  if (action === "disconnect") {
    if (acc) { try { await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: await open(acc.token) }) }); } catch { /* the stored copy is removed either way */ } await sb.from("gmail_accounts").delete().eq("owner", email); await sb.from("app_secrets").delete().eq("name", pkey(email)); }
    return reply({ ok: true });
  }
  return reply({ error: "Unknown request." }, 400);
});
