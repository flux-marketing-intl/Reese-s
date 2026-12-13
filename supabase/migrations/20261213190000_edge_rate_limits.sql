-- Lightweight in-place edge rate limit buckets stored in the private schema
create table if not exists private.edge_rate_limits (
  bucket_key text primary key,
  request_count int not null default 1,
  window_started_at timestamptz not null default now()
);

create or replace function public.check_edge_rate_limit(
  p_key text,
  p_max_requests int,
  p_window_seconds int
)
returns table (
  allowed boolean,
  remaining int,
  retry_after_seconds int
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_window interval := make_interval(secs => greatest(1, p_window_seconds));
  v_max int := greatest(1, p_max_requests);
  v_count int;
  v_started timestamptz;
begin
  insert into private.edge_rate_limits as rl (bucket_key, request_count, window_started_at)
  values (p_key, 1, v_now)
  on conflict (bucket_key) do update
    set request_count = case
          when rl.window_started_at <= v_now - v_window then 1
          else rl.request_count + 1
        end,
        window_started_at = case
          when rl.window_started_at <= v_now - v_window then v_now
          else rl.window_started_at
        end
  returning request_count, window_started_at into v_count, v_started;

  return query select
    (v_count <= v_max) as allowed,
    greatest(0, v_max - v_count) as remaining,
    case
      when v_count <= v_max then 0
      else greatest(1, ceil(extract(epoch from ((v_started + v_window) - v_now)))::int)
    end as retry_after_seconds;
end;
$$;

revoke execute on function public.check_edge_rate_limit(text, int, int) from public, anon, authenticated;
grant execute on function public.check_edge_rate_limit(text, int, int) to service_role;
