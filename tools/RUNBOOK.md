# Bulk firm loading runbook

Loads Lusha company search pages into the Supabase `firms` table for Links Capital Finder.
Progress lives in `public.pull_jobs` (Supabase project `mufmcxwekkpwwhbnlqgo`), so each run continues where the last one stopped.

## One run (about 100 pages, 5,000 firms, 200 Lusha credits)

1. `select * from public.pull_jobs where not done order by id limit 1;`
   If nothing is returned, every job is finished: report the final counts and stop.
2. Clone this repo: `git clone https://github.com/links-global/investor-database.git /home/claude/repo`.
3. For pages `next_page` up to `min(next_page + 99, last_page)`, in batches of 12 pages:
   - Call Lusha `prospecting_company_search` with the job's `search` filters, `page_size: 50`, the page number and `_save_result_to_file: true`. Send the 12 calls of a batch together.
   - Pack the saved files:
     `python3 /home/claude/repo/tools/build_chunks.py "<segment>" "<firm_type>" /home/claude/pull/b<N>_ <the 12 saved file paths>`
     (create `/home/claude/pull` first). It prints each chunk's path, size and sha256.
   - For each chunk, deploy the Supabase edge function `loader` (verify_jwt true, entrypoint index.ts) with two files:
     - `index.ts`: the contents of `tools/loader_index.ts`, passed inline.
     - `data.ts`: passed as a file reference `sha256:<sha256>:<chunk path>`.
     Then run `select public.run_loader();` and wait a few seconds before the next deploy.
   - After each batch: `update public.pull_jobs set next_page = <last page done + 1>, updated_at = now(), log = '<short note>' where id = <id>;`
4. When `next_page > last_page`, set `done = true`.
5. Finish with `select count(*) from public.firms;` and report the job progress.

## Rules
- Lusha rate limits: 400 requests an hour, 2,000 a day. Stop the run early if a 429 comes back and record progress.
- Do not reveal emails or phone numbers. Contacts are pulled on demand only, for firms the team chooses to approach.
- If a page returns zero results, mark the job done.
