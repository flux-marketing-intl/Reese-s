import { extractUsPhonesFromText, isIncompletePersonName } from './phone-extract.ts';

export interface RawPostRow {
  id: number;
  name?: string | null;
  post_text: string;
  status: string;
  section: string;
  duplicate_detected: boolean;
}

export interface EngineResult {
  analyzed: number;
  yes: number;
  no: number;
  skipped: number;
  alreadyClaimed: number;
  failedBatches: number;
  model: string;
  noPending?: boolean;
  error?: string;
}

export const FIXED_MODEL = 'gpt-5.4-nano-2026-03-17';

export const FROZEN_LEAD_PROMPT = `You classify each item in the \`leads\` array independently as a residential home-service lead.

For every input ID, return a \`yes\` or \`no\` decision using the required response schema.

YES means the author currently needs, wants, or is seeking someone to perform an included service at a home or residential property.

YES includes:

- Hiring or looking for a provider
- Asking for a recommendation, referral, estimate, or quote
- Describing a current home problem that normally requires professional help for an included service
- Repair, diagnosis, installation, replacement, maintenance, improvement, moving, junk removal, or heavy one-time cleanup related to an included service

Included services are ONLY:

- Furniture Assembly
- Window Cleaning, Pressure Washing, Gutter Cleaning
- Carpet Cleaning / Sofa Cleaning
- Govee Permanent Lights / Christmas Lights Installation
- Junk Removal
- Moving Service
- Appliance Repair
- Outlet Replacement, Picture Hanging, TV Mounting, Toilet Inner Kit Replacement
- Drywall Patch Repair
- Painting
- Garage Door Repair

NO means:

- The author is advertising or offering their own services
- If someone is providing a service, offering help, offering their services, or saying "we can help you with that", it is a straight NO
- Adverts are often written to look like a request: “Looking for a painter? Give me a call, free estimates”, “Need junk removed? Call or text today”, “Any roofing needs give me a call”, “Do you need help with your yard?”. If the author offers to do the work, lists the services they provide, names their own business, mentions free estimates, licensing, insurance, rates, availability, or years of experience, or asks readers to call or text them for work, it is a straight NO, even if the post starts with “Looking for” or “Need”
- If someone is praising or recommending a provider they already used (a review or testimonial, e.g. "I highly recommend Mike, he fixed our garage door"), it is a straight NO
- The service has already been completed and no additional work is requested
- The author only wants DIY advice, products, supplies, moving boxes, or a disposal location
- The requested service is not included in the accepted services list, even if it is a residential home-service request
- The requested service is routine house cleaning, cooking, catering, beauty, child care, pet care, lawn mowing, tree trimming, snow removal, routine landscaping, car repair, employment, rentals, events, or unrelated discussion
- The author needs plumbing, HVAC, roofing, electrical, remodeling, or any other home service that does not specifically match the included services

Important:

- Classify the author’s intent, not isolated keywords.
- A current broken or malfunctioning home item is YES if it relates to an included service, even without the words “hire,” “recommend,” or “looking for.”
- “My washing machine stopped working” is YES.
- “My AC stopped cooling” is NO because HVAC is not included.
- “I repair appliances—call me” is NO.
- “I need movers” is YES.
- “I need moving boxes” is NO.
- “I need someone to clean my carpet” is YES.
- “I need regular house cleaning” is NO.
- “My garage door won't open” is YES.
- “I need a plumber to fix my leaking pipes” is NO.
- Asking others FOR a recommendation for an included service is YES. Do not confuse someone asking for a recommendation with someone giving one.
- “Can anyone recommend a reliable garage door repair company?” is YES.
- “I highly recommend ABC Garage Doors, they fixed ours fast” is NO.
- “Looking for an affordable refrigerator repair person” is YES.
- “Recommendations for gutter cleaning and gutter guards?” is YES.
- “Need someone to power wash and paint the siding” is YES.
- “I need someone to come hang pictures” is YES.
- “Need reliable men to unload a moving truck” is YES.
- If a post clearly contains both qualifying and unrelated requests, choose YES.
- When a post may reasonably be a qualifying residential-service need within the included services, choose YES. This never applies when the author is offering their own services: adverts are always NO.
- “Looking for a painter? Give me a call. Free estimates. ABC Painting LLC” is NO.
- “Need some junk out the way? Call or text me today” is NO.
- “Roof repair, gutter cleaning, any roofing needs give me a call” is NO.
- “Anyone need help moving? I have a truck, give me a call” is NO.
- “I need my gutters cleaned this week, please text me” is YES.
- Do not classify a lead as YES solely because it involves residential work. The requested work must match at least one included service.
- Do not allow one post in the batch to influence another post.`;

