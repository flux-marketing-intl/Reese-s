export interface RawPostRow { id: number; post_text: string; status: string; section: string; duplicate_detected: boolean; }
export interface EngineResult {
  analyzed: number; yes: number; no: number; skipped: number;
  alreadyClaimed: number; failedBatches: number; model: string; noPending?: boolean; error?: string;
}
export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
export const jsonResponse = (d: unknown, s = 200) =>
  new Response(JSON.stringify(d), { status: s, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

export function validateBatchResponse(raw: string, expectedIds: Set<string>): Array<{ id: string; lead: 'yes' | 'no' }> {
  let p: any;
  try { p = JSON.parse(raw); } catch { throw new Error('OpenAI response was not valid JSON'); }
  if (!p || typeof p !== 'object' || !Array.isArray(p.results)) throw new Error('OpenAI response missing results array');
  if (p.results.length !== expectedIds.size) throw new Error('Expected ' + expectedIds.size + ' results, got ' + p.results.length);
  const seen = new Set<string>(), out: Array<{ id: string; lead: 'yes' | 'no' }> = [];
  for (const e of p.results) {
    if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !expectedIds.has(e.id)) throw new Error('Unknown id in AI output');
    if (seen.has(e.id)) throw new Error('Duplicate id in AI output: ' + e.id);
    if (e.lead !== 'yes' && e.lead !== 'no') throw new Error('Invalid lead value for id ' + e.id);
    seen.add(e.id); out.push({ id: e.id, lead: e.lead });
  }
  return out;
}

async function callOpenAiBatch(openAiKey: string, model: string, systemPrompt: string, batch: RawPostRow[]) {
  const expectedIds = new Set(batch.map((p) => String(p.id)));
  const schema = {
    type: 'object', additionalProperties: false, required: ['results'],
    properties: { results: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'lead'], properties: { id: { type: 'string' }, lead: { type: 'string', enum: ['yes', 'no'] } } } } },
  };
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + openAiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model, temperature: 0,
      messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: JSON.stringify({ leads: batch.map((p) => ({ id: String(p.id), postText: p.post_text.slice(0, 1500) })) }) }],
      response_format: { type: 'json_schema', json_schema: { name: 'raw_post_classification', strict: true, schema } },
    }),
  });
  if (!res.ok) throw new Error('OpenAI API error (' + res.status + '): ' + (await res.text()).slice(0, 200));
  const data = await res.json(), content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new Error('OpenAI response missing message content');
  return validateBatchResponse(content, expectedIds);
}

async function releaseClaims(db: any, postIds: number[], claimedBy: string | null, claimSource: 'user' | 'auto') {
  if (!postIds.length) return;
  let q = db.from('raw_post_ai_claims').delete().in('post_id', postIds).eq('claim_source', claimSource);
  q = claimedBy ? q.eq('claimed_by', claimedBy) : q.is('claimed_by', null);
  await q;
}

