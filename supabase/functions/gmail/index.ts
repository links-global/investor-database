// Gmail connection. gmail.metadata lets it see addresses, dates and labels but never the text of an email;
// gmail.compose lets it save drafts, and send one when the person presses Send.
// Anyone who chooses to can swap gmail.metadata for gmail.readonly. That is used for two things only: showing one reply from somebody in
// their own introducer outreach when they open it, and checking that the shared address below belongs to their mailbox.
// Secrets: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET. Deployed with verify_jwt off because Google calls it back directly;
// every route does its own check (signed-in teammate, one-time state, or cron key).
import { createClient } from "jsr:@supabase/supabase-js@2";
const APP = "https://links-global.github.io/investor-database/";
const ORIGIN = "https://links-global.github.io";
const DOMAIN = "@linksglobalpartners.com";
const SCOPE = "openid email https://www.googleapis.com/auth/gmail.metadata https://www.googleapis.com/auth/gmail.compose";
const READ = "https://www.googleapis.com/auth/gmail.readonly";
// Self-certification emails can come from here, either as its own mailbox or as another name on somebody's own.
const SHARED = "info@linksglobalpartners.com";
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
  if (!/gmail\.(metadata|readonly)/.test(String(j.scope ?? ""))) return back("noscope");
  const p = await (await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", { headers: { Authorization: "Bearer " + j.access_token } })).json();
  if (String(p.emailAddress ?? "").toLowerCase() !== st.owner) return back(st.owner === SHARED ? "wrongshared" : "wrongaccount");
  const { error } = await sb.from("gmail_accounts").upsert({ owner: st.owner, token: await seal(j.refresh_token), scopes: String(j.scope ?? ""), connected_at: new Date().toISOString(), last_error: null, ...(st.owner === SHARED ? { last_mail: new Date().toISOString() } : {}) }); // nothing already in the shared mailbox is read
  return back(error ? "failed" : st.owner === SHARED ? "shared" : "connected");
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
          if (st.label === "SENT") { for (const p of [...people(h("to")), ...people(h("cc"))].slice(0, 20)) rows.push([m.id, "out", p.email, tidy(p.name), at, m.threadId]); }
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

const canDraft = (acc: any) => String(acc?.scopes ?? "").includes("gmail.compose"), canRead = (acc: any) => String(acc?.scopes ?? "").includes("gmail.readonly");
const API = "https://gmail.googleapis.com/gmail/v1/users/me/";
async function access(acc: any): Promise<string | null> {
  try { const t = await token({ grant_type: "refresh_token", refresh_token: await open(acc.token) }); return t.ok ? t.j.access_token : null; } catch { return null; }
}
const consent = (owner: string, scope: string, state: string) => "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({ client_id: env("GOOGLE_CLIENT_ID"), redirect_uri: SELF(), response_type: "code", scope, access_type: "offline", prompt: "consent", login_hint: owner, state });

// The words of one message, without what it was replying to.
function words(p: any): string {
  const all: any[] = [], walk = (x: any) => { if (!x) return; if (x.body?.data && !x.filename) all.push(x); (x.parts ?? []).forEach(walk); };
  walk(p);
  const read = (x: any) => {
    const set = /charset="?([\w-]+)/i.exec(x.headers?.find((h: any) => h.name.toLowerCase() === "content-type")?.value ?? "")?.[1] ?? "utf-8", bytes = un64(x.body.data.replace(/-/g, "+").replace(/_/g, "/"));
    try { return new TextDecoder(set).decode(bytes); } catch { return new TextDecoder().decode(bytes); }
  };
  const plainPart = all.find((x) => x.mimeType === "text/plain"), page = all.find((x) => x.mimeType === "text/html");
  let t = plainPart ? read(plainPart) : page ? read(page).replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, "").replace(/<blockquote[\s\S]*<\/blockquote>/gi, "").replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_m, n) => { try { return String.fromCodePoint(+n); } catch { return ""; } }).replace(/&amp;/g, "&") : "";
  t = t.replace(/\r\n?/g, "\n").replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "");
  const own = ("\n" + t).split(/\n(?:On [^\n]{5,200}(?:\n[^\n]{0,120})?wrote:|-{2,} ?(?:Original|Forwarded) message|_{10,}|\*?From:\*? [^\n]+\n\*?(?:Sent|Date|To):)/i)[0].split("\n").filter((l) => !/^\s*>/.test(l)).join("\n");
  return (own.trim() || t).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 4000);
}
// Opens one email: the latest reply from one person in this teammate's own outreach. Nothing is stored.
async function replyText(sb: any, acc: any, email: string, id: number) {
  const { data: a } = await sb.from("approaches").select("contact_id,started_at,contacts(email)").eq("id", id).eq("owner", email).not("started_at", "is", null).maybeSingle();
  const from = String(a?.contacts?.email ?? "").toLowerCase();
  if (!from) return { error: "They aren't in your outreach." };
  if (!canRead(acc)) return { ask: true };
  const { data: o } = await sb.from("outreach").select("external_id").eq("contact_id", a.contact_id).eq("by_email", email).eq("source", "gmail").eq("channel", "Reply").gte("happened_on", a.started_at.slice(0, 10)).order("happened_on", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
  if (!o?.external_id) return { error: "Their reply hasn't come through from Gmail yet." };
  const t = await access(acc); if (!t) return { error: "Please connect Google again." };
  const r = await fetch(`${API}messages/${encodeURIComponent(o.external_id)}?format=full`, { headers: { Authorization: "Bearer " + t } });
  if (!r.ok) { console.error("reply", r.status); return { error: r.status === 404 ? "Their reply has been deleted from Gmail." : "Their reply couldn't be opened just now." }; }
  const m = await r.json(), h = (n: string) => String(m.payload?.headers?.find((x: any) => x.name.toLowerCase() === n)?.value ?? "");
  if (people(h("from"))[0]?.email !== from) return { error: "Their reply couldn't be opened. Read it in Gmail." };
  const auto = h("auto-submitted").toLowerCase();
  return { text: words(m.payload), auto: !!(auto && auto !== "no") || !!h("x-autoreply") || !!h("x-autorespond") };
}

// How self-certification emails can leave from the shared address: through its own mailbox, or as another name on this person's.
async function shared(sb: any, acc: any): Promise<{ acc: any; how: string } | null> {
  const { data: own } = await sb.from("gmail_accounts").select("*").eq("owner", SHARED).maybeSingle();
  if (canDraft(own) && own.last_error !== "Please connect Gmail again.") return { acc: own, how: "mailbox" };
  if (!canRead(acc) || !canDraft(acc)) return null;
  const t = await access(acc); if (!t) return null;
  const r = await fetch(API + "settings/sendAs", { headers: { Authorization: "Bearer " + t } });
  if (!r.ok) { console.error("send as", r.status); return null; }
  const l = (await r.json()).sendAs ?? [];
  return l.some((x: any) => String(x.sendAsEmail).toLowerCase() === SHARED && (x.isPrimary || x.verificationStatus === "accepted")) ? { acc, how: "alias" } : null;
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const wide = (s: string) => b64(new TextEncoder().encode(s)).replace(/.{76}/g, "$&\r\n");
// Headers: one line only, and split into short encoded words when they aren't plain ASCII.
const head = (s: string) => { const t = s.replace(/[\r\n]+/g, " ").trim(); return /^[\x20-\x7e]*$/.test(t) ? t : (t.match(/.{1,12}/gu) ?? []).map((x) => `=?UTF-8?B?${b64(new TextEncoder().encode(x))}?=`).join("\r\n "); };
// The body arrives as plain text. [Title](https://...) becomes a link, and bare web addresses are made clickable.
const LINK = /\[([^\]\n]{1,200})\]\((https:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?])/g;
const plain = (s: string) => s.replace(LINK, (_m, t, u, bare) => bare ?? `${t}: ${u}`);
function html(s: string, pixel: string) {
  let out = "", i = 0;
  for (const m of s.matchAll(LINK)) { const u = m[2] ?? m[3]; out += esc(s.slice(i, m.index)) + `<a href="${esc(u)}">${esc(m[1] ?? u)}</a>`; i = m.index! + m[0].length; }
  out += esc(s.slice(i));
  return `<div dir="ltr" style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5">${out.replace(/\r?\n/g, "<br>\r\n")}</div>${pixel}`;
}

// Saves one email as a Gmail draft, or sends it. The row in tracked_emails was made by the app under this person's own sign-in.
async function draft(sb: any, acc: any, email: string, input: any) {
  const info = input.shared ? await shared(sb, acc) : null;
  if (input.shared) { if (!info || !input.send) return { error: `${SHARED} isn't connected. An admin does that under Documents, Signing and approval.` }; acc = info.acc; }
  if (!acc) return { error: "Connect Gmail first." };
  if (!canDraft(acc)) return { error: "Connect Gmail again to let the app save drafts.", reconnect: true };
  const body = String(input.body ?? "");
  if (!/^[0-9a-f-]{36}$/.test(String(input.id)) || !body.trim() || body.length > 20000) return { error: "That email couldn't be read." };
  const { data: row } = await sb.from("tracked_emails").select("*").eq("id", input.id).eq("owner", email).is("sent_at", null).is("gmail_thread_id", null).maybeSingle();
  if (!row) return { error: "That email has already been saved or sent." };
  if (!/^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]+$/.test(row.to_email)) return { error: "That email address doesn't look right." };
  let rt = ""; try { rt = await open(acc.token); } catch { return { error: "Please connect Gmail again.", reconnect: true }; }
  const t = await token({ grant_type: "refresh_token", refresh_token: rt });
  if (!t.ok) return { error: "Google didn't accept the connection. Please connect Gmail again.", reconnect: true };
  const auth = { Authorization: "Bearer " + t.j.access_token }, api = "https://gmail.googleapis.com/gmail/v1/users/me/";
  let subject = row.subject, threadId: string | undefined, refs = "";
  if (input.reply && row.contact_id && !info) {
    // Carry on the last conversation with this person.
    const { data: last } = await sb.from("outreach").select("external_id").eq("contact_id", row.contact_id).eq("by_email", email).eq("source", "gmail").in("channel", ["Email", "Reply"]).order("happened_on", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
    const r = last?.external_id ? await fetch(`${api}messages/${encodeURIComponent(last.external_id)}?format=metadata&metadataHeaders=Message-ID&metadataHeaders=Subject&metadataHeaders=References`, { headers: auth }) : null;
    if (r?.ok) {
      const m = await r.json(), h = (n: string) => m.payload?.headers?.find((x: any) => x.name.toLowerCase() === n)?.value ?? "", id = h("message-id").trim();
      if (/^<[^<>\s]+>$/.test(id)) { threadId = m.threadId; subject = /^re:/i.test(h("subject")) ? h("subject") : "Re: " + h("subject"); refs = `In-Reply-To: ${id}\r\nReferences: ${[...(h("references").match(/<[^<>\s]+>/g) ?? []), id].slice(-10).join("\r\n ")}\r\n`; }
    }
  }
  const mark = "links" + crypto.randomUUID().replace(/-/g, ""), pixel = row.track ? `<img src="${env("SUPABASE_URL")}/functions/v1/track?o=${row.id}" width="1" height="1" alt="" style="display:block">` : "";
  const mime = `${info ? `From: Links Global Partners <${SHARED}>\r\n` : ""}To: ${row.to_email}\r\nSubject: ${head(subject)}\r\n${refs}MIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary="${mark}"\r\n\r\n` +
    [["plain", plain(body)], ["html", html(body, pixel)]].map(([k, v]) => `--${mark}\r\nContent-Type: text/${k}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wide(v)}\r\n`).join("") + `--${mark}--`;
  const message = { raw: btoa(mime).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""), ...(threadId ? { threadId } : {}) };
  const r = await fetch(api + (input.send ? "messages/send" : "drafts"), { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(input.send ? message : { message }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { console.error("draft", r.status, j?.error?.status); return { error: r.status === 403 ? "Google hasn't given the app permission to write drafts. Connect Gmail again and tick every box." : "Gmail couldn't save that email. Please try again.", reconnect: r.status === 403 }; }
  const thread = input.send ? j.threadId : j.message?.threadId;
  const { error } = await sb.from("tracked_emails").update({ gmail_thread_id: thread ?? null, subject, ...(input.send ? { sent_at: new Date().toISOString() } : {}) }).eq("id", row.id);
  if (error) console.error("draft row", error.message);
  return { ok: true, sent: !!input.send, url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}#${input.send ? "sent" : "drafts"}${thread ? "/" + thread : ""}` };
}

async function forget(sb: any, owner: string) {
  const { data: acc } = await sb.from("gmail_accounts").select("token").eq("owner", owner).maybeSingle(); if (!acc) return;
  try { await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: await open(acc.token) }) }); } catch { /* the stored copy is removed either way */ }
  await sb.from("gmail_accounts").delete().eq("owner", owner); await sb.from("app_secrets").delete().eq("name", pkey(owner));
}