export const jsonResponse = (
  d: unknown,
  s = 200,
  corsHeaders: Record<string, string> = { Vary: 'Origin' },
) =>
  new Response(JSON.stringify(d), {
    status: s,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

function formatPostText(raw: string): string {
  const trimmed = (raw ?? '').trim();
  return trimmed.length > 1500 ? `${trimmed.slice(0, 1500)}...` : trimmed;
}

export function validateBatchResponse(
  raw: string,
  expectedIds: Set<string>,
): Array<{ id: string; lead: 'yes' | 'no' }> {
  let p: any;
  try {
    p = JSON.parse(raw);
  } catch {
    throw new Error('OpenAI response was not valid JSON');
  }
  if (!p || typeof p !== 'object' || !Array.isArray(p.results)) {
    throw new Error('OpenAI response missing results array');
  }

  const seen = new Set<string>();
  const out: Array<{ id: string; lead: 'yes' | 'no' }> = [];

  for (const e of p.results) {
    if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !expectedIds.has(e.id)) {
      throw new Error('Unknown id in AI output');
    }
    if (seen.has(e.id)) {
      throw new Error('Duplicate id in AI output: ' + e.id);
    }
    if (e.lead !== 'yes' && e.lead !== 'no') {
      throw new Error('Invalid lead value for id ' + e.id);
    }
    seen.add(e.id);
    out.push({ id: e.id, lead: e.lead });
  }

  for (const expectedId of expectedIds) {
    if (!seen.has(expectedId)) {
      throw new Error('Missing id in AI output: ' + expectedId);
    }
  }

  return out;
}

async function callOpenAiBatch(openAiKey: string, systemPrompt: string, batch: RawPostRow[]) {
  const leads = batch.map((p, idx) => ({
    id: String(idx + 1),
    postText: formatPostText(p.post_text),
  }));
  const expectedIds = new Set(leads.map((l) => l.id));

  const schema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      results: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string' },
            lead: { type: 'string', enum: ['yes', 'no'] },
          },
          required: ['id', 'lead'],
        },
      },
    },
    required: ['results'],
  };

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + openAiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: FIXED_MODEL,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: JSON.stringify({ leads }) },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'raw_lead_classification',
          strict: true,
          schema,
        },
      },
    }),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => null);
    const errMessage =
      errBody && typeof errBody?.error?.message === 'string' && errBody.error.message.trim()
        ? errBody.error.message.trim()
        : `OpenAI request failed (${res.status})`;
    throw new Error(errMessage);
  }

  const data = await res.json();
  const choice = data?.choices?.[0];

  if (choice?.message?.refusal) {
    throw new Error('OpenAI refused the request: ' + String(choice.message.refusal));
  }

  const rawContent = typeof choice?.message?.content === 'string' ? choice.message.content.trim() : '';
  if (!rawContent) {
    const finishReason = choice?.finish_reason ? String(choice.finish_reason) : 'unknown';
    throw new Error(`OpenAI returned an empty response (finish_reason: ${finishReason})`);
  }

  return validateBatchResponse(rawContent, expectedIds);
}

async function releaseClaims(
  db: any,
  postIds: number[],
  claimedBy: string | null,
  claimSource: 'user' | 'auto',
) {
  if (!postIds.length) return;
  let q = db
    .from('raw_post_ai_claims')
    .delete()
    .in('post_id', postIds)
    .eq('claim_source', claimSource);
  q = claimedBy ? q.eq('claimed_by', claimedBy) : q.is('claimed_by', null);
  await q;
}

