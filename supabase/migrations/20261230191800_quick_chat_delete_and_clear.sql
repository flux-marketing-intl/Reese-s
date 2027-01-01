-- Allow signed-in team members to delete stuck/unclear Quick Chat outbox rows
-- and clear/clean Quick Chat conversations in the CRM.

drop policy if exists chat_outbox_delete on public.chat_outbox;
create policy chat_outbox_delete on public.chat_outbox
  for delete
  to authenticated
  using (
    (select private.is_team_member())
    and status in ('queued', 'sending', 'accepted', 'rejected', 'ambiguous', 'canceled')
  );

drop policy if exists chat_messages_delete on public.chat_messages;
create policy chat_messages_delete on public.chat_messages
  for delete
  to authenticated
  using ((select private.is_team_member()));

drop policy if exists chat_conversations_delete on public.chat_conversations;
create policy chat_conversations_delete on public.chat_conversations
  for delete
  to authenticated
  using ((select private.is_team_member()));

grant delete on public.chat_outbox, public.chat_messages, public.chat_conversations to authenticated;
