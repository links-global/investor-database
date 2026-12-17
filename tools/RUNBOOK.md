# Bulk firm loading runbook

Loads Lusha company search pages into the Supabase `firms` table for Links Capital Finder.
Progress lives in `public.pull_jobs` (Supabase project `mufmcxwekkpwwhbnlqgo`), so each run continues where the last one stopped.

## One run (about 100 pages, 5,000 firms, 200 Lusha credits)

1. `select * from public.pull_jobs where not done order by id limit 1;`
   If nothing is returned, every job is finished: report the final counts and stop.
2. Clone this repo: `git clone https://github.com/links-global/investor-database.git /home/claude/repo`.
3. For pages `next_page` up to `min(next_page + 99, last_page)`, in batches of 12 pages:
   - Call Lusha `prospecting_company_search` with the job's `search` filters, `page_size: 50`, the page number and `_save_result_to_file: true`. Send the 12 calls of a batch together.
   - Pack the saved files into SQL (the Supabase deploy tool no longer accepts `sha256:<hash>:<path>` file references, so the old edge-function `loader` route does not work):
     `python3 -I /home/claude/repo/tools/build_sql.py "<segment>" "<firm_type>" /home/claude/pull/b<N>_ <the 12 saved file paths>`
     Saved results land in `/tmp/claude-tool-results/<session>/`; move each batch's files aside after packing so the next batch only picks up its own. It writes `b<N>_0.sql`, `b<N>_1.sql`, ... of 200 firms each (about 15 KB).
   - Print each file and pass its full text to Supabase `execute_sql`. Each call returns `firms_added`.
     (`kind` is a generated column, so wealth managers and introducers land as `kind = 'Introducer'` automatically.)
   - After each batch: `update public.pull_jobs set next_page = <last page done + 1>, updated_at = now(), log = '<short note>' where id = <id>;`
4. When `next_page > last_page`, set `done = true`.
5. Finish with `select count(*) from public.firms;` and report the job progress.

## Rules
- Lusha rate limits: 400 requests an hour, 2,000 a day. Stop the run early if a 429 comes back and record progress.
- Do not reveal emails or phone numbers. Contacts are pulled on demand only, for firms the team chooses to approach.
- If a page returns zero results, mark the job done.
