-- Chat Connector server-side helpers (service_role only).
--
-- Used exclusively by the `chat-connector` Edge Function to enforce the US
-- contact whitelist and atomically claim queued outbox messages for sending.

-- ---------------------------------------------------------------------------
-- Known contact whitelist: distinct valid +1 E.164 US numbers across
-- initial_leads (phone_number + extra_phones) and technicians (phone_number).
-- ---------------------------------------------------------------------------
create or replace function public.chat_known_contact_numbers()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  with candidates as (
    select il.phone_number as raw_phone
    from public.initial_leads il
    where il.phone_number is not null

    union all

    select ep as raw_phone
    from public.initial_leads il
    cross join lateral unnest(coalesce(il.extra_phones, '{}'::text[])) as ep
    where ep is not null

    union all

    select t.phone_number as raw_phone
    from public.technicians t
    where t.phone_number is not null
  ),
  normalized as (
    select public.chat_normalize_us_phone(c.raw_phone) as phone_e164
    from candidates c
  )
  select distinct n.phone_e164
  from normalized n
  where n.phone_e164 is not null
  order by n.phone_e164;
$$;

-- ---------------------------------------------------------------------------
-- Atomic outbox claim: move up to p_limit oldest 'queued' rows to 'sending'
-- using FOR UPDATE SKIP LOCKED and return the conversation routing metadata.
-- ---------------------------------------------------------------------------
create or replace function public.chat_claim_outbox(p_limit int default 5)
returns table (
  id uuid,
  body text,
  phone_e164 text,
  bridge_conversation_id text
)
language sql
volatile
security definer
set search_path = ''
as $$
  with clamped as (
    select greatest(0, least(coalesce(p_limit, 5), 10)) as max_rows
  ),
  picked as (
    select o.id
    from public.chat_outbox o
    where o.status = 'queued'
    order by o.created_at asc, o.id asc
    limit (select max_rows from clamped)
    for update of o skip locked
  ),
  updated as (
    update public.chat_outbox o
    set status = 'sending',
        updated_at = now()
    from picked p
    where o.id = p.id
      and o.status = 'queued'
    returning o.id, o.conversation_id, o.body, o.created_at
  )
  select
    u.id,
    u.body,
    c.phone_e164,
    c.bridge_conversation_id
  from updated u
  join public.chat_conversations c on c.id = u.conversation_id
  order by u.created_at asc, u.id asc;
$$;

revoke execute on function public.chat_known_contact_numbers() from public, anon, authenticated;
grant execute on function public.chat_known_contact_numbers() to service_role;

revoke execute on function public.chat_claim_outbox(int) from public, anon, authenticated;
grant execute on function public.chat_claim_outbox(int) to service_role;
