-- Remove daily cap and add ai_auto_runs ledger + stale run sweeper

-- 1. Remove settings.ai_auto_daily_cap and its check constraint
alter table public.settings
  drop constraint if exists settings_ai_auto_daily_cap_check,
  drop column if exists ai_auto_daily_cap;

-- 2. Update non-secret status helper to stop returning daily_cap (keep checked_today)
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

-- 3. Create ai_auto_runs ledger table (admin read-only via RLS)
create table if not exists public.ai_auto_runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz null,
  outcome text not null default 'started'
    check (outcome in ('started', 'completed', 'failed', 'stale')),
  analyzed int not null default 0,
  yes int not null default 0,
  no int not null default 0,
  failed_batches int not null default 0,
  error text null,
  request_id bigint null,
  source text not null default 'cron'
    check (source in ('cron', 'manual_run_now'))
);

create index if not exists ai_auto_runs_started_at_idx
  on public.ai_auto_runs (started_at desc);

create index if not exists ai_auto_runs_outcome_started_idx
  on public.ai_auto_runs (outcome, started_at desc);

alter table public.ai_auto_runs enable row level security;

revoke all on public.ai_auto_runs from public, anon, authenticated;
grant select on public.ai_auto_runs to authenticated;
grant all on public.ai_auto_runs to service_role;

drop policy if exists "Admins can read ai_auto_runs" on public.ai_auto_runs;
create policy "Admins can read ai_auto_runs"
  on public.ai_auto_runs
  for select
  to authenticated
  using ((select private.has_role((select auth.uid()), 'admin')));

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'ai_auto_runs'
  ) then
    alter publication supabase_realtime add table public.ai_auto_runs;
  end if;
end $$;

