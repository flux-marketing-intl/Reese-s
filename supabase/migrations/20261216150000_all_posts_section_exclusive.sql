-- Make the "All Posts" section count reflect only rows stored with section = 'All Posts',
-- so moving posts to Initial Leads, Duplicate, Wrong Posts, or Number Not Found removes them from "All Posts".

create or replace function public.get_raw_post_summary(p_tz text default 'UTC')
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_total bigint;
  v_today bigint;
  v_all_posts bigint;
  v_initial_leads bigint;
  v_duplicate bigint;
  v_wrong_posts bigint;
  v_number_not_found bigint;
  v_day_start timestamptz;
begin
  if not (select private.is_team_member()) then
    return '{}'::jsonb;
  end if;

  begin
    v_day_start := date_trunc('day', now() at time zone p_tz) at time zone p_tz;
  exception when others then
    v_day_start := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  end;

  select
    count(*),
    count(*) filter (where captured_at >= v_day_start),
    count(*) filter (where section = 'All Posts'),
    count(*) filter (where section = 'Initial Leads'),
    count(*) filter (where section = 'Duplicate'),
    count(*) filter (where section = 'Wrong Posts'),
    count(*) filter (where section = 'Number Not Found')
  into
    v_total,
    v_today,
    v_all_posts,
    v_initial_leads,
    v_duplicate,
    v_wrong_posts,
    v_number_not_found
  from public.raw_posts;

  return jsonb_build_object(
    'total', v_total,
    'captured_today', v_today,
    'sections', jsonb_build_object(
      'All Posts', v_all_posts,
      'Initial Leads', v_initial_leads,
      'Duplicate', v_duplicate,
      'Wrong Posts', v_wrong_posts,
      'Number Not Found', v_number_not_found
    )
  );
end;
$$;

revoke all on function public.get_raw_post_summary(text) from public;
grant execute on function public.get_raw_post_summary(text) to authenticated;
