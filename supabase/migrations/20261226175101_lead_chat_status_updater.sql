-- Each lead has one pending check. Bridge replays and bursts of messages share it.
create table private.lead_chat_jobs (
  lead_id bigint primary key references public.initial_leads(id) on delete cascade,
  available_at timestamptz not null,
  claim_token uuid,
  attempts integer not null default 0
);
create index lead_chat_jobs_available_idx on private.lead_chat_jobs(available_at);
alter table private.lead_chat_jobs enable row level security;
grant usage on schema private to service_role;
grant select, insert, update, delete on private.lead_chat_jobs to service_role;

create table public.lead_chat_assessments (
  lead_id bigint primary key references public.initial_leads(id) on delete cascade,
  customer_version text,
  applied_history_id bigint,
  status_history_id bigint,
  review_required boolean not null,
  evidence_message_id uuid,
  assessed_at timestamptz not null default now()
);
alter table public.lead_chat_assessments enable row level security;
revoke all on public.lead_chat_assessments from public, anon, authenticated;
grant select on public.lead_chat_assessments to authenticated;
grant select, insert, update on public.lead_chat_assessments to service_role;
create policy lead_chat_assessments_team_read on public.lead_chat_assessments
  for select to authenticated using ((select private.is_team_member()));

create function private.lead_chat_numbers(primary_phone text, other_phones text[])
returns text[] language sql immutable set search_path = '' as $$
  select array(select distinct phone from unnest(array[primary_phone] || other_phones) n
    cross join lateral (select public.chat_normalize_us_phone(n) phone) normalized
    where phone is not null);
$$;

create index initial_leads_chat_numbers_idx on public.initial_leads
  using gin (private.lead_chat_numbers(phone_number, extra_phones));

-- Match exact normalized numbers. A shared number alone cannot identify a job.
create function private.lead_chat_match(p_phone text)
returns bigint language sql stable set search_path = '' as $$
  select case when count(*) = 1 then min(id) end
  from (
    select id from public.initial_leads
    where created_at > now() - interval '7 days'
      and private.lead_chat_numbers(phone_number, extra_phones) @> array[p_phone]
    limit 2
  ) matches;
$$;

create function private.queue_lead_chat_check()
returns trigger language plpgsql set search_path = '' as $$
declare
  target bigint;
begin
  if tg_op = 'UPDATE' then
    if new.direction = 'incoming' and new.body is not distinct from old.body
      and new.attachments is not distinct from old.attachments
      and new.sent_at is not distinct from old.sent_at then return new;
    end if;
    if new.direction = 'outgoing' and new.status is not distinct from old.status
      and new.sent_at is not distinct from old.sent_at then return new;
    end if;
  end if;
  if new.sent_at <= now() - interval '7 days' then return new; end if;

  select private.lead_chat_match(phone_e164) into target from public.chat_conversations
    where id = new.conversation_id;
  if target is not null and exists (select 1 from public.initial_leads
    where id = target and created_at <= new.sent_at) then
    insert into private.lead_chat_jobs (lead_id, available_at)
      values (target, now() + interval '45 seconds')
    on conflict (lead_id) do update
      set available_at = excluded.available_at, claim_token = null, attempts = 0;
  end if;
  return new;
end;
$$;

create trigger queue_lead_chat_check
  after insert or update of body, attachments, status, sent_at on public.chat_messages
  for each row execute function private.queue_lead_chat_check();

-- The same snapshot is checked before and after inference. It ignores older jobs
-- and protects staff edits. Sent is the handoff into automatic tracking.
create function private.lead_chat_context(p_lead_id bigint)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  lead public.initial_leads%rowtype;
  assessment public.lead_chat_assessments%rowtype;
  history_id bigint;
  previous_status text;
  threads uuid[];
  messages jsonb;
  incoming jsonb;
  incoming_version text;
  last_outgoing public.chat_messages%rowtype;
  last_incoming_at timestamptz;
  first_outgoing_at timestamptz;
  max_messages constant int := 100;
  context jsonb;
