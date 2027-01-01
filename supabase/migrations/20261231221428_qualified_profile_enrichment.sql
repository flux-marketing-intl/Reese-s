-- Add Qualified post & author profile enrichment fields, mm_run_id correlation,
-- neighborhood_name support, and automatic enrichment queueing for M&M's Phase 2.

alter table public.raw_posts
  add column if not exists mm_run_id text null,
  add column if not exists neighborhood_name text null,
  add column if not exists author_profile_url text null,
  add column if not exists enrichment_status text not null default 'not_applicable'
    check (enrichment_status in ('not_applicable', 'pending', 'completed', 'missing_post', 'failed', 'skipped')),
  add column if not exists enrichment_error text null,
  add column if not exists enriched_at timestamptz null,
  add column if not exists profile_phone_numbers jsonb not null default '[]'::jsonb,
  add column if not exists historical_areas jsonb not null default '[]'::jsonb,
  add column if not exists profile_posts_scanned integer not null default 0;

create index if not exists raw_posts_mm_run_pending_ai_idx
  on public.raw_posts (mm_run_id, id)
  where mm_run_id is not null
    and status = 'New'
    and duplicate_detected = false
    and section = 'All Posts';

create index if not exists raw_posts_mm_run_qualified_enrich_idx
  on public.raw_posts (mm_run_id, id)
  where mm_run_id is not null
    and status = 'Qualified'
    and duplicate_detected = false
    and enrichment_status = 'pending';

create or replace function private.sync_raw_post_enrichment_on_status()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'Qualified'
     and coalesce(new.duplicate_detected, false) = false
     and new.section <> 'Duplicate'
     and new.enrichment_status = 'not_applicable' then
    new.enrichment_status := 'pending';
  end if;
  return new;
end;
$$;

revoke execute on function private.sync_raw_post_enrichment_on_status() from public, anon, authenticated;

drop trigger if exists trg_05_raw_posts_sync_enrichment on public.raw_posts;
create trigger trg_05_raw_posts_sync_enrichment
  before insert or update of status, duplicate_detected, section on public.raw_posts
  for each row
  execute function private.sync_raw_post_enrichment_on_status();

