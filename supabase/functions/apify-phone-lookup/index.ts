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
  MY_ACTOR_MAX_TARGETS_PER_RUN,
  buildActorRunInput,
  buildMyActorRunInput,
  buildTruePeopleSearchQuery,
  classifyMyActorLogForTarget,
  filterDatasetItemsForTarget,
  isCustomMyActor,
  normalizeActorSlug,
  parseApifyPersonResults,
  type RawPostPhoneCandidate,
} from './helpers.ts';

type AdminClient = ReturnType<typeof createClient>;

const MAX_EDGE_BUDGET_MS = 120_000;
const MIN_START_BUDGET_MS = 20_000;
const MIN_RETRY_BUDGET_MS = 38_000;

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

interface QueuedLookupItem {
  row: RawPostLookupRow;
  query: string;
  cleanName: string;
  location: string;
}

interface TargetGroup {
  key: string;
  cleanName: string;
  location: string;
  items: QueuedLookupItem[];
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
  phoneCount: number;
}

interface ApifyRunResult {
  runId: string;
  runStatus: string;
  statusMsg: string;
  usageTotalUsd: number | undefined;
  datasetItems: unknown[];
  firstKeys: string;
  durationMs: number;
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

function remainingBudgetMs(requestStartedMs: number): number {
  return Math.max(0, MAX_EDGE_BUDGET_MS - (Date.now() - requestStartedMs));
}

async function fetchApifyRunLog(runId: string, apifyToken: string): Promise<string> {
  if (!runId || runId === 'unknown') return '';
  try {
    const logResp = await fetch(`https://api.apify.com/v2/logs/${runId}`, {
      headers: { Authorization: `Bearer ${apifyToken}` },
    });
    if (!logResp.ok) return '';
    return await logResp.text();
  } catch {
    return '';
  }
}

function tailLogLines(rawLog: string): string {
  if (!rawLog) return '';
  return rawLog
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-15)
    .join(' | ')
    .slice(0, 1200);
}

async function abortApifyRunBestEffort(runId: string, apifyToken: string): Promise<void> {
  if (!runId || runId === 'unknown') return;
  try {
    await fetch(`https://api.apify.com/v2/actor-runs/${runId}/abort`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apifyToken}` },
    });
  } catch {
    // Ignore abort failures
  }
}

async function runApifyActorRun(
  logLabel: string,
  actorSlug: string,
  apifyToken: string,
  runInput: Record<string, unknown>,
  requestStartedMs: number,
): Promise<ApifyRunResult> {
  const startedMs = Date.now();
  const initialRemainingMs = remainingBudgetMs(requestStartedMs);
  const initialWaitSecs = Math.min(85, Math.max(10, Math.floor((initialRemainingMs - 5_000) / 1000)));
  const runEndpoint = `https://api.apify.com/v2/acts/${actorSlug}/runs?waitForFinish=${initialWaitSecs}`;

  const runResponse = await fetch(runEndpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apifyToken}`,
    },
    body: JSON.stringify(runInput),
  });

  if (!runResponse.ok) {
    const errText = await runResponse.text().catch(() => '');
    const msg = parseApifyErrorText(errText, runResponse.status);
    console.warn(
      `[apify-phone-lookup] ${logLabel} runHttp=${runResponse.status} err=${JSON.stringify(msg)}`,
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

  // Poll within remaining Edge Function wall-clock budget if still running.
  while (
    runId !== 'unknown' &&
    (runStatus === 'RUNNING' || runStatus === 'READY') &&
    remainingBudgetMs(requestStartedMs) > 15_000
  ) {
    const pollWaitSecs = Math.min(
      35,
      Math.max(5, Math.floor((remainingBudgetMs(requestStartedMs) - 8_000) / 1000)),
    );
    const pollResp = await fetch(
      `https://api.apify.com/v2/actor-runs/${runId}?waitForFinish=${pollWaitSecs}`,
      { headers: { Authorization: `Bearer ${apifyToken}` } },
    );
    if (!pollResp.ok) break;
    const pollEnv = (await pollResp.json().catch(() => null)) as typeof runEnvelope;
    if (!pollEnv?.data) break;
    run = pollEnv.data;
    runStatus = run.status ?? runStatus;
  }

  const statusMsg = typeof run?.statusMessage === 'string' ? run.statusMessage.trim() : '';
  const datasetId = run?.defaultDatasetId ?? '';

  if (runStatus === 'RUNNING' || runStatus === 'READY') {
    await abortApifyRunBestEffort(runId, apifyToken);
    throw new Error(`Apify run timed out before finishing (${runStatus}); please retry.`);
  }

  if (runStatus !== 'SUCCEEDED' || !datasetId) {
    const reason = statusMsg
      ? `Apify run ${runStatus}: ${statusMsg}`
      : `Apify run finished with status ${runStatus}`;
    console.warn(
      `[apify-phone-lookup] ${logLabel} runId=${runId} runStatus=${runStatus} statusMsg=${JSON.stringify(statusMsg)} durationMs=${Date.now() - startedMs}`,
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
      `[apify-phone-lookup] ${logLabel} runId=${runId} datasetHttp=${datasetResp.status} err=${JSON.stringify(msg)}`,
    );
    throw new Error(msg);
  }

  const rawDataset = await datasetResp.json();
  const datasetItems = Array.isArray(rawDataset) ? rawDataset : [];
  const firstKeys =
    datasetItems[0] &&
    typeof datasetItems[0] === 'object' &&
    !Array.isArray(datasetItems[0])
      ? Object.keys(datasetItems[0] as Record<string, unknown>).slice(0, 12).join(',')
      : '';

  return {
    runId,
    runStatus,
    statusMsg,
    usageTotalUsd: run?.usageTotalUsd,
    datasetItems,
    firstKeys,
    durationMs: Date.now() - startedMs,
  };
}

