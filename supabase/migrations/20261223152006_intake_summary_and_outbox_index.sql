-- Keep the existing summary contract and add seven viewer-local capture buckets.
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
  v_first_capture timestamptz;
  v_next_day timestamptz;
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

  v_first_capture := (v_today - 6)::timestamp at time zone v_tz;
  v_next_day := (v_today + 1)::timestamp at time zone v_tz;

  with captured as (
    select
      section,
      case
        when captured_at >= v_first_capture and captured_at < v_next_day
          then (captured_at at time zone v_tz)::date
      end as capture_day,
      count(*) as posts
    from public.raw_posts
    group by 1, 2
  ),
  totals as (
    select
      coalesce(sum(posts), 0) as total,
      coalesce(sum(posts) filter (where section = 'All Posts'), 0) as intake,
      coalesce(sum(posts) filter (where section = 'Initial Leads'), 0) as converted,
      coalesce(sum(posts) filter (where section = 'Duplicate'), 0) as duplicates,
      coalesce(sum(posts) filter (where section = 'Wrong Posts'), 0) as wrong,
      coalesce(sum(posts) filter (where section = 'Number Not Found'), 0) as no_phone
    from captured
  ),
  day_counts as (
    select calendar.day, coalesce(sum(captured.posts), 0) as posts
    from (select v_today - n as day from generate_series(0, 6) as days(n)) calendar
    left join captured on captured.capture_day = calendar.day
    group by calendar.day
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
    )
  )
  into v_result
  from totals;

  return v_result;
end;
$$;

-- Cover the referencing side of chat_outbox_created_by_fkey.
create index if not exists chat_outbox_created_by_idx on public.chat_outbox (created_by);
