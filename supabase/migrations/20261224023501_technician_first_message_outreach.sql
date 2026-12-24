create function public.filter_technician_imports(p_search text, p_area text, p_service text, p_new_only boolean)
returns setof public.technician_imports
language sql
stable
security invoker
set search_path = ''
as $$
  select i.*
  from public.filter_technician_imports(p_search, p_area, p_service) i
  cross join lateral (select public.chat_normalize_us_phone(i.phone_number) as phone) contact
  where not p_new_only or (
    contact.phone is not null
    and not exists (
      select 1 from public.chat_conversations c
      where c.phone_e164 = contact.phone and c.last_outgoing_at is not null
    )
  );
$$;

create function public.get_filtered_technician_import_ids(
  p_search text, p_area text, p_service text, p_new_only boolean
)
returns bigint[]
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(array_agg(id order by id), '{}'::bigint[])
  from public.filter_technician_imports(p_search, p_area, p_service, p_new_only)
  where (select private.has_role((select auth.uid()), 'admin'));
$$;

revoke execute on function public.filter_technician_imports(text, text, text, boolean) from public, anon;
revoke execute on function public.get_filtered_technician_import_ids(text, text, text, boolean) from public, anon;
grant execute on function public.filter_technician_imports(text, text, text, boolean) to authenticated;
grant execute on function public.get_filtered_technician_import_ids(text, text, text, boolean) to authenticated;

alter table public.chat_outbox
  add column outreach_batch_id uuid,
  add column outreach_position integer,
  add constraint chat_outbox_outreach_position_check check (
    (outreach_batch_id is null and outreach_position is null)
    or (outreach_batch_id is not null and outreach_position is not null and outreach_position > 0)
  );

create unique index chat_outbox_outreach_order_idx
  on public.chat_outbox (outreach_batch_id, outreach_position)
  where outreach_batch_id is not null;

-- Keep batch metadata controlled by the enqueue function. Manual Quick Chat
-- retains its existing insert path.
revoke insert on public.chat_outbox from authenticated;
grant insert (conversation_id, body, created_by, created_by_name) on public.chat_outbox to authenticated;

create function private.chat_queue_technician_first_messages(p_ids bigint[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  sender_id uuid := auth.uid();
  sender_name text;
  batch_id uuid := gen_random_uuid();
  queued_count integer := 0;
  contact record;
  thread_id uuid;
  thread public.chat_conversations%rowtype;
begin
  if sender_id is null or private.has_role(sender_id, 'admin') is not true then
    raise exception 'Admin access is required to message selected imports' using errcode = '42501';
  end if;

  select full_name into sender_name from public.profiles where id = sender_id;

  for contact in
    select distinct on (phone) phone, business_name
    from (
      select id, public.chat_normalize_us_phone(phone_number) as phone,
        btrim(business_name) as business_name
      from public.technicians
      where business_link is not null and id = any(p_ids)
    ) candidates
    where phone is not null and length('Hi, Is this ' || business_name || '?') <= 4000
      and business_name <> ''
    order by phone, id
  loop
    -- Acquire thread locks in phone order so concurrent selections cannot
    -- enqueue the same first message or lock shared contacts in reverse order.
    thread_id := public.chat_open_conversation(contact.phone);
    select * into strict thread from public.chat_conversations where id = thread_id for update;

    if thread.last_outgoing_at is not null or exists (
      select 1 from public.chat_outbox o
      where o.conversation_id = thread.id
        and o.status in ('queued', 'sending', 'accepted', 'confirmed', 'ambiguous')
    ) then
      continue;
    end if;

    insert into public.chat_outbox (
      conversation_id, body, created_by, created_by_name, outreach_batch_id, outreach_position
    ) values (
      thread.id, 'Hi, Is this ' || contact.business_name || '?',
      sender_id, coalesce(sender_name, ''), batch_id, queued_count + 1
    );
    queued_count := queued_count + 1;
  end loop;
  return queued_count;
end;
$$;

create function public.chat_queue_technician_first_messages(p_ids bigint[])
returns integer
language sql
security invoker
set search_path = ''
as $$
  select private.chat_queue_technician_first_messages(p_ids);
$$;

revoke execute on function private.chat_queue_technician_first_messages(bigint[]) from public, anon, authenticated;
grant execute on function private.chat_queue_technician_first_messages(bigint[]) to authenticated;
revoke execute on function public.chat_queue_technician_first_messages(bigint[]) from public, anon, authenticated;
grant execute on function public.chat_queue_technician_first_messages(bigint[]) to authenticated;

create or replace function public.chat_claim_outbox(p_limit int default 5)
returns table (id uuid, body text, phone_e164 text, bridge_conversation_id text)
language sql
volatile
security definer
set search_path = ''
as $$
  with picked as (
    select o.id
    from public.chat_outbox o
    where o.status = 'queued'
      and not exists (
        -- Wait for every earlier item. A canceled middle item must not let
        -- the next text pass an earlier text the connector is still sending.
        select 1
        from public.chat_outbox earlier
        where earlier.outreach_batch_id = o.outreach_batch_id
          and earlier.outreach_position < o.outreach_position
          and (
            earlier.status in ('queued', 'sending')
            or earlier.updated_at > statement_timestamp() - interval '10 seconds'
          )
      )
    order by o.created_at asc, o.id asc
    limit greatest(0, least(coalesce(p_limit, 5), 10))
    for update of o skip locked
  ), updated as (
    update public.chat_outbox o
    set status = 'sending', updated_at = now()
    from picked p
    where o.id = p.id and o.status = 'queued'
    returning o.id, o.conversation_id, o.body, o.created_at
  )
  select u.id, u.body, c.phone_e164, c.bridge_conversation_id
  from updated u
  join public.chat_conversations c on c.id = u.conversation_id
  order by u.created_at asc, u.id asc;
$$;
