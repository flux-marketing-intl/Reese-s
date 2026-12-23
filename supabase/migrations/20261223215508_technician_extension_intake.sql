alter table public.technicians
  add column business_link text,
  add constraint technicians_business_link_key unique (business_link),
  add constraint technicians_business_link_http check (
    business_link is null
    or (length(business_link) <= 2048 and business_link ~ '^https?://[^[:space:]]+$')
  );

-- A business link identifies the imported listing. Replays can fill missing
-- details without replacing a team's edits or creating another technician.
create function public.import_technician_businesses(p_businesses jsonb)
returns integer
language sql
security invoker
set search_path = ''
as $$
  with saved as (
    insert into public.technicians as existing
      (tech_name, business_name, phone_number, area, service, business_link)
    select
      '', business_name, phone_number, location, services, business_link
    from jsonb_to_recordset(p_businesses) as entry(
      business_name text, phone_number text, location text, services text, business_link text
    )
    on conflict (business_link) do update
    set phone_number = coalesce(nullif(existing.phone_number, ''), excluded.phone_number),
        area = coalesce(nullif(existing.area, ''), excluded.area),
        service = coalesce(nullif(existing.service, ''), excluded.service)
    where (existing.phone_number = '' and excluded.phone_number <> '')
       or (existing.area = '' and excluded.area <> '')
       or (existing.service = '' and excluded.service <> '')
    returning 1
  )
  select count(*)::integer from saved;
$$;

revoke execute on function public.import_technician_businesses(jsonb) from public, anon, authenticated;
grant execute on function public.import_technician_businesses(jsonb) to service_role;

create index technicians_extension_created_idx on public.technicians (created_at desc, id desc)
  where business_link is not null;
