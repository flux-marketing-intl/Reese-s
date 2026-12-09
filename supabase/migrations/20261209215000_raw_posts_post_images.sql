-- Add post_images array column to raw_posts for extension photo attachments
alter table public.raw_posts
  add column if not exists post_images text[] not null default '{}'::text[];
