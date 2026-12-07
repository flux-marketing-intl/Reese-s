-- Ensure service_role RPC wrappers execute cleanly without requiring direct schema privileges
grant usage on schema private to service_role;

create or replace function public.verify_ai_cron_secret(p_secret text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.verify_ai_cron_secret(p_secret);
$$;

revoke execute on function public.verify_ai_cron_secret(text) from public, anon, authenticated;
grant execute on function public.verify_ai_cron_secret(text) to service_role;

create or replace function public.claim_next_pending_raw_posts(
  p_claimed_by uuid,
  p_claim_source text,
  p_limit int default 50,
  p_section text default 'All Posts',
  p_filters jsonb default '{}'::jsonb
)
returns table (
  id bigint,
  post_text text,
  status text,
  section text,
  duplicate_detected boolean
)
language sql
security definer
set search_path = ''
as $$
  select * from private.claim_next_pending_raw_posts(p_claimed_by, p_claim_source, p_limit, p_section, p_filters);
$$;

revoke execute on function public.claim_next_pending_raw_posts(uuid, text, int, text, jsonb) from public, anon, authenticated;
grant execute on function public.claim_next_pending_raw_posts(uuid, text, int, text, jsonb) to service_role;