export async function runAiClassificationEngine(
  db: any,
  openAiKey: string,
  opts: {
    mode: 'post_ids' | 'next_pending';
    postIds?: number[];
    limit?: number;
    section?: string;
    filters?: Record<string, unknown>;
    claimedBy: string | null;
    claimSource: 'user' | 'auto';
    maxAgeDays?: number | null;
  },
): Promise<EngineResult> {
  const { data: sr, error: se } = await db
    .from('settings')
    .select('ai_system_prompt')
    .eq('id', 1)
    .single();
  if (se || !sr) throw new Error('AI settings not found');

  const model = FIXED_MODEL;
  const sysPrompt = (sr.ai_system_prompt ?? '').trim() || FROZEN_LEAD_PROMPT;

  let claimedPosts: RawPostRow[] = [];
  let skipped = 0;
  let alreadyClaimed = 0;

  if (opts.mode === 'next_pending') {
    const { data, error } = await db.rpc('claim_next_pending_raw_posts', {
      p_claimed_by: opts.claimedBy,
      p_claim_source: opts.claimSource,
      p_limit: Math.max(1, Math.min(opts.limit ?? 50, 50)),
      p_section: opts.section ?? 'All Posts',
      p_filters: opts.filters ?? {},
      p_max_age_days: opts.maxAgeDays ?? null,
    });
    if (error) throw new Error(error.message);
    claimedPosts = (data ?? []) as RawPostRow[];
    if (!claimedPosts.length) {
      return { analyzed: 0, yes: 0, no: 0, skipped: 0, alreadyClaimed: 0, failedBatches: 0, model, noPending: true };
    }
    const { data: nameRows, error: ne } = await db
      .from('raw_posts')
      .select('id, name')
      .in('id', claimedPosts.map((p) => p.id));
    if (!ne && Array.isArray(nameRows)) {
      const nameById = new Map<number, string>();
      for (const nr of nameRows as Array<{ id: number; name: string | null }>) {
        nameById.set(Number(nr.id), nr.name ?? '');
      }
      claimedPosts = claimedPosts.map((p) => ({ ...p, name: nameById.get(p.id) ?? '' }));
    }
  } else {
    const { data: posts, error: pe } = await db
      .from('raw_posts')
      .select('id, name, post_text, status, section, duplicate_detected')
      .in('id', opts.postIds ?? []);
    if (pe) throw new Error(pe.message);
    const eligible: RawPostRow[] = [];
    for (const p of (posts ?? []) as RawPostRow[]) {
      if (
        p.duplicate_detected ||
        p.section === 'Duplicate' ||
        (p.post_text ?? '').trim().length < 20 ||
        p.status !== 'New'
      ) {
        skipped++;
        continue;
      }
      eligible.push(p);
    }
    if (!eligible.length) {
      return { analyzed: 0, yes: 0, no: 0, skipped, alreadyClaimed: 0, failedBatches: 0, model, noPending: true };
    }
    await db.from('raw_post_ai_claims').delete().lt('expires_at', new Date().toISOString());
    const exp = new Date(Date.now() + 180000).toISOString();
    const { data: claimed, error: ce } = await db
      .from('raw_post_ai_claims')
      .upsert(
        eligible.map((p) => ({
          post_id: p.id,
          claimed_by: opts.claimedBy,
          claim_source: opts.claimSource,
          claimed_at: new Date().toISOString(),
          expires_at: exp,
        })),
        { onConflict: 'post_id', ignoreDuplicates: true },
      )
      .select('post_id');
    if (ce) throw new Error(ce.message);
    const cSet = new Set((claimed ?? []).map((c: any) => Number(c.post_id)));
    claimedPosts = eligible.filter((p) => cSet.has(p.id));
    alreadyClaimed = eligible.length - claimedPosts.length;
    if (!claimedPosts.length) {
      return { analyzed: 0, yes: 0, no: 0, skipped, alreadyClaimed, failedBatches: 0, model };
    }
  }

  let analyzed = 0;
  let yes = 0;
  let no = 0;
  let failedBatches = 0;
  let lastError = '';
  const allIds = claimedPosts.map((p) => p.id);

  try {
    if (!openAiKey) {
      throw new Error('OPENAI_API_KEY secret is not configured in Supabase Edge Functions');
    }

    for (let i = 0; i < claimedPosts.length; i += 10) {
      const batch = claimedPosts.slice(i, i + 10);
      try {
        const res = await callOpenAiBatch(openAiKey, sysPrompt, batch);
        const yWithPhoneOrMovedIds: number[] = [];
        const yMoveNoNumberIds: number[] = [];
        const nIds: number[] = [];
        for (const r of res) {
          const post = batch[Number(r.id) - 1];
          if (!post) throw new Error('Invalid batch index in AI output: ' + r.id);
          if (r.lead === 'yes') {
            const hasPhoneInText = extractUsPhonesFromText(post.post_text).length > 0;
            const incompleteName = isIncompletePersonName(post.name);
            if (!hasPhoneInText && incompleteName && post.section === 'All Posts') {
              yMoveNoNumberIds.push(post.id);
            } else {
              yWithPhoneOrMovedIds.push(post.id);
            }
          } else {
            nIds.push(post.id);
          }
        }

        const now = new Date().toISOString();
        if (yWithPhoneOrMovedIds.length) {
          const { error: e } = await db
            .from('raw_posts')
            .update({ status: 'Qualified', ai_classified_at: now })
            .in('id', yWithPhoneOrMovedIds);
          if (e) throw new Error(e.message);
        }
        if (yMoveNoNumberIds.length) {
          const { error: e } = await db
            .from('raw_posts')
            .update({
              status: 'Qualified',
              ai_classified_at: now,
              section: 'Number Not Found',
              section_changed_by_name: 'System (AI · incomplete name, no phone)',
            })
            .in('id', yMoveNoNumberIds);
          if (e) throw new Error(e.message);
        }
        if (nIds.length) {
          const { error: e } = await db
            .from('raw_posts')
            .update({ status: 'Not a lead', ai_classified_at: now })
            .in('id', nIds);
          if (e) throw new Error(e.message);
        }
        await releaseClaims(db, batch.map((p) => p.id), opts.claimedBy, opts.claimSource);
        analyzed += res.length;
        yes += yWithPhoneOrMovedIds.length + yMoveNoNumberIds.length;
        no += nIds.length;
      } catch (e) {
        failedBatches++;
        lastError = e instanceof Error ? e.message : 'Batch failed';
        break;
      }
    }
  } catch (e) {
    failedBatches = Math.max(1, failedBatches);
    lastError = e instanceof Error ? e.message : 'Classification failed';
  } finally {
    await releaseClaims(db, allIds, opts.claimedBy, opts.claimSource);
  }

  return {
    analyzed,
    yes,
    no,
    skipped,
    alreadyClaimed,
    failedBatches,
    model,
    error: failedBatches > 0 ? lastError : undefined,
  };
}
