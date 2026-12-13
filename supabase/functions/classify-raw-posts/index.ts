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
    allowHeaders: 'authorization, x-client-info, apikey, content-type',
  });
  if (earlyResponse) return earlyResponse;

  const json = (d: unknown, s = 200) => jsonResponse(d, s, corsHeaders);

  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const ipLimited = await enforceRateLimit(
    null,
    { bucket: `ai:ip:${getClientIpKey(req)}`, maxRequests: 40, windowSeconds: 60 },
    corsHeaders,
  );
  if (ipLimited) return ipLimited;

  const url = Deno.env.get('SUPABASE_URL') ?? '', key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', openAiKey = Deno.env.get('OPENAI_API_KEY') ?? '';
  if (!url || !key) return json({ error: 'Missing Supabase credentials' }, 500);
  const tok = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!tok) return json({ error: 'Missing authorization token' }, 401);
  const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: { user: caller }, error: authErr } = await db.auth.getUser(tok);
  if (authErr || !caller) return json({ error: 'Invalid or expired session' }, 401);
  const [{ data: cp }, { data: cr }] = await Promise.all([
    db.from('profiles').select('id, full_name, email, is_active').eq('id', caller.id).single(),
    db.from('user_roles').select('role').eq('user_id', caller.id).single(),
  ]);
  if (!cp?.is_active || !cr || !['admin', 'lead_updater'].includes(cr.role)) return json({ error: 'Authorized team member required' }, 403);

  const userLimited = await enforceRateLimit(
    db,
    { bucket: `ai:user:${caller.id}`, maxRequests: 20, windowSeconds: 60 },
    corsHeaders,
  );
  if (userLimited) return userLimited;

  if (!openAiKey) return json({ error: 'OPENAI_API_KEY secret is not configured in Supabase Edge Functions' }, 503);
  const actorName = cp.full_name || cp.email || 'Team Member';
  let body: { mode?: string; postIds?: unknown; limit?: number; section?: string; filters?: Record<string, unknown> };
  try { body = await req.json(); } catch { return json({ error: 'Invalid JSON body' }, 400); }

  if (body.mode !== 'next_pending') {
    const rawIds = Array.isArray(body.postIds) ? Array.from(new Set(body.postIds.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))) : [];
    if (!rawIds.length) return json({ error: 'Select at least one post to classify' }, 400);
    if (rawIds.length > 50) return json({ error: 'Maximum 50 posts per classification run' }, 400);
    const result = await runAiClassificationEngine(db, openAiKey, { mode: 'post_ids', postIds: rawIds, claimedBy: caller.id, claimSource: 'user' });
    await db.from('activity_log').insert({ actor_id: caller.id, actor_name: actorName, action: 'ai_classification_run', entity_type: 'raw_posts', entity_id: rawIds.slice(0, 10).join(','), details: { mode: 'post_ids', requested: rawIds.length, analyzed: result.analyzed, yes: result.yes, no: result.no, skipped: result.skipped, already_claimed: result.alreadyClaimed, failed_batches: result.failedBatches, model: result.model } });
    return json({ ...result, message: result.noPending ? 'No eligible posts.' : undefined });
  }

  const limit = Math.max(1, Math.min(Number(body.limit ?? 50), 50));
  const result = await runAiClassificationEngine(db, openAiKey, { mode: 'next_pending', limit, section: body.section ?? 'All Posts', filters: body.filters ?? {}, claimedBy: caller.id, claimSource: 'user' });
  if (!result.noPending || result.failedBatches > 0) {
    await db.from('activity_log').insert({ actor_id: caller.id, actor_name: actorName, action: 'ai_classification_run', entity_type: 'raw_posts', entity_id: 'next_pending', details: { mode: 'next_pending', limit, section: body.section ?? 'All Posts', analyzed: result.analyzed, yes: result.yes, no: result.no, skipped: result.skipped, failed_batches: result.failedBatches, model: result.model } });
  }
  return json({ ...result, message: result.noPending ? 'Nothing pending to check.' : undefined });
});
