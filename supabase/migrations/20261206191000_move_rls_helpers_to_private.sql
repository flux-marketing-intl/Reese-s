-- Move security-definer RLS helper functions into non-exposed private schema
create schema if not exists private;
grant usage on schema private to authenticated;

create or replace function private.has_role(p_user_id uuid, p_role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_roles ur
    join public.profiles p on p.id = ur.user_id
    where ur.user_id = p_user_id
      and ur.role = p_role
      and p.is_active = true
      and (
        (select auth.uid()) is null
        or p_user_id = (select auth.uid())
        or exists (
          select 1
          from public.user_roles adm
          join public.profiles ap on ap.id = adm.user_id
          where adm.user_id = (select auth.uid())
            and adm.role = 'admin'
            and ap.is_active = true
        )
      )
  );
$$;

create or replace function private.is_team_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_roles ur
    join public.profiles p on p.id = ur.user_id
    where ur.user_id = (select auth.uid())
      and p.is_active = true
      and ur.role in ('admin', 'lead_updater')
  );
$$;

revoke execute on function private.has_role(uuid, public.app_role) from public, anon;
revoke execute on function private.is_team_member() from public, anon;
grant execute on function private.has_role(uuid, public.app_role) to authenticated;
grant execute on function private.is_team_member() to authenticated;

-- Re-point policies to private.has_role / private.is_team_member
drop policy profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select private.has_role((select auth.uid()), 'admin')));

drop policy profiles_update on public.profiles;
create policy profiles_update on public.profiles
  for update to authenticated
  using ((select private.has_role((select auth.uid()), 'admin')))
  with check ((select private.has_role((select auth.uid()), 'admin')));

drop policy user_roles_select on public.user_roles;
create policy user_roles_select on public.user_roles
  for select to authenticated
  using (user_id = (select auth.uid()) or (select private.has_role((select auth.uid()), 'admin')));

drop policy user_roles_insert on public.user_roles;
create policy user_roles_insert on public.user_roles
  for insert to authenticated
  with check ((select private.has_role((select auth.uid()), 'admin')));

drop policy user_roles_update on public.user_roles;
create policy user_roles_update on public.user_roles
  for update to authenticated
  using ((select private.has_role((select auth.uid()), 'admin')))
  with check ((select private.has_role((select auth.uid()), 'admin')));

drop policy user_roles_delete on public.user_roles;
create policy user_roles_delete on public.user_roles
  for delete to authenticated
  using ((select private.has_role((select auth.uid()), 'admin')));

drop policy raw_posts_select on public.raw_posts;
create policy raw_posts_select on public.raw_posts
  for select to authenticated
  using ((select private.is_team_member()));

drop policy raw_posts_insert on public.raw_posts;
create policy raw_posts_insert on public.raw_posts
  for insert to authenticated
  with check ((select private.has_role((select auth.uid()), 'admin')));

drop policy raw_posts_update on public.raw_posts;
create policy raw_posts_update on public.raw_posts
  for update to authenticated
  using ((select private.is_team_member()))
  with check ((select private.is_team_member()));

drop policy raw_posts_delete on public.raw_posts;
create policy raw_posts_delete on public.raw_posts
  for delete to authenticated
  using ((select private.has_role((select auth.uid()), 'admin')));

drop policy raw_post_ai_claims_select on public.raw_post_ai_claims;
create policy raw_post_ai_claims_select on public.raw_post_ai_claims
  for select to authenticated
  using ((select private.is_team_member()));

drop policy initial_leads_select on public.initial_leads;
create policy initial_leads_select on public.initial_leads
  for select to authenticated
  using ((select private.is_team_member()));

drop policy initial_leads_insert on public.initial_leads;
create policy initial_leads_insert on public.initial_leads
  for insert to authenticated
  with check ((select private.is_team_member()));

drop policy initial_leads_update on public.initial_leads;
create policy initial_leads_update on public.initial_leads
  for update to authenticated
  using ((select private.is_team_member()))
  with check ((select private.is_team_member()));

drop policy initial_leads_delete on public.initial_leads;
create policy initial_leads_delete on public.initial_leads
  for delete to authenticated
  using ((select private.has_role((select auth.uid()), 'admin')));

drop policy lead_status_history_select on public.lead_status_history;
create policy lead_status_history_select on public.lead_status_history
  for select to authenticated
  using ((select private.is_team_member()));

drop policy technicians_select on public.technicians;
create policy technicians_select on public.technicians
  for select to authenticated
  using ((select private.is_team_member()));

drop policy technicians_insert on public.technicians;
create policy technicians_insert on public.technicians
  for insert to authenticated
  with check ((select private.is_team_member()));

drop policy technicians_update on public.technicians;
create policy technicians_update on public.technicians
  for update to authenticated
  using ((select private.is_team_member()))
  with check ((select private.is_team_member()));

drop policy technicians_delete on public.technicians;
create policy technicians_delete on public.technicians
  for delete to authenticated
  using ((select private.has_role((select auth.uid()), 'admin')));

drop policy settings_select on public.settings;
create policy settings_select on public.settings
  for select to authenticated
  using ((select private.has_role((select auth.uid()), 'admin')));

