-- Private storage bucket for Quick Chat image attachments.
-- Team members can download or sign objects without directory listing;
-- reese-connector uploads compressed images strictly via chat-connector (service_role).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-attachments',
  'chat-attachments',
  false,
  1048576,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "chat_attachments_team_read_objects" on storage.objects;
create policy "chat_attachments_team_read_objects"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'chat-attachments'
    and (select private.is_team_member())
    and storage.allow_any_operation(array[
      'storage.object.get_authenticated',
      'storage.object.get_authenticated_info',
      'storage.object.sign',
      'storage.object.sign_many'
    ])
  );
