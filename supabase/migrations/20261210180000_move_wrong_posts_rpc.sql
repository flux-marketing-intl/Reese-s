-- Move all raw_posts with status = 'Not a lead' (not already in Wrong Posts) into Wrong Posts
create or replace function public.move_not_a_lead_to_wrong_posts()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_moved_ids bigint[];
  v_count int;
begin
  if not (select private.is_team_member()) then
    raise exception 'Authorized team member required';
  end if;

  with updated as (
    update public.raw_posts
    set section = 'Wrong Posts'
    where status = 'Not a lead'
      and section is distinct from 'Wrong Posts'
    returning id
  )
  select array_agg(id), count(*)::int
    into v_moved_ids, v_count
    from updated;

  v_count := coalesce(v_count, 0);
  if v_count > 1 then
    perform private.log_bulk_section_move((select auth.uid()), 'Wrong Posts', v_count, v_moved_ids);
  end if;

  return v_count;
end;
$$;

revoke execute on function public.move_not_a_lead_to_wrong_posts() from public, anon;
grant execute on function public.move_not_a_lead_to_wrong_posts() to authenticated;
