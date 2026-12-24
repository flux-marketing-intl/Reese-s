import { createClient } from 'jsr:@supabase/supabase-js@2.121.0';
import { checkInMemoryRateLimit, getClientIpKey } from '../_shared/security.ts';
import { draftFirstMessage, type DraftJob } from './composer.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405 });
  const secret = req.headers.get('x-cron-secret')?.trim();
  if (!secret || secret.length > 256) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  if (!checkInMemoryRateLimit(`draft-first-message:${getClientIpKey(req)}`, 20, 60).allowed) {
    return Response.json({ error: 'Rate limit exceeded' }, { status: 429 });
  }

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const apiKey = Deno.env.get('OPENAI_API_KEY');
  if (!url || !serviceKey) return Response.json({ error: 'Draft worker unavailable' }, { status: 503 });
  const db = createClient(url, serviceKey, { auth: { persistSession: false } });

  const { data: valid, error: authError } = await db.rpc('verify_ai_cron_secret', { p_secret: secret });
  if (authError || !valid) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  if (!apiKey) return Response.json({ error: 'Draft provider unavailable' }, { status: 503 });

  const { data, error } = await db.rpc('claim_first_message_jobs_v2');
  if (error) return Response.json({ error: 'Could not claim draft jobs' }, { status: 500 });
  const jobs = (data ?? []) as DraftJob[];
  if (!jobs.length) return Response.json({ ok: true, attempted: 0, saved: 0 });

  const { data: leadImages, error: imagesError } = await db
    .from('initial_leads')
    .select('id, raw_posts(post_images)')
    .in('id', jobs.map(({ lead_id }) => lead_id));
  if (imagesError) console.warn('[first-message-draft] photo counts unavailable', { code: imagesError.code });
  const photoCounts = new Map((leadImages ?? []).map((row) => {
    const rawPost = row.raw_posts as { post_images?: unknown[] } | { post_images?: unknown[] }[] | null;
    const post = Array.isArray(rawPost) ? rawPost[0] : rawPost;
    return [Number(row.id), post?.post_images?.length ?? 0];
  }));
  const outcomes = await Promise.all(jobs.map(async (job) => {
    let message: string | null = null;
    try {
      message = await draftFirstMessage(apiKey, { ...job, supplied_photo_count: photoCounts.get(job.lead_id) });
    } catch (draftError) {
      console.warn('[first-message-draft] generation failed', { leadId: job.lead_id, type: (draftError as Error).name });
    }
    const { data: saved, error: saveError } = await db.rpc('finish_first_message_job', {
      p_lead_id: job.lead_id,
      p_token: job.claim_token,
      p_context_version: job.context_version,
      p_message: message,
    });
    if (saveError) console.error('[first-message-draft] save failed', { leadId: job.lead_id, code: saveError.code });
    return saved === true;
  }));

  return Response.json({ ok: true, attempted: jobs.length, saved: outcomes.filter(Boolean).length });
});