// The Today list by email, for people who switched it on. It goes from their own Gmail to the same address, and nowhere else.
const SITE = "https://meet.linksglobalpartners.com/#today";
type Row = Record<string, string | null>;
const many = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const day = (d: string | null) => d ? new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "";
function morningText(l: any, today: string) {
  const at = (x: Row) => [x.who, x.firm].filter(Boolean).join(", ");
  const part = (t: string, rows: string[]) => rows.length ? { t, rows: rows.length > 10 ? [...rows.slice(0, 10), `and ${rows.length - 10} more`] : rows } : null;
  return [
    part("Meetings today", l.meetings.map((x: Row) => `${x.at} ${at(x)}`)),
    part("Waiting to hear from you", [...l.answers.map((x: Row) => `${at(x)}: replied to your outreach`), ...l.missed.map((x: Row) => `${at(x)}: ${x.kind === "reply" ? "replied" : `read ${x.what}`} on ${day(x.on)}`)]),
    part("Reminders due", l.reminders.map((x: Row) => `${x.title}${at(x) ? ` (${at(x)})` : ""}${x.due && x.due < today ? `, due ${day(x.due)}` : ""}`)),
    part("Also on your list", [l.followups && many(l.followups, "follow-up") + " to approve", l.outreach && many(l.outreach, "outreach message") + " to send", l.linkedin && many(l.linkedin, "LinkedIn request") + " to send", l.agreements && many(l.agreements, "agreement") + " to chase", typeof l.notes === "number" && l.notes && many(l.notes, "meeting") + " without notes"].filter(Boolean) as string[]),
    part("Meetings that need notes. Open your list, then press Add notes or say it didn't happen", Array.isArray(l.notes) ? l.notes.map((x: Row) => `${at(x)}, ${day(x.on)}`) : []),
  ].filter((x) => x !== null);
}
async function morning(sb: any, acc: any): Promise<{ ok?: true; empty?: true; error?: string }> {
  if (!acc || !canDraft(acc)) return { error: "Connect Gmail first." };
  const { data: l, error } = await sb.rpc("morning_list", { p_owner: acc.owner });
  if (error) { console.error("morning list", error.message); return { error: "Your list couldn't be read. Please try again." }; }
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" }), parts = morningText(l, today);
  if (!parts.length) return { empty: true };
  let rt = ""; try { rt = await open(acc.token); } catch { return { error: "Please connect Gmail again." }; }
  const t = await token({ grant_type: "refresh_token", refresh_token: rt });
  if (!t.ok) return { error: "Google didn't accept the connection. Please connect Gmail again." };
  const end = "You switched this on in Links Capital Finder. To stop it, open Today and press Switch off.";
  const text = parts.map((p) => `${p.t}\n${p.rows.map((r) => "- " + r).join("\n")}`).join("\n\n") + `\n\nOpen your list: ${SITE}\n\n${end}`;
  const page = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#16202c;max-width:600px">${parts.map((p) => `<h2 style="font-size:16px;margin:20px 0 6px">${esc(p.t)}</h2><ul style="margin:0;padding-left:20px">${p.rows.map((r) => `<li style="margin:3px 0">${esc(r)}</li>`).join("")}</ul>`).join("")}<p style="margin:24px 0"><a href="${SITE}" style="background:#1f4fd8;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:bold">Open your list</a></p><p style="font-size:13px;color:#5b6878">${end}</p></div>`;
  const mark = "links" + crypto.randomUUID().replace(/-/g, "");
  const mime = `To: ${acc.owner}\r\nSubject: ${head("Your list for " + day(today))}\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary="${mark}"\r\n\r\n` +
    [["plain", text], ["html", page]].map(([k, v]) => `--${mark}\r\nContent-Type: text/${k}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wide(v)}\r\n`).join("") + `--${mark}--`;
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { Authorization: "Bearer " + t.j.access_token, "Content-Type": "application/json" }, body: JSON.stringify({ raw: btoa(mime).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") }) });
  if (!r.ok) { console.error("morning", r.status); return { error: "Gmail couldn't send it. Please try again." }; }
  return { ok: true };
}

// The site answers on GitHub's address and on Links' own, so the reply names whichever one asked.
const OURS = /^https:\/\/(links-global\.github\.io|[a-z0-9-]+\.linksglobalpartners\.com)$/;
const serve = (h: (req: Request) => Promise<Response>) => Deno.serve(async (req) => { const r = await h(req), o = req.headers.get("Origin") ?? ""; if (OURS.test(o)) r.headers.set("Access-Control-Allow-Origin", o); r.headers.set("Vary", "Origin"); return r; });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method === "GET") return callback(new URL(req.url));
  const sb = admin(), input = await req.json().catch(() => ({})), { action } = input;
  if (action === "cron") {
    const { data: k } = await sb.from("app_secrets").select("value").eq("name", "gmail_cron").single();
    if (!k?.value || req.headers.get("x-cron-key") !== k.value) return reply({ error: "no" }, 401);
    const { data: all } = await sb.from("gmail_accounts").select("*").order("last_sync", { nullsFirst: true }).limit(20);
    const due = (all ?? []).filter((a: any) => a.last_error !== "Please connect Gmail again."), n = due.length;
    await Promise.all(due.map((a: any) => sync(sb, a).catch((e) => console.error(a.owner, String(e)))));
    return reply({ accounts: n });
  }
  if (action === "morning_cron") {
    const { data: k } = await sb.from("app_secrets").select("value").eq("name", "gmail_cron").single();
    if (!k?.value || req.headers.get("x-cron-key") !== k.value) return reply({ error: "no" }, 401);
    // The database picks who is due and marks them first. Anyone it fails for is unmarked, so the next run within the hour tries again.
    const { data: due, error } = await sb.rpc("morning_claim");
    if (error) { console.error("morning claim", error.message); return reply({ error: "no" }, 500); }
    const sent = await Promise.all(((due ?? []) as string[]).map(async (owner) => {
      const { data: a } = await sb.from("gmail_accounts").select("*").eq("owner", owner).maybeSingle();
      const r = await morning(sb, a).catch((e) => { console.error("morning", String(e)); return { error: "failed" }; });
      if ("error" in r && r.error) await sb.from("mail_settings").update({ morning_sent: null }).eq("owner", owner);
      return "ok" in r;
    }));
    return reply({ sent: sent.filter(Boolean).length });
  }
  // Emails somebody wrote, checked and gave a time to. Their mailbox is read first, so a reply that has just come in stops the email.
  if (action === "outbox_cron") {
    const { data: k } = await sb.from("app_secrets").select("value").eq("name", "gmail_cron").single();
    if (!k?.value || req.headers.get("x-cron-key") !== k.value) return reply({ error: "no" }, 401);
    const { data: owners, error } = await sb.rpc("outbox_owners");
    if (error) { console.error("outbox", error.message); return reply({ error: "no" }, 500); }
    const sent = await Promise.all(((owners ?? []) as string[]).map(async (owner) => {
      let n = 0;
      try {
        const { data: a } = await sb.from("gmail_accounts").select("*").eq("owner", owner).maybeSingle();
        if (!a || !canDraft(a)) return 0;
        const seen: any = await sync(sb, a, 45000);
        if (seen.error || seen.more) return 0; // not up to date yet, so nothing goes. The next run tries again.
        const { data: due, error: e } = await sb.rpc("outbox_claim", { p_owner: owner });
        if (e) { console.error("outbox claim", e.message); return 0; }
        for (const m of (due ?? []) as { id: string; body: string; reply: boolean }[]) {
          // If the connection drops while sending, it may have gone. A person checks, and it is never sent twice.
          const r: any = await draft(sb, a, owner, { id: m.id, body: m.body, reply: m.reply, send: true }).catch((x) => { console.error("outbox send", String(x)); return { error: "It may already have gone. Look in your Sent folder before you send it again" }; });
          const { error: d } = await sb.rpc("outbox_done", { p_email: m.id, p_error: r.error ?? null });
          if (d) console.error("outbox done", d.message);
          if (!r.error) n++;
        }
      } catch (x) { console.error("outbox", String(x)); }
      return n;
    }));
    return reply({ sent: sent.reduce((x, y) => x + y, 0) });
  }
  const { data: u } = await sb.auth.getUser((req.headers.get("Authorization") || "").replace(/^Bearer /i, "")), email = u?.user?.email?.toLowerCase();
  if (!email || !u.user!.email_confirmed_at || !email.endsWith(DOMAIN)) return reply({ error: "Please sign in again." }, 401);
  // The database decides who is in: this also covers access that was switched off and a missing two-step code.
  const me = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), { global: { headers: { Authorization: req.headers.get("Authorization")! } } });
  const { data: team } = await me.rpc("is_team");
  if (team !== true) return reply({ error: "Please sign in again." }, 401);
  const { data: acc } = await sb.from("gmail_accounts").select("*").eq("owner", email).maybeSingle();
  if (action === "status") return reply({ ready: !!(env("GOOGLE_CLIENT_ID") && env("GOOGLE_CLIENT_SECRET")), connected: !!acc, can_draft: canDraft(acc), can_read: canRead(acc), last_sync: acc?.last_sync ?? null, reading: acc ? (await progress(sb, email))?.read ?? null : null, error: acc?.last_error ?? null });
  if (action === "start") {
    if (!env("GOOGLE_CLIENT_ID") || !env("GOOGLE_CLIENT_SECRET")) return reply({ error: "Gmail isn't set up yet. The one-time Google setup comes first." });
    const { data: s, error } = await sb.from("gmail_states").insert({ owner: email }).select("state").single();
    if (error) return reply({ error: "Couldn't start the Gmail connection." });
    return reply({ url: consent(email, SCOPE, s.state) });
  }
  if (action === "reply_text") return reply(await replyText(sb, acc, email, Math.trunc(Number(input.id)) || 0));
  if (action === "shared") return reply({ address: SHARED, how: (await shared(sb, acc))?.how ?? null, can_read: canRead(acc) });
  if (action === "shared_start" || action === "shared_stop") {
    const { data: adm } = await me.rpc("is_admin");
    if (adm !== true) return reply({ error: "Only an admin can do that." });
    if (action === "shared_stop") { await forget(sb, SHARED); return reply({ ok: true }); }
    const { data: s, error } = await sb.from("gmail_states").insert({ owner: SHARED }).select("state").single();
    return reply(error || !env("GOOGLE_CLIENT_ID") ? { error: "Couldn't start the Google connection." } : { url: consent(SHARED, SCOPE, s.state) });
  }
  if (action === "sync") return acc ? reply(await sync(sb, acc)) : reply({ error: "Connect Gmail first." });
  if (action === "morning") return reply(await morning(sb, acc));
  if (action === "draft") return reply(await draft(sb, acc, email, input));
  if (action === "disconnect") {
    await forget(sb, email);
    return reply({ ok: true });
  }
  return reply({ error: "Unknown request." }, 400);
});