async function persistTargetGroupOutcome(
  db: AdminClient,
  group: TargetGroup,
  candidates: RawPostPhoneCandidate[] | null,
  errorMsg: string | null,
  outcomes: LookupOutcome[],
  counters: { found: number; notFound: number; errors: number },
): Promise<void> {
  const nowIso = new Date().toISOString();
  const postIds = group.items.map((item) => item.row.id);

  if (errorMsg) {
    const truncated = errorMsg.slice(0, 500);
    await db
      .from('raw_posts')
      .update({
        phone_lookup_status: 'error',
        phone_lookup_at: nowIso,
        phone_lookup_error: truncated,
      })
      .in('id', postIds);

    for (const item of group.items) {
      counters.errors++;
      outcomes.push({
        id: item.row.id,
        phone_lookup_status: 'error',
        phone_lookup_results: [],
        phone_lookup_at: nowIso,
        phone_lookup_error: truncated,
        section: item.row.section,
        movedToNotFound: false,
        wirelessCount: 0,
        phoneCount: 0,
      });
    }
    return;
  }

  const safeCandidates = candidates ?? [];
  const phoneCount = safeCandidates.reduce((acc, c) => acc + c.phones.length, 0);
  const wirelessCount = safeCandidates.reduce(
    (acc, c) =>
      acc + c.phones.filter((ph) => /wireless|mobile|cell/i.test(ph.type)).length,
    0,
  );

  if (phoneCount > 0) {
    await db
      .from('raw_posts')
      .update({
        phone_lookup_status: 'found',
        phone_lookup_results: safeCandidates,
        phone_lookup_at: nowIso,
        phone_lookup_error: null,
      })
      .in('id', postIds);

    for (const item of group.items) {
      counters.found++;
      outcomes.push({
        id: item.row.id,
        phone_lookup_status: 'found',
        phone_lookup_results: safeCandidates,
        phone_lookup_at: nowIso,
        phone_lookup_error: null,
        section: item.row.section,
        movedToNotFound: false,
        wirelessCount,
        phoneCount,
      });
    }
    return;
  }

  await db
    .from('raw_posts')
    .update({
      phone_lookup_status: 'not_found',
      phone_lookup_results: [],
      phone_lookup_at: nowIso,
      phone_lookup_error: null,
    })
    .in('id', postIds);

  for (const item of group.items) {
    counters.notFound++;
    outcomes.push({
      id: item.row.id,
      phone_lookup_status: 'not_found',
      phone_lookup_results: [],
      phone_lookup_at: nowIso,
      phone_lookup_error: null,
      section: item.row.section,
      movedToNotFound: false,
      wirelessCount: 0,
      phoneCount: 0,
    });
  }
}