begin
  select * into lead from public.initial_leads where id = p_lead_id
    and created_at > now() - interval '7 days';
  if not found then return null; end if;
  select id, from_status into history_id, previous_status from public.lead_status_history
    where lead_id = lead.id order by changed_at desc, id desc limit 1;
  select * into assessment from public.lead_chat_assessments where lead_id = lead.id;
  if lead.lead_status <> 'Sent' and (lead.lead_status <> 'New to Contact' or previous_status is not null)
    and (assessment.applied_history_id is null or assessment.applied_history_id is distinct from history_id)
  then return null; end if;

  select array_agg(id) into threads from public.chat_conversations
    where phone_e164 = any(private.lead_chat_numbers(lead.phone_number, lead.extra_phones));
  if threads is null or exists (
    select 1 from public.chat_conversations c where c.id = any(threads)
      and private.lead_chat_match(c.phone_e164) is distinct from lead.id
      and exists (select 1 from public.chat_messages m where m.conversation_id = c.id
        and m.sent_at >= lead.created_at)
  ) then return null; end if;

  select m.* into last_outgoing from public.chat_messages m
    where m.conversation_id = any(threads) and m.direction = 'outgoing'
      and m.sent_at >= lead.created_at
    order by m.sent_at desc, m.id desc limit 1;
  -- Require outreach on this lead before making any inference about the thread.
  if last_outgoing.id is null then return null; end if;

  select max(sent_at) filter (where direction = 'incoming'),
    min(sent_at) filter (where direction = 'outgoing')
    into last_incoming_at, first_outgoing_at
  from public.chat_messages where conversation_id = any(threads) and sent_at >= lead.created_at;

  context := jsonb_build_object('lead_version', lead.updated_at, 'history_id', history_id);
  if last_incoming_at is null then
    if lower(btrim(last_outgoing.status)) in ('outgoing_delivered', 'outgoing_displayed') then
      if last_outgoing.sent_at + interval '6 hours' <= now() then
        return context || jsonb_build_object('decision', 'No response back');
      end if;
      context := context || jsonb_build_object('next_check_at', last_outgoing.sent_at + interval '6 hours');
    elsif lower(btrim(last_outgoing.status)) <> 'outgoing_complete' then
      return null;
    end if;
    return context || jsonb_build_object('decision', 'Sent');
  end if;
  if last_incoming_at < first_outgoing_at then return null; end if;
  if exists (
    select 1 from public.chat_messages reply where reply.conversation_id = any(threads)
      and reply.direction = 'incoming' and reply.sent_at >= first_outgoing_at
      and not exists (select 1 from public.chat_messages outreach
        where outreach.conversation_id = reply.conversation_id and outreach.direction = 'outgoing'
          and outreach.sent_at between lead.created_at and reply.sent_at)
  ) then return null; end if;

  select jsonb_agg(jsonb_build_object('id', id, 'direction', direction, 'body', body,
    'has_attachment', jsonb_array_length(attachments) > 0, 'sent_at', sent_at)
    order by sent_at, id) into messages
  from (
    select id, direction, body, attachments, sent_at from public.chat_messages
      where conversation_id = any(threads) and sent_at >= first_outgoing_at
        and sent_at <= last_incoming_at
      order by sent_at desc, id desc limit max_messages + 1
  ) recent;
  select jsonb_agg(m.value order by m.position) into incoming
    from jsonb_array_elements(messages) with ordinality m(value, position)
    where m.value->>'direction' = 'incoming';
  incoming_version := md5(incoming::text);
  context := context || jsonb_build_object('customer_version', incoming_version);
  if assessment.customer_version = incoming_version then return null; end if;
  if jsonb_array_length(messages) > max_messages or length(messages::text) > 32000 then
    return context || jsonb_build_object('decision', 'review');
  end if;
  return context || jsonb_build_object('service', left(lead.service, 300), 'messages', messages);
end;
$$;

create function public.claim_lead_chat_checks()
returns setof jsonb language plpgsql set search_path = '' as $$
declare
  job private.lead_chat_jobs%rowtype;
  context jsonb;
  token uuid;
begin
  for job in
    select * from private.lead_chat_jobs where available_at <= now()
      order by available_at, lead_id limit 12 for update skip locked
  loop
    context := private.lead_chat_context(job.lead_id);
    if context is null then
      delete from private.lead_chat_jobs where lead_id = job.lead_id;
    else
      token := gen_random_uuid();
      update private.lead_chat_jobs set claim_token = token,
        available_at = now() + interval '2 minutes', attempts = attempts + 1
        where lead_id = job.lead_id;
      if job.attempts >= 3 and context->>'decision' is null then
        context := (context - 'messages') || jsonb_build_object('decision', 'review');
      end if;
      return next context || jsonb_build_object('lead_id', job.lead_id, 'claim_token', token);
    end if;
  end loop;
end;
$$;

create function public.finish_lead_chat_check(p_lead_id bigint, p_token uuid,
  p_version timestamptz, p_customer_version text, p_status text, p_evidence uuid)
