-- Feature 3: Section moves with who, when, history, and activity log
alter table public.raw_posts
  add column if not exists section_changed_by uuid references public.profiles (id) on delete set null,
  add column if not exists section_changed_by_name text,
  add column if not exists section_changed_at timestamptz,
  add column if not exists previous_section text;

create index if not exists raw_posts_section_changed_by_idx
  on public.raw_posts (section_changed_by)
  where section_changed_by is not null;

create table if not exists public.raw_post_section_history (
  id bigint generated always as identity primary key,
  post_id bigint not null references public.raw_posts (id) on delete cascade,
  from_section text,
  to_section text not null,
  changed_by uuid references public.profiles (id) on delete set null,
  changed_by_name text not null,
  source text not null check (source in ('user', 'system', 'ingest')),
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists raw_post_section_history_post_created_idx
  on public.raw_post_section_history (post_id, created_at desc);

create index if not exists raw_post_section_history_changed_by_idx
  on public.raw_post_section_history (changed_by)
  where changed_by is not null;

alter table public.raw_post_section_history enable row level security;

drop policy if exists raw_post_section_history_select on public.raw_post_section_history;
create policy raw_post_section_history_select on public.raw_post_section_history
  for select to authenticated
  using ((select private.is_team_member()));

grant select on public.raw_post_section_history to authenticated;
grant all privileges on public.raw_post_section_history to service_role;
grant usage, select on sequence public.raw_post_section_history_id_seq to service_role;

create or replace function private.raw_post_section_slug(p_section text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_section
    when 'All Posts' then 'all_posts'
    when 'Initial Leads' then 'initial_leads'
    when 'Duplicate' then 'duplicate'
    when 'Wrong Posts' then 'wrong_posts'
    when 'Number Not Found' then 'number_not_found'
    else lower(regexp_replace(coalesce(p_section, 'unknown'), '[^a-zA-Z0-9]+', '_', 'g'))
  end;
$$;

create or replace function private.stamp_raw_post_section_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid;
  v_actor_name text;
begin
  if tg_op = 'INSERT' then
    if new.duplicate_detected or new.section <> 'All Posts' then
      v_actor_id := (select auth.uid());
      if v_actor_id is not null then
        select coalesce(nullif(btrim(full_name), ''), email, 'Team Member')
          into v_actor_name
          from public.profiles
          where id = v_actor_id;
      else
        v_actor_name := 'System (duplicate detection)';
      end if;
      new.section_changed_by := v_actor_id;
      new.section_changed_by_name := coalesce(v_actor_name, 'System (duplicate detection)');
      new.section_changed_at := now();
      if new.previous_section is null and new.duplicate_detected then
        new.previous_section := 'All Posts';
      end if;
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and old.section is distinct from new.section then
    v_actor_id := (select auth.uid());
    if v_actor_id is not null then
      select coalesce(nullif(btrim(full_name), ''), email, 'Team Member')
        into v_actor_name
        from public.profiles
        where id = v_actor_id;
      v_actor_name := coalesce(v_actor_name, 'Team Member');
    else
      v_actor_name := 'System (duplicate detection)';
    end if;

    new.section_changed_by := v_actor_id;
    new.section_changed_by_name := v_actor_name;
    new.section_changed_at := now();
    new.previous_section := old.section;
  end if;

  return new;
end;
$$;

create or replace function private.log_raw_post_section_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid;
  v_actor_name text;
  v_source text;
  v_reason text;
  v_slug text;
begin
  if tg_op = 'INSERT' then
    if new.duplicate_detected or new.section <> 'All Posts' then
      v_actor_id := new.section_changed_by;
      v_actor_name := coalesce(new.section_changed_by_name, 'System (duplicate detection)');
      v_source := case when v_actor_id is null then 'system' else 'ingest' end;
      v_reason := case when new.duplicate_detected then new.duplicate_reason else null end;
      v_slug := private.raw_post_section_slug(new.section);

      insert into public.raw_post_section_history (
        post_id,
        from_section,
        to_section,
        changed_by,
        changed_by_name,
        source,
        reason
      ) values (
        new.id,
        coalesce(new.previous_section, 'All Posts'),
        new.section,
        v_actor_id,
        v_actor_name,
        v_source,
        v_reason
      );

      insert into public.activity_log (
        actor_id,
        actor_name,
        action,
        entity_type,
        entity_id,
        details
      ) values (
        v_actor_id,
        v_actor_name,
        'raw_post.section.' || v_slug,
        'raw_posts',
        new.id::text,
        jsonb_build_object(
          'from', coalesce(new.previous_section, 'All Posts'),
          'to', new.section,
          'post_link', new.post_link
        )
      );
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and old.section is distinct from new.section then
    v_actor_id := new.section_changed_by;
    v_actor_name := coalesce(new.section_changed_by_name, 'System (duplicate detection)');
    v_source := coalesce(
      nullif(current_setting('app.section_move_source', true), ''),
      case when v_actor_id is null then 'system' else 'user' end
    );
    v_reason := nullif(current_setting('app.section_move_reason', true), '');
    v_slug := private.raw_post_section_slug(new.section);

    insert into public.raw_post_section_history (
      post_id,
      from_section,
      to_section,
      changed_by,
      changed_by_name,
      source,
      reason
    ) values (
      new.id,
      old.section,
      new.section,
      v_actor_id,
      v_actor_name,
      v_source,
      v_reason
    );

    insert into public.activity_log (
      actor_id,
      actor_name,
      action,
      entity_type,
      entity_id,
      details
    ) values (
      v_actor_id,
      v_actor_name,
      'raw_post.section.' || v_slug,
      'raw_posts',
      new.id::text,
      jsonb_build_object(
        'from', old.section,
        'to', new.section,
        'post_link', new.post_link
      )
    );
  end if;

  return new;
end;
$$;

revoke execute on function private.raw_post_section_slug(text) from public, anon, authenticated;
revoke execute on function private.stamp_raw_post_section_change() from public, anon, authenticated;
revoke execute on function private.log_raw_post_section_change() from public, anon, authenticated;

drop trigger if exists trg_03_raw_posts_section_stamp on public.raw_posts;
create trigger trg_03_raw_posts_section_stamp
  before insert or update of section on public.raw_posts
  for each row execute function private.stamp_raw_post_section_change();

drop trigger if exists trg_04_raw_posts_section_log on public.raw_posts;
create trigger trg_04_raw_posts_section_log
  after insert or update of section on public.raw_posts
  for each row execute function private.log_raw_post_section_change();

-- Private helper for recording one summary activity row on bulk moves
create or replace function private.log_bulk_section_move(
  p_actor_id uuid,
  p_to_section text,
  p_count int,
  p_post_ids bigint[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_name text;
begin
  if p_actor_id is not null then
    select coalesce(nullif(btrim(full_name), ''), email, 'Team Member')
      into v_actor_name
      from public.profiles
      where id = p_actor_id;
  end if;
  v_actor_name := coalesce(v_actor_name, 'Team Member');

  insert into public.activity_log (actor_id, actor_name, action, entity_type, entity_id, details)
  values (
    p_actor_id,
    v_actor_name,
    'raw_post.section.bulk_move',
    'raw_posts',
    array_to_string(p_post_ids[1:10], ','),
    jsonb_build_object('to', p_to_section, 'count', p_count, 'post_ids', p_post_ids)
  );
end;
$$;

revoke execute on function private.log_bulk_section_move(uuid, text, int, bigint[]) from public, anon;
grant execute on function private.log_bulk_section_move(uuid, text, int, bigint[]) to authenticated;

-- Bulk section move RPC (single UPDATE fires trigger per row, plus one summary activity row when >1 moved)
create or replace function public.bulk_move_raw_post_section(
  p_post_ids bigint[],
  p_to_section text
)
returns int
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

  if p_to_section not in ('All Posts', 'Initial Leads', 'Duplicate', 'Wrong Posts', 'Number Not Found') then
    raise exception 'Invalid section: %', p_to_section;
  end if;

  with updated as (
    update public.raw_posts
    set section = p_to_section
    where id = any(p_post_ids)
      and section is distinct from p_to_section
    returning id
  )
  select array_agg(id), count(*)::int
    into v_moved_ids, v_count
    from updated;

  v_count := coalesce(v_count, 0);
  if v_count > 1 then
    perform private.log_bulk_section_move((select auth.uid()), p_to_section, v_count, v_moved_ids);
  end if;

  return v_count;
end;
$$;

-- RPC for "Not a duplicate" action in Duplicate Details dialog
create or replace function public.mark_raw_post_not_duplicate(p_post_id bigint)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if not (select private.is_team_member()) then
    raise exception 'Authorized team member required';
  end if;

  perform set_config('app.section_move_reason', 'Marked not a duplicate', true);
  perform set_config('app.section_move_source', 'user', true);

  update public.raw_posts
  set
    duplicate_detected = false,
    section = 'All Posts'
  where id = p_post_id;
end;
$$;

-- RPC for Duplicate Details dialog: original post live state + linked lead info
create or replace function public.get_duplicate_original_details(p_original_post_id bigint)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case when (select private.is_team_member()) and p_original_post_id is not null then (
    select jsonb_build_object(
      'original', (
        select to_jsonb(rp)
        from public.raw_posts rp
        where rp.id = p_original_post_id
      ),
      'linked_lead', (
        select jsonb_build_object(
          'id', il.id,
          'cust_name', il.cust_name,
          'lead_status', il.lead_status,
          'created_at', il.created_at
        )
        from public.initial_leads il
        where il.raw_post_id = p_original_post_id
        order by il.created_at desc
        limit 1
      )
    )
  ) else null end;
$$;

revoke execute on function public.bulk_move_raw_post_section(bigint[], text) from public, anon;
revoke execute on function public.mark_raw_post_not_duplicate(bigint) from public, anon;
revoke execute on function public.get_duplicate_original_details(bigint) from public, anon;

grant execute on function public.bulk_move_raw_post_section(bigint[], text) to authenticated;
grant execute on function public.mark_raw_post_not_duplicate(bigint) to authenticated;
grant execute on function public.get_duplicate_original_details(bigint) to authenticated;
