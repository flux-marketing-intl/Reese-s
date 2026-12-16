-- Strip Nextdoor resize/crop query strings (e.g. ?x_size=1&y_size=1&resize_type=crop)
-- from /post_photos/ URLs so Reese's always stores full-resolution image URLs.

create or replace function public.clean_post_image_url(p_url text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_trimmed text;
begin
  if p_url is null then
    return null;
  end if;
  v_trimmed := btrim(p_url);
  if v_trimmed = '' then
    return null;
  end if;

  if v_trimmed ~* '^https?://([^/?#]+\.)?nextdoor\.com/post_photos/' then
    return regexp_replace(v_trimmed, '[?#].*$', '');
  end if;

  return v_trimmed;
end;
$$;

revoke all on function public.clean_post_image_url(text) from public;
grant execute on function public.clean_post_image_url(text) to authenticated, service_role;

create or replace function private.clean_post_image_urls(p_urls text[])
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_out text[];
begin
  if p_urls is null or coalesce(array_length(p_urls, 1), 0) = 0 then
    return '{}'::text[];
  end if;

  with cleaned as (
    select
      public.clean_post_image_url(u) as url,
      ord
    from unnest(p_urls) with ordinality as t(u, ord)
  ),
  deduped as (
    select
      url,
      min(ord) as first_ord
    from cleaned
    where url is not null and url <> ''
    group by url
  )
  select coalesce(array_agg(url order by first_ord), '{}'::text[])
    into v_out
    from deduped;

  return v_out;
end;
$$;

revoke all on function private.clean_post_image_urls(text[]) from public;
revoke all on function private.clean_post_image_urls(text[]) from anon, authenticated;

create or replace function private.normalize_raw_post_images()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.post_images := private.clean_post_image_urls(new.post_images);
  return new;
end;
$$;

revoke all on function private.normalize_raw_post_images() from public;
revoke all on function private.normalize_raw_post_images() from anon, authenticated;

drop trigger if exists trg_raw_posts_clean_post_images on public.raw_posts;
create trigger trg_raw_posts_clean_post_images
  before insert or update of post_images on public.raw_posts
  for each row
  execute function private.normalize_raw_post_images();

-- Backfill existing rows storing cropped Nextdoor query parameters
update public.raw_posts
   set post_images = private.clean_post_image_urls(post_images)
 where coalesce(array_length(post_images, 1), 0) > 0
   and post_images is distinct from private.clean_post_image_urls(post_images);
