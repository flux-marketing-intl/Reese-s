-- Reese's Lead Operations Schema
-- Extensions
create extension if not exists pg_trgm with schema extensions;

-- Role enum
create type public.app_role as enum ('admin', 'lead_updater');

-- Profiles
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null,
  email text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index profiles_email_idx on public.profiles (email);
create index profiles_active_idx on public.profiles (is_active);

-- User Roles (separate from profiles per security requirements)
create table public.user_roles (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.app_role not null,
  created_at timestamptz not null default now(),
  unique (user_id)
);

create index user_roles_user_id_idx on public.user_roles (user_id);
create index user_roles_role_idx on public.user_roles (role);

-- Updated-at trigger helper
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- Security-definer role check for RLS
create or replace function public.has_role(p_user_id uuid, p_role public.app_role)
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

-- Security-definer active team member check
create or replace function public.is_team_member()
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

-- Raw Posts
create table public.raw_posts (
  id bigint generated always as identity primary key,
  name text not null default '',
  area text not null default '',
  post_text text not null,
  post_link text not null unique,
  status text not null default 'New' check (status in ('New', 'Qualified', 'Not a lead')),
  section text not null default 'All Posts' check (
    section in ('All Posts', 'Initial Leads', 'Duplicate', 'Wrong Posts', 'Number Not Found')
  ),
  posted_at timestamptz,
  captured_at timestamptz not null default now(),
  included_keyword text not null default '',
  account text not null default '',
  account_area text not null default '',
  ai_classified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index raw_posts_captured_at_id_idx on public.raw_posts (captured_at desc, id desc);
create index raw_posts_section_captured_at_id_idx on public.raw_posts (section, captured_at desc, id desc);
create index raw_posts_status_captured_at_id_idx on public.raw_posts (status, captured_at desc, id desc);
create index raw_posts_posted_at_id_idx on public.raw_posts (posted_at desc, id desc);
create index raw_posts_area_idx on public.raw_posts (area);
create index raw_posts_keyword_idx on public.raw_posts (included_keyword);
create index raw_posts_account_idx on public.raw_posts (account);
create index raw_posts_post_text_trgm_idx on public.raw_posts using gin (post_text extensions.gin_trgm_ops);
create index raw_posts_name_trgm_idx on public.raw_posts using gin (name extensions.gin_trgm_ops);
create index raw_posts_account_trgm_idx on public.raw_posts using gin (account extensions.gin_trgm_ops);

-- AI classification concurrency claims
create table public.raw_post_ai_claims (
  post_id bigint primary key references public.raw_posts (id) on delete cascade,
  claimed_by uuid not null references auth.users (id) on delete cascade,
  claimed_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '3 minutes')
);

create index raw_post_ai_claims_expires_at_idx on public.raw_post_ai_claims (expires_at);
create index raw_post_ai_claims_claimed_by_idx on public.raw_post_ai_claims (claimed_by);

