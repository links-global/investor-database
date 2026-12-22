-- The approved outreach wording for each deal lives with the deal, not in the public code.
alter table public.products add column pitch jsonb check (pitch is null or (jsonb_typeof(pitch)='object' and length(pitch::text)<5000));
