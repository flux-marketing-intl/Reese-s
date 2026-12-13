import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { jsonResponse, runAiClassificationEngine } from '../_shared/ai-classifier.ts';
import {
  enforceRateLimit,
  getClientIpKey,
  handlePreflightOrForbiddenOrigin,
} from '../_shared/security.ts';

Deno.serve(async (req: Request) => {
  const { corsHeaders, earlyResponse } = handlePreflightOrForbiddenOrigin(req, {
    allowHeaders: 'content-type, x-cron-secret',
    serverOnly: true,
  });
  if (earlyResponse) return earlyResponse;

  const json = (d: unknown, s = 200) => jsonResponse(d, s, corsHeaders);

  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const ipLimited = await enforceRateLimit(
    null,
    { bucket: `ai-auto:ip:${getClientIpKey(req)}`, maxRequests: 20, windowSeconds: 60 },
    corsHeaders,
  );
  if (ipLimited) return ipLimited;

  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const openAiKey = Deno.env.get('OPENAI_API_KEY') ?? '';
  if (!url || !key) return json({ error: 'Missing Supabase credentials' }, 500);

  const cronSecret = (req.headers.get('x-cron-secret') ?? '').trim();
  if (!cronSecret) return json({ error: 'Missing x-cron-secret header' }, 401);

  const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: validSecret, error: secretErr } = await db.rpc('verify_ai_cron_secret', { p_secret: cronSecret });
  if (secretErr || validSecret !== true) return json({ error: 'Invalid cron secret' }, 401);

  const rateLimited = await enforceRateLimit(
    db,
    { bucket: 'ai-auto:global', maxRequests: 5, windowSeconds: 60 },
    corsHeaders,
  );
  if (rateLimited) return rateLimited;

  let body: { force?: boolean; run_id?: string; source?: string } = {};
  try { body = await req.json(); } catch { body = {}; }
  const force = body?.force === true;
  const runSource = body?.source === 'manual_run_now' || force ? 'manual_run_now' : 'cron';

  let runId: string | null =
    typeof body?.run_id === 'string' && /^[0-9a-f-]{36}$/i.test(body.run_id.trim()) ? body.run_id.trim() : null;
  let shouldFinalize = false;
  let outcome: 'completed' | 'failed' = 'completed';
  let analyzed = 0;
  let yes = 0;
  let no = 0;
  let failedBatches = 0;
  let model: string | null = null;
  let errorMsg: string | null = null;
  let status = 200;
  let payload: Record<string, unknown> = { ok: true };

  try {
    const { data: sr, error: se } = await db
      .from('settings')
      .select('ai_auto_enabled, ai_auto_interval_minutes, ai_auto_batch_size, ai_auto_consecutive_failures')
      .eq('id', 1)
      .single();
    if (se || !sr) throw new Error('Settings row missing');

    if (!force && (!sr.ai_auto_enabled || (sr.ai_auto_consecutive_failures ?? 0) >= 5)) {
      const reason = !sr.ai_auto_enabled ? 'disabled' : 'circuit_breaker';
      if (runId) {
        await db
          .from('ai_auto_runs')
          .update({ outcome: 'completed', finished_at: new Date().toISOString(), error: 'Skipped: ' + reason })
          .eq('id', runId)
          .eq('outcome', 'started');
      }
      return json({ ok: true, skipped_reason: reason });
    }

    const { count: activeClaims } = await db
      .from('raw_post_ai_claims')
      .select('*', { count: 'exact', head: true })
      .gt('expires_at', new Date().toISOString());
    if ((activeClaims ?? 0) > 0) {
      if (runId) {
        await db
          .from('ai_auto_runs')
          .update({ outcome: 'completed', finished_at: new Date().toISOString(), error: 'Skipped: overlap_active_claims' })
          .eq('id', runId)
          .eq('outcome', 'started');
      }
      return json({ ok: true, skipped_reason: 'overlap_active_claims' });
    }

    // Create a started ledger row if caller omitted run_id (e.g. manual force invocation)
    if (!runId) {
      let runningQuery = db
        .from('ai_auto_runs')
        .select('*', { count: 'exact', head: true })
        .eq('outcome', 'started')
        .gte('started_at', new Date(Date.now() - 240_000).toISOString());
      const { count: activeRuns } = await runningQuery;
      if ((activeRuns ?? 0) > 0) {
        return json({ ok: true, skipped_reason: 'overlap_active_run' });
      }
      const threeDaysAgoIso = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
      const { count: pendingCount } = await db
        .from('raw_posts')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'New')
        .eq('duplicate_detected', false)
        .eq('section', 'All Posts')
        .gte('captured_at', threeDaysAgoIso);
      if ((pendingCount ?? 0) === 0) {
        return json({ ok: true, skipped_reason: 'no_pending_posts' });
      }
      const { data: newRun, error: runInsErr } = await db
        .from('ai_auto_runs')
        .insert({ outcome: 'started', source: runSource })
        .select('id')
        .single();
      if (runInsErr || !newRun?.id) throw new Error(runInsErr?.message || 'Failed to record auto run start');
      runId = newRun.id;
    }

    shouldFinalize = true;
    const limit = Math.max(10, Math.min(Number(sr.ai_auto_batch_size ?? 50), 50));
    const result = await runAiClassificationEngine(db, openAiKey, {
      mode: 'next_pending',
      limit,
      section: 'All Posts',
      filters: {},
      claimedBy: null,
      claimSource: 'auto',
      maxAgeDays: 3,
    });

    analyzed = result.analyzed;
    yes = result.yes;
    no = result.no;
    failedBatches = result.failedBatches;
    model = result.model;

    if (result.noPending && result.failedBatches === 0) {
      outcome = 'completed';
      payload = { ok: true, run_id: runId, skipped_reason: 'no_pending_posts' };
    } else if (result.failedBatches > 0) {
      outcome = 'failed';
      errorMsg = result.error || 'Auto classification batch failed';
      status = 500;
      payload = { ok: false, run_id: runId, ...result };
    } else {
      outcome = 'completed';
      payload = { ok: true, run_id: runId, ...result };
    }
  } catch (err) {
    shouldFinalize = true;
    outcome = 'failed';
    failedBatches = Math.max(1, failedBatches);
    errorMsg = err instanceof Error ? err.message : 'Unexpected auto classification failure';
    status = 500;
    if (!runId) {
      const { data: fallbackRun } = await db
        .from('ai_auto_runs')
        .insert({ outcome: 'started', source: runSource })
        .select('id')
        .single();
      runId = fallbackRun?.id ?? null;
    }
    payload = { ok: false, run_id: runId, analyzed, yes, no, failedBatches, error: errorMsg };
  } finally {
    if (shouldFinalize && runId) {
      const { data: fin } = await db.rpc('finalize_ai_auto_run', {
        p_run_id: runId,
        p_outcome: outcome,
        p_analyzed: analyzed,
        p_yes: yes,
        p_no: no,
        p_failed_batches: failedBatches,
        p_model: model,
        p_error: errorMsg,
      });
      if (fin && typeof fin === 'object') {
        payload = { ...payload, finalize: fin };
      }
    }
  }

  return json(payload, status);
});
