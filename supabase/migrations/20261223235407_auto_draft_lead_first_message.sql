create table private.first_message_jobs (
  lead_id bigint primary key references public.initial_leads(id) on delete cascade,
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  claim_token uuid
);

create index first_message_jobs_pending_idx on private.first_message_jobs (available_at, lead_id)
  where attempts < 3;

create function private.enqueue_first_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if btrim(new.first_message) = '' then
    insert into private.first_message_jobs (lead_id) values (new.id)
      on conflict (lead_id) do nothing;
  end if;
  return new;
end;
$$;

revoke execute on function private.enqueue_first_message() from public, anon, authenticated;

create trigger initial_leads_enqueue_first_message
  after insert on public.initial_leads
  for each row execute function private.enqueue_first_message();

create function private.request_lead_first_message(p_lead_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.is_team_member()) then
    raise exception 'Team membership is required' using errcode = '42501';
  end if;

  insert into private.first_message_jobs as job (lead_id)
    select id from public.initial_leads where id = p_lead_id and btrim(first_message) = ''
    on conflict (lead_id) do update set attempts = 0, available_at = now(), claim_token = null
      where job.attempts >= 3 and job.available_at <= now();

  return exists (select 1 from private.first_message_jobs where lead_id = p_lead_id);
end;
$$;

create function public.request_lead_first_message(p_lead_id bigint)
returns boolean
language sql
security invoker
set search_path = ''
as $$ select private.request_lead_first_message(p_lead_id); $$;

revoke execute on function private.request_lead_first_message(bigint) from public, anon;
revoke execute on function public.request_lead_first_message(bigint) from public, anon;
grant execute on function private.request_lead_first_message(bigint) to authenticated;
grant execute on function public.request_lead_first_message(bigint) to authenticated;

create function public.claim_first_message_jobs()
returns table(
  lead_id bigint, claim_token uuid, context_version timestamptz,
  customer_name text, service text, area text, post_text text, job_context text
)
language sql
security definer
set search_path = ''
as $$
  with eligible as (
    select j.lead_id
    from private.first_message_jobs j
    join public.initial_leads l on l.id = j.lead_id
    where j.available_at <= now() and j.attempts < 3 and btrim(l.first_message) = ''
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
    returning j.lead_id, j.claim_token
  )
  select c.lead_id, c.claim_token, l.updated_at,
    l.cust_name, l.service, l.area, l.post_text, l.job_context
  from claimed c join public.initial_leads l on l.id = c.lead_id;
$$;

create function public.finish_first_message_job(
  p_lead_id bigint, p_token uuid, p_context_version timestamptz, p_message text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved_id bigint;
begin
  perform 1 from public.initial_leads where id = p_lead_id for update;
  if not found then return false; end if;

  perform 1 from private.first_message_jobs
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
    where id = p_lead_id and updated_at = p_context_version and btrim(first_message) = ''
    returning id into saved_id;

  if saved_id is null and exists (
    select 1 from public.initial_leads where id = p_lead_id and btrim(first_message) = ''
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

revoke execute on function public.claim_first_message_jobs() from public, anon, authenticated;
revoke execute on function public.finish_first_message_job(bigint, uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.claim_first_message_jobs() to service_role;
grant execute on function public.finish_first_message_job(bigint, uuid, timestamptz, text) to service_role;

create function private.dispatch_first_message_jobs()
returns void
language plpgsql
set search_path = ''
as $$
declare
  job_url text := 'https://goimhbtqgjrcpsadpcuu.supabase.co/functions/v1/draft-lead-first-messages';
  cron_secret text;
begin
  delete from private.first_message_jobs j using public.initial_leads l
    where j.lead_id = l.id and btrim(l.first_message) <> '';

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

revoke execute on function private.dispatch_first_message_jobs() from public, anon, authenticated;

select cron.schedule(
  'reeses-lead-first-messages',
  '* * * * *',
  'select private.dispatch_first_message_jobs();'
);
