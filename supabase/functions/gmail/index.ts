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

async function sync(sb: any, acc: any) {
  const started = Date.now(), fail = async (m: string) => { await sb.from("gmail_accounts").update({ last_error: m }).eq("owner", acc.owner); return { error: m }; };
  let rt = ""; try { rt = await open(acc.token); } catch { return fail("Please connect Gmail again."); }
  const t = await token({ grant_type: "refresh_token", refresh_token: rt });
  if (!t.ok) return fail(t.j.error === "invalid_grant" ? "Please connect Gmail again." : "Google is not responding. We will retry.");
  const G = async (path: string) => {
    for (let i = 0; i < 4; i++) {
      const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/" + path, { headers: { Authorization: "Bearer " + t.j.access_token } });
      if (r.ok) return r.json();
      if (r.status !== 429 && r.status < 500 && r.status !== 403) throw new Error("gmail " + r.status);
      await new Promise((z) => setTimeout(z, 600 * 2 ** i));
    }
    throw new Error("gmail busy");
  };
  // First run looks back a year. Later runs start an hour before the newest mail already seen.
  const since = acc.last_mail ? Date.parse(acc.last_mail) - 36e5 : Date.now() - 365 * 864e5, cap = acc.last_mail ? 500 : 2000;
  const rows: any[] = []; let newest = acc.last_mail ? Date.parse(acc.last_mail) : 0;
  try {
    for (const label of ["SENT", "INBOX"]) {
      let page = "", seen = 0, done = false;
      while (!done && seen < cap) {
        const l = await G(`messages?labelIds=${label}&maxResults=100${page ? "&pageToken=" + page : ""}`), ids = (l.messages ?? []).map((m: any) => m.id);
        for (let i = 0; i < ids.length; i += 20) {
          const ms = await Promise.all(ids.slice(i, i + 20).map((id: string) => G(`messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject`)));
          for (const m of ms) {
            const at = +m.internalDate; if (at < since) { done = true; continue; }
            newest = Math.max(newest, at);
            const h = (n: string) => m.payload?.headers?.find((x: any) => x.name.toLowerCase() === n)?.value ?? "";
            if (label === "SENT") { for (const p of [...people(h("to")), ...people(h("cc"))].slice(0, 20)) rows.push([m.id, "out", p.email, tidy(p.name), at]); }
            else {
              const f = people(h("from"))[0]; if (!f) continue;
              const li = /@(?:[\w-]+\.)?linkedin\.com$/.test(f.email) && h("subject").match(/^(.{3,80}?) (?:has )?accepted your invitation/i);
              if (li) rows.push([m.id, "linkedin", "", li[1].trim(), at]);
              else if (!/linkedin\.com$/.test(f.email)) rows.push([m.id, "in", f.email, tidy(f.name), at]);
            }
          }
        }
        seen += ids.length; page = l.nextPageToken ?? ""; if (!page || !ids.length) done = true;
        if (Date.now() - started > 100000) throw new Error("gmail slow");
      }
    }
  } catch (e) { console.error(acc.owner, String(e)); return fail("Gmail is busy. We will retry shortly."); }
  const { data, error } = await sb.rpc("sync_email", { p_owner: acc.owner, p: rows });
  if (error) { console.error(error); return fail("The emails could not be saved. We will retry."); }
  await sb.from("gmail_accounts").update({ last_sync: new Date().toISOString(), last_mail: newest ? new Date(newest).toISOString() : acc.last_mail, last_error: null }).eq("owner", acc.owner);
  return data;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method === "GET") return callback(new URL(req.url));
  const sb = admin(), { action } = await req.json().catch(() => ({}));
  if (action === "cron") {
    const { data: k } = await sb.from("app_secrets").select("value").eq("name", "gmail_cron").single();
    if (!k?.value || req.headers.get("x-cron-key") !== k.value) return reply({ error: "no" }, 401);
    const { data: all } = await sb.from("gmail_accounts").select("*").order("last_sync", { nullsFirst: true }).limit(20);
    const t0 = Date.now(); let n = 0;
    for (const a of all ?? []) { if (Date.now() - t0 > 60000) break; if (a.last_error === "Please connect Gmail again.") continue; await sync(sb, a); n++; }
    return reply({ accounts: n });
  }
  const { data: u } = await sb.auth.getUser((req.headers.get("Authorization") || "").replace(/^Bearer /i, "")), email = u?.user?.email?.toLowerCase();
  if (!email || !u.user.email_confirmed_at || !email.endsWith(DOMAIN)) return reply({ error: "Please sign in again." }, 401);
  const { data: acc } = await sb.from("gmail_accounts").select("*").eq("owner", email).maybeSingle();
  if (action === "status") return reply({ ready: !!(env("GOOGLE_CLIENT_ID") && env("GOOGLE_CLIENT_SECRET")), connected: !!acc, last_sync: acc?.last_sync ?? null, error: acc?.last_error ?? null });
  if (action === "start") {
    if (!env("GOOGLE_CLIENT_ID") || !env("GOOGLE_CLIENT_SECRET")) return reply({ error: "Gmail isn't set up yet. The one-time Google setup comes first." });
    const { data: s, error } = await sb.from("gmail_states").insert({ owner: email }).select("state").single();
    if (error) return reply({ error: "Couldn't start the Gmail connection." });
    return reply({ url: "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({ client_id: env("GOOGLE_CLIENT_ID"), redirect_uri: SELF(), response_type: "code", scope: SCOPE, access_type: "offline", prompt: "consent", login_hint: email, state: s.state }) });
  }
  if (action === "sync") return acc ? reply(await sync(sb, acc)) : reply({ error: "Connect Gmail first." });
  if (action === "disconnect") {
    if (acc) { try { await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: await open(acc.token) }) }); } catch { /* the stored copy is removed either way */ } await sb.from("gmail_accounts").delete().eq("owner", email); }
    return reply({ ok: true });
  }
  return reply({ error: "Unknown request." }, 400);
});
