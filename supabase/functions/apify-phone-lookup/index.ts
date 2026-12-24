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
  buildActorRunInput,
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

function parseApifyErrorText(errText: string, fallbackStatus: number): string {
  let msg = `Apify lookup failed (HTTP ${fallbackStatus})`;
  try {
    const parsed = JSON.parse(errText) as { error?: { message?: string }; message?: string };
    msg = parsed?.error?.message || parsed?.message || msg;
  } catch {
    if (errText.trim()) msg = errText.trim().slice(0, 220);
  }
  return msg;
}

async function runSingleApifyLookupAttempt(
  postId: number,
  actorSlug: string,
  apifyToken: string,
  query: string,
  expectedName: string,
  expectedLocation: string,
): Promise<RawPostPhoneCandidate[]> {
  const startedMs = Date.now();
  const runEndpoint = `https://api.apify.com/v2/acts/${actorSlug}/runs?waitForFinish=90`;

  const runResponse = await fetch(runEndpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apifyToken}`,
    },
    body: JSON.stringify(buildActorRunInput(actorSlug, query)),
  });

  if (!runResponse.ok) {
    const errText = await runResponse.text().catch(() => '');
    const msg = parseApifyErrorText(errText, runResponse.status);
    console.warn(
      `[apify-phone-lookup] postId=${postId} runHttp=${runResponse.status} err=${JSON.stringify(msg)}`,
    );
    if (
      runResponse.status === 401 ||
      runResponse.status === 402 ||
      runResponse.status === 403 ||
      /usage|limit|credit|billing|quota|balance/i.test(msg)
    ) {
      throw new ApifyPlanError(msg);
    }
    throw new Error(msg);
  }

  const runEnvelope = (await runResponse.json().catch(() => null)) as {
    data?: {
      id?: string;
      status?: string;
      statusMessage?: string | null;
      defaultDatasetId?: string;
      usageTotalUsd?: number;
    };
  } | null;

  let run = runEnvelope?.data;
  const runId = run?.id ?? 'unknown';
  let runStatus = run?.status ?? 'UNKNOWN';

  // scrapeunblocker on Apify Free Plan loads ~3 pages/min, so poll if still running past 90s.
  for (let poll = 0; poll < 2 && runId !== 'unknown' && (runStatus === 'RUNNING' || runStatus === 'READY'); poll++) {
    const pollResp = await fetch(`https://api.apify.com/v2/actor-runs/${runId}?waitForFinish=60`, {
      headers: { Authorization: `Bearer ${apifyToken}` },
    });
    if (!pollResp.ok) break;
    const pollEnv = (await pollResp.json().catch(() => null)) as typeof runEnvelope;
    if (!pollEnv?.data) break;
    run = pollEnv.data;
    runStatus = run.status ?? runStatus;
  }

  const statusMsg = typeof run?.statusMessage === 'string' ? run.statusMessage.trim() : '';
  const datasetId = run?.defaultDatasetId ?? '';

  if (runStatus !== 'SUCCEEDED' || !datasetId) {
    const reason = statusMsg
      ? `Apify run ${runStatus}: ${statusMsg}`
      : `Apify run finished with status ${runStatus}`;
    console.warn(
      `[apify-phone-lookup] postId=${postId} runId=${runId} runStatus=${runStatus} statusMsg=${JSON.stringify(statusMsg)} durationMs=${Date.now() - startedMs}`,
    );
    if (/usage|limit|credit|billing|quota|balance|exceeded|free/i.test(reason)) {
      throw new ApifyPlanError(reason);
    }
    throw new Error(reason);
  }

  const datasetEndpoint = `https://api.apify.com/v2/datasets/${datasetId}/items?clean=true`;
  const datasetResp = await fetch(datasetEndpoint, {
    headers: { Authorization: `Bearer ${apifyToken}` },
  });

  if (!datasetResp.ok) {
    const errText = await datasetResp.text().catch(() => '');
    const msg = parseApifyErrorText(errText, datasetResp.status);
    console.warn(
      `[apify-phone-lookup] postId=${postId} runId=${runId} datasetHttp=${datasetResp.status} err=${JSON.stringify(msg)}`,
    );
    throw new Error(msg);
  }

  const datasetItems = await datasetResp.json();
  const itemCount = Array.isArray(datasetItems) ? datasetItems.length : 0;
  const firstKeys =
    Array.isArray(datasetItems) &&
    datasetItems[0] &&
    typeof datasetItems[0] === 'object' &&
    !Array.isArray(datasetItems[0])
      ? Object.keys(datasetItems[0] as Record<string, unknown>).slice(0, 12).join(',')
      : '';

  const candidates = parseApifyPersonResults(datasetItems, {
    expectedName,
    expectedLocation,
  });
  const wirelessCount = candidates.reduce((acc, c) => acc + c.phones.length, 0);

  let logTail = '';
  if (wirelessCount === 0 && runId !== 'unknown') {
    try {
      const logResp = await fetch(`https://api.apify.com/v2/logs/${runId}`, {
        headers: { Authorization: `Bearer ${apifyToken}` },
      });
      if (logResp.ok) {
        const rawLog = await logResp.text();
        logTail = rawLog
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(-15)
          .join(' | ')
          .slice(0, 1200);
      }
    } catch {
      // Ignore log fetch failures
    }
  }

  console.info(
    `[apify-phone-lookup] postId=${postId} runId=${runId} runStatus=${runStatus} statusMsg=${JSON.stringify(statusMsg)} rawItems=${itemCount} candidates=${candidates.length} wireless=${wirelessCount} usageUsd=${run?.usageTotalUsd ?? 'na'} durationMs=${Date.now() - startedMs} firstKeys=${firstKeys} logTail=${JSON.stringify(logTail)}`,
  );

  if (wirelessCount === 0 && logTail) {
    const errMatch = logTail.match(
      /(?:^|\|\s*)(?:[0-9TZ:.\-]+\s+)?(?:ERROR|BLOCKED|FAIL(?:ED)?)[^|]{0,220}|(?:free\s+usage[^|]{0,80}used\s+up|add\s+a\s+paid\s+plan|paid\s+plan\s+to\s+continue|trial[^|]{0,60}(?:expired|ended|limit|used\s+up)|subscription\s+required|upgrade\s+(?:your\s+)?plan|spending\s+limit|usage\s+limit|monthly\s+limit|insufficient\s+balance|free\s*plan\s*limit|quota\s+exceeded|http\s*40[123]|http\s*429|captcha|cloudflare|datadome|proxy\s*error|unauthorized)[^|]{0,180}/i,
    );
    if (errMatch) {
      const reason = errMatch[0].replace(/^\|\s*/, '').trim();
      if (/free\s+usage|used\s+up|paid\s+plan|trial|subscription|spending|usage|monthly|free\s*plan|balance|limit|quota|402|payment|upgrade/i.test(reason)) {
        throw new ApifyPlanError(`Apify actor reported: ${reason}`);
      }
      throw new Error(`Apify actor reported: ${reason}`);
    }
  }

  return candidates;
}

