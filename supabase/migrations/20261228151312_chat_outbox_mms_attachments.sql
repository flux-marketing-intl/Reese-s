-- Support MMS image attachments in Quick Chat outbox.

alter table public.chat_outbox
  add column if not exists attachments jsonb not null default '[]'::jsonb;

alter table public.chat_outbox
  drop constraint if exists chat_outbox_body_check;

alter table public.chat_outbox
  add constraint chat_outbox_body_check check (length(body) <= 4000);

alter table public.chat_outbox
  drop constraint if exists chat_outbox_attachments_check;

alter table public.chat_outbox
  add constraint chat_outbox_attachments_check check (
    jsonb_typeof(attachments) = 'array' and jsonb_array_length(attachments) <= 10
  );

alter table public.chat_outbox
  drop constraint if exists chat_outbox_content_check;

alter table public.chat_outbox
  add constraint chat_outbox_content_check check (
    length(btrim(body)) > 0 or jsonb_array_length(attachments) > 0
  );

revoke insert on public.chat_outbox from authenticated;
grant insert (conversation_id, body, attachments, created_by, created_by_name)
  on public.chat_outbox to authenticated;

drop function if exists public.chat_claim_outbox(int);

create function public.chat_claim_outbox(p_limit int default 5)
returns table (
  id uuid,
  body text,
  attachments jsonb,
  phone_e164 text,
  bridge_conversation_id text
)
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
    returning o.id, o.conversation_id, o.body, o.attachments, o.created_at
  )
  select u.id, u.body, u.attachments, c.phone_e164, c.bridge_conversation_id
  from updated u
  join public.chat_conversations c on c.id = u.conversation_id
  order by u.created_at asc, u.id asc;
$$;

revoke execute on function public.chat_claim_outbox(int) from public, anon, authenticated;
grant execute on function public.chat_claim_outbox(int) to service_role;

drop policy if exists "chat_attachments_team_upload_outbound" on storage.objects;
create policy "chat_attachments_team_upload_outbound"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'chat-attachments'
    and (select private.is_team_member())
    and (storage.foldername(name))[1] = 'outbound'
    and (storage.foldername(name))[2] = (select auth.uid()::text)
  );