export async function runAiClassificationEngine(
  db: any, openAiKey: string,
  opts: { mode: 'post_ids' | 'next_pending'; postIds?: number[]; limit?: number; section?: string; filters?: Record<string, unknown>; claimedBy: string | null; claimSource: 'user' | 'auto' },
): Promise<EngineResult> {
  const { data: sr, error: se } = await db.from('settings').select('ai_system_prompt, included_services, ai_model').eq('id', 1).single();
  if (se || !sr) throw new Error('AI settings not found');
  const model = sr.ai_model || 'gpt-4o-mini';
  const sysPrompt = sr.ai_system_prompt + '\n\nIncluded residential home services:\n' + (sr.included_services ?? []).map((s: string) => '- ' + s).join('\n');
  let claimedPosts: RawPostRow[] = [], skipped = 0, alreadyClaimed = 0;

  if (opts.mode === 'next_pending') {
    const { data, error } = await db.rpc('claim_next_pending_raw_posts', {
      p_claimed_by: opts.claimedBy, p_claim_source: opts.claimSource,
      p_limit: Math.max(1, Math.min(opts.limit ?? 50, 50)), p_section: opts.section ?? 'All Posts', p_filters: opts.filters ?? {},
    });
    if (error) throw new Error(error.message);
    claimedPosts = (data ?? []) as RawPostRow[];
    if (!claimedPosts.length) return { analyzed: 0, yes: 0, no: 0, skipped: 0, alreadyClaimed: 0, failedBatches: 0, model, noPending: true };
  } else {
    const { data: posts, error: pe } = await db.from('raw_posts').select('id, post_text, status, section, duplicate_detected').in('id', opts.postIds ?? []);
    if (pe) throw new Error(pe.message);
    const eligible: RawPostRow[] = [];
    for (const p of (posts ?? []) as RawPostRow[]) {
      if (p.duplicate_detected || p.section === 'Duplicate' || (p.post_text ?? '').trim().length < 20 || p.status !== 'New') { skipped++; continue; }
      eligible.push(p);
    }
    if (!eligible.length) return { analyzed: 0, yes: 0, no: 0, skipped, alreadyClaimed: 0, failedBatches: 0, model, noPending: true };
    await db.from('raw_post_ai_claims').delete().lt('expires_at', new Date().toISOString());
    const exp = new Date(Date.now() + 180000).toISOString();
    const { data: claimed, error: ce } = await db.from('raw_post_ai_claims').upsert(
      eligible.map((p) => ({ post_id: p.id, claimed_by: opts.claimedBy, claim_source: opts.claimSource, claimed_at: new Date().toISOString(), expires_at: exp })),
      { onConflict: 'post_id', ignoreDuplicates: true },
    ).select('post_id');
    if (ce) throw new Error(ce.message);
    const cSet = new Set((claimed ?? []).map((c: any) => Number(c.post_id)));
    claimedPosts = eligible.filter((p) => cSet.has(p.id));
    alreadyClaimed = eligible.length - claimedPosts.length;
    if (!claimedPosts.length) return { analyzed: 0, yes: 0, no: 0, skipped, alreadyClaimed, failedBatches: 0, model };
  }

  let analyzed = 0, yes = 0, no = 0, failedBatches = 0, lastError = '';
  const allIds = claimedPosts.map((p) => p.id);
  try {
    if (!openAiKey) throw new Error('OPENAI_API_KEY secret is not configured in Supabase Edge Functions');
    for (let i = 0; i < claimedPosts.length; i += 10) {
      const batch = claimedPosts.slice(i, i + 10);
      try {
        const res = await callOpenAiBatch(openAiKey, model, sysPrompt, batch);
        const yIds = res.filter((r) => r.lead === 'yes').map((r) => Number(r.id)), nIds = res.filter((r) => r.lead === 'no').map((r) => Number(r.id));
        const now = new Date().toISOString();
        if (yIds.length) { const { error: e } = await db.from('raw_posts').update({ status: 'Qualified', ai_classified_at: now }).in('id', yIds); if (e) throw new Error(e.message); }
        if (nIds.length) { const { error: e } = await db.from('raw_posts').update({ status: 'Not a lead', ai_classified_at: now }).in('id', nIds); if (e) throw new Error(e.message); }
        await releaseClaims(db, batch.map((p) => p.id), opts.claimedBy, opts.claimSource);
        analyzed += res.length; yes += yIds.length; no += nIds.length;
      } catch (e) { failedBatches++; lastError = e instanceof Error ? e.message : 'Batch failed'; }
    }
  } catch (e) { failedBatches = Math.max(1, failedBatches); lastError = e instanceof Error ? e.message : 'Classification failed'; }
  finally { await releaseClaims(db, allIds, opts.claimedBy, opts.claimSource); }
  return { analyzed, yes, no, skipped, alreadyClaimed, failedBatches, model, error: failedBatches > 0 ? lastError : undefined };
}