create function private.get_lead_first_message_progress(p_lead_id bigint)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_team_member()) then
    raise exception 'Team membership is required' using errcode = '42501';
  end if;

  return coalesce((
    select case
      when btrim(l.first_message) <> '' then 'ready'
      when j.lead_id is null then 'idle'
      when j.claim_token is not null and j.available_at > now() then 'drafting'
      when j.attempts >= 3 then 'failed'
      when j.attempts > 0 then 'retrying'
      else 'queued'
    end
    from public.initial_leads l
    left join private.first_message_jobs j on j.lead_id = l.id
    where l.id = p_lead_id
  ), 'idle');
end;
$$;

create function public.get_lead_first_message_progress(p_lead_id bigint)
returns text
language sql
stable
security invoker
set search_path = ''
as $$ select private.get_lead_first_message_progress(p_lead_id); $$;

revoke execute on function private.get_lead_first_message_progress(bigint) from public, anon;
revoke execute on function public.get_lead_first_message_progress(bigint) from public, anon;
grant execute on function private.get_lead_first_message_progress(bigint) to authenticated;
grant execute on function public.get_lead_first_message_progress(bigint) to authenticated;

create or replace function private.request_lead_first_message(p_lead_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.is_team_member()) then
    raise exception 'Team membership is required' using errcode = '42501';
  end if;

  insert into private.first_message_jobs as job (lead_id)
    select id from public.initial_leads where id = p_lead_id and btrim(first_message) = ''
    on conflict (lead_id) do update set attempts = 0, available_at = now(), claim_token = null
      where job.attempts >= 3 and (job.claim_token is null or job.available_at <= now());

  return exists (select 1 from private.first_message_jobs where lead_id = p_lead_id);
end;
$$;