async function runSingleApifyLookup(
  postId: number,
  actorSlug: string,
  apifyToken: string,
  query: string,
  expectedName: string,
  expectedLocation: string,
): Promise<RawPostPhoneCandidate[]> {
  try {
    return await runSingleApifyLookupAttempt(
      postId,
      actorSlug,
      apifyToken,
      query,
      expectedName,
      expectedLocation,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/placeholder 555-01xx|unrelated profile\(s\)/i.test(msg)) {
      console.warn(`[apify-phone-lookup] postId=${postId} retrying after bad actor payload: ${msg}`);
      return await runSingleApifyLookupAttempt(
        postId,
        actorSlug,
        apifyToken,
        query,
        expectedName,
        expectedLocation,
      );
    }
    throw err;
  }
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

  const rowMap = new Map((postRows ?? []).map((r) => [r.id as number, r as RawPostLookupRow]));

  let skippedNotQualified = 0;
  let skippedNoLocation = 0;
  const queue: Array<{ row: RawPostLookupRow; query: string; cleanName: string; location: string }> = [];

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
    queue.push({ row, query: built.query, cleanName: built.cleanName, location: built.location });
  }

  if (queue.length === 0) {
    return json({
      ok: true,
      actor: actorSlug,
      checked: 0,
      found: 0,
      notFound: 0,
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
  let notFound = 0;
  let errors = 0;
  let fatalError: string | null = null;
  const outcomes: LookupOutcome[] = [];

  const CONCURRENCY = actorSlug.startsWith('scrapeunblocker~') ? 1 : 3;
  for (let i = 0; i < queue.length; i += CONCURRENCY) {
    if (fatalError) break;
    const batch = queue.slice(i, i + CONCURRENCY);

    await Promise.all(
      batch.map(async ({ row, query, cleanName, location }) => {
        if (fatalError) return;
        const nowIso = new Date().toISOString();

        try {
          const candidates = await runSingleApifyLookup(
            row.id,
            actorSlug,
            apifyToken,
            query,
            cleanName,
            location,
          );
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
            notFound++;

            await db
              .from('raw_posts')
              .update({
                phone_lookup_status: 'not_found',
                phone_lookup_results: [],
                phone_lookup_at: nowIso,
                phone_lookup_error: null,
              })
              .eq('id', row.id);

            outcomes.push({
              id: row.id,
              phone_lookup_status: 'not_found',
              phone_lookup_results: [],
              phone_lookup_at: nowIso,
              phone_lookup_error: null,
              section: row.section,
              movedToNotFound: false,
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
      not_found: notFound,
      moved_not_found: 0,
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
    notFound,
    movedNotFound: 0,
    skippedNotQualified,
    skippedNoLocation,
    errors,
    error: fatalError ?? (errors > 0 && found === 0 && notFound === 0 ? outcomes[0]?.phone_lookup_error : undefined),
    results: outcomes,
  });
});
