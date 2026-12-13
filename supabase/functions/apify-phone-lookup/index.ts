import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  enforceRateLimit,
  getClientIpKey,
  handlePreflightOrForbiddenOrigin,
} from '../_shared/security.ts';
import {
  ApifyPlanError,
  MAX_POST_IDS_PER_LOOKUP,
  buildTruePeopleSearchQuery,
  normalizeActorSlug,
  parseApifyPersonResults,
  type RawPostPhoneCandidate,
} from './helpers.ts';

function jsonResponse(
  data: unknown,
  status = 200,
  corsHeaders: Record<string, string> = { Vary: 'Origin' },
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

interface RawPostLookupRow {
  id: number;
  name: string;
  area: string;
  account_area: string;
  status: string;
  section: string;
  duplicate_detected: boolean;
}

interface LookupOutcome {
  id: number;
  phone_lookup_status: 'found' | 'not_found' | 'error';
  phone_lookup_results: RawPostPhoneCandidate[];
  phone_lookup_at: string;
  phone_lookup_error: string | null;
  section: string;
  movedToNotFound: boolean;
  wirelessCount: number;
}

async function runSingleApifyLookup(
  actorSlug: string,
  apifyToken: string,
  query: string,
): Promise<RawPostPhoneCandidate[]> {
  const endpoint =
    `https://api.apify.com/v2/acts/${actorSlug}/run-sync-get-dataset-items?timeout=90`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apifyToken}`,
    },
    body: JSON.stringify({
      names: [query],
      maxItems: 5,
      maxResultsPerSearch: 5,
      maxItemsPerSearch: 5,
      wirelessOnly: true,
      onlyWithContacts: true,
      includeEmails: false,
      includeProfileDetails: true,
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    let msg = `Apify lookup failed (HTTP ${response.status})`;
    try {
      const parsed = JSON.parse(errText) as { error?: { message?: string }; message?: string };
      msg = parsed?.error?.message || parsed?.message || msg;
    } catch {
      if (errText.trim()) msg = errText.trim().slice(0, 220);
    }
    if (response.status === 401 || response.status === 402 || response.status === 403) {
      throw new ApifyPlanError(msg);
    }
    throw new Error(msg);
  }

  const datasetItems = await response.json();
  return parseApifyPersonResults(datasetItems);
}

Deno.serve(async (req: Request) => {
  const { corsHeaders, earlyResponse } = handlePreflightOrForbiddenOrigin(req, {
    allowHeaders: 'authorization, x-client-info, apikey, content-type',
  });
  if (earlyResponse) return earlyResponse;

  const json = (data: unknown, status = 200) => jsonResponse(data, status, corsHeaders);

  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  const ipLimited = await enforceRateLimit(
    null,
    { bucket: `apify:ip:${getClientIpKey(req)}`, maxRequests: 40, windowSeconds: 60 },
    corsHeaders,
  );
  if (ipLimited) return ipLimited;

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const apifyToken = (Deno.env.get('APIFY_TOKEN') ?? '').trim();
  const actorSlug = normalizeActorSlug(Deno.env.get('APIFY_ACTOR_ID'));

  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: 'Missing Supabase server credentials' }, 500);
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  const tok = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!tok) {
    return json({ error: 'Missing authorization token' }, 401);
  }

  const db = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const {
    data: { user: caller },
    error: authErr,
  } = await db.auth.getUser(tok);
  if (authErr || !caller) {
    return json({ error: 'Invalid or expired session' }, 401);
  }

  const [{ data: profile }, { data: roleRow }] = await Promise.all([
    db.from('profiles').select('id, full_name, email, is_active').eq('id', caller.id).single(),
    db.from('user_roles').select('role').eq('user_id', caller.id).single(),
  ]);

  if (!profile?.is_active || !roleRow || !['admin', 'lead_updater'].includes(roleRow.role)) {
    return json({ error: 'Authorized team member required' }, 403);
  }

  const userLimited = await enforceRateLimit(
    db,
    { bucket: `apify:user:${caller.id}`, maxRequests: 20, windowSeconds: 60 },
    corsHeaders,
  );
  if (userLimited) return userLimited;

  if (!apifyToken) {
    return json(
      { error: 'APIFY_TOKEN secret is not configured in Supabase Edge Function Secrets' },
      503,
    );
  }

  let body: { postIds?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  const postIds = Array.isArray(body.postIds)
    ? Array.from(new Set(body.postIds.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0)))
    : [];

  if (postIds.length === 0) {
    return json({ error: 'Select at least one post to look up' }, 400);
  }
  if (postIds.length > MAX_POST_IDS_PER_LOOKUP) {
    return json(
      { error: `Maximum ${MAX_POST_IDS_PER_LOOKUP} posts per lookup run` },
      400,
    );
  }

  const { data: postRows, error: fetchErr } = await db
    .from('raw_posts')
    .select('id, name, area, account_area, status, section, duplicate_detected')
    .in('id', postIds);

  if (fetchErr) {
    return json({ error: fetchErr.message }, 500);
  }

  // Use caller-scoped client when moving sections so triggers stamp section_changed_by accurately.
  const userDb = anonKey
    ? createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: authHeader } },
        auth: { autoRefreshToken: false, persistSession: false },
      })
    : db;

  const rowMap = new Map((postRows ?? []).map((r) => [r.id as number, r as RawPostLookupRow]));

  let skippedNotQualified = 0;
  let skippedNoLocation = 0;
  const queue: Array<{ row: RawPostLookupRow; query: string }> = [];

  for (const id of postIds) {
    const row = rowMap.get(id);
    if (!row || row.status !== 'Qualified' || row.duplicate_detected) {
      skippedNotQualified++;
      continue;
    }
    const built = buildTruePeopleSearchQuery(row.name, row.area, row.account_area);
    if (!built.ok) {
      skippedNoLocation++;
      continue;
    }
    queue.push({ row, query: built.query });
  }

  if (queue.length === 0) {
    return json({
      ok: true,
      actor: actorSlug,
      checked: 0,
      found: 0,
      movedNotFound: 0,
      skippedNotQualified,
      skippedNoLocation,
      errors: 0,
      results: [],
      message:
        skippedNoLocation > 0 && skippedNotQualified === 0
          ? 'Selected Qualified posts are missing a US state or ZIP in Area / Account Area.'
          : 'No eligible Qualified posts selected for phone lookup.',
    });
  }

  let found = 0;
  let movedNotFound = 0;
  let errors = 0;
  let fatalError: string | null = null;
  const outcomes: LookupOutcome[] = [];

  const CONCURRENCY = 3;
  for (let i = 0; i < queue.length; i += CONCURRENCY) {
    if (fatalError) break;
    const batch = queue.slice(i, i + CONCURRENCY);

    await Promise.all(
      batch.map(async ({ row, query }) => {
        if (fatalError) return;
        const nowIso = new Date().toISOString();

        try {
          const candidates = await runSingleApifyLookup(actorSlug, apifyToken, query);
          const wirelessCount = candidates.reduce((acc, c) => acc + c.phones.length, 0);

          if (wirelessCount > 0) {
            found++;
            await db
              .from('raw_posts')
              .update({
                phone_lookup_status: 'found',
                phone_lookup_results: candidates,
                phone_lookup_at: nowIso,
                phone_lookup_error: null,
              })
              .eq('id', row.id);

            outcomes.push({
              id: row.id,
              phone_lookup_status: 'found',
              phone_lookup_results: candidates,
              phone_lookup_at: nowIso,
              phone_lookup_error: null,
              section: row.section,
              movedToNotFound: false,
              wirelessCount,
            });
          } else {
            const shouldMove = row.section !== 'Number Not Found';
            if (shouldMove) movedNotFound++;

            await db
              .from('raw_posts')
              .update({
                phone_lookup_status: 'not_found',
                phone_lookup_results: [],
                phone_lookup_at: nowIso,
                phone_lookup_error: null,
              })
              .eq('id', row.id);

            if (shouldMove) {
              const { error: moveErr } = await userDb
                .from('raw_posts')
                .update({ section: 'Number Not Found' })
                .eq('id', row.id);
              if (moveErr) {
                await db.from('raw_posts').update({ section: 'Number Not Found' }).eq('id', row.id);
              }
            }

            outcomes.push({
              id: row.id,
              phone_lookup_status: 'not_found',
              phone_lookup_results: [],
              phone_lookup_at: nowIso,
              phone_lookup_error: null,
              section: 'Number Not Found',
              movedToNotFound: shouldMove,
              wirelessCount: 0,
            });
          }
        } catch (err) {
          errors++;
          const msg = err instanceof Error ? err.message : 'Apify lookup failed';
          if (err instanceof ApifyPlanError && !fatalError) {
            fatalError = msg;
          }

          await db
            .from('raw_posts')
            .update({
              phone_lookup_status: 'error',
              phone_lookup_at: nowIso,
              phone_lookup_error: msg.slice(0, 500),
            })
            .eq('id', row.id);

          outcomes.push({
            id: row.id,
            phone_lookup_status: 'error',
            phone_lookup_results: [],
            phone_lookup_at: nowIso,
            phone_lookup_error: msg.slice(0, 500),
            section: row.section,
            movedToNotFound: false,
            wirelessCount: 0,
          });
        }
      }),
    );
  }

  const actorName = profile.full_name || profile.email || 'Team Member';
  await db.from('activity_log').insert({
    actor_id: caller.id,
    actor_name: actorName,
    action: 'apify_phone_lookup',
    entity_type: 'raw_posts',
    entity_id: queue
      .slice(0, 10)
      .map((q) => q.row.id)
      .join(','),
    details: {
      actor: actorSlug,
      requested: postIds.length,
      checked: outcomes.length,
      found,
      moved_not_found: movedNotFound,
      skipped_not_qualified: skippedNotQualified,
      skipped_no_location: skippedNoLocation,
      errors,
    },
  });

  return json({
    ok: !fatalError,
    actor: actorSlug,
    checked: outcomes.length,
    found,
    movedNotFound,
    skippedNotQualified,
    skippedNoLocation,
    errors,
    error: fatalError ?? (errors > 0 && found === 0 && movedNotFound === 0 ? outcomes[0]?.phone_lookup_error : undefined),
    results: outcomes,
  });
});
