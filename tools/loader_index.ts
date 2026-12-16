import d from "./data.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
Deno.serve(async () => {
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const ac = d.type === "Real estate investor" ? ["Real estate"] : [];
  const firms = d.rows.map((r: any[]) => ({ name: r[0], domain: r[1], country: r[2], city: r[3], employees: r[4], linkedin: r[5] ? "https://www.linkedin.com/company/" + r[5] : null, industry: r[6], segment: d.seg, firm_type: d.type, asset_classes: ac, tags: [d.type], source: "Lusha Dec 2026" }));
  const out: unknown[] = [];
  for (let i = 0; i < firms.length; i += 300) {
    const { data: r, error } = await sb.rpc("import_batch", { payload: { firms: firms.slice(i, i + 300) } });
    out.push(error ?? r);
  }
  return new Response(JSON.stringify(out), { headers: { "Content-Type": "application/json" } });
});
