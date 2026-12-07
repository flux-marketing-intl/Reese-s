-- Feature 2: Automatic Duplicate Detection on raw_posts
alter table public.raw_posts
  add column if not exists duplicate_detected boolean not null default false,
  add column if not exists duplicate_match_type text,
  add column if not exists duplicate_reason text,
  add column if not exists duplicate_key text,
  add column if not exists duplicate_of_post_id bigint references public.raw_posts (id) on delete set null,
  add column if not exists duplicate_snapshot jsonb;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'raw_posts_duplicate_match_type_check'
      and conrelid = 'public.raw_posts'::regclass
  ) then
    alter table public.raw_posts
      add constraint raw_posts_duplicate_match_type_check
      check (
        duplicate_match_type is null
        or duplicate_match_type in ('post_id', 'canonical_link', 'details_all_four')
      );
  end if;
end $$;

create index if not exists raw_posts_duplicate_detected_idx
  on public.raw_posts (duplicate_detected)
  where duplicate_detected = true;

create index if not exists raw_posts_duplicate_of_post_id_idx
  on public.raw_posts (duplicate_of_post_id)
  where duplicate_of_post_id is not null;

create index if not exists raw_posts_details_dedup_idx
  on public.raw_posts (
    posted_at,
    (public.normalize_post_text(account)),
    (public.normalize_post_text(account_area))
  )
  where posted_at is not null and duplicate_detected = false;

create or replace function private.detect_raw_post_duplicate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_norm_account text;
  v_norm_area text;
  v_norm_text text;
  v_details_key text;
  v_orig public.raw_posts%rowtype;
  v_match_type text;
  v_reason text;
  v_key text;
