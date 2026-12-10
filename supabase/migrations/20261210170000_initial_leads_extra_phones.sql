-- Add extra_phones array column to initial_leads and include it in duplicate phone lookup
alter table public.initial_leads
  add column if not exists extra_phones text[] not null default '{}';

create or replace function public.find_duplicate_lead_by_phone(p_phone text)
returns table (
  id bigint,
  cust_name text,
  phone_number text,
  lead_status text
)
language sql
stable
set search_path = ''
as $$
  with norm as (
    select right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10) as digits
  )
  select il.id, il.cust_name, il.phone_number, il.lead_status
  from public.initial_leads il, norm
  where (select private.is_team_member())
    and length(norm.digits) >= 7
    and (
      right(regexp_replace(il.phone_number, '\D', '', 'g'), 10) = norm.digits
      or right(regexp_replace(il.phone_number, '\D', '', 'g'), 7) = right(norm.digits, 7)
      or exists (
        select 1
        from unnest(il.extra_phones) as ep
        where right(regexp_replace(ep, '\D', '', 'g'), 10) = norm.digits
           or right(regexp_replace(ep, '\D', '', 'g'), 7) = right(norm.digits, 7)
      )
    )
  order by il.created_at desc
  limit 1;
$$;
