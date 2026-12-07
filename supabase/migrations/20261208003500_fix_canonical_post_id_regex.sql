-- Fix POSIX bracket expression in canonical_post_id so full alphanumeric/underscore/hyphen IDs are captured
create or replace function public.canonical_post_id(url text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_trimmed text;
  v_matches text[];
begin
  if url is null then
    return null;
  end if;

  v_trimmed := btrim(url);
  if v_trimmed = '' then
    return null;
  end if;

  v_matches := regexp_match(v_trimmed, 'nextdoor\.com.*?/p/([A-Za-z0-9_-]+)', 'i');
  if v_matches is null then
    return null;
  end if;

  return v_matches[1];
end;
$$;

update public.raw_posts
set canonical_post_id = public.canonical_post_id(post_link);
