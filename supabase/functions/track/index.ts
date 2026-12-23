// The only public part of the CRM. Serves the open-tracking image and the documents behind tracked links.
//   GET  ?o=<email id>            1x1 image, records an open
//   POST {k: token, quiet}        a document link: what it is and a short-lived address to load it from
//   POST {r: token, quiet, ask}   an investor's data room: its documents, NDA state and milestones; ask records that they want the NDA
//   POST {r: token, sign: {...}} what they signed, checked and stored by room_sign
//   POST {v: view, s, p, pct}     time spent, sent every few seconds while the document is on screen
// Deployed with verify_jwt off because investors aren't signed in. Tokens are 128-bit random.
import { createClient } from "jsr:@supabase/supabase-js@2";
const cors = { "Access-Control-Allow-Origin": "https://links-global.github.io", "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Cache-Control": "no-store" };
const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const GIF = Uint8Array.from(atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"), (c) => c.charCodeAt(0));
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const int = (x: unknown, max: number) => Math.max(0, Math.min(max, Math.round(Number(x)) || 0));

// The site answers on GitHub's address and on Links' own, so the reply names whichever one asked.
const OURS = /^https:\/\/(links-global\.github\.io|[a-z0-9-]+\.linksglobalpartners\.com)$/;
const serve = (h: (req: Request) => Promise<Response>) => Deno.serve(async (req) => { const r = await h(req), o = req.headers.get("Origin") ?? ""; if (OURS.test(o)) r.headers.set("Access-Control-Allow-Origin", o); r.headers.set("Vary", "Origin"); return r; });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method === "GET") {
    const o = new URL(req.url).searchParams.get("o") ?? "";
    if (UUID.test(o)) { const { error } = await sb.rpc("log_open", { p_email: o }); if (error) console.error(error.message); }
    return new Response(GIF, { headers: { "Content-Type": "image/gif", "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0" } });
  }
  if (req.method !== "POST") return reply({ error: "no" }, 405);
  const text = await req.text(); if (text.length > 6000) return reply({ error: "no" }, 413);
  let b: any; try { b = JSON.parse(text); } catch { return reply({ error: "no" }, 400); }
  if (UUID.test(b?.v ?? "")) {
    const p: Record<string, number> = {};
    for (const [k, v] of Object.entries(b.p ?? {}).slice(0, 200)) if (/^\d{1,3}$/.test(k)) p[k] = int(v, 14400);
    const { error } = await sb.rpc("log_view", { p_view: b.v, p_seconds: int(b.s, 14400), p_pages: p, p_pct: int(b.pct, 100) });
    if (error) console.error(error.message);
    return reply({ ok: !error });
  }
  if (/^[0-9a-f]{32}$/.test(b?.r ?? "")) {
    const gone = () => reply({ error: "This data room isn't open to you any more. Please ask your contact at Links Global Partners." }, 404), oops = (m: string) => { console.error(m); return reply({ error: "This page couldn't be loaded. Please try again." }, 500); };
    if (b.ask) { const { data, error } = await sb.rpc("room_ask", { p_token: b.r }); return error ? oops(error.message) : data ? reply({ ok: true }) : gone(); }
    if (b.sign && typeof b.sign === "object") {
      // The address Cloudflare saw. The first part of x-forwarded-for can be made up by whoever is calling.
      const ip = req.headers.get("cf-connecting-ip") ?? ((req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || null);
      const { data, error } = await sb.rpc("room_sign", { p_token: b.r, p: b.sign, p_ip: ip, p_agent: req.headers.get("user-agent") });
      if (error) { console.error(error.message); return reply({ error: "That didn't go through. Please try again." }, 500); }
      return data ? reply(data) : gone();
    }
    const { data, error } = await sb.rpc("room_open", { p_token: b.r, p_quiet: !!b.quiet });
    return error ? oops(error.message) : data ? reply(data) : gone();
  }
  if (!/^[0-9a-f]{32}$/.test(b?.k ?? "")) return reply({ error: "This link isn't valid." }, 404);
  const { data: l } = await sb.from("doc_links").select("token,revoked,room,crm_docs(title,kind,path,mime,url,allow_download,archived)").eq("token", b.k).maybeSingle();
  const d: any = l?.crm_docs;
  if (!d || l!.revoked || d.archived) return reply({ error: "This link is no longer available. Please ask your contact at Links Global Partners for a new one." }, 404);
  if (l!.room) { const { data: ok, error } = await sb.rpc("room_doc_ok", { p_token: b.k }); if (error) console.error(error.message); if (!ok) return reply({ error: "This document isn't open to you any more. Please go back to the data room, or ask your contact at Links Global Partners." }, 404); }
  let url = d.url, download = null;
  if (d.path) {
    const { data: s, error } = await sb.storage.from("docs").createSignedUrl(d.path, 7200);
    if (error) { console.error(error.message); return reply({ error: "This document couldn't be loaded. Please try again." }, 500); }
    url = s.signedUrl; if (d.allow_download) download = url + "&download=" + encodeURIComponent(d.title + (d.path.match(/\.\w{1,5}$/)?.[0] ?? ""));
  }
  let view = null;
  if (!b.quiet) { const { data: v, error } = await sb.from("doc_views").insert({ token: b.k }).select("id").single(); if (error) console.error(error.message); view = v?.id ?? null; }
  return reply({ title: d.title, kind: d.kind, mime: d.mime, hosted: !!d.path, url, download, view });
});
