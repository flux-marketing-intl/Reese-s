import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { corsHeaders, jsonResponse, runAiClassificationEngine } from '../_shared/ai-classifier.ts';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);
  const url = Deno.env.get('SUPABASE_URL') ?? '', key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', openAiKey = Deno.env.get('OPENAI_API_KEY') ?? '';
  if (!url || !key) return jsonResponse({ error: 'Missing Supabase credentials' }, 500);
  const cronSecret = (req.headers.get('x-cron-secret') ?? '').trim();
  if (!cronSecret) return jsonResponse({ error: 'Missing x-cron-secret header' }, 401);
  const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: validSecret, error: secretErr } = await db.rpc('verify_ai_cron_secret', { p_secret: cronSecret });
  if (secretErr || validSecret !== true) return jsonResponse({ error: 'Invalid cron secret' }, 401);
  let body: { force?: boolean } = {};
  try { body = await req.json(); } catch { body = {}; }
  const force = body?.force === true;
  const { data: sr, error: se } = await db.from('settings').select('ai_auto_enabled, ai_auto_interval_minutes, ai_auto_batch_size, ai_auto_daily_cap, ai_auto_consecutive_failures').eq('id', 1).single();
  if (se || !sr) return jsonResponse({ error: 'Settings row missing' }, 500);
  if (!force && (!sr.ai_auto_enabled || (sr.ai_auto_consecutive_failures ?? 0) >= 5)) return jsonResponse({ ok: true, skipped_reason: !sr.ai_auto_enabled ? 'disabled' : 'circuit_breaker' });
  const { count: activeClaims } = await db.from('raw_post_ai_claims').select('*', { count: 'exact', head: true }).gt('expires_at', new Date().toISOString());
  if ((activeClaims ?? 0) > 0) return jsonResponse({ ok: true, skipped_reason: 'overlap_active_claims' });

  const utcDayStart = new Date(); utcDayStart.setUTCHours(0, 0, 0, 0);
  const { data: todayLogs } = await db.from('activity_log').select('details').eq('action', 'ai_classification_auto_run').gte('created_at', utcDayStart.toISOString());
  const checkedToday = (todayLogs ?? []).reduce((sum: number, row: any) => sum + Number(row?.details?.analyzed ?? 0), 0);
  const dailyCap = Number(sr.ai_auto_daily_cap ?? 0);
  if (dailyCap > 0 && checkedToday >= dailyCap) return jsonResponse({ ok: true, skipped_reason: 'daily_cap_reached', checkedToday, dailyCap });

  const batchSize = Math.max(10, Math.min(Number(sr.ai_auto_batch_size ?? 50), 50));
  const limit = dailyCap > 0 ? Math.min(batchSize, dailyCap - checkedToday) : batchSize;
  const result = await runAiClassificationEngine(db, openAiKey, { mode: 'next_pending', limit, section: 'All Posts', filters: {}, claimedBy: null, claimSource: 'auto' });
  if (result.noPending && result.failedBatches === 0) return jsonResponse({ ok: true, skipped_reason: 'no_pending_posts' });

  const nowIso = new Date().toISOString();
  if (result.analyzed > 0) {
    await db.from('activity_log').insert({ actor_id: null, actor_name: 'System (auto AI)', action: 'ai_classification_auto_run', entity_type: 'raw_posts', entity_id: 'auto', details: { analyzed: result.analyzed, yes: result.yes, no: result.no, skipped: result.skipped, failedBatches: result.failedBatches, model: result.model } });
  }
  if (result.failedBatches > 0) {
    const nextFailures = Number(sr.ai_auto_consecutive_failures ?? 0) + 1, shouldDisable = nextFailures >= 5, errMsg = result.error || 'Auto classification batch failed';
    await db.from('settings').update({ ai_auto_last_run_at: nowIso, ai_auto_last_result: { analyzed: result.analyzed, yes: result.yes, no: result.no, skipped: result.skipped, failedBatches: result.failedBatches, error: errMsg }, ai_auto_consecutive_failures: nextFailures, ai_auto_enabled: shouldDisable ? false : sr.ai_auto_enabled, ai_auto_disabled_reason: shouldDisable ? 'Auto mode disabled after 5 consecutive failures: ' + errMsg : null }).eq('id', 1);
    if (shouldDisable) await db.from('activity_log').insert({ actor_id: null, actor_name: 'System (auto AI)', action: 'ai_classification_auto_disabled', entity_type: 'settings', entity_id: '1', details: { consecutive_failures: nextFailures, error: errMsg } });
    return jsonResponse({ ok: false, ...result, consecutiveFailures: nextFailures, autoDisabled: shouldDisable }, 500);
  }
  await db.from('settings').update({ ai_auto_last_run_at: nowIso, ai_auto_last_result: { analyzed: result.analyzed, yes: result.yes, no: result.no, skipped: result.skipped, failedBatches: 0, model: result.model }, ai_auto_consecutive_failures: 0, ai_auto_disabled_reason: null }).eq('id', 1);
  return jsonResponse({ ok: true, ...result });
});