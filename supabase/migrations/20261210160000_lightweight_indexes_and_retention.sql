-- Lightweight DB optimizations:
-- 1. Drop redundant / unused indexes (preserving all FK indexes and active query/trigger indexes)
-- 2. Optimize get_raw_post_filter_options() to scan raw_posts once via GROUPING SETS
-- 3. Make every-minute cron dispatcher lock-free when idle and run hourly log/claim retention

drop index if exists public.user_roles_user_id_idx;
drop index if exists public.raw_posts_duplicate_detected_idx;
drop index if exists public.raw_posts_status_captured_at_id_idx;
drop index if exists public.raw_posts_posted_at_id_idx;
drop index if exists public.profiles_email_idx;
drop index if exists public.profiles_active_idx;
drop index if exists public.initial_leads_cust_name_trgm_idx;
drop index if exists public.initial_leads_phone_trgm_idx;
drop index if exists public.technicians_tech_name_trgm_idx;
drop index if exists public.technicians_business_name_trgm_idx;

-- Single-pass distinct filter options instead of 3 full-table scans
create or replace function public.get_raw_post_filter_options()
returns jsonb
language sql
stable
set search_path = ''
as $$
  with gate as (
    select (select private.is_team_member()) as allowed
  ),
  grouped as (
    select rp.area, rp.included_keyword, rp.account
    from public.raw_posts rp, gate g
    where g.allowed
    group by grouping sets ((rp.area), (rp.included_keyword), (rp.account))
  )
  select case
    when (select allowed from gate) then jsonb_build_object(
      'areas', coalesce((select jsonb_agg(area order by area) from grouped where area is not null and area <> ''), '[]'::jsonb),
      'keywords', coalesce((select jsonb_agg(included_keyword order by included_keyword) from grouped where included_keyword is not null and included_keyword <> ''), '[]'::jsonb),
      'accounts', coalesce((select jsonb_agg(account order by account) from grouped where account is not null and account <> ''), '[]'::jsonb)
    )
    else '{}'::jsonb
  end;
$$;

