// Get email / Get phone: reveals one person's email or phone number from Lusha, on demand.
// Email costs 1 Lusha credit, phone 5. Third-party "waterfall" lookups are switched off where the API allows, so the cost stays predictable.
// Needs the LUSHA_API_KEY secret. Without it, the request is saved as "waiting" so it can be filled through the Lusha connector.
// Only confirmed @linksglobalpartners.com users can call it.
import { createClient } from "jsr:@supabase/supabase-js@2";
const ORIGIN = "https://links-global.github.io";
const cors = { "Access-Control-Allow-Origin": ORIGIN, "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const DAILY_CREDIT_CAP = 150; // team-wide, per 24 hours
const COST = { email: 1, phone: 5 } as const;
const PHONE_RANK = ["direct", "mobile", "work", "unknown"];

// The site answers on GitHub's address and on Links' own, so the reply names whichever one asked.
const OURS = /^https:\/\/(links-global\.github\.io|[a-z0-9-]+\.linksglobalpartners\.com)$/;
const serve = (h: (req: Request) => Promise<Response>) => Deno.serve(async (req) => { const r = await h(req), o = req.headers.get("Origin") ?? ""; if (OURS.test(o)) r.headers.set("Access-Control-Allow-Origin", o); r.headers.set("Vary", "Origin"); return r; });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: u } = await sb.auth.getUser((req.headers.get("Authorization") || "").replace(/^Bearer /i, ""));
  const user = u?.user;
  if (!user?.email_confirmed_at || !user.email?.toLowerCase().endsWith("@linksglobalpartners.com")) return reply({ error: "Please sign in again." }, 401);
  // The database decides who is in: this also covers access that was switched off and a missing two-step code.
  const { data: team } = await createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization")! } } }).rpc("is_team");
  if (team !== true) return reply({ error: "Please sign in again." }, 401);

  const { contact_id, what } = await req.json().catch(() => ({}));
  if (!Number.isInteger(contact_id) || !(what === "email" || what === "phone")) return reply({ error: "No person chosen." });
  const { data: c } = await sb.from("contacts").select("id,name,email,phone,phone_type,linkedin,lusha_id,email_checked_at,phone_checked_at,firms(name,domain)").eq("id", contact_id).maybeSingle();
  if (!c) return reply({ error: "That person wasn't found." });
  if (what === "email" && c.email) return reply({ email: c.email, already: true });
  if (what === "phone" && c.phone) return reply({ phone: c.phone, phone_type: c.phone_type, already: true });
  const checked = what === "email" ? c.email_checked_at : c.phone_checked_at;
  if (checked && Date.now() - new Date(checked).getTime() < 90 * 864e5) return reply({ error: `Lusha had no ${what === "email" ? "email" : "phone number"} for ${c.name} when checked on ${new Date(checked).toLocaleDateString("en-GB")}.` });

  const day = new Date(Date.now() - 864e5).toISOString();
  const { data: spent } = await sb.from("contact_reveals").select("credits").gte("created_at", day);
  if ((spent ?? []).reduce((s, r) => s + Number(r.credits ?? 0), 0) + COST[what] > DAILY_CREDIT_CAP) return reply({ error: `The team's limit of ${DAILY_CREDIT_CAP} Lusha credits a day has been reached.` });
  const log = (status: string, credits: number | null) => sb.from("contact_reveals").insert({ contact_id, kind: what, status, credits, by_email: user.email });

  const key = Deno.env.get("LUSHA_API_KEY");
  if (!key) {
    const { count } = await sb.from("contact_reveals").select("id", { count: "exact", head: true }).eq("contact_id", contact_id).eq("kind", what).eq("status", "waiting");
    if (!count) await log("waiting", null);
    return reply({ waiting: true });
  }

  const firm = (c as any).firms ?? {};
  const [firstName, ...rest] = String(c.name).trim().split(/\s+/);
  const byId = !!c.lusha_id;
  const person = c.linkedin ? { linkedinUrl: c.linkedin } : { firstName, lastName: rest.join(" "), ...(firm.domain ? { companyDomain: firm.domain } : { companyName: firm.name }) };
  const r = await fetch(`https://api.lusha.com/v3/contacts/${byId ? "enrich" : "search-and-enrich"}`, {
    method: "POST", headers: { "Content-Type": "application/json", api_key: key },
    body: JSON.stringify(byId ? { ids: [String(c.lusha_id)], reveal: [what + "s"], waterfallEnabled: false } : { reveal: [what + "s"], contacts: [person] }),
  });
  if (!r.ok) {
    console.error("lusha", r.status, await r.text());
    await log("failed", 0);
    return reply({ error: ({ 401: "Lusha didn't accept the API key.", 402: "Lusha credits have run out.", 403: "Lusha refused this lookup.", 429: "Lusha is busy. Try again in a minute." } as Record<number, string>)[r.status] ?? "Lusha couldn't complete the lookup." });
  }
  const j = await r.json();
  const credits = j.billing?.creditsCharged ?? null;
  const p = (j.results ?? [])[0] ?? {};
  const now = new Date().toISOString();
  const idFill = p.id && !c.lusha_id ? { lusha_id: String(p.id) } : {};
  if (what === "email") {
    const e = [...(p.emails ?? [])].filter((x: any) => x.email).sort((a: any, b: any) => (a.type === "work" ? 0 : 1) - (b.type === "work" ? 0 : 1))[0];
    if (!e) { await sb.from("contacts").update({ email_checked_at: now }).eq("id", contact_id); await log("not found", credits); return reply({ error: `Lusha has no email for ${c.name}.` }); }
    await sb.from("contacts").update({ email: e.email, email_confidence: e.confidence ?? null, email_available: true, email_checked_at: now, ...idFill }).eq("id", contact_id);
    await log("found", credits);
    return reply({ email: e.email, credits });
  }
  const ph = [...(p.phones ?? [])].filter((x: any) => x.number).sort((a: any, b: any) => PHONE_RANK.indexOf(a.type) - PHONE_RANK.indexOf(b.type))[0];
  if (!ph) { await sb.from("contacts").update({ phone_checked_at: now }).eq("id", contact_id); await log("not found", credits); return reply({ error: `Lusha has no phone number for ${c.name}.` }); }
  const type = ph.type && ph.type !== "unknown" ? ph.type : null;
  await sb.from("contacts").update({ phone: ph.number, phone_type: type, phone_checked_at: now, ...idFill }).eq("id", contact_id);
  await log("found", credits);
  return reply({ phone: ph.number, phone_type: type, do_not_call: !!ph.doNotCall, credits });
});
