"""Pack saved Lusha prospecting_company_search results into SQL calls of public.import_batch.

Usage: python3 build_sql.py "<segment>" "<firm_type>" <out_prefix> <saved result files...>
Writes <out_prefix>0.sql, <out_prefix>1.sql, ... (ROWS firms each, default 200) to paste into
Supabase execute_sql. Rows are tab-separated text to keep each call small.
"""
import json, os, sys

seg, ftype, prefix = sys.argv[1], sys.argv[2], sys.argv[3]
files = sys.argv[4:]
rows_per_file = int(os.environ.get("ROWS", "200"))

firms = {}
for f in files:
    t = open(f).read()
    i = t.find("{")
    if i < 0:
        continue
    for r in json.loads(t[i:]).get("results", []):
        dom = (r.get("domain") or "").lower().replace("www.", "") or None
        loc = r.get("location") or {}
        li = ((r.get("socialLinks") or {}).get("linkedin") or "").replace("https://www.linkedin.com/company/", "")
        firms[dom or r["name"].lower()] = [r["name"], dom, loc.get("country"), loc.get("city"),
                                           (r.get("employeeCount") or {}).get("exact"), li or None, r.get("industry")]

SHORT = {"United Kingdom": "UK", "Finance": "F"}

def cell(v):
    if v is None:
        return ""
    v = str(v).replace("\t", " ").replace("\n", " ").replace("$", "")
    return SHORT.get(v, v)

lines = ["\t".join(cell(x) for x in r) for r in firms.values()]
q = lambda s: s.replace("'", "''")
head = ("select public.import_batch(jsonb_build_object('firms',(select jsonb_agg(jsonb_build_object("
        "'name',a[1],'domain',nullif(a[2],''),"
        "'country',case a[3] when 'UK' then 'United Kingdom' when '' then null else a[3] end,"
        "'city',nullif(a[4],''),'employees',nullif(a[5],''),"
        "'linkedin','https://www.linkedin.com/company/'||nullif(a[6],''),"
        "'industry',case a[7] when 'F' then 'Finance' when '' then null else a[7] end,"
        f"'segment','{q(seg)}','firm_type','{q(ftype)}','asset_classes','[]'::jsonb,"
        f"'tags',jsonb_build_array('{q(ftype)}'),'source','Lusha Dec 2026')) "
        "from (select string_to_array(l,E'\\t') a from unnest(string_to_array($q$")
tail = "$q$,E'\\n')) l) s)));"
print("firms", len(lines))
for n, start in enumerate(range(0, len(lines), rows_per_file)):
    path = f"{prefix}{n}.sql"
    open(path, "w").write(head + "\n".join(lines[start:start + rows_per_file]) + tail)
    print(path, os.path.getsize(path))
