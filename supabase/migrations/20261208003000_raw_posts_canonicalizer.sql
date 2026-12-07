-- Feature 1: Link Canonicalizer & Text Normalization
create or replace function public.canonical_post_link(url text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_trimmed text;
  v_matches text[];
  v_host text;
  v_path text;
begin
  if url is null then
    return null;
  end if;

  v_trimmed := btrim(url);
  if v_trimmed = '' then
    return null;
  end if;

  -- Reject whitespace inside URL or non-http(s) URLs
  if v_trimmed ~ '\s' then
    return v_trimmed;
  end if;

  v_matches := regexp_match(
    v_trimmed,
    '^https?://([a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?)(/[^?#]*)?(?:\?[^#]*)?(?:#.*)?$',
    'i'
  );

  if v_matches is null then
    return v_trimmed;
  end if;

  v_host := lower(v_matches[1]);
  v_host := regexp_replace(v_host, '^www\.', '');

  v_path := coalesce(v_matches[2], '');
  v_path := regexp_replace(v_path, '/+$', '');

  return 'https://' || v_host || v_path;
end;
$$;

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

  v_matches := regexp_match(v_trimmed, 'nextdoor\.com.*?/p/([\w-]+)', 'i');
  if v_matches is null then
    return null;
  end if;

  return v_matches[1];
end;
$$;

create or replace function public.normalize_post_text(t text)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(
    regexp_replace(
      regexp_replace(lower(coalesce(t, '')), '[^[:alnum:]\s]+', '', 'g'),
      '\s+',
      ' ',
      'g'
    )
  );
$$;

alter table public.raw_posts
  add column if not exists canonical_post_id text,
  add column if not exists canonical_post_link text;

create index if not exists raw_posts_canonical_post_id_idx
  on public.raw_posts (canonical_post_id)
  where canonical_post_id is not null;

create index if not exists raw_posts_canonical_post_link_idx
  on public.raw_posts (canonical_post_link)
  where canonical_post_link is not null;

create or replace function private.canonicalize_raw_post()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.canonical_post_link := public.canonical_post_link(new.post_link);
  new.canonical_post_id := public.canonical_post_id(new.post_link);
  return new;
end;
$$;

revoke execute on function private.canonicalize_raw_post() from public, anon, authenticated;

drop trigger if exists trg_01_raw_posts_canonicalize on public.raw_posts;
create trigger trg_01_raw_posts_canonicalize
  before insert or update of post_link on public.raw_posts
  for each row execute function private.canonicalize_raw_post();

-- Backfill existing rows
update public.raw_posts
set
  canonical_post_link = public.canonical_post_link(post_link),
  canonical_post_id = public.canonical_post_id(post_link);

revoke execute on function public.canonical_post_link(text) from public, anon;
revoke execute on function public.canonical_post_id(text) from public, anon;
revoke execute on function public.normalize_post_text(text) from public, anon;
grant execute on function public.canonical_post_link(text) to authenticated, service_role;
grant execute on function public.canonical_post_id(text) to authenticated, service_role;
grant execute on function public.normalize_post_text(text) to authenticated, service_role;
