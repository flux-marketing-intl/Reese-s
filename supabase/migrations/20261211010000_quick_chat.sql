-- Quick Chat: per-customer / per-technician text conversations.
--
-- Messages are copied in by a trusted connector (service_role) that reads the
-- Google Messages bridge. The CRM only ever READS conversations/messages and
-- QUEUES outgoing messages in chat_outbox; the connector performs the sends.
--
-- US-only: a conversation can exist only for a valid +1 (NANP) number. The rule
-- lives in a CHECK constraint, so a non-US number can never be stored even if
-- the connector tries to save one.

-- ---------------------------------------------------------------------------
-- Phone normalizer: any US-looking input -> +1XXXXXXXXXX, otherwise NULL.
-- Mirrors src/lib/chatPhone.ts. NANP: area code and exchange start with 2-9.
-- (+1 also covers Canada and some Caribbean numbers; see README note.)
-- ---------------------------------------------------------------------------
create or replace function public.chat_normalize_us_phone(p_phone text)
returns text
language sql
immutable
set search_path = ''
as $$
  with d as (
    select regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') as digits
  )
  select case
    when digits ~ '^[2-9][0-9]{2}[2-9][0-9]{6}$' then '+1' || digits
    when digits ~ '^1[2-9][0-9]{2}[2-9][0-9]{6}$' then '+' || digits
    else null
  end
  from d;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.chat_conversations (
  id uuid primary key default gen_random_uuid(),
  phone_e164 text not null unique
    check (phone_e164 ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  -- Conversation id inside the Google Messages bridge; filled by the connector.
  bridge_conversation_id text unique,
  protocol text not null default 'unknown' check (protocol in ('rcs', 'sms', 'unknown')),
  last_message_at timestamptz,
  last_incoming_at timestamptz,
  last_outgoing_at timestamptz,
  last_direction text check (last_direction in ('incoming', 'outgoing')),
  last_preview text not null default '',
  -- Set when a team member opens the chat. A chat counts as "unread" when the
  -- newest message is incoming and newer than this time.
  last_read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index chat_conversations_last_message_idx
  on public.chat_conversations (last_message_at desc nulls last);

create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.chat_conversations (id) on delete cascade,
  -- Message id inside the bridge; the unique key below makes re-importing a
  -- message a no-op, so history sync and replays never create duplicates.
  bridge_message_id text,
  direction text not null check (direction in ('incoming', 'outgoing')),
  body text not null default '',
  -- Metadata only (name, mime, size); media bytes are not stored by the CRM yet.
  attachments jsonb not null default '[]'::jsonb,
  status text not null default '',
  -- Where an outgoing message came from: 'crm' (queued here), 'phone' (typed on
  -- the phone or Messages for Web), or '' when unknown / incoming.
  origin text not null default '' check (origin in ('', 'crm', 'phone')),
  outbox_id uuid,
  sent_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (conversation_id, bridge_message_id)
);

create index chat_messages_thread_idx
  on public.chat_messages (conversation_id, sent_at desc, id desc);

create table public.chat_outbox (
  -- This id is also used as the bridge's Idempotency-Key, so a retry can never
  -- produce a duplicate text.
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.chat_conversations (id) on delete cascade,
  body text not null check (length(btrim(body)) > 0 and length(body) <= 4000),
  status text not null default 'queued'
    check (status in ('queued', 'sending', 'accepted', 'confirmed', 'rejected', 'ambiguous', 'canceled')),
  detail text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index chat_outbox_conversation_idx on public.chat_outbox (conversation_id, created_at desc);
create index chat_outbox_status_idx on public.chat_outbox (status, created_at)
  where status in ('queued', 'sending');

-- Single-row health report written by the connector so the CRM can warn when
-- the phone link is down.
create table public.chat_bridge_status (
  id int primary key default 1 check (id = 1),
  state text not null default 'unknown',
  detail text not null default '',
  updated_at timestamptz not null default now()
);
insert into public.chat_bridge_status (id) values (1) on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Keep the conversation summary in step with new messages.
-- ---------------------------------------------------------------------------
create or replace function public.chat_messages_apply_to_conversation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.chat_conversations c
  set
    last_incoming_at = case
      when new.direction = 'incoming' then greatest(coalesce(c.last_incoming_at, new.sent_at), new.sent_at)
      else c.last_incoming_at end,
    last_outgoing_at = case
      when new.direction = 'outgoing' then greatest(coalesce(c.last_outgoing_at, new.sent_at), new.sent_at)
      else c.last_outgoing_at end,
    last_direction = case
      when c.last_message_at is null or new.sent_at >= c.last_message_at then new.direction
      else c.last_direction end,
    last_preview = case
      when c.last_message_at is null or new.sent_at >= c.last_message_at then
        left(
          coalesce(
            nullif(btrim(new.body), ''),
            case when jsonb_array_length(new.attachments) > 0 then '[Attachment]' else '' end
          ),
          140
        )
      else c.last_preview end,
    last_message_at = greatest(coalesce(c.last_message_at, new.sent_at), new.sent_at),
    updated_at = now()
  where c.id = new.conversation_id;
  return new;
end;
$$;

create trigger chat_messages_after_insert
after insert on public.chat_messages
for each row execute function public.chat_messages_apply_to_conversation();

create or replace function public.chat_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger chat_outbox_touch
before update on public.chat_outbox
for each row execute function public.chat_touch_updated_at();

-- ---------------------------------------------------------------------------
-- RPCs used by the CRM (security definer; team members only)
-- ---------------------------------------------------------------------------

-- Find or create the conversation for a phone. Non-US numbers are refused.
create or replace function public.chat_open_conversation(p_phone text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text := public.chat_normalize_us_phone(p_phone);
  v_id uuid;
begin
  if not (select private.is_team_member()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_phone is null then
    raise exception 'Quick Chat supports US phone numbers only' using errcode = '22023';
  end if;

  select id into v_id from public.chat_conversations where phone_e164 = v_phone;
  if v_id is null then
    insert into public.chat_conversations (phone_e164)
    values (v_phone)
    on conflict (phone_e164) do nothing
    returning id into v_id;
    if v_id is null then
      select id into v_id from public.chat_conversations where phone_e164 = v_phone;
    end if;
  end if;
  return v_id;
end;
$$;

create or replace function public.chat_mark_read(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.is_team_member()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.chat_conversations
  set last_read_at = now()
  where id = p_conversation_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Access rules
-- ---------------------------------------------------------------------------
alter table public.chat_conversations enable row level security;
alter table public.chat_messages enable row level security;
alter table public.chat_outbox enable row level security;
alter table public.chat_bridge_status enable row level security;

create policy chat_conversations_select on public.chat_conversations
  for select to authenticated
  using ((select private.is_team_member()));

create policy chat_messages_select on public.chat_messages
  for select to authenticated
  using ((select private.is_team_member()));

create policy chat_bridge_status_select on public.chat_bridge_status
  for select to authenticated
  using ((select private.is_team_member()));

create policy chat_outbox_select on public.chat_outbox
  for select to authenticated
  using ((select private.is_team_member()));

-- Team members may queue a message as themselves; only the connector changes
-- status afterwards, except that a still-queued message can be cancelled.
create policy chat_outbox_insert on public.chat_outbox
  for insert to authenticated
  with check (
    (select private.is_team_member())
    and created_by = (select auth.uid())
    and status = 'queued'
  );

create policy chat_outbox_cancel on public.chat_outbox
  for update to authenticated
  using ((select private.is_team_member()) and status = 'queued')
  with check ((select private.is_team_member()) and status = 'canceled');

grant select on public.chat_conversations, public.chat_messages, public.chat_bridge_status to authenticated;
grant select, insert, update on public.chat_outbox to authenticated;
-- Only these two columns may be changed by a signed-in user (cancel flow).
revoke update on public.chat_outbox from authenticated;
grant update (status) on public.chat_outbox to authenticated;

grant all privileges on public.chat_conversations, public.chat_messages,
  public.chat_outbox, public.chat_bridge_status to service_role;

revoke execute on function public.chat_open_conversation(text) from public, anon;
revoke execute on function public.chat_mark_read(uuid) from public, anon;
grant execute on function public.chat_open_conversation(text) to authenticated;
grant execute on function public.chat_mark_read(uuid) to authenticated;
grant execute on function public.chat_normalize_us_phone(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Live updates in the CRM
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table
      public.chat_conversations, public.chat_messages, public.chat_outbox, public.chat_bridge_status;
  end if;
end $$;
