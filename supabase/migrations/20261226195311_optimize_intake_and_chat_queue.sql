-- Count all sections from the existing section index and count each recent day
-- with an indexed range. Local midnight boundaries handle daylight saving changes.
create or replace function public.get_raw_post_summary(p_tz text default 'UTC')
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_tz text := coalesce(p_tz, 'UTC');
  v_today date;
  v_result jsonb;
begin
  if not (select private.is_team_member()) then
    return '{}'::jsonb;
  end if;

  begin
    v_today := (now() at time zone v_tz)::date;
  exception when invalid_parameter_value then
    v_tz := 'UTC';
    v_today := (now() at time zone v_tz)::date;
  end;

  with sections as (
    select section, count(*) as posts
    from public.raw_posts
    group by section
  ),
  totals as (
    select
      coalesce(sum(posts), 0) as total,
      coalesce(sum(posts) filter (where section = 'All Posts'), 0) as intake,
      coalesce(sum(posts) filter (where section = 'Initial Leads'), 0) as converted,
      coalesce(sum(posts) filter (where section = 'Duplicate'), 0) as duplicates,
      coalesce(sum(posts) filter (where section = 'Wrong Posts'), 0) as wrong,
      coalesce(sum(posts) filter (where section = 'Number Not Found'), 0) as no_phone
    from sections
  ),
  day_counts as (
    select calendar.day, (
      select count(*)
      from public.raw_posts
      where captured_at >= calendar.day::timestamp at time zone v_tz
        and captured_at < (calendar.day + 1)::timestamp at time zone v_tz
    ) as posts
    from (select v_today - n as day from generate_series(0, 6) as days(n)) calendar
  )
  select jsonb_build_object(
    'total', total,
    'captured_today', (select posts from day_counts where day = v_today),
    'sections', jsonb_build_object(
      'All Posts', intake,
      'Initial Leads', converted,
      'Duplicate', duplicates,
      'Wrong Posts', wrong,
      'Number Not Found', no_phone
    ),
    'capture_days', (
      select jsonb_agg(jsonb_build_object('date', day, 'count', posts) order by day)
      from day_counts
    ),
    'pending_ai', public.get_raw_post_pending_count()
  )
  into v_result
  from totals;

  return v_result;
end;
$$;

-- Idle bridge polls can stop after one indexed existence check. Actual claims
-- still use the same locks, per-batch ordering and ten-second outreach interval.
create or replace function public.chat_claim_outbox(p_limit int default 5)
returns table (id uuid, body text, phone_e164 text, bridge_conversation_id text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_limit int := greatest(0, least(coalesce(p_limit, 5), 10));
begin
  if v_limit = 0 or not exists (select 1 from public.chat_outbox o where o.status = 'queued') then
    return;
  end if;

  return query
  with picked as (
    select o.id
    from public.chat_outbox o
    where o.status = 'queued'
      and not exists (
        select 1
        from public.chat_outbox earlier
        where earlier.outreach_batch_id = o.outreach_batch_id
          and earlier.outreach_position < o.outreach_position
          and (
            earlier.status in ('queued', 'sending')
            or earlier.updated_at > statement_timestamp() - interval '10 seconds'
          )
      )
    order by o.created_at asc, o.id asc
    limit v_limit
    for update of o skip locked
  ), updated as (
    update public.chat_outbox o
    set status = 'sending', updated_at = now()
    from picked p
    where o.id = p.id and o.status = 'queued'
    returning o.id, o.conversation_id, o.body, o.created_at
  )
  select u.id, u.body, c.phone_e164, c.bridge_conversation_id
  from updated u
  join public.chat_conversations c on c.id = u.conversation_id
  order by u.created_at asc, u.id asc;
end;
$$;
