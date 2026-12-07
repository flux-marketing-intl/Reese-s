import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

interface RawPostRow {
  id: number;
  post_text: string;
  status: string;
  section: string;
  duplicate_detected: boolean;
}

interface ClassificationItem {
  id: string;
  lead: 'yes' | 'no';
}

function validateBatchResponse(rawContent: string, expectedIds: Set<string>): ClassificationItem[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawContent);
  } catch {
    throw new Error('OpenAI response was not valid JSON');
  }

  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as Record<string, unknown>).results)) {
    throw new Error('OpenAI response missing results array');
  }

  const results = (parsed as { results: unknown[] }).results;
  if (results.length !== expectedIds.size) {
    throw new Error('Expected ' + expectedIds.size + ' results, got ' + results.length);
  }

  const seenIds = new Set<string>();
  const validated: ClassificationItem[] = [];

  for (const entry of results) {
    if (!entry || typeof entry !== 'object') {
      throw new Error('Invalid classification entry');
    }
    const id = (entry as Record<string, unknown>).id;
    const lead = (entry as Record<string, unknown>).lead;

    if (typeof id !== 'string' || !expectedIds.has(id)) {
      throw new Error('Unknown or non-string id in AI output: ' + String(id));
    }
    if (seenIds.has(id)) {
      throw new Error('Duplicate id in AI output: ' + id);
    }
    if (lead !== 'yes' && lead !== 'no') {
      throw new Error('Invalid lead value for id ' + id + ': ' + String(lead));
    }

    seenIds.add(id);
    validated.push({ id, lead });
  }

  if (seenIds.size !== expectedIds.size) {
    throw new Error('Classification output did not cover all batch IDs');
  }

  return validated;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const openAiKey = Deno.env.get('OPENAI_API_KEY') ?? '';

  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: 'Server environment is missing Supabase credentials' }, 500);
  }
  if (!openAiKey) {
    return json({ error: 'OPENAI_API_KEY secret is not configured in Supabase Edge Functions' }, 503);
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    return json({ error: 'Missing authorization token' }, 401);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const {
    data: { user: caller },
    error: authError,
  } = await adminClient.auth.getUser(token);

  if (authError || !caller) {
    return json({ error: 'Invalid or expired session' }, 401);
  }

  const [{ data: callerProfile }, { data: callerRole }] = await Promise.all([
    adminClient.from('profiles').select('id, full_name, email, is_active').eq('id', caller.id).single(),
    adminClient.from('user_roles').select('role').eq('user_id', caller.id).single(),
  ]);

  if (!callerProfile?.is_active || !callerRole || !['admin', 'lead_updater'].includes(callerRole.role)) {
    return json({ error: 'Authorized team member required' }, 403);
  }

  const actorName = callerProfile.full_name || callerProfile.email || 'Team Member';

  let body: { postIds?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  const rawIds = Array.isArray(body.postIds)
    ? Array.from(new Set(body.postIds.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0)))
    : [];

  if (rawIds.length === 0) {
    return json({ error: 'Select at least one post to classify' }, 400);
  }
  if (rawIds.length > 50) {
    return json({ error: 'Maximum 50 posts per classification run' }, 400);
  }

  const [{ data: settingsRow, error: settingsErr }, { data: posts, error: postsErr }] = await Promise.all([
    adminClient
      .from('settings')
      .select('ai_system_prompt, included_services, ai_model')
      .eq('id', 1)
      .single(),
    adminClient
      .from('raw_posts')
      .select('id, post_text, status, section, duplicate_detected')
      .in('id', rawIds),
  ]);

  if (settingsErr || !settingsRow) {
    return json({ error: 'AI settings not found' }, 500);
  }
  if (postsErr) {
    return json({ error: postsErr.message }, 500);
  }

  const allPosts = (posts ?? []) as RawPostRow[];
  const eligible: RawPostRow[] = [];
  let skipped = 0;

  for (const post of allPosts) {
    const textLen = (post.post_text ?? '').trim().length;
    if (post.duplicate_detected || post.section === 'Duplicate' || textLen < 20 || post.status !== 'New') {
      skipped++;
      continue;
    }
    eligible.push(post);
  }

  if (eligible.length === 0) {
    return json({
      analyzed: 0,
      yes: 0,
      no: 0,
      skipped,
      alreadyClaimed: 0,
      failedBatches: 0,
      message: 'No eligible posts (duplicates, posts under 20 chars, and already decided posts are skipped).',
    });
  }

  await adminClient
    .from('raw_post_ai_claims')
    .delete()
    .lt('expires_at', new Date().toISOString());

  const expiresAt = new Date(Date.now() + 3 * 60 * 1000).toISOString();
  const claimRows = eligible.map((p) => ({
    post_id: p.id,
    claimed_by: caller.id,
    claimed_at: new Date().toISOString(),
    expires_at: expiresAt,
  }));

  const { data: claimedData, error: claimErr } = await adminClient
    .from('raw_post_ai_claims')
    .upsert(claimRows, { onConflict: 'post_id', ignoreDuplicates: true })
    .select('post_id');

  if (claimErr) {
    return json({ error: claimErr.message }, 500);
  }

  const claimedSet = new Set((claimedData ?? []).map((c) => Number(c.post_id)));
  const claimedPosts = eligible.filter((p) => claimedSet.has(p.id));
  const alreadyClaimed = eligible.length - claimedPosts.length;

  if (claimedPosts.length === 0) {
    return json({
      analyzed: 0,
      yes: 0,
      no: 0,
      skipped,
      alreadyClaimed,
      failedBatches: 0,
      message: 'All selected eligible posts are currently being classified by another user.',
    });
  }

  const servicesList = (settingsRow.included_services ?? []).map((s: string) => '- ' + s).join('\n');
  const systemPrompt = settingsRow.ai_system_prompt + '\n\nIncluded residential home services:\n' + servicesList;
  const model = settingsRow.ai_model || 'gpt-4o-mini';

  let analyzed = 0;
  let yesCount = 0;
  let noCount = 0;
  let failedBatches = 0;
  let lastError = '';

  const BATCH_SIZE = 10;

  try {
    for (let i = 0; i < claimedPosts.length; i += BATCH_SIZE) {
      const batch = claimedPosts.slice(i, i + BATCH_SIZE);
      const expectedIds = new Set(batch.map((p) => String(p.id)));
      const userPayload = {
        leads: batch.map((p) => ({
          id: String(p.id),
          postText: p.post_text.slice(0, 1500),
        })),
      };

      try {
        const res = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + openAiKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            temperature: 0,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: JSON.stringify(userPayload) },
            ],
            response_format: {
              type: 'json_schema',
              json_schema: {
                name: 'raw_post_classification',
                strict: true,
                schema: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['results'],
                  properties: {
                    results: {
                      type: 'array',
                      items: {
                        type: 'object',
                        additionalProperties: false,
                        required: ['id', 'lead'],
                        properties: {
                          id: { type: 'string' },
                          lead: { type: 'string', enum: ['yes', 'no'] },
                        },
                      },
                    },
                  },
                },
              },
            },
          }),
        });

        if (!res.ok) {
          const errText = await res.text();
          throw new Error('OpenAI API error (' + res.status + '): ' + errText.slice(0, 200));
        }

        const data = await res.json();
        const content = data?.choices?.[0]?.message?.content;
        if (typeof content !== 'string') {
          throw new Error('OpenAI response missing message content');
        }

        const validated = validateBatchResponse(content, expectedIds);
        const yesIds = validated.filter((r) => r.lead === 'yes').map((r) => Number(r.id));
        const noIds = validated.filter((r) => r.lead === 'no').map((r) => Number(r.id));
        const nowIso = new Date().toISOString();

        if (yesIds.length > 0) {
          const { error: yesErr } = await adminClient
            .from('raw_posts')
            .update({ status: 'Qualified', ai_classified_at: nowIso })
            .in('id', yesIds);
          if (yesErr) throw new Error(yesErr.message);
        }

        if (noIds.length > 0) {
          const { error: noErr } = await adminClient
            .from('raw_posts')
            .update({ status: 'Not a lead', ai_classified_at: nowIso })
            .in('id', noIds);
          if (noErr) throw new Error(noErr.message);
        }

        await adminClient
          .from('raw_post_ai_claims')
          .delete()
          .in('post_id', batch.map((p) => p.id))
          .eq('claimed_by', caller.id);

        analyzed += validated.length;
        yesCount += yesIds.length;
        noCount += noIds.length;
      } catch (batchErr) {
        failedBatches++;
        lastError = batchErr instanceof Error ? batchErr.message : 'Batch failed';
      }
    }
  } finally {
    await adminClient
      .from('raw_post_ai_claims')
      .delete()
      .in('post_id', claimedPosts.map((p) => p.id))
      .eq('claimed_by', caller.id);
  }

  await adminClient.from('activity_log').insert({
    actor_id: caller.id,
    actor_name: actorName,
    action: 'ai_classification_run',
    entity_type: 'raw_posts',
    entity_id: rawIds.slice(0, 10).join(','),
    details: {
      requested: rawIds.length,
      analyzed,
      yes: yesCount,
      no: noCount,
      skipped,
      already_claimed: alreadyClaimed,
      failed_batches: failedBatches,
      model,
    },
  });

  return json({
    analyzed,
    yes: yesCount,
    no: noCount,
    skipped,
    alreadyClaimed,
    failedBatches,
    error: failedBatches > 0 ? lastError : undefined,
  });
});
