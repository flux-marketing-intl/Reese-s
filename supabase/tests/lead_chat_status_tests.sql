begin;

do $$
<<lead_chat_status_tests>>
declare
  lead_id bigint;
  manual_lead bigint;
  shared_lead bigint;
  thread uuid;
  reply uuid;
  later_reply uuid;
  job jsonb;
  stale_job jsonb;
begin
  insert into public.initial_leads (cust_name, phone_number, service, created_at)
    values ('Lead status test', '2025550101', 'Handyman', now() - interval '2 days')
    returning id into lead_id;
  insert into public.chat_conversations (phone_e164) values ('+12025550101') returning id into thread;

  insert into public.chat_messages (conversation_id, direction, body, status, sent_at, bridge_message_id)
    values (thread, 'outgoing', 'Do you still need help?', 'outgoing_complete', now() - interval '7 hours', 'test-send');
  update private.lead_chat_jobs set available_at = now() where lead_chat_jobs.lead_id = lead_chat_status_tests.lead_id;
  select c into job from public.claim_lead_chat_checks() c where (c->>'lead_id')::bigint = lead_id;
  assert job->>'decision' = 'Sent', 'Unknown delivery must stay Sent';
  assert public.finish_lead_chat_check(lead_id, (job->>'claim_token')::uuid,
    (job->>'lead_version')::timestamptz, null, 'Sent', null);

  update public.chat_messages set status = 'outgoing_delivered' where conversation_id = thread;
  update private.lead_chat_jobs set available_at = now() where lead_chat_jobs.lead_id = lead_chat_status_tests.lead_id;
  select c into job from public.claim_lead_chat_checks() c where (c->>'lead_id')::bigint = lead_id;
  assert job->>'decision' = 'No response back', 'Confirmed delivery can start the no-response rule';
  assert public.finish_lead_chat_check(lead_id, (job->>'claim_token')::uuid,
    (job->>'lead_version')::timestamptz, null, job->>'decision', null);

  insert into public.chat_messages (conversation_id, direction, body, sent_at, bridge_message_id)
    values (thread, 'incoming', 'How soon can you come?', now() - interval '2 minutes', 'test-reply')
    returning id into reply;
  update private.lead_chat_jobs set available_at = now() where lead_chat_jobs.lead_id = lead_chat_status_tests.lead_id;
  select c into stale_job from public.claim_lead_chat_checks() c where (c->>'lead_id')::bigint = lead_id;
  update public.chat_messages set body = body, status = 'incoming_complete' where id = reply;
  assert exists (select 1 from private.lead_chat_jobs where claim_token = (stale_job->>'claim_token')::uuid),
    'Replaying an unchanged incoming message must preserve the claim';

  insert into public.chat_messages (conversation_id, direction, body, sent_at, bridge_message_id)
    values (thread, 'incoming', 'Never mind, I found someone.', now(), 'test-latest-reply') returning id into later_reply;
  assert not public.finish_lead_chat_check(lead_id, (stale_job->>'claim_token')::uuid,
    (stale_job->>'lead_version')::timestamptz, stale_job->>'customer_version', 'Interested', reply),
    'A newer reply must invalidate an in-flight verdict';
  update private.lead_chat_jobs set available_at = now() where lead_chat_jobs.lead_id = lead_chat_status_tests.lead_id;
  select c into job from public.claim_lead_chat_checks() c where (c->>'lead_id')::bigint = lead_id;
  assert public.finish_lead_chat_check(lead_id, (job->>'claim_token')::uuid,
    (job->>'lead_version')::timestamptz, job->>'customer_version', 'Not Interested', later_reply);
  assert (select lead_status from public.initial_leads where id = lead_id) = 'Not Interested';

  insert into public.chat_messages (conversation_id, direction, body, status, sent_at)
    values (thread, 'outgoing', 'Thanks for letting us know.', 'outgoing_complete', now());
  update private.lead_chat_jobs set available_at = now() where lead_chat_jobs.lead_id = lead_chat_status_tests.lead_id;
  assert not exists (select 1 from public.claim_lead_chat_checks()),
    'An outgoing message with no new customer words must not trigger a second model call';

  update public.initial_leads set lead_status = 'Need Follow Up' where id = lead_id returning id into manual_lead;
  update public.chat_messages set body = 'Actually, can you come on Friday?' where id = later_reply;
  update private.lead_chat_jobs set available_at = now() where lead_chat_jobs.lead_id = manual_lead;
  assert not exists (select 1 from public.claim_lead_chat_checks()), 'The worker must respect staff statuses';

  insert into public.initial_leads (cust_name, phone_number, service, created_at)
    values ('Shared phone test', '2025550101', 'Cleaning', now() - interval '1 day') returning id into shared_lead;
  assert private.lead_chat_match('+12025550101') is null, 'A shared number must not decide which job to update';
  update public.initial_leads set created_at = now() - interval '8 days' where id in (lead_id, shared_lead);
  assert private.lead_chat_match('+12025550101') is null, 'Leads older than seven days must fall out of automation';
end;
$$;

rollback;
