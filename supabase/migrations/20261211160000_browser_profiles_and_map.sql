-- Browser Profiles (ixBrowser) & Coverage Map + Profile Performance RPC
create table if not exists public.browser_profiles (
  id uuid primary key default gen_random_uuid(),
  profile_name text not null,
  ix_profile_id text not null unique,
  group_name text null,
  account_area text null,
  latitude double precision null,
  longitude double precision null,
  last_launched_at timestamptz null,
  launched_by_name text null,
  launched_by_email text null,
  launch_history jsonb not null default '[]'::jsonb,
  notes text null,
  is_active boolean not null default true,
  profile_priority text not null default 'none' check (profile_priority in ('none', 'first', 'second')),
  created_by uuid null references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists browser_profiles_created_at_idx
  on public.browser_profiles (created_at desc);

create index if not exists browser_profiles_priority_idx
  on public.browser_profiles (profile_priority);

create index if not exists browser_profiles_last_launched_idx
  on public.browser_profiles (last_launched_at desc nulls last);

create index if not exists browser_profiles_created_by_idx
  on public.browser_profiles (created_by)
  where created_by is not null;

drop trigger if exists browser_profiles_set_updated_at on public.browser_profiles;
create trigger browser_profiles_set_updated_at
  before update on public.browser_profiles
  for each row execute function public.set_updated_at();

alter table public.browser_profiles enable row level security;

revoke all on public.browser_profiles from public, anon, authenticated;
grant select, insert, update, delete on public.browser_profiles to authenticated;
grant all on public.browser_profiles to service_role;

drop policy if exists "browser_profiles: team read" on public.browser_profiles;
create policy "browser_profiles: team read"
  on public.browser_profiles
  for select
  to authenticated
  using ((select private.is_team_member()));

drop policy if exists "browser_profiles: team insert" on public.browser_profiles;
create policy "browser_profiles: team insert"
  on public.browser_profiles
  for insert
  to authenticated
  with check ((select private.is_team_member()));

drop policy if exists "browser_profiles: team update" on public.browser_profiles;
create policy "browser_profiles: team update"
  on public.browser_profiles
  for update
  to authenticated
  using ((select private.is_team_member()))
  with check ((select private.is_team_member()));

drop policy if exists "browser_profiles: admin delete" on public.browser_profiles;
create policy "browser_profiles: admin delete"
  on public.browser_profiles
  for delete
  to authenticated
  using ((select private.has_role((select auth.uid()), 'admin')));

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'browser_profiles'
  ) then
    alter publication supabase_realtime add table public.browser_profiles;
  end if;
end $$;

