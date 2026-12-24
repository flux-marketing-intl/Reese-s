create view public.technician_imports
with (security_invoker = true)
as
with states(code, name) as (
  values
    ('AL', 'Alabama'), ('AK', 'Alaska'), ('AZ', 'Arizona'), ('AR', 'Arkansas'), ('CA', 'California'),
    ('CO', 'Colorado'), ('CT', 'Connecticut'), ('DE', 'Delaware'), ('DC', 'District of Columbia'), ('FL', 'Florida'),
    ('GA', 'Georgia'), ('HI', 'Hawaii'), ('ID', 'Idaho'), ('IL', 'Illinois'), ('IN', 'Indiana'),
    ('IA', 'Iowa'), ('KS', 'Kansas'), ('KY', 'Kentucky'), ('LA', 'Louisiana'), ('ME', 'Maine'),
    ('MD', 'Maryland'), ('MA', 'Massachusetts'), ('MI', 'Michigan'), ('MN', 'Minnesota'), ('MS', 'Mississippi'),
    ('MO', 'Missouri'), ('MT', 'Montana'), ('NE', 'Nebraska'), ('NV', 'Nevada'), ('NH', 'New Hampshire'),
    ('NJ', 'New Jersey'), ('NM', 'New Mexico'), ('NY', 'New York'), ('NC', 'North Carolina'), ('ND', 'North Dakota'),
    ('OH', 'Ohio'), ('OK', 'Oklahoma'), ('OR', 'Oregon'), ('PA', 'Pennsylvania'), ('RI', 'Rhode Island'),
    ('SC', 'South Carolina'), ('SD', 'South Dakota'), ('TN', 'Tennessee'), ('TX', 'Texas'), ('UT', 'Utah'),
    ('VT', 'Vermont'), ('VA', 'Virginia'), ('WA', 'Washington'), ('WV', 'West Virginia'), ('WI', 'Wisconsin'),
    ('WY', 'Wyoming')
), parsed as (
  select t.id, cleaned.area,
    btrim(parts.location[1]) as city,
    s.code as state_code
  from public.technicians t
  cross join lateral (select btrim(regexp_replace(t.area, '[[:space:]]+', ' ', 'g')) as area) cleaned
  cross join lateral (select regexp_match(cleaned.area, '^([^,]+), *([^,]+)$') as location) parts
  left join states s on lower(parts.location[2]) in (lower(s.code), lower(s.name))
  where t.business_link is not null
), named_locations as (
  select lower(city) as city_key, state_code, min(city) || ', ' || state_code as label
  from parsed
  where state_code is not null and city <> ''
  group by lower(city), state_code
), unambiguous_locations as (
  -- Same city names can appear in multiple states. Only fill a unique match.
  select city_key, min(label) as label
  from named_locations
  group by city_key
  having count(*) = 1
)
select t.*,
  coalesce(named.label, inferred.label, p.area) as import_area,
  array(
    select btrim(label)
    from regexp_split_to_table(t.service, ',') as labels(label)
    where btrim(label) <> ''
  ) as import_services
from parsed p
join public.technicians t on t.id = p.id and t.business_link is not null
left join named_locations named on named.city_key = lower(p.city) and named.state_code = p.state_code
left join unambiguous_locations inferred on inferred.city_key = lower(p.area);

revoke all on public.technician_imports from public, anon, authenticated;
grant select on public.technician_imports to authenticated;

create function public.get_technician_import_filter_options(p_area text)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'areas', coalesce((
      select jsonb_agg(distinct import_area order by import_area)
      from public.technician_imports
      where import_area <> ''
    ), '[]'::jsonb),
    'services', coalesce((
      select jsonb_agg(label order by service_key)
      from (
        select lower(service_label) as service_key, min(service_label) as label
        from public.technician_imports
        cross join lateral unnest(import_services) as services(service_label)
        where p_area = '' or import_area = p_area
        group by lower(service_label)
      ) available_services
    ), '[]'::jsonb)
  );
$$;

create function public.filter_technician_imports(p_search text, p_area text, p_service text)
returns setof public.technician_imports
language sql
stable
security invoker
set search_path = ''
as $$
  select i.*
  from public.technician_imports i
  where (p_area = '' or import_area = p_area)
    and (p_service = '' or exists (
      select 1 from unnest(import_services) as services(label) where lower(label) = lower(p_service)
    ))
    and (
      p_search = ''
      or tech_name ilike '%' || p_search || '%'
      or business_name ilike '%' || p_search || '%'
      or phone_number ilike '%' || p_search || '%'
      or area ilike '%' || p_search || '%'
      or import_area ilike '%' || p_search || '%'
      or replace(import_area, ',', '') ilike '%' || p_search || '%'
      or service ilike '%' || p_search || '%'
      or remarks ilike '%' || p_search || '%'
    );
$$;

create function public.get_filtered_technician_import_ids(p_search text, p_area text, p_service text)
returns bigint[]
language sql
stable
security invoker
set search_path = ''
as $$
  -- Keep Select all in sync with the paginated list.
  select coalesce(array_agg(id order by id), '{}'::bigint[])
  from public.filter_technician_imports(p_search, p_area, p_service)
  where (select private.has_role((select auth.uid()), 'admin'));
$$;

revoke execute on function public.get_technician_import_filter_options(text) from public, anon;
revoke execute on function public.filter_technician_imports(text, text, text) from public, anon;
revoke execute on function public.get_filtered_technician_import_ids(text, text, text) from public, anon;
grant execute on function public.get_technician_import_filter_options(text) to authenticated;
grant execute on function public.filter_technician_imports(text, text, text) to authenticated;
grant execute on function public.get_filtered_technician_import_ids(text, text, text) to authenticated;
