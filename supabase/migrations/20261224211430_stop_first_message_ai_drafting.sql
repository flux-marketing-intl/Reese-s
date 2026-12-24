drop trigger if exists initial_leads_enqueue_first_message on public.initial_leads;

do $$
declare
  v_job_id bigint;
begin
  for v_job_id in
    select jobid from cron.job where jobname = 'reeses-lead-first-messages'
  loop
    perform cron.unschedule(v_job_id);
  end loop;
end;
$$;

delete from private.first_message_jobs;

create or replace function private.dispatch_first_message_jobs()
returns void
language plpgsql
set search_path = ''
as $$
begin
  -- Automatic AI first-message drafting is disabled.
  delete from private.first_message_jobs;
end;
$$;