returns boolean language plpgsql set search_path = '' as $$
declare
  job private.lead_chat_jobs%rowtype;
  context jsonb;
  decision text;
  audit_id bigint;
  changed_status text;
  next_check timestamptz;
begin
  select * into job from private.lead_chat_jobs where lead_id = p_lead_id for update;
  if not found or job.claim_token is null or job.claim_token is distinct from p_token then return false; end if;
  perform 1 from public.initial_leads where id = p_lead_id for update;
  context := private.lead_chat_context(p_lead_id);
  if context is null then
    delete from private.lead_chat_jobs where lead_id = p_lead_id;
    return false;
  end if;
  if (context->>'lead_version')::timestamptz is distinct from p_version
    or context->>'customer_version' is distinct from p_customer_version then
    update private.lead_chat_jobs set claim_token = null, attempts = 0, available_at = now()
      where lead_id = p_lead_id;
    return false;
  end if;

  decision := context->>'decision';
  if decision is null then
    if p_status is null and job.attempts < 3 then
      update private.lead_chat_jobs set claim_token = null, available_at = now() + interval '2 minutes'
        where lead_id = p_lead_id;
      return false;
    end if;
    decision := 'review';
    if p_status in ('Interested', 'Not Interested', 'Need Follow Up', 'Wrong Number', 'Irrelevant')
      and exists (select 1 from jsonb_array_elements(context->'messages') m
        where m->>'id' = p_evidence::text and m->>'direction' = 'incoming'
          and btrim(m->>'body') <> '') then decision := p_status;
    end if;
  end if;

  if decision = 'review' then
    -- A real reply makes a prior automatic No response back status stale.
    update public.initial_leads set lead_status = 'Sent' where id = p_lead_id
      and lead_status = 'No response back' returning lead_status into changed_status;
  else
    update public.initial_leads set lead_status = decision where id = p_lead_id
      and lead_status is distinct from decision returning lead_status into changed_status;
  end if;
  if changed_status is not null then
    select id into audit_id from public.lead_status_history where lead_id = p_lead_id
      order by changed_at desc, id desc limit 1;
    update public.lead_status_history set changed_by_name = 'AI'
      where id = audit_id and changed_by is null;
  end if;
  insert into public.lead_chat_assessments as a (lead_id, customer_version,
    applied_history_id, status_history_id, review_required, evidence_message_id)
  values (p_lead_id, p_customer_version, audit_id, coalesce(audit_id, (context->>'history_id')::bigint), decision = 'review',
    case when decision = p_status and decision <> 'review' then p_evidence end)
  on conflict (lead_id) do update set customer_version = excluded.customer_version,
    applied_history_id = coalesce(excluded.applied_history_id, a.applied_history_id),
    status_history_id = excluded.status_history_id,
    review_required = excluded.review_required, evidence_message_id = excluded.evidence_message_id,
    assessed_at = now();

  next_check := (context->>'next_check_at')::timestamptz;
  if next_check is not null then
    update private.lead_chat_jobs set claim_token = null, attempts = 0, available_at = next_check
      where lead_id = p_lead_id;
  else
    delete from private.lead_chat_jobs where lead_id = p_lead_id;
  end if;
  return true;
end;
$$;

revoke execute on function private.queue_lead_chat_check() from public, anon, authenticated;
revoke execute on function public.claim_lead_chat_checks() from public, anon, authenticated;
revoke execute on function public.finish_lead_chat_check(bigint, uuid, timestamptz, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.claim_lead_chat_checks() to service_role;
grant execute on function public.finish_lead_chat_check(bigint, uuid, timestamptz, text, text, uuid)
  to service_role;

create function private.dispatch_lead_chat_checks()
returns void language plpgsql set search_path = '' as $$
declare
  cron_secret text;
begin
  if not exists (select 1 from private.lead_chat_jobs where available_at <= now()) then return; end if;
  select decrypted_secret into cron_secret from vault.decrypted_secrets where name = 'ai_cron_secret';
  if coalesce(cron_secret, '') = '' then return; end if;
  perform net.http_post(
    url := 'https://goimhbtqgjrcpsadpcuu.supabase.co/functions/v1/update-lead-chat-status',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', cron_secret),
    body := '{}'::jsonb, timeout_milliseconds := 40000
  );
end;
$$;
revoke execute on function private.dispatch_lead_chat_checks() from public, anon, authenticated;
select cron.schedule('reeses-lead-chat-status', '* * * * *', 'select private.dispatch_lead_chat_checks();');

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.lead_chat_assessments;
  end if;
end $$;
