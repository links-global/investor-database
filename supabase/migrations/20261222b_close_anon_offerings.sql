-- These run with the owner's rights and could be called without signing in.
revoke execute on function public.add_offering(bigint,text,text,text), public.offerings_tag_firm() from public, anon;
revoke execute on function public.offerings_tag_firm() from authenticated;