-- Initial Leads
create table public.initial_leads (
  id bigint generated always as identity primary key,
  raw_post_id bigint references public.raw_posts (id) on delete set null,
  cust_name text not null,
  phone_number text not null,
  area text not null default '',
  service text not null default '',
  lead_status text not null default 'New to Contact' check (
    lead_status in (
      'New to Contact',
      'Sent',
      'No response back',
      'Interested',
      'Not Interested',
      'Irrelevant',
      'Need Follow Up',
      'Wrong Number',
      'Duplicate'
    )
  ),
  first_message text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index initial_leads_status_created_id_idx on public.initial_leads (lead_status, created_at desc, id desc);
create index initial_leads_created_id_idx on public.initial_leads (created_at desc, id desc);
create index initial_leads_phone_idx on public.initial_leads (phone_number);
create index initial_leads_raw_post_id_idx on public.initial_leads (raw_post_id);
create index initial_leads_created_by_idx on public.initial_leads (created_by);
create index initial_leads_cust_name_trgm_idx on public.initial_leads using gin (cust_name extensions.gin_trgm_ops);
create index initial_leads_phone_trgm_idx on public.initial_leads using gin (phone_number extensions.gin_trgm_ops);

-- Lead Status History
create table public.lead_status_history (
  id bigint generated always as identity primary key,
  lead_id bigint not null references public.initial_leads (id) on delete cascade,
  changed_by uuid references auth.users (id) on delete set null,
  changed_by_name text not null default 'System',
  from_status text,
  to_status text not null,
  changed_at timestamptz not null default now()
);

create index lead_status_history_lead_id_changed_at_idx on public.lead_status_history (lead_id, changed_at desc);
create index lead_status_history_changed_by_idx on public.lead_status_history (changed_by);

-- Technicians
create table public.technicians (
  id bigint generated always as identity primary key,
  tech_name text not null,
  business_name text not null default '',
  phone_number text not null default '',
  area text not null default '',
  service text not null default '',
  chat_link text not null default '',
  remarks text not null default '',
  remarks_updated_by uuid references auth.users (id) on delete set null,
  remarks_updated_by_name text not null default '',
  remarks_updated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index technicians_created_id_idx on public.technicians (created_at desc, id desc);
create index technicians_area_idx on public.technicians (area);
create index technicians_service_idx on public.technicians (service);
create index technicians_remarks_updated_by_idx on public.technicians (remarks_updated_by);
create index technicians_tech_name_trgm_idx on public.technicians using gin (tech_name extensions.gin_trgm_ops);
create index technicians_business_name_trgm_idx on public.technicians using gin (business_name extensions.gin_trgm_ops);

-- Settings (singleton row id = 1, admin only)
create table public.settings (
  id int primary key default 1 check (id = 1),
  ai_system_prompt text not null,
  included_services text[] not null default '{}',
  included_keywords text[] not null default '{}',
  ai_model text not null default 'gpt-4o-mini',
  ingest_api_key_hash text not null default '',
  ingest_api_key_preview text not null default '',
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);

-- Activity Log (admin only)
create table public.activity_log (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users (id) on delete set null,
  actor_name text not null default 'System',
  action text not null,
  entity_type text not null default '',
  entity_id text not null default '',
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index activity_log_created_id_idx on public.activity_log (created_at desc, id desc);
create index activity_log_actor_id_idx on public.activity_log (actor_id);

-- Triggers for updated_at
create trigger profiles_set_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

create trigger raw_posts_set_updated_at before update on public.raw_posts
  for each row execute function public.set_updated_at();

create trigger initial_leads_set_updated_at before update on public.initial_leads
  for each row execute function public.set_updated_at();

create trigger technicians_set_updated_at before update on public.technicians
  for each row execute function public.set_updated_at();

create trigger settings_set_updated_at before update on public.settings
  for each row execute function public.set_updated_at();

-- Lead status history + activity log trigger
create or replace function public.log_initial_lead_status_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid;
  v_actor_name text;
begin
  v_actor_id := (select auth.uid());
  if v_actor_id is not null then
    select coalesce(full_name, email, 'Team Member')
      into v_actor_name
      from public.profiles
      where id = v_actor_id;
  end if;
  v_actor_name := coalesce(v_actor_name, 'System');

  if tg_op = 'INSERT' then
    insert into public.lead_status_history (lead_id, changed_by, changed_by_name, from_status, to_status)
    values (new.id, v_actor_id, v_actor_name, null, new.lead_status);

    insert into public.activity_log (actor_id, actor_name, action, entity_type, entity_id, details)
    values (
      v_actor_id,
      v_actor_name,
      'lead_created',
      'initial_leads',
      new.id::text,
      jsonb_build_object('cust_name', new.cust_name, 'status', new.lead_status)
    );
  elsif tg_op = 'UPDATE' and old.lead_status is distinct from new.lead_status then
    insert into public.lead_status_history (lead_id, changed_by, changed_by_name, from_status, to_status)
    values (new.id, v_actor_id, v_actor_name, old.lead_status, new.lead_status);

    insert into public.activity_log (actor_id, actor_name, action, entity_type, entity_id, details)
    values (
      v_actor_id,
      v_actor_name,
      'lead_status_changed',
      'initial_leads',
      new.id::text,
      jsonb_build_object('cust_name', new.cust_name, 'from', old.lead_status, 'to', new.lead_status)
    );
  end if;

  return new;
end;
$$;

create trigger initial_leads_status_audit
  after insert or update on public.initial_leads
  for each row execute function public.log_initial_lead_status_change();

-- Technicians remarks metadata trigger
create or replace function public.track_technician_remarks_editor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid;
  v_actor_name text;
begin
  if (tg_op = 'INSERT' and coalesce(new.remarks, '') <> '')
     or (tg_op = 'UPDATE' and old.remarks is distinct from new.remarks) then
    v_actor_id := (select auth.uid());
    if v_actor_id is not null then
      select coalesce(full_name, email, 'Team Member')
        into v_actor_name
        from public.profiles
        where id = v_actor_id;
      new.remarks_updated_by := v_actor_id;
      new.remarks_updated_by_name := coalesce(v_actor_name, 'Team Member');
      new.remarks_updated_at := now();
    elsif new.remarks_updated_at is null then
      new.remarks_updated_at := now();
    end if;
  end if;
  return new;
end;
$$;

create trigger technicians_remarks_tracker
  before insert or update on public.technicians
  for each row execute function public.track_technician_remarks_editor();

-- Enable RLS on all tables
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.raw_posts enable row level security;
alter table public.raw_post_ai_claims enable row level security;
alter table public.initial_leads enable row level security;
alter table public.lead_status_history enable row level security;
alter table public.technicians enable row level security;
alter table public.settings enable row level security;
alter table public.activity_log enable row level security;

-- RLS Policies: profiles
create policy profiles_select on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select public.has_role((select auth.uid()), 'admin')));

create policy profiles_update on public.profiles
  for update to authenticated
  using ((select public.has_role((select auth.uid()), 'admin')))
  with check ((select public.has_role((select auth.uid()), 'admin')));

-- RLS Policies: user_roles
create policy user_roles_select on public.user_roles
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.has_role((select auth.uid()), 'admin')));

