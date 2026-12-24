alter table private.first_message_jobs
  add column requested_by uuid,
  add column replace_message text;

create function public.claim_first_message_jobs_v2()
returns table(
  lead_id bigint, claim_token uuid, context_version timestamptz,
  customer_name text, sender_name text, service text, area text, post_text text, job_context text
)
language sql
security definer
set search_path = ''
as $$
  with eligible as (
    select j.lead_id
    from private.first_message_jobs j
    join public.initial_leads l on l.id = j.lead_id
    where j.available_at <= now() and j.attempts < 3 and (case when j.replace_message is null then btrim(l.first_message) = '' else l.first_message = j.replace_message end)
    order by j.available_at, j.lead_id
    limit 5
    for update of j skip locked
  ),
  claimed as (
    update private.first_message_jobs j
    set claim_token = gen_random_uuid(),
        available_at = now() + interval '2 minutes',
        attempts = j.attempts + 1
    from eligible
    where j.lead_id = eligible.lead_id
    returning j.lead_id, j.claim_token, j.requested_by
  )
  select c.lead_id, c.claim_token, l.updated_at,
    l.cust_name, p.full_name, l.service, l.area, l.post_text, l.job_context
  from claimed c join public.initial_leads l on l.id = c.lead_id
  left join public.profiles p on p.id = coalesce(c.requested_by, l.created_by);
$$;

revoke execute on function public.claim_first_message_jobs_v2() from public, anon, authenticated;
grant execute on function public.claim_first_message_jobs_v2() to service_role;

create or replace function public.finish_first_message_job(
  p_lead_id bigint, p_token uuid, p_context_version timestamptz, p_message text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved_id bigint;
  expected_message text;
begin
  perform 1 from public.initial_leads where id = p_lead_id for update;
  if not found then return false; end if;

  select replace_message into expected_message from private.first_message_jobs
    where lead_id = p_lead_id and claim_token = p_token for update;
  if not found then return false; end if;

  if p_message is null or length(btrim(p_message)) not between 1 and 480 then
    update private.first_message_jobs
      set available_at = now() + interval '1 minute', claim_token = null
      where lead_id = p_lead_id;
    return false;
  end if;

  update public.initial_leads
    set first_message = btrim(p_message)
    where id = p_lead_id and updated_at = p_context_version and (case when expected_message is null then btrim(first_message) = '' else first_message = expected_message end)
    returning id into saved_id;

  if saved_id is null and exists (
    select 1 from public.initial_leads where id = p_lead_id and (case when expected_message is null then btrim(first_message) = '' else first_message = expected_message end)
  ) then
    -- The lead was edited during generation. Give the new context a fresh attempt.
    update private.first_message_jobs
      set available_at = now(), attempts = 0, claim_token = null
      where lead_id = p_lead_id;
  else
    delete from private.first_message_jobs where lead_id = p_lead_id;
  end if;
  return saved_id is not null;
end;
$$;

create or replace function private.dispatch_first_message_jobs()
returns void
language plpgsql
set search_path = ''
as $$
declare
  job_url text := 'https://goimhbtqgjrcpsadpcuu.supabase.co/functions/v1/draft-lead-first-messages';
  cron_secret text;
begin
  delete from private.first_message_jobs j using public.initial_leads l
    where j.lead_id = l.id and (
      (j.replace_message is null and btrim(l.first_message) <> '')
      or (j.replace_message is not null and l.first_message is distinct from j.replace_message)
    );

  if not exists (
    select 1 from private.first_message_jobs where attempts < 3 and available_at <= now()
  ) then return; end if;

  select decrypted_secret into cron_secret from vault.decrypted_secrets
    where name = 'ai_cron_secret' limit 1;
  if coalesce(cron_secret, '') = '' then return; end if;

  perform net.http_post(
    url := job_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', cron_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000
  );
end;
$$;

create or replace function private.get_lead_first_message_progress(p_lead_id bigint)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_team_member()) then
    raise exception 'Team membership is required' using errcode = '42501';
  end if;

  return coalesce((
    select case
      when btrim(l.first_message) <> ''
        and (j.replace_message is null or l.first_message is distinct from j.replace_message) then 'ready'
      when j.lead_id is null then 'idle'
      when j.claim_token is not null and j.available_at > now() then 'drafting'
      when j.attempts >= 3 then 'failed'
      when j.attempts > 0 then 'retrying'
      else 'queued'
    end
    from public.initial_leads l
    left join private.first_message_jobs j on j.lead_id = l.id
    where l.id = p_lead_id
  ), 'idle');
end;
$$;

create function private.request_lead_first_message(p_lead_id bigint, p_replace_message text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_message text;
begin
  if not (select private.is_team_member()) then
    raise exception 'Team membership is required' using errcode = '42501';
  end if;

  select first_message into current_message
    from public.initial_leads where id = p_lead_id for update;
  if not found then return false; end if;
  if p_replace_message is null and btrim(current_message) <> '' then return false; end if;
  if p_replace_message is not null and current_message is distinct from p_replace_message then
    return false;
  end if;

  insert into private.first_message_jobs as job (lead_id, requested_by, replace_message)
    values (p_lead_id, (select auth.uid()), p_replace_message)
    on conflict (lead_id) do update
      set requested_by = excluded.requested_by, replace_message = excluded.replace_message,
          attempts = 0, available_at = now(), claim_token = null
      where (job.claim_token is null or job.available_at <= now())
        and (job.attempts >= 3 or job.replace_message is distinct from excluded.replace_message);
  return true;
end;
$$;

create function public.request_lead_first_message(p_lead_id bigint, p_replace_message text)
returns boolean
language sql
security invoker
set search_path = ''
as $$ select private.request_lead_first_message(p_lead_id, p_replace_message); $$;

revoke execute on function private.request_lead_first_message(bigint, text) from public, anon;
revoke execute on function public.request_lead_first_message(bigint, text) from public, anon;
grant execute on function private.request_lead_first_message(bigint, text) to authenticated;
grant execute on function public.request_lead_first_message(bigint, text) to authenticated;