function evaluateMyActorTarget(
  datasetItems: unknown[],
  rawLog: string,
  group: TargetGroup,
): {
  candidates: RawPostPhoneCandidate[];
  error: Error | null;
  retryable: boolean;
} {
  const targetItems = filterDatasetItemsForTarget(datasetItems, group.cleanName, group.location);
  try {
    const candidates = parseApifyPersonResults(targetItems, {
      expectedName: group.cleanName,
      expectedLocation: group.location,
      includeAllPhoneTypes: true,
      maxCandidates: 5,
    });
    const phoneCount = candidates.reduce((acc, c) => acc + c.phones.length, 0);

    if (phoneCount === 0 && rawLog) {
      const logCheck = classifyMyActorLogForTarget(rawLog, group.cleanName);
      if (logCheck.kind === 'fatal_plan_error') {
        return { candidates: [], error: new ApifyPlanError(logCheck.reason), retryable: false };
      }
      if (logCheck.kind === 'fatal_error') {
        return { candidates: [], error: new Error(logCheck.reason), retryable: false };
      }
      if (logCheck.kind === 'retryable_error') {
        return { candidates: [], error: new Error(logCheck.reason), retryable: true };
      }
    }

    return { candidates, error: null, retryable: false };
  } catch (err) {
    const error = err instanceof Error ? err : new Error('Apify lookup failed');
    const retryable =
      !(error instanceof ApifyPlanError) &&
      /placeholder 555-01xx|unrelated profile\(s\)/i.test(error.message);
    return { candidates: [], error, retryable };
  }
}

