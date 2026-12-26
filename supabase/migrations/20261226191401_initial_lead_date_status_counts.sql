create function public.get_initial_lead_status_counts(p_start timestamptz, p_end timestamptz)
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
  from public.initial_leads
  where (p_start is null or created_at >= p_start)
    and (p_end is null or created_at < p_end);
$$;

revoke execute on function public.get_initial_lead_status_counts(timestamptz, timestamptz) from public, anon;
grant execute on function public.get_initial_lead_status_counts(timestamptz, timestamptz) to authenticated;

create or replace function public.get_initial_lead_status_counts()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select public.get_initial_lead_status_counts(null::timestamptz, null::timestamptz);
$$;
