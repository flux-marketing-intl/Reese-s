import { createClient } from 'jsr:@supabase/supabase-js@2.121.0';
import { checkInMemoryRateLimit, getClientIpKey } from '../_shared/security.ts';
import { classifyLeadChat, type ChatMessage } from './classifier.ts';

type Job = {
  lead_id: number;
  claim_token: string;
  lead_version: string;
  customer_version?: string;
  decision?: string;
  service?: string;
  messages?: ChatMessage[];
};

Deno.serve(async (req) => {
  if (req.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405 });
  const secret = req.headers.get('x-cron-secret')?.trim();
  if (!secret || secret.length > 256) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  if (!checkInMemoryRateLimit(`lead-chat-status:${getClientIpKey(req)}`, 20, 60).allowed) {
    return Response.json({ error: 'Rate limit exceeded' }, { status: 429 });
  }

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const apiKey = Deno.env.get('OPENAI_API_KEY');
  if (!url || !serviceKey) return Response.json({ error: 'Status worker unavailable' }, { status: 503 });
  const db = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { data: valid, error: authError } = await db.rpc('verify_ai_cron_secret', { p_secret: secret });
  if (authError || !valid) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const { data, error } = await db.rpc('claim_lead_chat_checks');
  if (error) return Response.json({ error: 'Could not claim status checks' }, { status: 500 });

  const jobs = (data ?? []) as Job[];
  const outcomes = await Promise.all(jobs.map(async (job) => {
    let status = job.decision ?? null;
    let evidence: string | null = null;
    if (!status && job.messages && apiKey) {
      try {
        const result = await classifyLeadChat(apiKey, job.service ?? '', job.messages);
        status = result.status;
        evidence = result.evidence;
      } catch (err) {
        console.warn('[lead-chat-status] classification failed', { leadId: job.lead_id, type: (err as Error).name });
      }
    }
    const { data: saved, error: saveError } = await db.rpc('finish_lead_chat_check', {
      p_lead_id: job.lead_id,
      p_token: job.claim_token,
      p_version: job.lead_version,
      p_customer_version: job.customer_version ?? null,
      p_status: status,
      p_evidence: evidence,
    });
    if (saveError) console.error('[lead-chat-status] save failed', { leadId: job.lead_id, code: saveError.code });
    return { saved: saved === true, failed: Boolean(saveError), providerUnavailable: status === null };
  }));

  const saved = outcomes.filter((outcome) => outcome.saved).length;
  const failed = outcomes.filter((outcome) => outcome.failed).length;
  const providerUnavailable = outcomes.filter((outcome) => outcome.providerUnavailable).length;
  return Response.json({ ok: failed === 0, attempted: jobs.length, saved, failed, providerUnavailable }, {
    status: failed ? 500 : 200,
  });
});