-- Profile performance report matching launched profiles to scraped raw_posts and converted initial_leads
create or replace function public.browser_profile_performance(
  _from timestamptz,
  _to timestamptz
)
returns table (
  profile_id uuid,
  profile_name text,
  ix_profile_id text,
  account_area text,
  profile_priority text,
  launch_count bigint,
  scraped_posts bigint,
  initial_leads bigint,
  contacted bigint,
  interested bigint,
  top_service text
)
language sql
stable
security definer
set search_path = ''
as $$
  with authorized as (
    select 1
    where (select private.is_team_member())
  ),
  profile_launches as (
    select
      p.id,
      p.profile_name,
      p.ix_profile_id,
      p.account_area,
      p.profile_priority,
      count(history.entry)::bigint as history_launch_count,
      p.last_launched_at
    from public.browser_profiles p
    cross join authorized
    left join lateral jsonb_array_elements(
      case when jsonb_typeof(p.launch_history) = 'array' then p.launch_history else '[]'::jsonb end
    ) as history(entry)
      on nullif(history.entry->>'at', '')::timestamptz >= _from
     and nullif(history.entry->>'at', '')::timestamptz < _to
    group by
      p.id,
      p.profile_name,
      p.ix_profile_id,
      p.account_area,
      p.profile_priority,
      p.last_launched_at
  ),
  launched_profiles as materialized (
    select
      pl.*,
      case
        when pl.history_launch_count > 0 then pl.history_launch_count
        when pl.last_launched_at >= _from and pl.last_launched_at < _to then 1
        else 0
      end::bigint as launches
    from profile_launches pl
    where pl.history_launch_count > 0
       or (pl.last_launched_at >= _from and pl.last_launched_at < _to)
  ),
  profile_id_keys as materialized (
    select distinct on (lower(btrim(lp.ix_profile_id)))
      lower(btrim(lp.ix_profile_id)) as match_value,
      lp.id as profile_id
    from launched_profiles lp
    where nullif(btrim(lp.ix_profile_id), '') is not null
    order by lower(btrim(lp.ix_profile_id)), lp.id
  ),
  profile_name_keys as materialized (
    select distinct on (lower(btrim(lp.profile_name)))
      lower(btrim(lp.profile_name)) as match_value,
      lp.id as profile_id
    from launched_profiles lp
    where nullif(btrim(lp.profile_name), '') is not null
    order by lower(btrim(lp.profile_name)), lp.id
  ),
  scoped_raw_rows as materialized (
    select
      r.id,
      r.section,
      nullif(btrim(r.included_keyword), '') as included_keyword,
      nullif(lower(btrim(r.account)), '') as account_key
    from public.raw_posts r
    where r.captured_at >= _from
      and r.captured_at < _to
  ),
  matched_raw as materialized (
    select
      r.id,
      r.section,
      r.included_keyword,
      coalesce(id_match.profile_id, name_match.profile_id) as profile_id
    from scoped_raw_rows r
    left join profile_id_keys id_match
      on id_match.match_value = r.account_key
    left join profile_name_keys name_match
      on name_match.match_value = r.account_key
    where coalesce(id_match.profile_id, name_match.profile_id) is not null
  ),
  lead_links as (
    select
      mr.profile_id,
      mr.id as raw_id,
      mr.section,
      il.id as lead_id,
      il.lead_status,
      coalesce(nullif(btrim(il.service), ''), mr.included_keyword) as service
    from matched_raw mr
    left join public.initial_leads il on il.raw_post_id = mr.id
  ),
  totals as (
    select
      profile_id,
      count(distinct raw_id)::bigint as scraped_posts,
      count(distinct raw_id) filter (
        where section = 'Initial Leads' or lead_id is not null
      )::bigint as initial_leads,
      count(distinct lead_id) filter (
        where lead_status in ('Sent', 'No response back', 'Interested', 'Need Follow Up')
      )::bigint as contacted,
      count(distinct lead_id) filter (
        where lead_status = 'Interested'
      )::bigint as interested
    from lead_links
    group by profile_id
  ),
  service_counts as (
    select
      profile_id,
      service,
      count(*)::bigint as service_count
    from lead_links
    where service is not null
    group by profile_id, service
  ),
  top_services as (
    select distinct on (profile_id)
      profile_id,
      service
    from service_counts
    order by profile_id, service_count desc, service asc
  )
  select
    lp.id,
    lp.profile_name,
    lp.ix_profile_id,
    lp.account_area,
    lp.profile_priority,
    lp.launches,
    coalesce(t.scraped_posts, 0)::bigint,
    coalesce(t.initial_leads, 0)::bigint,
    coalesce(t.contacted, 0)::bigint,
    coalesce(t.interested, 0)::bigint,
    ts.service
  from launched_profiles lp
  left join totals t on t.profile_id = lp.id
  left join top_services ts on ts.profile_id = lp.id
  order by coalesce(t.scraped_posts, 0) desc, lp.profile_name asc;
$$;

revoke execute on function public.browser_profile_performance(timestamptz, timestamptz)
  from public, anon;
grant execute on function public.browser_profile_performance(timestamptz, timestamptz)
  to authenticated;
