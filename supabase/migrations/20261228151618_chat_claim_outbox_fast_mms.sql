-- Restore idle-poll short-circuit optimization from optimize_intake_and_chat_queue
-- while returning chat_outbox.attachments for outbound MMS delivery.
create or replace function public.chat_claim_outbox(p_limit int default 5)
returns table (
  id uuid,
  body text,
  attachments jsonb,
  phone_e164 text,
  bridge_conversation_id text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_limit int := greatest(0, least(coalesce(p_limit, 5), 10));
begin
  if v_limit = 0 or not exists (select 1 from public.chat_outbox o where o.status = 'queued') then
    return;
  end if;

  return query
  with picked as (
    select o.id
    from public.chat_outbox o
    where o.status = 'queued'
      and not exists (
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
    limit v_limit
    for update of o skip locked
  ), updated as (
    update public.chat_outbox o
    set status = 'sending', updated_at = now()
    from picked p
    where o.id = p.id and o.status = 'queued'
    returning o.id, o.conversation_id, o.body, o.attachments, o.created_at
  )
  select u.id, u.body, u.attachments, c.phone_e164, c.bridge_conversation_id
  from updated u
  join public.chat_conversations c on c.id = u.conversation_id
  order by u.created_at asc, u.id asc;
end;
$$;

revoke execute on function public.chat_claim_outbox(int) from public, anon, authenticated;
grant execute on function public.chat_claim_outbox(int) to service_role;
