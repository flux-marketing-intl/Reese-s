-- One database request, with inserts in capture order so the existing
-- duplicate trigger can link later posts to the original in this batch.
create function public.ingest_raw_post_batch(p_posts jsonb)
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

  -- Existing deduplication locks are transaction-scoped. Serialize batches so
  -- competing collectors cannot take those locks in opposite post orders.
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

        -- A replay must return the original classification and avoid firing
        -- insert triggers again. ON CONFLICT also covers other write paths.
        select r.duplicate_detected into duplicate_detected
        from public.raw_posts r where r.post_link = post.post_link;
        if found then
          status := 'already_received';
        else
          insert into public.raw_posts as r (
            name, area, post_text, post_link, post_images, status, section,
            posted_at, captured_at, included_keyword, account, account_area
          ) values (
            coalesce(post.name, ''), coalesce(post.area, ''), post.post_text, post.post_link,
            coalesce(post.post_images, '{}'::text[]), 'New', 'All Posts',
            post.posted_at, coalesce(post.captured_at, now()), coalesce(post.included_keyword, ''),
            coalesce(post.account, ''), coalesce(post.account_area, '')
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