-- Lighter cron dispatcher:
-- - Skips FOR UPDATE lock on settings on idle minute ticks unless stale runs exist or eligible to fire
-- - Runs retention cleanup (ai_auto_runs > 14d, activity_log > 90d, expired claims) once per hour instead of every minute
create or replace function private.dispatch_auto_ai_classification(
  p_force boolean default false,
  p_source text default 'cron'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.settings%rowtype;
  v_stale record;
  v_now timestamptz := now();
  v_stale_msg text := 'Run did not report back (crash or timeout)';
  v_failures int;
  v_was_enabled boolean;
  v_has_stale boolean;
  v_has_pending boolean;
  v_has_active_claims boolean;
  v_has_started_run boolean;
  v_secret text;
  v_run_id uuid;
  v_req_id bigint;
  v_source text := case when p_source in ('cron', 'manual_run_now') then p_source else 'cron' end;
begin
  -- Hourly housekeeping instead of deleting on every 1-minute tick
  if extract(minute from v_now)::int = 0 then
    delete from public.ai_auto_runs
     where started_at < v_now - interval '14 days';
    delete from public.activity_log
     where created_at < v_now - interval '90 days';
    delete from public.raw_post_ai_claims
     where expires_at < v_now - interval '1 hour';
  end if;

  -- Fast lock-free check first for routine cron ticks when there are no stale runs to sweep
  select exists (
    select 1
    from public.ai_auto_runs
    where outcome = 'started'
      and started_at < v_now - interval '4 minutes'
  ) into v_has_stale;

  if not p_force and not v_has_stale then
    select * into v_settings from public.settings where id = 1;
    if not found then
      return jsonb_build_object('fired', false, 'reason', 'settings_missing');
    end if;
    if not v_settings.ai_auto_enabled then
      return jsonb_build_object('fired', false, 'reason', 'disabled');
    end if;
    if v_settings.ai_auto_consecutive_failures >= 5 then
      return jsonb_build_object('fired', false, 'reason', 'circuit_breaker');
    end if;
    if v_settings.ai_auto_last_run_at is not null
       and v_now < v_settings.ai_auto_last_run_at + make_interval(mins => v_settings.ai_auto_interval_minutes) then
      return jsonb_build_object('fired', false, 'reason', 'interval_not_elapsed');
    end if;
  end if;

  select * into v_settings from public.settings where id = 1 for update;
  if not found then
    return jsonb_build_object('fired', false, 'reason', 'settings_missing');
  end if;

  v_was_enabled := v_settings.ai_auto_enabled;

  -- Sweep stale runs in the same transaction
  if v_has_stale then
    for v_stale in
      with stale_target as (
        select id
        from public.ai_auto_runs
        where outcome = 'started'
          and started_at < v_now - interval '4 minutes'
        order by started_at asc
        for update
      ),
      updated_stale as (
        update public.ai_auto_runs r
           set outcome = 'stale',
               finished_at = v_now,
               error = v_stale_msg
          from stale_target st
         where r.id = st.id
        returning r.id, r.started_at, r.source
      )
      select id, started_at, source
      from updated_stale
      order by started_at asc
    loop
      update public.settings
         set ai_auto_consecutive_failures = coalesce(ai_auto_consecutive_failures, 0) + 1,
             ai_auto_last_run_at = v_now,
             ai_auto_last_result = jsonb_build_object(
               'analyzed', 0,
               'yes', 0,
               'no', 0,
               'failedBatches', 1,
               'error', v_stale_msg,
               'stale', true,
               'run_id', v_stale.id
             )
       where id = 1
      returning ai_auto_consecutive_failures into v_failures;

      insert into public.activity_log (actor_id, actor_name, action, entity_type, entity_id, details)
      values (
        null,
        'System (auto AI)',
        'ai_classification_auto_stale',
        'ai_auto_runs',
        v_stale.id::text,
        jsonb_build_object(
          'started_at', v_stale.started_at,
          'source', v_stale.source,
          'error', v_stale_msg,
          'consecutive_failures', v_failures
        )
      );

      if v_failures >= 5 then
        update public.settings
           set ai_auto_enabled = false,
               ai_auto_disabled_reason = 'Auto mode disabled after 5 consecutive failures: ' || v_stale_msg
         where id = 1;

        if v_was_enabled then
          v_was_enabled := false;
          insert into public.activity_log (actor_id, actor_name, action, entity_type, entity_id, details)
          values (
            null,
            'System (auto AI)',
            'ai_classification_auto_disabled',
            'settings',
            '1',
            jsonb_build_object(
              'consecutive_failures', v_failures,
              'error', v_stale_msg,
              'run_id', v_stale.id
            )
          );
        end if;
      end if;
    end loop;

    select * into v_settings from public.settings where id = 1;
  end if;

  if not p_force then
    if not v_settings.ai_auto_enabled then
      return jsonb_build_object('fired', false, 'reason', 'disabled');
    end if;

    if v_settings.ai_auto_consecutive_failures >= 5 then
      return jsonb_build_object('fired', false, 'reason', 'circuit_breaker');
    end if;

    if v_settings.ai_auto_last_run_at is not null
       and v_now < v_settings.ai_auto_last_run_at + make_interval(mins => v_settings.ai_auto_interval_minutes) then
      return jsonb_build_object('fired', false, 'reason', 'interval_not_elapsed');
    end if;
  end if;

  -- Overlap protection: active claims OR started run younger than 4 minutes
  select exists (
    select 1 from public.raw_post_ai_claims where expires_at > v_now
  ) into v_has_active_claims;

  if v_has_active_claims then
    return jsonb_build_object('fired', false, 'reason', 'active_run_in_progress');
  end if;

  select exists (
    select 1 from public.ai_auto_runs
    where outcome = 'started'
      and started_at >= v_now - interval '4 minutes'
  ) into v_has_started_run;

  if v_has_started_run then
    return jsonb_build_object('fired', false, 'reason', 'active_run_in_progress');
  end if;

  -- Skip HTTP call entirely if 0 eligible pending posts exist (do not create run row)
  select exists (
    select 1
    from public.raw_posts rp
    where rp.status = 'New'
      and rp.duplicate_detected = false
      and rp.section <> 'Duplicate'
      and length(btrim(rp.post_text)) >= 20
      and not exists (
        select 1 from public.raw_post_ai_claims c
        where c.post_id = rp.id and c.expires_at > v_now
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

  insert into public.ai_auto_runs (outcome, source)
  values ('started', v_source)
  returning id into v_run_id;

  select net.http_post(
    url := 'https://goimhbtqgjrcpsadpcuu.supabase.co/functions/v1/classify-raw-posts-auto',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', v_secret
    ),
    body := jsonb_build_object(
      'force', p_force,
      'run_id', v_run_id::text,
      'source', v_source
    )
  ) into v_req_id;

  update public.ai_auto_runs
     set request_id = v_req_id
   where id = v_run_id;

  return jsonb_build_object('fired', true, 'request_id', v_req_id, 'run_id', v_run_id);
end;
$$;