create or replace function private.claim_next_pending_raw_posts(
  p_claimed_by uuid,
  p_claim_source text,
  p_limit int default 50,
  p_section text default 'All Posts',
  p_filters jsonb default '{}'::jsonb,
  p_max_age_days int default null
)
returns table (
  id bigint,
  post_text text,
  status text,
  section text,
  duplicate_detected boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit int;
  v_status text;
  v_area text;
  v_keyword text;
  v_account text;
  v_mm_run_id text;
  v_search text;
  v_date_from timestamptz;
  v_date_to timestamptz;
  v_expires_at timestamptz;
  v_cutoff timestamptz;
begin
  if coalesce(p_section, 'All Posts') <> 'All Posts' then
    return;
  end if;

  v_limit := greatest(1, least(coalesce(p_limit, 50), 50));
  v_status := nullif(btrim(coalesce(p_filters->>'status', '')), '');
  v_area := nullif(btrim(coalesce(p_filters->>'area', '')), '');
  v_keyword := nullif(btrim(coalesce(p_filters->>'keyword', '')), '');
  v_account := nullif(btrim(coalesce(p_filters->>'account', '')), '');
  v_mm_run_id := nullif(btrim(coalesce(p_filters->>'mm_run_id', '')), '');
  v_search := nullif(btrim(coalesce(p_filters->>'search', '')), '');

  if nullif(p_filters->>'dateFrom', '') is not null then
    v_date_from := (p_filters->>'dateFrom')::timestamptz;
  end if;
  if nullif(p_filters->>'dateTo', '') is not null then
    v_date_to := (p_filters->>'dateTo')::timestamptz;
  end if;

  if p_max_age_days is not null then
    v_cutoff := now() - make_interval(days => p_max_age_days);
  end if;

  delete from public.raw_post_ai_claims where expires_at < now();

  v_expires_at := now() + interval '3 minutes';

  return query
  with candidates as (
    select rp.id, rp.post_text, rp.status, rp.section, rp.duplicate_detected
    from public.raw_posts rp
    where rp.status = 'New'
      and rp.duplicate_detected = false
      and rp.section = 'All Posts'
      and length(btrim(rp.post_text)) >= 20
      and (v_cutoff is null or rp.captured_at >= v_cutoff)
      and (v_status is null or rp.status = v_status)
      and (v_area is null or rp.area = v_area)
      and (v_keyword is null or rp.included_keyword = v_keyword)
      and (v_account is null or rp.account = v_account)
      and (v_mm_run_id is null or rp.mm_run_id = v_mm_run_id)
      and (v_date_from is null or rp.captured_at >= v_date_from)
      and (v_date_to is null or rp.captured_at <= v_date_to)
      and (
        v_search is null
        or rp.post_text ilike '%' || v_search || '%'
        or rp.name ilike '%' || v_search || '%'
        or rp.account ilike '%' || v_search || '%'
      )
      and not exists (
        select 1
        from public.raw_post_ai_claims c
        where c.post_id = rp.id
          and c.expires_at >= now()
      )
    order by rp.captured_at desc, rp.id desc
    for update of rp skip locked
    limit v_limit
  ),
  inserted_claims as (
    insert into public.raw_post_ai_claims (post_id, claimed_by, claim_source, claimed_at, expires_at)
    select c.id, p_claimed_by, coalesce(p_claim_source, 'user'), now(), v_expires_at
    from candidates c
    on conflict (post_id) do nothing
    returning post_id
  )
  select cand.id, cand.post_text, cand.status, cand.section, cand.duplicate_detected
  from candidates cand
  join inserted_claims ic on ic.post_id = cand.id;
end;
$$;

revoke execute on function private.claim_next_pending_raw_posts(uuid, text, int, text, jsonb, int) from public, anon, authenticated;

create or replace function public.ingest_raw_post_batch(p_posts jsonb)
returns table (item_index integer, status text, duplicate_detected boolean)
language plpgsql
set search_path = ''
as $$
declare
  item record;
  post public.raw_posts%rowtype;
begin
  if jsonb_typeof(p_posts) is distinct from 'array' then
    raise exception 'Expected an array of posts' using errcode = '22023';
  end if;
  if jsonb_array_length(p_posts) not between 1 and 100 then
    raise exception 'Expected between 1 and 100 posts' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(104, 0);

  for item in
    select entry.value, (entry.ordinality - 1)::integer as idx
    from jsonb_array_elements(p_posts) with ordinality as entry(value, ordinality)
    order by entry.ordinality
  loop
    item_index := item.idx;
    status := 'invalid';
    duplicate_detected := false;

    if jsonb_typeof(item.value) = 'object'
      and nullif(btrim(item.value->>'post_text'), '') is not null
      and nullif(btrim(item.value->>'post_link'), '') is not null then
      begin
        post := jsonb_populate_record(null::public.raw_posts, item.value);

        select r.duplicate_detected into duplicate_detected
        from public.raw_posts r where r.post_link = post.post_link;
        if found then
          status := 'already_received';
        else
          insert into public.raw_posts as r (
            name, area, neighborhood_name, post_text, post_link, post_images, status, section,
            posted_at, captured_at, included_keyword, account, account_area, mm_run_id
          ) values (
            coalesce(post.name, ''),
            coalesce(post.area, ''),
            nullif(btrim(post.neighborhood_name), ''),
            post.post_text,
            post.post_link,
            coalesce(post.post_images, '{}'::text[]),
            'New',
            'All Posts',
            post.posted_at,
            coalesce(post.captured_at, now()),
            coalesce(post.included_keyword, ''),
            coalesce(post.account, ''),
            coalesce(post.account_area, ''),
            nullif(btrim(post.mm_run_id), '')
          )
          on conflict (post_link) do nothing
          returning r.duplicate_detected into duplicate_detected;

          if found then
            status := 'inserted';
          else
            select r.duplicate_detected into duplicate_detected
            from public.raw_posts r where r.post_link = post.post_link;
            status := case when found then 'already_received' else 'retry' end;
          end if;
        end if;
      exception
        when data_exception or not_null_violation or check_violation then
          status := 'invalid';
          duplicate_detected := false;
        when deadlock_detected or serialization_failure or lock_not_available or foreign_key_violation then
          status := 'retry';
          duplicate_detected := false;
      end;
    end if;

    duplicate_detected := coalesce(duplicate_detected, false);
    return next;
  end loop;
end;
$$;

revoke execute on function public.ingest_raw_post_batch(jsonb) from public, anon, authenticated;
grant execute on function public.ingest_raw_post_batch(jsonb) to service_role;

notify pgrst, 'reload schema';