create policy user_roles_insert on public.user_roles
  for insert to authenticated
  with check ((select public.has_role((select auth.uid()), 'admin')));

create policy user_roles_update on public.user_roles
  for update to authenticated
  using ((select public.has_role((select auth.uid()), 'admin')))
  with check ((select public.has_role((select auth.uid()), 'admin')));

create policy user_roles_delete on public.user_roles
  for delete to authenticated
  using ((select public.has_role((select auth.uid()), 'admin')));

-- RLS Policies: raw_posts
create policy raw_posts_select on public.raw_posts
  for select to authenticated
  using ((select public.is_team_member()));

create policy raw_posts_insert on public.raw_posts
  for insert to authenticated
  with check ((select public.has_role((select auth.uid()), 'admin')));

create policy raw_posts_update on public.raw_posts
  for update to authenticated
  using ((select public.is_team_member()))
  with check ((select public.is_team_member()));

create policy raw_posts_delete on public.raw_posts
  for delete to authenticated
  using ((select public.has_role((select auth.uid()), 'admin')));

-- RLS Policies: raw_post_ai_claims
create policy raw_post_ai_claims_select on public.raw_post_ai_claims
  for select to authenticated
  using ((select public.is_team_member()));

-- RLS Policies: initial_leads
create policy initial_leads_select on public.initial_leads
  for select to authenticated
  using ((select public.is_team_member()));

create policy initial_leads_insert on public.initial_leads
  for insert to authenticated
  with check ((select public.is_team_member()));

create policy initial_leads_update on public.initial_leads
  for update to authenticated
  using ((select public.is_team_member()))
  with check ((select public.is_team_member()));

create policy initial_leads_delete on public.initial_leads
  for delete to authenticated
  using ((select public.has_role((select auth.uid()), 'admin')));

-- RLS Policies: lead_status_history
create policy lead_status_history_select on public.lead_status_history
  for select to authenticated
  using ((select public.is_team_member()));

-- RLS Policies: technicians
create policy technicians_select on public.technicians
  for select to authenticated
  using ((select public.is_team_member()));

create policy technicians_insert on public.technicians
  for insert to authenticated
  with check ((select public.is_team_member()));

create policy technicians_update on public.technicians
  for update to authenticated
  using ((select public.is_team_member()))
  with check ((select public.is_team_member()));

create policy technicians_delete on public.technicians
  for delete to authenticated
  using ((select public.has_role((select auth.uid()), 'admin')));

-- RLS Policies: settings (admin only)
create policy settings_select on public.settings
  for select to authenticated
  using ((select public.has_role((select auth.uid()), 'admin')));

create policy settings_insert on public.settings
  for insert to authenticated
  with check ((select public.has_role((select auth.uid()), 'admin')));

create policy settings_update on public.settings
  for update to authenticated
  using ((select public.has_role((select auth.uid()), 'admin')))
  with check ((select public.has_role((select auth.uid()), 'admin')));

-- RLS Policies: activity_log (admin only)
create policy activity_log_select on public.activity_log
  for select to authenticated
  using ((select public.has_role((select auth.uid()), 'admin')));

create policy activity_log_insert on public.activity_log
  for insert to authenticated
  with check ((select public.has_role((select auth.uid()), 'admin')));

-- RPCs for live counts and filter options (security invoker so RLS applies)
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
  if not (select public.is_team_member()) then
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
  select case when (select public.is_team_member()) then jsonb_build_object(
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
  select case when (select public.is_team_member()) then jsonb_build_object(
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
  select case when (select public.is_team_member()) then jsonb_build_object(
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
    when not (select public.is_team_member()) or length(trim(coalesce(p_query, ''))) < 2 then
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

-- Realtime
alter publication supabase_realtime add table
  public.raw_posts,
  public.initial_leads,
  public.technicians,
  public.activity_log;
