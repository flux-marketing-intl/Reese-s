-- Align next_pending AI eligibility with Jellybean:
-- 1. Uncategorized ('All Posts') only in claim_next_pending_raw_posts, get_raw_post_pending_count, and dispatch_auto_ai_classification
-- 2. Auto mode 3-day captured_at window via p_max_age_days on claim_next_pending_raw_posts and interval '3 days' in dispatcher
-- 3. Tighten partial pending index to section = 'All Posts'

do $$
begin
  set local lock_timeout = '5s';
  execute 'drop index if exists public.raw_posts_pending_eligible_idx';
end $$;

create index if not exists raw_posts_pending_eligible_idx
  on public.raw_posts (captured_at desc, id desc)
  where (status = 'New' and duplicate_detected = false and section = 'All Posts');

-- Drop old 5-argument signatures to avoid ambiguous overloads
drop function if exists public.claim_next_pending_raw_posts(uuid, text, int, text, jsonb);
drop function if exists private.claim_next_pending_raw_posts(uuid, text, int, text, jsonb);

create or replace function private.claim_next_pending_raw_posts(
  p_claimed_by uuid,
  p_claim_source text,
  p_limit int default 50,
  p_section text default 'All Posts',
  p_filters jsonb default '{}'::jsonb,
  p_max_age_days int default null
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
  v_cutoff timestamptz;
begin
  if coalesce(p_section, 'All Posts') <> 'All Posts' then
    return;
  end if;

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

  if p_max_age_days is not null then
    v_cutoff := now() - make_interval(days => p_max_age_days);
  end if;

  delete from public.raw_post_ai_claims where expires_at < now();

  v_expires_at := now() + interval '3 minutes';

  return query
  with candidates as (
    select rp.id, rp.post_text, rp.status, rp.section, rp.duplicate_detected
    from public.raw_posts rp
    where rp.status = 'New'
      and rp.duplicate_detected = false
      and rp.section = 'All Posts'
      and length(btrim(rp.post_text)) >= 20
      and (v_cutoff is null or rp.captured_at >= v_cutoff)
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

revoke execute on function private.claim_next_pending_raw_posts(uuid, text, int, text, jsonb, int) from public, anon, authenticated;

create or replace function public.claim_next_pending_raw_posts(
  p_claimed_by uuid,
  p_claim_source text,
  p_limit int default 50,
  p_section text default 'All Posts',
  p_filters jsonb default '{}'::jsonb,
  p_max_age_days int default null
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
  select *
  from private.claim_next_pending_raw_posts(
    p_claimed_by,
    p_claim_source,
    p_limit,
    p_section,
    p_filters,
    p_max_age_days
  );
$$;

revoke execute on function public.claim_next_pending_raw_posts(uuid, text, int, text, jsonb, int) from public, anon, authenticated;
grant execute on function public.claim_next_pending_raw_posts(uuid, text, int, text, jsonb, int) to service_role;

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

  if coalesce(p_section, 'All Posts') <> 'All Posts' then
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
      and rp.section = 'All Posts'
      and length(btrim(rp.post_text)) >= 20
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
          and c.expires_at >= now()
      );

  return coalesce(v_count, 0);
end;
$$;

revoke execute on function public.get_raw_post_pending_count(text, text, text, text, text, text, timestamptz, timestamptz) from public, anon;
grant execute on function public.get_raw_post_pending_count(text, text, text, text, text, text, timestamptz, timestamptz) to authenticated;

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
  if extract(minute from v_now)::int = 0 then
    delete from public.ai_auto_runs
     where started_at < v_now - interval '14 days';
    delete from public.activity_log
     where created_at < v_now - interval '90 days';
    delete from public.raw_post_ai_claims
     where expires_at < v_now - interval '1 hour';
  end if;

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

  -- Eligible for auto AI check: uncategorized ('All Posts') and captured within last 3 days
  select exists (
    select 1
    from public.raw_posts rp
    where rp.status = 'New'
      and rp.duplicate_detected = false
      and rp.section = 'All Posts'
      and rp.captured_at >= v_now - make_interval(days => 3)
      and length(btrim(rp.post_text)) >= 20
      and not exists (
        select 1 from public.raw_post_ai_claims c
        where c.post_id = rp.id and c.expires_at >= v_now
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
