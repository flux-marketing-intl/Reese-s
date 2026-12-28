-- Store emoji reactions (tapbacks / RCS / SMS reactions) on chat_messages.
alter table public.chat_messages
  add column if not exists reactions jsonb not null default '[]'::jsonb;

alter table public.chat_messages
  drop constraint if exists chat_messages_reactions_check;

alter table public.chat_messages
  add constraint chat_messages_reactions_check check (
    jsonb_typeof(reactions) = 'array' and jsonb_array_length(reactions) <= 50
  );