-- 4. Atomic run finalizer (service_role only, prevents double-counting after stale sweep)
create or replace function private.finalize_ai_auto_run_internal(
  p_run_id uuid,
  p_outcome text,
  p_analyzed int default 0,
  p_yes int default 0,
  p_no int default 0,
  p_failed_batches int default 0,
  p_model text default null,
  p_error text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.ai_auto_runs%rowtype;
  v_settings public.settings%rowtype;
  v_now timestamptz := now();
  v_new_failures int;
  v_disabled boolean := false;
  v_err text := nullif(btrim(coalesce(p_error, '')), '');
  v_last_res jsonb;
begin
  if p_outcome not in ('completed', 'failed') then
    raise exception 'Invalid finalize outcome: %', p_outcome;
  end if;

  select * into v_run
  from public.ai_auto_runs
  where id = p_run_id
  for update;

  if not found then
    return jsonb_build_object('found', false);
  end if;

  -- If the sweeper already marked this run stale, only backfill counts without altering failure counters
  if v_run.outcome = 'stale' then
    update public.ai_auto_runs
       set analyzed = greatest(0, coalesce(p_analyzed, 0)),
           yes = greatest(0, coalesce(p_yes, 0)),
           no = greatest(0, coalesce(p_no, 0)),
           failed_batches = greatest(0, coalesce(p_failed_batches, 0))
     where id = p_run_id;

    if coalesce(p_analyzed, 0) > 0 then
      insert into public.activity_log (actor_id, actor_name, action, entity_type, entity_id, details)
      values (
        null,
        'System (auto AI)',
        'ai_classification_auto_run',
        'raw_posts',
        p_run_id::text,
        jsonb_build_object(
          'analyzed', coalesce(p_analyzed, 0),
          'yes', coalesce(p_yes, 0),
          'no', coalesce(p_no, 0),
          'failedBatches', coalesce(p_failed_batches, 0),
          'model', p_model,
          'source', v_run.source,
          'late_after_stale', true
        )
      );
    end if;

    return jsonb_build_object('found', true, 'outcome', 'stale', 'already_stale', true);
  end if;

  update public.ai_auto_runs
     set finished_at = v_now,
         outcome = p_outcome,
         analyzed = greatest(0, coalesce(p_analyzed, 0)),
         yes = greatest(0, coalesce(p_yes, 0)),
         no = greatest(0, coalesce(p_no, 0)),
         failed_batches = greatest(0, coalesce(p_failed_batches, 0)),
         error = v_err
   where id = p_run_id;

  if coalesce(p_analyzed, 0) > 0 then
    insert into public.activity_log (actor_id, actor_name, action, entity_type, entity_id, details)
    values (
      null,
      'System (auto AI)',
      'ai_classification_auto_run',
      'raw_posts',
      p_run_id::text,
      jsonb_build_object(
        'analyzed', coalesce(p_analyzed, 0),
        'yes', coalesce(p_yes, 0),
        'no', coalesce(p_no, 0),
        'failedBatches', coalesce(p_failed_batches, 0),
        'model', p_model,
        'source', v_run.source
      )
    );
  end if;

  select * into v_settings from public.settings where id = 1 for update;

  if p_outcome = 'completed' then
    v_last_res := jsonb_build_object(
      'analyzed', coalesce(p_analyzed, 0),
      'yes', coalesce(p_yes, 0),
      'no', coalesce(p_no, 0),
      'failedBatches', 0,
      'model', p_model,
      'run_id', p_run_id
    );

    update public.settings
       set ai_auto_last_run_at = v_now,
           ai_auto_last_result = v_last_res,
           ai_auto_consecutive_failures = 0,
           ai_auto_disabled_reason = null
     where id = 1;

    return jsonb_build_object(
      'found', true,
      'outcome', 'completed',
      'consecutive_failures', 0,
      'auto_disabled', false
    );
  end if;

  -- Failed run: increment breaker counter
  v_new_failures := coalesce(v_settings.ai_auto_consecutive_failures, 0) + 1;
  v_disabled := v_new_failures >= 5;
  v_last_res := jsonb_build_object(
    'analyzed', coalesce(p_analyzed, 0),
    'yes', coalesce(p_yes, 0),
    'no', coalesce(p_no, 0),
    'failedBatches', greatest(1, coalesce(p_failed_batches, 0)),
    'error', coalesce(v_err, 'Auto classification failed'),
    'run_id', p_run_id
  );

  update public.settings
     set ai_auto_last_run_at = v_now,
         ai_auto_last_result = v_last_res,
         ai_auto_consecutive_failures = v_new_failures,
         ai_auto_enabled = case when v_disabled then false else ai_auto_enabled end,
         ai_auto_disabled_reason = case
           when v_disabled then 'Auto mode disabled after 5 consecutive failures: ' || coalesce(v_err, 'Auto classification failed')
           else null
         end
   where id = 1;

  if v_disabled and v_settings.ai_auto_enabled then
    insert into public.activity_log (actor_id, actor_name, action, entity_type, entity_id, details)
    values (
      null,
      'System (auto AI)',
      'ai_classification_auto_disabled',
      'settings',
      '1',
      jsonb_build_object(
        'consecutive_failures', v_new_failures,
        'error', coalesce(v_err, 'Auto classification failed'),
        'run_id', p_run_id
      )
    );
  end if;

  return jsonb_build_object(
    'found', true,
    'outcome', 'failed',
    'consecutive_failures', v_new_failures,
    'auto_disabled', v_disabled
  );
end;
$$;

revoke execute on function private.finalize_ai_auto_run_internal(uuid, text, int, int, int, int, text, text) from public, anon, authenticated;
grant execute on function private.finalize_ai_auto_run_internal(uuid, text, int, int, int, int, text, text) to service_role;

create or replace function public.finalize_ai_auto_run(
  p_run_id uuid,
  p_outcome text,
  p_analyzed int default 0,
  p_yes int default 0,
  p_no int default 0,
  p_failed_batches int default 0,
  p_model text default null,
  p_error text default null
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.finalize_ai_auto_run_internal(
    p_run_id, p_outcome, p_analyzed, p_yes, p_no, p_failed_batches, p_model, p_error
  );
$$;

revoke execute on function public.finalize_ai_auto_run(uuid, text, int, int, int, int, text, text) from public, anon, authenticated;
grant execute on function public.finalize_ai_auto_run(uuid, text, int, int, int, int, text, text) to service_role;

-- 5. Update cron dispatcher: 14d retention + stale sweep + ledger overlap + pre-insert run_id (no daily cap)
drop function if exists private.dispatch_auto_ai_classification(boolean);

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
  v_has_pending boolean;
  v_has_active_claims boolean;
  v_has_started_run boolean;
  v_secret text;
  v_run_id uuid;
  v_req_id bigint;
  v_source text := case when p_source in ('cron', 'manual_run_now') then p_source else 'cron' end;
begin
  -- Retention cleanup (runs > 14 days old)
  delete from public.ai_auto_runs
   where started_at < now() - interval '14 days';

  select * into v_settings from public.settings where id = 1 for update;
  if not found then
    return jsonb_build_object('fired', false, 'reason', 'settings_missing');
  end if;

  v_was_enabled := v_settings.ai_auto_enabled;

  -- Sweep stale runs in the same transaction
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

  -- Reload settings after any stale sweep updates
  select * into v_settings from public.settings where id = 1;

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

  -- Overlap protection: active claims OR started run younger than 4 minutes
  select exists (
    select 1 from public.raw_post_ai_claims where expires_at > now()
  ) into v_has_active_claims;

  if v_has_active_claims then
    return jsonb_build_object('fired', false, 'reason', 'active_run_in_progress');
  end if;

  select exists (
    select 1 from public.ai_auto_runs
    where outcome = 'started'
      and started_at >= now() - interval '4 minutes'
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

  -- Insert started run ledger row BEFORE dispatching pg_net call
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

revoke execute on function private.dispatch_auto_ai_classification(boolean, text) from public, anon, authenticated;
grant execute on function private.dispatch_auto_ai_classification(boolean, text) to service_role;

-- Update admin "Run now" RPC to record source = 'manual_run_now'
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
  return private.dispatch_auto_ai_classification(true, 'manual_run_now');
end;
$$;