async function runCustomActorBatches(
  db: AdminClient,
  actorSlug: string,
  apifyToken: string,
  queue: QueuedLookupItem[],
  requestStartedMs: number,
  outcomes: LookupOutcome[],
  counters: { found: number; notFound: number; errors: number },
): Promise<{ fatalError: string | null; partialBudgetMsg: string | null }> {
  const groupMap = new Map<string, TargetGroup>();
  for (const item of queue) {
    const key = `${item.cleanName.toLowerCase()}|${item.location.toLowerCase()}`;
    const existing = groupMap.get(key);
    if (existing) {
      existing.items.push(item);
    } else {
      groupMap.set(key, {
        key,
        cleanName: item.cleanName,
        location: item.location,
        items: [item],
      });
    }
  }

  const groups = Array.from(groupMap.values());
  let fatalError: string | null = null;
  let partialBudgetMsg: string | null = null;

  for (let i = 0; i < groups.length; i += MY_ACTOR_MAX_TARGETS_PER_RUN) {
    if (fatalError) break;
    if (remainingBudgetMs(requestStartedMs) < MIN_START_BUDGET_MS) {
      partialBudgetMsg = `Processed ${outcomes.length} of ${queue.length} posts before request timeout guard; run the remaining posts next.`;
      break;
    }

    const batch = groups.slice(i, i + MY_ACTOR_MAX_TARGETS_PER_RUN);
    const batchLabel = `postIds=${batch.flatMap((g) => g.items.map((it) => it.row.id)).join(',')}`;

    let runResult: ApifyRunResult;
    try {
      runResult = await runApifyActorRun(
        batchLabel,
        actorSlug,
        apifyToken,
        buildMyActorRunInput(batch.map((g) => ({ cleanName: g.cleanName, location: g.location }))),
        requestStartedMs,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Apify lookup failed';
      if (err instanceof ApifyPlanError && !fatalError) {
        fatalError = msg;
      }
      for (const group of batch) {
        await persistTargetGroupOutcome(db, group, null, msg, outcomes, counters);
      }
      continue;
    }

    const prelimEvaluations = batch.map((group) => ({
      group,
      eval: evaluateMyActorTarget(runResult.datasetItems, '', group),
    }));

    const needsRunLog = prelimEvaluations.some(
      ({ eval: ev }) => ev.error === null && ev.candidates.length === 0,
    );
    const rawLog = needsRunLog ? await fetchApifyRunLog(runResult.runId, apifyToken) : '';
    const finalEvaluations = needsRunLog
      ? batch.map((group) => ({
          group,
          eval: evaluateMyActorTarget(runResult.datasetItems, rawLog, group),
        }))
      : prelimEvaluations;

    const totalCandidates = finalEvaluations.reduce(
      (sum, entry) => sum + entry.eval.candidates.length,
      0,
    );
    const totalPhones = finalEvaluations.reduce(
      (sum, entry) => sum + entry.eval.candidates.reduce((s, c) => s + c.phones.length, 0),
      0,
    );

    console.info(
      `[apify-phone-lookup] ${batchLabel} actor=${actorSlug} runId=${runResult.runId} runStatus=${runResult.runStatus} targets=${batch.length} rawItems=${runResult.datasetItems.length} candidates=${totalCandidates} phones=${totalPhones} usageUsd=${runResult.usageTotalUsd ?? 'na'} durationMs=${runResult.durationMs} firstKeys=${runResult.firstKeys} logTail=${JSON.stringify(tailLogLines(rawLog))}`,
    );

    for (const entry of finalEvaluations) {
      if (fatalError) {
        await persistTargetGroupOutcome(db, entry.group, null, fatalError, outcomes, counters);
        continue;
      }

      let activeEval = entry.eval;

      if (activeEval.retryable && remainingBudgetMs(requestStartedMs) >= MIN_RETRY_BUDGET_MS) {
        const retryLabel = `retry postIds=${entry.group.items.map((it) => it.row.id).join(',')}`;
        console.warn(
          `[apify-phone-lookup] ${retryLabel} retrying after recoverable actor output: ${activeEval.error?.message ?? 'unknown'}`,
        );
        try {
          const retryRun = await runApifyActorRun(
            retryLabel,
            actorSlug,
            apifyToken,
            buildMyActorRunInput([{ cleanName: entry.group.cleanName, location: entry.group.location }]),
            requestStartedMs,
          );
          const retryPrelim = evaluateMyActorTarget(retryRun.datasetItems, '', entry.group);
          const retryNeedsLog =
            retryPrelim.error === null && retryPrelim.candidates.length === 0;
          const retryLog = retryNeedsLog
            ? await fetchApifyRunLog(retryRun.runId, apifyToken)
            : '';
          activeEval = retryNeedsLog
            ? evaluateMyActorTarget(retryRun.datasetItems, retryLog, entry.group)
            : retryPrelim;
        } catch (retryErr) {
          const retryError = retryErr instanceof Error ? retryErr : new Error('Apify retry failed');
          activeEval = { candidates: [], error: retryError, retryable: false };
        }
      }

      if (activeEval.error) {
        if (activeEval.error instanceof ApifyPlanError && !fatalError) {
          fatalError = activeEval.error.message;
        }
        await persistTargetGroupOutcome(
          db,
          entry.group,
          null,
          activeEval.error.message,
          outcomes,
          counters,
        );
      } else {
        await persistTargetGroupOutcome(
          db,
          entry.group,
          activeEval.candidates,
          null,
          outcomes,
          counters,
        );
      }
    }
  }

  return { fatalError, partialBudgetMsg };
}

async function runLegacyActorLookupAttempt(
  postId: number,
  actorSlug: string,
  apifyToken: string,
  query: string,
  expectedName: string,
  expectedLocation: string,
  requestStartedMs: number,
): Promise<RawPostPhoneCandidate[]> {
  const runResult = await runApifyActorRun(
    `postId=${postId}`,
    actorSlug,
    apifyToken,
    buildActorRunInput(actorSlug, query),
    requestStartedMs,
  );

  const candidates = parseApifyPersonResults(runResult.datasetItems, {
    expectedName,
    expectedLocation,
  });
  const wirelessCount = candidates.reduce((acc, c) => acc + c.phones.length, 0);

  const rawLog = wirelessCount === 0 ? await fetchApifyRunLog(runResult.runId, apifyToken) : '';
  const logTail = tailLogLines(rawLog);

  console.info(
    `[apify-phone-lookup] postId=${postId} runId=${runResult.runId} runStatus=${runResult.runStatus} statusMsg=${JSON.stringify(runResult.statusMsg)} rawItems=${runResult.datasetItems.length} candidates=${candidates.length} wireless=${wirelessCount} usageUsd=${runResult.usageTotalUsd ?? 'na'} durationMs=${runResult.durationMs} firstKeys=${runResult.firstKeys} logTail=${JSON.stringify(logTail)}`,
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

async function runLegacyActorLookup(
  postId: number,
  actorSlug: string,
  apifyToken: string,
  query: string,
  expectedName: string,
  expectedLocation: string,
  requestStartedMs: number,
): Promise<RawPostPhoneCandidate[]> {
  try {
    return await runLegacyActorLookupAttempt(
      postId,
      actorSlug,
      apifyToken,
      query,
      expectedName,
      expectedLocation,
      requestStartedMs,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (
      /placeholder 555-01xx|unrelated profile\(s\)/i.test(msg) &&
      remainingBudgetMs(requestStartedMs) >= MIN_RETRY_BUDGET_MS
    ) {
      console.warn(`[apify-phone-lookup] postId=${postId} retrying after bad actor payload: ${msg}`);
      return await runLegacyActorLookupAttempt(
        postId,
        actorSlug,
        apifyToken,
        query,
        expectedName,
        expectedLocation,
        requestStartedMs,
      );
    }
    throw err;
  }
}

Deno.serve(async (req: Request) => {
  const requestStartedMs = Date.now();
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
  const queue: QueuedLookupItem[] = [];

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

  const counters = { found: 0, notFound: 0, errors: 0 };
  const outcomes: LookupOutcome[] = [];
  let fatalError: string | null = null;
  let partialBudgetMsg: string | null = null;

  if (isCustomMyActor(actorSlug)) {
    const batchOutcome = await runCustomActorBatches(
      db,
      actorSlug,
      apifyToken,
      queue,
      requestStartedMs,
      outcomes,
      counters,
    );
    fatalError = batchOutcome.fatalError;
    partialBudgetMsg = batchOutcome.partialBudgetMsg;
  } else {
    const CONCURRENCY = actorSlug.startsWith('scrapeunblocker~') ? 1 : 3;
    for (let i = 0; i < queue.length; i += CONCURRENCY) {
      if (fatalError) break;
      if (remainingBudgetMs(requestStartedMs) < MIN_START_BUDGET_MS) {
        partialBudgetMsg = `Processed ${outcomes.length} of ${queue.length} posts before request timeout guard; run the remaining posts next.`;
        break;
      }

      const batch = queue.slice(i, i + CONCURRENCY);
      await Promise.all(
        batch.map(async ({ row, query, cleanName, location }) => {
          if (fatalError) return;
          const group: TargetGroup = {
            key: `${cleanName.toLowerCase()}|${location.toLowerCase()}`,
            cleanName,
            location,
            items: [{ row, query, cleanName, location }],
          };
          try {
            const candidates = await runLegacyActorLookup(
              row.id,
              actorSlug,
              apifyToken,
              query,
              cleanName,
              location,
              requestStartedMs,
            );
            await persistTargetGroupOutcome(db, group, candidates, null, outcomes, counters);
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Apify lookup failed';
            if (err instanceof ApifyPlanError && !fatalError) {
              fatalError = msg;
            }
            await persistTargetGroupOutcome(db, group, null, msg, outcomes, counters);
          }
        }),
      );
    }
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
      found: counters.found,
      not_found: counters.notFound,
      moved_not_found: 0,
      skipped_not_qualified: skippedNotQualified,
      skipped_no_location: skippedNoLocation,
      errors: counters.errors,
    },
  });

  return json({
    ok: !fatalError,
    actor: actorSlug,
    checked: outcomes.length,
    found: counters.found,
    notFound: counters.notFound,
    movedNotFound: 0,
    skippedNotQualified,
    skippedNoLocation,
    errors: counters.errors,
    error:
      fatalError ??
      partialBudgetMsg ??
      (counters.errors > 0 && counters.found === 0 && counters.notFound === 0
        ? outcomes[0]?.phone_lookup_error
        : undefined),
    results: outcomes,
  });
});
