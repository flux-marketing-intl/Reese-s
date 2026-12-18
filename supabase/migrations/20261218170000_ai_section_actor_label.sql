-- Allow system-initiated section updates (where auth.uid() is NULL, e.g. AI auto-routing to Number Not Found)
-- to supply an explicit section_changed_by_name instead of always labeling them 'System (duplicate detection)'.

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
        v_actor_name := coalesce(v_actor_name, 'Team Member');
      else
        v_actor_name := coalesce(nullif(btrim(new.section_changed_by_name), ''), 'System (duplicate detection)');
      end if;
      new.section_changed_by := v_actor_id;
      new.section_changed_by_name := v_actor_name;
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
      v_actor_name := coalesce(
        case
          when new.section_changed_by_name is distinct from old.section_changed_by_name
          then nullif(btrim(new.section_changed_by_name), '')
          else null
        end,
        nullif(current_setting('app.section_move_actor_name', true), ''),
        case
          when new.section = 'Number Not Found'
               and new.status = 'Qualified'
               and coalesce(new.duplicate_detected, false) = false
          then 'System (AI · no phone in post)'
          else 'System (duplicate detection)'
        end
      );
    end if;

    new.section_changed_by := v_actor_id;
    new.section_changed_by_name := v_actor_name;
    new.section_changed_at := now();
    new.previous_section := old.section;
  end if;

  return new;
end;
$$;