drop policy settings_insert on public.settings;
create policy settings_insert on public.settings
  for insert to authenticated
  with check ((select private.has_role((select auth.uid()), 'admin')));

drop policy settings_update on public.settings;
create policy settings_update on public.settings
  for update to authenticated
  using ((select private.has_role((select auth.uid()), 'admin')))
  with check ((select private.has_role((select auth.uid()), 'admin')));

drop policy activity_log_select on public.activity_log;
create policy activity_log_select on public.activity_log
  for select to authenticated
  using ((select private.has_role((select auth.uid()), 'admin')));

drop policy activity_log_insert on public.activity_log;
create policy activity_log_insert on public.activity_log
  for insert to authenticated
  with check ((select private.has_role((select auth.uid()), 'admin')));

-- Re-point RPCs to private.is_team_member() and drop exposed public SECURITY DEFINER wrappers
create or replace function public.get_raw_post_summary(p_tz text default 'UTC')
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_total bigint;
  v_today bigint;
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
    count(*) filter (where section = 'Initial Leads'),
    count(*) filter (where section = 'Duplicate'),
    count(*) filter (where section = 'Wrong Posts'),
    count(*) filter (where section = 'Number Not Found')
  into
    v_total,
    v_today,
    v_initial_leads,
    v_duplicate,
    v_wrong_posts,
    v_number_not_found
  from public.raw_posts;

  return jsonb_build_object(
    'total', v_total,
    'captured_today', v_today,
    'sections', jsonb_build_object(
      'All Posts', v_total,
      'Initial Leads', v_initial_leads,
      'Duplicate', v_duplicate,
      'Wrong Posts', v_wrong_posts,
      'Number Not Found', v_number_not_found
    )
  );
end;
$$;

create or replace function public.get_raw_post_filter_options()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case when (select private.is_team_member()) then jsonb_build_object(
    'areas', coalesce((select jsonb_agg(distinct area order by area) from public.raw_posts where area <> ''), '[]'::jsonb),
    'keywords', coalesce((select jsonb_agg(distinct included_keyword order by included_keyword) from public.raw_posts where included_keyword <> ''), '[]'::jsonb),
    'accounts', coalesce((select jsonb_agg(distinct account order by account) from public.raw_posts where account <> ''), '[]'::jsonb)
  ) else '{}'::jsonb end;
$$;

create or replace function public.get_initial_lead_status_counts()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case when (select private.is_team_member()) then jsonb_build_object(
    'All', count(*),
    'New to Contact', count(*) filter (where lead_status = 'New to Contact'),
    'Sent', count(*) filter (where lead_status = 'Sent'),
    'No response back', count(*) filter (where lead_status = 'No response back'),
    'Interested', count(*) filter (where lead_status = 'Interested'),
    'Not Interested', count(*) filter (where lead_status = 'Not Interested'),
    'Irrelevant', count(*) filter (where lead_status = 'Irrelevant'),
    'Need Follow Up', count(*) filter (where lead_status = 'Need Follow Up'),
    'Wrong Number', count(*) filter (where lead_status = 'Wrong Number'),
    'Duplicate', count(*) filter (where lead_status = 'Duplicate')
  ) else '{}'::jsonb end
  from public.initial_leads;
$$;

create or replace function public.get_technician_filter_options()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case when (select private.is_team_member()) then jsonb_build_object(
    'areas', coalesce((select jsonb_agg(distinct area order by area) from public.technicians where area <> ''), '[]'::jsonb),
    'services', coalesce((select jsonb_agg(distinct service order by service) from public.technicians where service <> ''), '[]'::jsonb)
  ) else '{}'::jsonb end;
$$;

create or replace function public.search_global(p_query text)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with q as (
    select '%' || trim(coalesce(p_query, '')) || '%' as pattern
  )
  select case
    when not (select private.is_team_member()) or length(trim(coalesce(p_query, ''))) < 2 then
      jsonb_build_object('raw_posts', '[]'::jsonb, 'initial_leads', '[]'::jsonb, 'technicians', '[]'::jsonb)
    else
      jsonb_build_object(
        'raw_posts', coalesce((
          select jsonb_agg(t) from (
            select id, name, area, left(post_text, 90) as snippet, status, section
            from public.raw_posts, q
            where post_text ilike q.pattern or name ilike q.pattern or account ilike q.pattern
            order by captured_at desc, id desc
            limit 5
          ) t
        ), '[]'::jsonb),
        'initial_leads', coalesce((
          select jsonb_agg(t) from (
            select id, cust_name, phone_number, area, service, lead_status
            from public.initial_leads, q
            where cust_name ilike q.pattern or phone_number ilike q.pattern or area ilike q.pattern or service ilike q.pattern
            order by created_at desc, id desc
            limit 5
          ) t
        ), '[]'::jsonb),
        'technicians', coalesce((
          select jsonb_agg(t) from (
            select id, tech_name, business_name, phone_number, area, service
            from public.technicians, q
            where tech_name ilike q.pattern or business_name ilike q.pattern or phone_number ilike q.pattern or service ilike q.pattern
            order by created_at desc, id desc
            limit 5
          ) t
        ), '[]'::jsonb)
      )
  end;
$$;

drop function if exists public.has_role(uuid, public.app_role);
drop function if exists public.is_team_member();
