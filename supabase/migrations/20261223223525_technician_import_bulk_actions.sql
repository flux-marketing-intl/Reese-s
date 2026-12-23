create function public.get_technician_import_ids(
  p_search text,
  p_area text,
  p_service text
)
returns bigint[]
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(array_agg(id order by id), '{}'::bigint[])
  from public.technicians
  where business_link is not null
    and (select private.has_role((select auth.uid()), 'admin'))
    and (p_area = '' or area = p_area)
    and (p_service = '' or service = p_service)
    and (
      p_search = ''
      or tech_name ilike '%' || p_search || '%'
      or business_name ilike '%' || p_search || '%'
      or phone_number ilike '%' || p_search || '%'
      or area ilike '%' || p_search || '%'
      or service ilike '%' || p_search || '%'
      or remarks ilike '%' || p_search || '%'
    );
$$;

create function public.delete_technician_imports(p_ids bigint[])
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  deleted_count integer;
begin
  if not (select private.has_role((select auth.uid()), 'admin')) then
    raise exception 'Admin access is required to delete imports' using errcode = '42501';
  end if;

  delete from public.technicians
  where business_link is not null
    and id = any(p_ids);
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

revoke execute on function public.get_technician_import_ids(text, text, text) from public, anon;
revoke execute on function public.delete_technician_imports(bigint[]) from public, anon;
grant execute on function public.get_technician_import_ids(text, text, text) to authenticated;
grant execute on function public.delete_technician_imports(bigint[]) to authenticated;
