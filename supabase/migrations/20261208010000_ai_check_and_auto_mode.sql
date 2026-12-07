-- Always-visible AI check & Server-side Auto AI Mode
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Allow system/auto claims without a logged-in auth user
alter table public.raw_post_ai_claims
  alter column claimed_by drop not null,
  add column if not exists claim_source text not null default 'user'
    check (claim_source in ('user', 'auto'));

-- Index for pending count & auto-mode queries
create index if not exists raw_posts_pending_eligible_idx
  on public.raw_posts (captured_at desc, id desc)
  where status = 'New' and duplicate_detected = false;

create index if not exists activity_log_action_created_idx
  on public.activity_log (action, created_at desc);

-- Auto mode settings columns
alter table public.settings
  add column if not exists ai_auto_enabled boolean not null default false,
  add column if not exists ai_auto_interval_minutes int not null default 5,
  add column if not exists ai_auto_batch_size int not null default 50,
  add column if not exists ai_auto_daily_cap int not null default 1000,
  add column if not exists ai_auto_last_run_at timestamptz,
  add column if not exists ai_auto_last_result jsonb,
  add column if not exists ai_auto_consecutive_failures int not null default 0,
  add column if not exists ai_auto_disabled_reason text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'settings_ai_auto_interval_check' and conrelid = 'public.settings'::regclass
  ) then
    alter table public.settings
      add constraint settings_ai_auto_interval_check
      check (ai_auto_interval_minutes between 1 and 60);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'settings_ai_auto_batch_size_check' and conrelid = 'public.settings'::regclass
  ) then
    alter table public.settings
      add constraint settings_ai_auto_batch_size_check
      check (ai_auto_batch_size between 10 and 50);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'settings_ai_auto_daily_cap_check' and conrelid = 'public.settings'::regclass
  ) then
    alter table public.settings
      add constraint settings_ai_auto_daily_cap_check
      check (ai_auto_daily_cap >= 0);
  end if;
end $$;

-- Store a random cron secret in Supabase Vault if not already created
do $$
declare
  v_existing uuid;
  v_secret text;
begin
  select id into v_existing from vault.secrets where name = 'ai_cron_secret' limit 1;
  if v_existing is null then
    v_secret := 'rcs_' || replace(gen_random_uuid()::text, '-', '') || encode(extensions.gen_random_bytes(16), 'hex');
    perform vault.create_secret(v_secret, 'ai_cron_secret', 'Authenticates pg_cron calls to classify-raw-posts-auto');
  end if;
end $$;

-- Helper: count posts checked by auto mode in the current UTC day
create or replace function private.ai_auto_checked_today()
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum((details->>'analyzed')::int), 0)::int
  from public.activity_log
  where action = 'ai_classification_auto_run'
    and created_at >= (date_trunc('day', now() at time zone 'UTC') at time zone 'UTC');
$$;

revoke execute on function private.ai_auto_checked_today() from public, anon, authenticated;