begin
  -- Respect explicit non-duplicate inserts only if already marked false on a manual flow;
  -- on normal INSERT, check all rules in priority order.
  v_norm_account := public.normalize_post_text(new.account);
  v_norm_area := public.normalize_post_text(new.account_area);
  v_norm_text := public.normalize_post_text(new.post_text);

  -- Acquire transaction-scoped advisory locks in fixed order to prevent parallel race conditions
  if new.canonical_post_id is not null then
    perform pg_advisory_xact_lock(101, hashtext(new.canonical_post_id));
  end if;

  if new.canonical_post_link is not null then
    perform pg_advisory_xact_lock(102, hashtext(new.canonical_post_link));
  end if;

  if new.posted_at is not null then
    v_details_key := v_norm_account || '|' || v_norm_area || '|' ||
      to_char(new.posted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' ||
      md5(v_norm_text);
    perform pg_advisory_xact_lock(103, hashtext(v_details_key));
  end if;

  -- Priority 1: Same canonical_post_id
  if new.canonical_post_id is not null then
    select *
      into v_orig
      from public.raw_posts
      where canonical_post_id = new.canonical_post_id
        and duplicate_detected = false
      order by created_at asc, id asc
      limit 1;

    if found then
      v_match_type := 'post_id';
      v_reason := 'Same post ID';
      v_key := new.canonical_post_id;
    end if;
  end if;

  -- Priority 2: Same canonical_post_link
  if v_match_type is null and new.canonical_post_link is not null then
    select *
      into v_orig
      from public.raw_posts
      where canonical_post_link = new.canonical_post_link
        and duplicate_detected = false
      order by created_at asc, id asc
      limit 1;

    if found then
      v_match_type := 'canonical_link';
      v_reason := 'Same canonical post link';
      v_key := new.canonical_post_link;
    end if;
  end if;

  -- Priority 3: Fallback on account, account_area, posted_at (exact), and post_text (normalized)
  if v_match_type is null and new.posted_at is not null then
    select *
      into v_orig
      from public.raw_posts
      where posted_at = new.posted_at
        and public.normalize_post_text(account) = v_norm_account
        and public.normalize_post_text(account_area) = v_norm_area
        and public.normalize_post_text(post_text) = v_norm_text
        and duplicate_detected = false
      order by created_at asc, id asc
      limit 1;

    if found then
      v_match_type := 'details_all_four';
      v_reason := 'Same account, area, time and text';
      v_key := v_details_key;
    end if;
  end if;

  if v_match_type is not null then
    new.duplicate_detected := true;
    new.duplicate_match_type := v_match_type;
    new.duplicate_reason := v_reason;
    new.duplicate_key := v_key;
    new.duplicate_of_post_id := v_orig.id;
    new.duplicate_snapshot := jsonb_build_object(
      'id', v_orig.id,
      'name', v_orig.name,
      'account', v_orig.account,
      'area', v_orig.area,
      'account_area', v_orig.account_area,
      'posted_at', v_orig.posted_at,
      'captured_at', v_orig.captured_at,
      'post_text', v_orig.post_text,
      'section', v_orig.section,
      'status', v_orig.status,
      'post_link', v_orig.post_link
    );
    new.section := 'Duplicate';
  end if;

  return new;
end;
$$;

revoke execute on function private.detect_raw_post_duplicate() from public, anon, authenticated;

drop trigger if exists trg_02_raw_posts_detect_duplicate on public.raw_posts;
create trigger trg_02_raw_posts_detect_duplicate
  before insert on public.raw_posts
  for each row execute function private.detect_raw_post_duplicate();

-- Backfill existing rows oldest-first; preserve Wrong Posts and Number Not Found sections
do $$
declare
  r public.raw_posts%rowtype;
  v_orig public.raw_posts%rowtype;
  v_match_type text;
  v_reason text;
  v_key text;
  v_norm_account text;
  v_norm_area text;
  v_norm_text text;
begin
  for r in
    select *
    from public.raw_posts
    where duplicate_detected = false
    order by created_at asc, id asc
  loop
    v_match_type := null;
    v_reason := null;
    v_key := null;
    v_orig := null;

    if r.canonical_post_id is not null then
      select *
        into v_orig
        from public.raw_posts
        where id <> r.id
          and (created_at < r.created_at or (created_at = r.created_at and id < r.id))
          and canonical_post_id = r.canonical_post_id
          and duplicate_detected = false
        order by created_at asc, id asc
        limit 1;

      if found then
        v_match_type := 'post_id';
        v_reason := 'Same post ID';
        v_key := r.canonical_post_id;
      end if;
    end if;

    if v_match_type is null and r.canonical_post_link is not null then
      select *
        into v_orig
        from public.raw_posts
        where id <> r.id
          and (created_at < r.created_at or (created_at = r.created_at and id < r.id))
          and canonical_post_link = r.canonical_post_link
          and duplicate_detected = false
        order by created_at asc, id asc
        limit 1;

      if found then
        v_match_type := 'canonical_link';
        v_reason := 'Same canonical post link';
        v_key := r.canonical_post_link;
      end if;
    end if;

    if v_match_type is null and r.posted_at is not null then
      v_norm_account := public.normalize_post_text(r.account);
      v_norm_area := public.normalize_post_text(r.account_area);
      v_norm_text := public.normalize_post_text(r.post_text);

      select *
        into v_orig
        from public.raw_posts
        where id <> r.id
          and (created_at < r.created_at or (created_at = r.created_at and id < r.id))
          and posted_at = r.posted_at
          and public.normalize_post_text(account) = v_norm_account
          and public.normalize_post_text(account_area) = v_norm_area
          and public.normalize_post_text(post_text) = v_norm_text
          and duplicate_detected = false
        order by created_at asc, id asc
        limit 1;

      if found then
        v_match_type := 'details_all_four';
        v_reason := 'Same account, area, time and text';
        v_key := v_norm_account || '|' || v_norm_area || '|' ||
          to_char(r.posted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' ||
          md5(v_norm_text);
      end if;
    end if;

    if v_match_type is not null then
      update public.raw_posts
      set
        duplicate_detected = true,
        duplicate_match_type = v_match_type,
        duplicate_reason = v_reason,
        duplicate_key = v_key,
        duplicate_of_post_id = v_orig.id,
        duplicate_snapshot = jsonb_build_object(
          'id', v_orig.id,
          'name', v_orig.name,
          'account', v_orig.account,
          'area', v_orig.area,
          'account_area', v_orig.account_area,
          'posted_at', v_orig.posted_at,
          'captured_at', v_orig.captured_at,
          'post_text', v_orig.post_text,
          'section', v_orig.section,
          'status', v_orig.status,
          'post_link', v_orig.post_link
        ),
        section = case
          when r.section in ('Wrong Posts', 'Number Not Found', 'Initial Leads') then r.section
          else 'Duplicate'
        end
      where id = r.id;
    end if;
  end loop;
end $$;
