// Find people: looks up senior people at one firm with Lusha (names and titles only, never emails or phones).
// Needs the LUSHA_API_KEY secret. Only confirmed @linksglobalpartners.com users can call it.
import { createClient } from "jsr:@supabase/supabase-js@2";
const ORIGIN = "https://links-global.github.io";
const cors = { "Access-Control-Allow-Origin": ORIGIN, "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const DAILY_CAP = 100;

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
  const key = Deno.env.get("LUSHA_API_KEY");
  if (!key) return reply({ error: "Find people isn't switched on yet: it needs the Lusha API key." }, 200);
  const { firm_id } = await req.json().catch(() => ({}));
  if (!Number.isInteger(firm_id)) return reply({ error: "No firm chosen." }, 200);
  const { data: f } = await sb.from("firms").select("id,domain").eq("id", firm_id).maybeSingle();
  if (!f?.domain) return reply({ error: "Add this firm's website first, so the right people are found." }, 200);
  const day = new Date(Date.now() - 864e5).toISOString(), month = new Date(Date.now() - 30 * 864e5).toISOString();
  const { count: recent } = await sb.from("people_lookups").select("id", { count: "exact", head: true }).eq("firm_id", firm_id).gte("created_at", month);
  if (recent) return reply({ error: "This firm was already looked up in the last 30 days." }, 200);
  const { count: today } = await sb.from("people_lookups").select("id", { count: "exact", head: true }).gte("created_at", day);
  if ((today ?? 0) >= DAILY_CAP) return reply({ error: `The team's limit of ${DAILY_CAP} lookups a day has been reached.` }, 200);

  const r = await fetch("https://api.lusha.com/v3/contacts/prospecting", {
    method: "POST", headers: { "Content-Type": "application/json", api_key: key },
    body: JSON.stringify({
      pagination: { page: 0, size: 25 },
      filters: {
        contacts: { include: { seniorityIds: [10, 7, 9, 8, 6] }, exclude: { departments: ["Customer Service", "Engineering & Technical", "Health Care & Medical", "Human Resources", "Information Technology", "Legal", "Marketing", "Operations", "Product"] } },
        companies: { include: { domains: [f.domain] } },
      },
    }),
  });
  if (!r.ok) {
    console.error("lusha", r.status, await r.text());
    return reply({ error: ({ 401: "Lusha didn't accept the API key.", 402: "Lusha credits have run out.", 429: "Lusha is busy. Try again in a minute." } as Record<number, string>)[r.status] ?? "Lusha couldn't complete the lookup." }, 200);
  }
  const j = await r.json();
  const rows = (j.results ?? []).filter((c: any) => c.firstName || c.lastName).map((c: any) => [c.id, f.domain, [c.firstName, c.lastName].filter(Boolean).join(" "), c.jobTitle?.title ?? null, c.jobTitle?.seniority ?? null, c.jobTitle?.departments ?? [], c.socialLinks?.linkedin ?? null, c.location?.country ?? null, c.location?.city ?? null, (c.has ?? []).includes("emails"), f.id]);
  let res = { matched: 0, added: 0, updated: 0 };
  if (rows.length) {
    const { data, error } = await sb.rpc("load_people", { payload: rows });
    if (error) { console.error(error); return reply({ error: "The people were found but couldn't be saved." }, 200); }
    res = data;
  }
  await sb.from("people_lookups").insert({ firm_id, by_email: user.email, found: rows.length, credits: j.billing?.creditsCharged ?? null });
  await sb.from("firms").update({ people_checked_at: new Date().toISOString() }).eq("id", firm_id);
  return reply({ found: rows.length, ...res });
});
