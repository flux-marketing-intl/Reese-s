import { extractUsPhonesFromText, isIncompletePersonName } from './phone-extract.ts';

export interface RawPostRow {
  id: number;
  name?: string | null;
  post_text: string;
  status: string;
  section: string;
  duplicate_detected: boolean;
  mm_run_id?: string | null;
  enrichment_status?: string | null;
  profile_phone_numbers?: unknown;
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
- Describing a current home problem that normally requires professional help (except Electrical, Appliance, HVAC, and Plumbing repairs or fault diagnostics excluded below)
- Repair, installation, replacement, maintenance, improvement, cleaning, moving, or junk removal related to an included service (no Electrical, Appliance, HVAC, or Plumbing fault diagnostics or repair visits)

Included services:

- ALL home repair, installation, and improvement work, including but not limited to:
  - Plumbing: ONLY Faucet replacement, Toilet inner kit replacement, Showerhead replacement (straightforward swaps/installs). All other plumbing jobs and repairs are NO
  - Electrical: ONLY Replacing existing switches, outlets, light fixtures, or ceiling fans. All other electrical posts are NO (Govee Permanent Lights and Christmas Lights Installation below remain YES)
  - HVAC: ONLY Air Duct Cleaning, Dryer Vent Cleaning, or a direct job only (no fault diagnosis, e.g. routine HVAC maintenance or filter replacement). All other HVAC repair/diagnostic/replacement posts are NO
  - Appliance Installation ONLY (Appliance Repair is NO), Locks, Pest Control
  - Roofing, Gutters, Siding, Chimneys
  - Drywall, Painting, Flooring, Tile
  - Carpentry, Doors, Windows, Cabinets, Countertops
  - Garage Doors, Fences, Decks, Concrete, Masonry
  - Foundations, Insulation, Waterproofing, Water or Mold Damage
  - Kitchen, Bathroom, and Basement Remodeling
  - General Handyman Work
- ALL home cleaning services, including but not limited to:
  - Regular, Recurring, or One-Time House and Apartment Cleaning
  - Deep Cleaning, Move-In or Move-Out Cleaning, Post-Construction Cleaning
  - Carpet, Sofa, Upholstery, and Mattress Cleaning
  - Window Cleaning, Pressure Washing, Gutter Cleaning
  - Air Duct, Dryer Vent, and Chimney Cleaning
  - Oven, Appliance, Tile, and Grout Cleaning
- Furniture Assembly, Picture Hanging, TV Mounting
- Govee Permanent Lights, Christmas Lights Installation
- Junk Removal, Moving Service

NO means:

- The author is advertising or offering their own services
- If someone is providing a service, offering help, or saying "we can help you with that", it is a straight NO
- Adverts are often written to look like a request: "Looking for a painter? Give me a call", "Need your house cleaned? Text today". If the author offers to do the work, lists their services, names their own business, mentions free estimates, licensing, insurance, rates, availability, or experience, or asks readers to contact them for work, it is a straight NO, even if the post starts with "Looking for" or "Need"
- The author is praising or recommending a provider they already used (review or testimonial)
- The work is already completed and no additional work is requested
- The author only wants DIY advice, products, cleaning supplies, moving boxes, or a disposal location
- The author is looking for a job, such as cleaning work
- The request is for commercial or office cleaning, cooking, catering, beauty, child care, pet care, lawn mowing, tree trimming, snow removal, routine landscaping, car repair or car cleaning, rentals, events, or unrelated discussion
- For Electrical: anything OTHER than replacing existing switches, outlets, light fixtures, or ceiling fans (breaker trips, dead outlets, wiring faults, panel upgrades, rewiring, troubleshooting, or general electrician requests)
- For Appliance: any appliance repair or fault diagnostics (washer not draining, fridge not cooling, dryer not heating, broken appliances — ONLY Appliance Installation is YES)
- For HVAC: any HVAC repair, fault diagnostics, or system replacement (AC not cooling, furnace not heating, boiler repair, system replacement — ONLY Air Duct Cleaning, Dryer Vent Cleaning, or a direct job only is YES)
- For Plumbing: anything OTHER than Faucet replacement, Toilet inner kit replacement, or Showerhead replacement (hidden leaks, leaking pipes, clogs, drain cleaning, low water pressure, sewer problems, water heaters, or general plumber requests)

Important:

- Classify the author's intent, not isolated keywords.
- A broken or malfunctioning home item is YES, even without the words "hire," "recommend," or "looking for" — EXCEPT Electrical, Appliance, HVAC, and Plumbing repairs or faults, which are NO.
- "Looking for someone to replace existing switches, outlets, light fixtures, or ceiling fans" is YES.
- "My breaker keeps tripping / dead outlet / wiring fault / looking for an electrician" is NO.
- "Need someone to install my new dishwasher / hook up my washer and dryer" is YES.
- "My washing machine stopped working" is NO.
- "Need my air ducts or dryer vent cleaned" or "routine HVAC maintenance / filter replacement" is YES.
- "My AC stopped cooling" is NO.
- "Need someone to replace a faucet, toilet inner kit, or showerhead" is YES.
- "I need a plumber to fix my leaking pipes" is NO.
- "I'm looking for a handyman" (not asking for excluded Electrical, Appliance, HVAC, or Plumbing work) is YES.
- "My garage door won't open" is YES.
- "I need regular house cleaning" is YES.
- "Looking for someone to deep clean before we move out" is YES.
- "I need someone to clean my carpet" is YES.
- "What vacuum is best for pet hair?" is NO.
- "I'm looking for house cleaning jobs" is NO.
- "I need our office cleaned weekly" is NO.
- "I need movers" is YES.
- "I need moving boxes" is NO.
- "My car won't start" is NO.
- Asking others FOR a recommendation is YES. Do not confuse this with giving one.
- "Can anyone recommend a good cleaning lady?" is YES.
- "I highly recommend Maria, she cleaned our house perfectly" is NO.
- If a post contains both qualifying and unrelated requests, choose YES.
- When a post may reasonably be a qualifying residential-service need (and not an excluded Electrical, Appliance, HVAC, or Plumbing job), choose YES. This never applies to adverts, which are always NO.
- "We have openings for house cleaning this week, call us" is NO.
- "Roof repair, any roofing needs give me a call" is NO.
- "Anyone need help moving? I have a truck" is NO.
- "I need my gutters cleaned this week, please text me" is YES.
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
      .select('id, name, mm_run_id, enrichment_status, profile_phone_numbers')
      .in('id', claimedPosts.map((p) => p.id));
    if (!ne && Array.isArray(nameRows)) {
      const metaById = new Map<
        number,
        { name: string; mm_run_id: string | null; enrichment_status: string | null; profile_phone_numbers: unknown }
      >();
      for (const nr of nameRows as Array<{
        id: number;
        name: string | null;
        mm_run_id: string | null;
        enrichment_status: string | null;
        profile_phone_numbers: unknown;
      }>) {
        metaById.set(Number(nr.id), {
          name: nr.name ?? '',
          mm_run_id: nr.mm_run_id ?? null,
          enrichment_status: nr.enrichment_status ?? null,
          profile_phone_numbers: nr.profile_phone_numbers ?? null,
        });
      }
      claimedPosts = claimedPosts.map((p) => {
        const meta = metaById.get(p.id);
        return meta ? { ...p, ...meta } : { ...p, name: '' };
      });
    }
  } else {
    const { data: posts, error: pe } = await db
      .from('raw_posts')
      .select('id, name, post_text, status, section, duplicate_detected, mm_run_id, enrichment_status, profile_phone_numbers')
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
            const hasProfilePhone =
              Array.isArray(post.profile_phone_numbers) && post.profile_phone_numbers.length > 0;
            const incompleteName = isIncompletePersonName(post.name);
            const awaitingProfileCheck =
              Boolean(String(post.mm_run_id ?? '').trim()) &&
              (!post.enrichment_status ||
                post.enrichment_status === 'not_applicable' ||
                post.enrichment_status === 'pending');
            if (
              !hasPhoneInText &&
              !hasProfilePhone &&
              !awaitingProfileCheck &&
              incompleteName &&
              post.section === 'All Posts'
            ) {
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
