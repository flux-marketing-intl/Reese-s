-- Share the active review rule between the lead list, drawer and status counts.
create function public.current_initial_lead_review(public.initial_leads)
returns setof public.lead_chat_assessments
rows 1
language sql
stable
as $$
  select a.*
  from public.lead_chat_assessments a
  where a.lead_id = ($1).id
    and a.review_required
    and a.status_history_id = (
      select h.id from public.lead_status_history h
      where h.lead_id = a.lead_id
      order by h.changed_at desc, h.id desc
      limit 1
    );
$$;

revoke execute on function public.current_initial_lead_review(public.initial_leads) from public, anon;
grant execute on function public.current_initial_lead_review(public.initial_leads) to authenticated;

create or replace function public.get_initial_lead_status_counts(p_start timestamptz, p_end timestamptz)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case when (select private.is_team_member()) then jsonb_build_object(
    'All', count(*),
    'Needs Review', count(*) filter (where exists (select 1 from public.current_initial_lead_review(l))),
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
  from public.initial_leads l
  where (p_start is null or l.created_at >= p_start)
    and (p_end is null or l.created_at < p_end);
$$;

notify pgrst, 'reload schema';
