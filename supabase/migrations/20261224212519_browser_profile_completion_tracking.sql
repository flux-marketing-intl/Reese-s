alter table public.browser_profiles
  add column if not exists last_completed_at timestamptz null,
  add column if not exists last_run_stats jsonb null;

create index if not exists browser_profiles_last_completed_idx
  on public.browser_profiles (last_completed_at desc nulls last);