-- Helper: constant-time verification of x-cron-secret against Vault (service_role only)
create or replace function private.verify_ai_cron_secret(p_secret text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_expected text;
  v_len int;
  v_diff int := 0;
  i int;
begin
  if p_secret is null or p_secret = '' then
    return false;
  end if;

  select decrypted_secret
    into v_expected
    from vault.decrypted_secrets
    where name = 'ai_cron_secret'
    limit 1;

  if v_expected is null or v_expected = '' then
    return false;
  end if;

  if length(p_secret) <> length(v_expected) then
    return false;
  end if;

  v_len := length(v_expected);
  for i in 1..v_len loop
    v_diff := v_diff | (ascii(substr(p_secret, i, 1)) # ascii(substr(v_expected, i, 1)));
  end loop;

  return v_diff = 0;
end;
$$;

revoke execute on function private.verify_ai_cron_secret(text) from public, anon, authenticated;
grant execute on function private.verify_ai_cron_secret(text) to service_role;

-- Service-role RPC wrapper in public (revoked from public/anon/authenticated) so Edge Function can call via supabase.rpc
create or replace function public.verify_ai_cron_secret(p_secret text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select private.verify_ai_cron_secret(p_secret);
$$;

revoke execute on function public.verify_ai_cron_secret(text) from public, anon, authenticated;
grant execute on function public.verify_ai_cron_secret(text) to service_role;

-- Atomic select + claim for next_pending mode (both user clicks and server auto runs)
create or replace function private.claim_next_pending_raw_posts(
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
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit int;
  v_status text;
  v_area text;
  v_keyword text;
  v_account text;
  v_search text;
  v_date_from timestamptz;
  v_date_to timestamptz;
  v_expires_at timestamptz;
begin
  v_limit := greatest(1, least(coalesce(p_limit, 50), 50));
  v_status := nullif(btrim(coalesce(p_filters->>'status', '')), '');
  v_area := nullif(btrim(coalesce(p_filters->>'area', '')), '');
  v_keyword := nullif(btrim(coalesce(p_filters->>'keyword', '')), '');
  v_account := nullif(btrim(coalesce(p_filters->>'account', '')), '');
  v_search := nullif(btrim(coalesce(p_filters->>'search', '')), '');

  if nullif(p_filters->>'dateFrom', '') is not null then
    v_date_from := (p_filters->>'dateFrom')::timestamptz;
  end if;
  if nullif(p_filters->>'dateTo', '') is not null then
    v_date_to := (p_filters->>'dateTo')::timestamptz;
  end if;

  -- Purge stale claims first
  delete from public.raw_post_ai_claims where expires_at < now();

  v_expires_at := now() + interval '3 minutes';

  return query
  with candidates as (
    select rp.id, rp.post_text, rp.status, rp.section, rp.duplicate_detected
    from public.raw_posts rp
    where rp.status = 'New'
      and rp.duplicate_detected = false
      and rp.section <> 'Duplicate'
      and length(btrim(rp.post_text)) >= 20
      and (coalesce(p_section, 'All Posts') = 'All Posts' or rp.section = p_section)
      and (v_status is null or rp.status = v_status)
      and (v_area is null or rp.area = v_area)
      and (v_keyword is null or rp.included_keyword = v_keyword)
      and (v_account is null or rp.account = v_account)
      and (v_date_from is null or rp.captured_at >= v_date_from)
      and (v_date_to is null or rp.captured_at <= v_date_to)
      and (
        v_search is null
        or rp.post_text ilike '%' || v_search || '%'
        or rp.name ilike '%' || v_search || '%'
        or rp.account ilike '%' || v_search || '%'
      )
      and not exists (
        select 1
        from public.raw_post_ai_claims c
        where c.post_id = rp.id
          and c.expires_at >= now()
      )
    order by rp.captured_at desc, rp.id desc
    for update of rp skip locked
    limit v_limit
  ),
  inserted_claims as (
    insert into public.raw_post_ai_claims (post_id, claimed_by, claim_source, claimed_at, expires_at)
    select c.id, p_claimed_by, coalesce(p_claim_source, 'user'), now(), v_expires_at
    from candidates c
    on conflict (post_id) do nothing
    returning post_id
  )
  select cand.id, cand.post_text, cand.status, cand.section, cand.duplicate_detected
  from candidates cand
  join inserted_claims ic on ic.post_id = cand.id;
end;
$$;

revoke execute on function private.claim_next_pending_raw_posts(uuid, text, int, text, jsonb) from public, anon, authenticated;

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
set search_path = ''
as $$
  select * from private.claim_next_pending_raw_posts(p_claimed_by, p_claim_source, p_limit, p_section, p_filters);
$$;

revoke execute on function public.claim_next_pending_raw_posts(uuid, text, int, text, jsonb) from public, anon, authenticated;
grant execute on function public.claim_next_pending_raw_posts(uuid, text, int, text, jsonb) to service_role;

-- Cheap live pending count RPC (respects active section & filters)
create or replace function public.get_raw_post_pending_count(
  p_section text default 'All Posts',
  p_search text default null,
  p_status text default null,
  p_area text default null,
  p_keyword text default null,
  p_account text default null,
  p_date_from timestamptz default null,
  p_date_to timestamptz default null
)
returns bigint
language plpgsql
stable
set search_path = ''
as $$
declare
  v_search text;
  v_status text;
  v_area text;
  v_keyword text;
  v_account text;
  v_count bigint;
begin
  if not (select private.is_team_member()) then
    return 0;
  end if;

  v_search := nullif(btrim(coalesce(p_search, '')), '');
  v_status := nullif(btrim(coalesce(p_status, '')), '');
  v_area := nullif(btrim(coalesce(p_area, '')), '');
  v_keyword := nullif(btrim(coalesce(p_keyword, '')), '');
  v_account := nullif(btrim(coalesce(p_account, '')), '');

  select count(*)
    into v_count
    from public.raw_posts rp
    where rp.status = 'New'
      and rp.duplicate_detected = false
      and rp.section <> 'Duplicate'
      and length(btrim(rp.post_text)) >= 20
      and (coalesce(p_section, 'All Posts') = 'All Posts' or rp.section = p_section)
      and (v_status is null or rp.status = v_status)
      and (v_area is null or rp.area = v_area)
      and (v_keyword is null or rp.included_keyword = v_keyword)
      and (v_account is null or rp.account = v_account)
      and (p_date_from is null or rp.captured_at >= p_date_from)
      and (p_date_to is null or rp.captured_at <= p_date_to)
      and (
        v_search is null
        or rp.post_text ilike '%' || v_search || '%'
        or rp.name ilike '%' || v_search || '%'
        or rp.account ilike '%' || v_search || '%'
      )
      and not exists (
        select 1
        from public.raw_post_ai_claims c
        where c.post_id = rp.id
          and c.expires_at > now()
      );

  return coalesce(v_count, 0);
end;
$$;

revoke execute on function public.get_raw_post_pending_count(text, text, text, text, text, text, timestamptz, timestamptz) from public, anon;
grant execute on function public.get_raw_post_pending_count(text, text, text, text, text, text, timestamptz, timestamptz) to authenticated;

-- Non-secret Auto AI status helper (in private schema for security-definer access to settings)
create or replace function private.get_ai_auto_status_internal()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'enabled', s.ai_auto_enabled,
    'interval_minutes', s.ai_auto_interval_minutes,
    'batch_size', s.ai_auto_batch_size,
    'daily_cap', s.ai_auto_daily_cap,
    'last_run_at', s.ai_auto_last_run_at,
    'last_result', s.ai_auto_last_result,
    'consecutive_failures', s.ai_auto_consecutive_failures,
    'disabled_by_failures', (not s.ai_auto_enabled and s.ai_auto_consecutive_failures >= 5),
    'disabled_reason', s.ai_auto_disabled_reason,
    'checked_today', private.ai_auto_checked_today()
  )
  from public.settings s
  where s.id = 1;
$$;

revoke execute on function private.get_ai_auto_status_internal() from public, anon;
grant execute on function private.get_ai_auto_status_internal() to authenticated;

create or replace function public.get_ai_auto_status()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case
    when (select private.is_team_member()) then private.get_ai_auto_status_internal()
    else '{}'::jsonb
  end;
$$;

revoke execute on function public.get_ai_auto_status() from public, anon;
grant execute on function public.get_ai_auto_status() to authenticated;

-- Cron tick dispatcher (SECURITY DEFINER in private schema)
create or replace function private.dispatch_auto_ai_classification(p_force boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.settings%rowtype;
  v_checked_today int;
  v_has_pending boolean;
  v_has_active_claims boolean;
  v_secret text;
  v_req_id bigint;
begin
  select * into v_settings from public.settings where id = 1;
  if not found then
    return jsonb_build_object('fired', false, 'reason', 'settings_missing');
  end if;

  if not p_force then
    if not v_settings.ai_auto_enabled then
      return jsonb_build_object('fired', false, 'reason', 'disabled');
    end if;

    if v_settings.ai_auto_consecutive_failures >= 5 then
      return jsonb_build_object('fired', false, 'reason', 'circuit_breaker');
    end if;

    if v_settings.ai_auto_last_run_at is not null
       and now() < v_settings.ai_auto_last_run_at + make_interval(mins => v_settings.ai_auto_interval_minutes) then
      return jsonb_build_object('fired', false, 'reason', 'interval_not_elapsed');
    end if;
  end if;

  -- Overlap protection: skip if non-stale claims exist
  select exists (
    select 1 from public.raw_post_ai_claims where expires_at > now()
  ) into v_has_active_claims;

  if v_has_active_claims then
    return jsonb_build_object('fired', false, 'reason', 'active_run_in_progress');
  end if;

  -- Daily cap check
  v_checked_today := private.ai_auto_checked_today();
  if v_settings.ai_auto_daily_cap > 0 and v_checked_today >= v_settings.ai_auto_daily_cap then
    return jsonb_build_object('fired', false, 'reason', 'daily_cap_reached', 'checked_today', v_checked_today);
  end if;

  -- Skip HTTP call entirely if 0 eligible pending posts exist
  select exists (
    select 1
    from public.raw_posts rp
    where rp.status = 'New'
      and rp.duplicate_detected = false
      and rp.section <> 'Duplicate'
      and length(btrim(rp.post_text)) >= 20
      and not exists (
        select 1 from public.raw_post_ai_claims c
        where c.post_id = rp.id and c.expires_at > now()
      )
  ) into v_has_pending;

  if not v_has_pending then
    return jsonb_build_object('fired', false, 'reason', 'no_pending_posts');
  end if;

  select decrypted_secret
    into v_secret
    from vault.decrypted_secrets
    where name = 'ai_cron_secret'
    limit 1;

  if v_secret is null or v_secret = '' then
    return jsonb_build_object('fired', false, 'reason', 'cron_secret_missing');
  end if;

  select net.http_post(
    url := 'https://goimhbtqgjrcpsadpcuu.supabase.co/functions/v1/classify-raw-posts-auto',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', v_secret
    ),
    body := jsonb_build_object('force', p_force)
  ) into v_req_id;

  return jsonb_build_object('fired', true, 'request_id', v_req_id);
end;
$$;

revoke execute on function private.dispatch_auto_ai_classification(boolean) from public, anon, authenticated;
grant execute on function private.dispatch_auto_ai_classification(boolean) to service_role;

-- Admin-only RPC for "Run now" in Settings
create or replace function private.admin_trigger_auto_ai_internal()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.has_role((select auth.uid()), 'admin')) then
    raise exception 'Admin privileges required';
  end if;
  return private.dispatch_auto_ai_classification(true);
end;
$$;

revoke execute on function private.admin_trigger_auto_ai_internal() from public, anon;
grant execute on function private.admin_trigger_auto_ai_internal() to authenticated;

create or replace function public.admin_trigger_auto_ai()
returns jsonb
language sql
set search_path = ''
as $$
  select private.admin_trigger_auto_ai_internal();
$$;

revoke execute on function public.admin_trigger_auto_ai() from public, anon;
grant execute on function public.admin_trigger_auto_ai() to authenticated;

-- Reset circuit breaker automatically when admin re-enables ai_auto_enabled
create or replace function private.reset_ai_auto_failures_on_enable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.ai_auto_enabled = false and new.ai_auto_enabled = true then
    new.ai_auto_consecutive_failures := 0;
    new.ai_auto_disabled_reason := null;
  end if;
  return new;
end;
$$;

revoke execute on function private.reset_ai_auto_failures_on_enable() from public, anon, authenticated;

drop trigger if exists trg_settings_reset_ai_auto_failures on public.settings;
create trigger trg_settings_reset_ai_auto_failures
  before update on public.settings
  for each row execute function private.reset_ai_auto_failures_on_enable();

-- Schedule pg_cron every minute (idempotent)
do $$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id from cron.job where jobname = 'reeses-auto-ai-classify' limit 1;
  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;

  perform cron.schedule(
    'reeses-auto-ai-classify',
    '* * * * *',
    $cron$select private.dispatch_auto_ai_classification(false);$cron$
  );
end $$;
