// Turns a question in plain English into a search the database can run. Claude is sent the question, today's date and the list of things
// that can be searched for, never a record. The search itself runs in the app, as the person asking (ask_run in the database).
// Needs the ANTHROPIC_API_KEY secret. Only confirmed @linksglobalpartners.com users can call it.
import { createClient } from "jsr:@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk@1.25.0";
const cors = { "Access-Control-Allow-Origin": "https://links-global.github.io", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const DAILY_CAP = 200;
const OURS = /^https:\/\/(links-global\.github\.io|[a-z0-9-]+\.linksglobalpartners\.com)$/;
const serve = (h: (req: Request) => Promise<Response>) => Deno.serve(async (req) => { const r = await h(req), o = req.headers.get("Origin") ?? ""; if (OURS.test(o)) r.headers.set("Access-Control-Allow-Origin", o); r.headers.set("Vary", "Origin"); return r; });

const WHAT = ["contact", "conversation", "email", "reply", "call", "meeting", "linkedin", "whatsapp", "opened_email", "read_document", "data_room_access", "opened_data_room", "nda_sent", "nda_signed", "introducer_agreement_sent", "introducer_agreement_signed", "meeting_booked", "reminder", "invested"];
const text = { type: ["string", "null"] }, list = (values?: string[]) => ({ type: "array", items: values ? { type: "string", enum: values } : { type: "string" } }), one = (values: string[]) => ({ anyOf: [{ type: "string", enum: values }, { type: "null" }] }), whole = { type: ["integer", "null"] }, yesNo = { type: ["boolean", "null"] };
const object = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const SCHEMA = object({
  cannot: text,
  looking_for: text,
  show: { type: "string", enum: ["firms", "people", "introduced"] },
  kind: one(["Investor", "Introducer"]),
  categories: list(["Family office", "Fund manager", "Private equity / VC", "Real estate investor", "Lender / private credit", "Institution", "Other investor", "Wealth manager", "Introducer"]),
  countries: list(), city: text, name: text, raise: text, on_raise: yesNo,
  raise_stages: list(["To contact", "Contacted", "Call or meeting", "NDA", "Data room", "Term sheet", "Closed", "Passed"]),
  introducer_stages: list(["To contact", "Contacted", "Meeting", "Agreement sent", "Signed", "Passed"]),
  investor_stages: list(["Introduced", "Suitability check", "Reviewing", "Committed", "Invested", "Not going ahead"]),
  stage_for_days: whole, owner: text, approved: yesNo,
  conditions: { type: "array", items: object({ what: { type: "string", enum: WHAT }, happened: { type: "boolean" }, from: text, to: text, by: text, min_times: whole, after: one(WHAT), after_which: one(["first", "last"]) }) },
  sort: { type: "string", enum: ["newest", "oldest", "name", "largest"] },
});

const SYSTEM = `You turn questions from the team at Links Global Partners into searches of their CRM. Links raises capital: it contacts investors about its raises, and works with introducers (wealth managers and advisers) who bring investors. You never see the records. Fill in the search, and the CRM runs it and shows the matching list.

What to show
- "people": individual contacts. Use it when the question is about people or "who", unless it is clearly about companies.
- "firms": investor and introducer firms.
- "introduced": the individual investors that introducers have brought. Only name, countries (of the introducer), raise, investor_stages, stage_for_days, owner, approved and sort apply well here.

Filters (use null or an empty list for anything the question doesn't ask about)
- kind and categories: the type of firm. Use categories only when a type is named. "Wealth manager" and "Introducer" are the two introducer categories, so for introducers in general use kind.
- countries: full English names, such as "United Kingdom", "United Arab Emirates", "United States". Write out every country when a region is named.
- name: part of a firm's or person's name, when one is named.
- raise: the name of a raise, as they wrote it. on_raise: true for firms on a raise, false for firms that are not on it.
- raise_stages, introducer_stages, investor_stages: where a firm is on a raise, where an introducer is in being signed up, where an introduced investor is. "Live" or "active" on a raise means every stage from Contacted to Term sheet.
- stage_for_days: has been in that stage for at least this many days ("stuck").
- owner: the colleague who looks after it. by, inside a condition: the colleague who did it. Write "me" when they say I, me or my, otherwise the colleague's first name. "We" means anyone, so leave it null.
- approved: true for people with current proof of their investor status, false for those without.
- sort: "oldest" puts those not contacted for longest first and suits chasing questions, "newest" the reverse, "largest" is by amount.

Conditions are things that did or didn't happen. All of them must hold.
- "contact" is any touch in either direction. "conversation" is a reply, a call or a meeting. "Spoken to" means contact, unless they clearly mean a real conversation. "meeting_booked" is a meeting still to come. "reminder" is one not done yet, dated when it is due.
- from and to are dates, YYYY-MM-DD, both included. Work them out from today's date. Weeks start on Monday.
- after and after_which: only count what came after the first or last time something else happened. "Haven't spoken to since the first call" is contact, happened false, after call, after_which first. "Emailed and no reply" is reply, happened false, after email, after_which last. That already limits the list to those the earlier thing happened to.
- "Not contacted in the last month" means people we have dealt with before, so use two conditions: contact happened true with no dates, and contact happened false with from set. Only "never contacted" is a single contact happened false.

looking_for: one short plain sentence saying exactly what the search finds, so they can see how you read the question, such as "People you emailed this month who haven't replied since your last email." Mention any guess you made.
cannot: null when the search answers the question. When it can't, such as totals of money or fees, what was said in a call, advice, or anything outside the CRM, write one short sentence saying it can't be answered here, and where to look if one of these fits: Investments (money and commission), Team then Results (what works), Meetings (call notes), Match a deal (which funders suit a deal). Then leave the rest empty, with show "firms". Don't guess at a search that only half answers the question.
Write in plain British English, without technical words or field names.`;

type Plan = Record<string, unknown> & { cannot: string | null };
async function think(client: Anthropic, question: string): Promise<{ plan?: Plan; error?: string; used: [number, number] }> {
  const today = new Date().toLocaleDateString("en-GB", { timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long", year: "numeric" }), used: [number, number] = [0, 0];
  for (let go = 0; go < 2; go++) {
    const r = await client.beta.messages.create({
      model: "claude-opus-5-6", max_tokens: 8000, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
      output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
      system: SYSTEM, messages: [{ role: "user", content: `Today is ${today}.\n\nQuestion: ${question}` }],
    });
    used[0] += r.usage.input_tokens; used[1] += r.usage.output_tokens;
    if (r.stop_reason === "refusal") return { error: "Claude couldn't help with that question. Try asking it another way.", used };
    if (r.stop_reason !== "end_turn") { console.error("ask stopped", r.stop_reason); continue; }
    const last = r.content.filter((b) => b.type === "text").at(-1);
    try { if (last?.type === "text") return { plan: JSON.parse(last.text), used }; } catch { console.error("ask: unreadable answer"); }
  }
  return { error: "That didn't work. Try asking it another way.", used };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const auth = req.headers.get("Authorization") ?? "", sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: u } = await sb.auth.getUser(auth.replace(/^Bearer /i, "")), user = u?.user;
  if (!user?.email_confirmed_at || !user.email?.toLowerCase().endsWith("@linksglobalpartners.com")) return reply({ error: "Please sign in again." }, 401);
  // The database decides who is in: this also covers access that was switched off and a missing two-step code.
  const { data: team } = await createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } }).rpc("is_team");
  if (team !== true) return reply({ error: "Please sign in again." }, 401);
  const body = await req.json().catch(() => ({})), key = Deno.env.get("ANTHROPIC_API_KEY");
  if (body.action === "status") return reply({ on: !!key });
  if (!key) return reply({ error: "Questions aren't switched on yet." });
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (question.length < 3 || question.length > 500) return reply({ error: "Ask in up to 500 characters." });
  const { count } = await sb.from("ask_log").select("id", { count: "exact", head: true }).gte("at", new Date(Date.now() - 864e5).toISOString());
  if ((count ?? 0) >= DAILY_CAP) return reply({ error: `The team's limit of ${DAILY_CAP} questions a day has been reached.` });
  // Written down first, so the daily limit holds even when an answer fails.
  const { data: row, error } = await sb.from("ask_log").insert({ by_email: user.email.toLowerCase(), question }).select("id").single();
  if (error) { console.error(error.message); return reply({ error: "That didn't work. Please try again." }); }
  try {
    const { plan, error, used } = await think(new Anthropic({ apiKey: key, timeout: 60_000, maxRetries: 1 }), question);
    await sb.from("ask_log").update({ plan: plan ?? null, tokens_in: used[0], tokens_out: used[1] }).eq("id", row.id);
    return reply(plan ? { plan } : { error });
  } catch (e) {
    if (e instanceof Anthropic.APIError) {
      console.error("claude", e.status, e.message);
      if (e instanceof Anthropic.AuthenticationError) return reply({ error: "Claude didn't accept the key. An admin needs to check it." });
      if (e instanceof Anthropic.RateLimitError) return reply({ error: "Claude is busy. Try again in a minute." });
      if (/credit|billing/i.test(e.message)) return reply({ error: "The Claude account has run out of credit. An admin needs to top it up." });
    } else console.error(e);
    return reply({ error: "Claude couldn't be reached. Please try again." });
  }
});
