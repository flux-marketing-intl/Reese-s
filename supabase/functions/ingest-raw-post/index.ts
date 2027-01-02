import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { runAiClassificationEngine } from '../_shared/ai-classifier.ts';
import { extractUsPhonesFromText, isIncompletePersonName } from '../_shared/phone-extract.ts';
import {
  enforceRateLimit,
  getClientIpKey,
  handlePreflightOrForbiddenOrigin,
} from '../_shared/security.ts';

declare const EdgeRuntime: { waitUntil?: (promise: Promise<unknown>) => void } | undefined;

type AdminClient = ReturnType<typeof createClient>;

const STATE_SUFFIX_RE = /,\s*[A-Z]{2}$/;
const PROFILE_ID_RE = /^\/profile\/([A-Za-z0-9_-]+)/;

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function matchKeyword(postText: string, keywords: string[]): string {
  if (!postText || !keywords.length) return '';
  const lower = postText.toLowerCase();
  const sorted = [...keywords]
    .map((k) => k.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  for (const kw of sorted) {
    if (lower.includes(kw.toLowerCase())) {
      return kw;
    }
  }
  return '';
}

function parseIsoOrNull(val: unknown): string | null {
  if (typeof val !== 'string' || !val.trim()) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function toFiniteCount(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

function sanitizeRunStats(raw: unknown, accountArea: string, runId: string): Record<string, unknown> {
  const s = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    runId: runId || null,
    accountArea: accountArea || null,
    scanned: toFiniteCount(s.scanned),
    matched: toFiniteCount(s.matched),
    excluded: toFiniteCount(s.excluded),
    notMatching: toFiniteCount(s.notMatching),
    duplicate: toFiniteCount(s.duplicate),
    sent: toFiniteCount(s.sent),
    pending: toFiniteCount(s.pending),
    failed: toFiniteCount(s.failed),
    areasPending: toFiniteCount(s.areasPending),
  };
}

function normalizeImageList(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of val) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      if (
        /(?:^|\.)nextdoor\.com$/i.test(parsed.hostname) &&
        /\/post_photos\//i.test(parsed.pathname)
      ) {
        parsed.search = '';
        parsed.hash = '';
      }
      const href = parsed.toString();
      if (!seen.has(href)) {
        seen.add(href);
        out.push(href);
      }
    } catch {
      // Ignore malformed image URL
    }
  }
  return out;
}

function canonicalizeProfileUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
  try {
    const parsed = new URL(rawUrl.trim(), 'https://nextdoor.com');
    const match = (parsed.pathname || '').match(PROFILE_ID_RE);
    if (!match || !match[1]) return '';
    return `https://nextdoor.com/profile/${match[1]}/`;
  } catch {
    return '';
  }
}

interface SanitizedProfilePhone {
  number: string;
  e164: string;
  count: number;
  sources: string[];
}

function sanitizeProfilePhones(raw: unknown): SanitizedProfilePhone[] {
  if (!Array.isArray(raw)) return [];
  const byE164 = new Map<string, SanitizedProfilePhone>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const rawNumber = String(obj.number ?? obj.e164 ?? '').trim();
    const digits = rawNumber.replace(/\D/g, '');
    const tenDigits = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
    if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(tenDigits)) continue;
    const area = tenDigits.slice(0, 3);
    const exchange = tenDigits.slice(3, 6);
    const subscriber = tenDigits.slice(6, 10);
    const e164 = `+1${tenDigits}`;
    const number = `(${area}) ${exchange}-${subscriber}`;
    const countNum = Math.max(1, Math.min(999, Math.floor(Number(obj.count) || 1)));
    const rawSources = Array.isArray(obj.sources)
      ? obj.sources.map((s) => String(s ?? '').trim()).filter(Boolean)
      : [];

    const existing = byE164.get(e164);
    if (existing) {
      existing.count += countNum;
      for (const s of rawSources) {
        if (!existing.sources.includes(s)) existing.sources.push(s);
      }
    } else {
      byE164.set(e164, {
        number,
        e164,
        count: countNum,
        sources: Array.from(new Set(rawSources)),
      });
    }
  }
  return Array.from(byE164.values()).sort((a, b) => b.count - a.count);
}

interface SanitizedHistoricalArea {
  area: string;
  neighborhoodName: string;
  count: number;
  lastSeenText: string;
}

function sanitizeHistoricalAreas(raw: unknown): SanitizedHistoricalArea[] {
  if (!Array.isArray(raw)) return [];
  const byKey = new Map<string, SanitizedHistoricalArea>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const area = String(obj.area ?? '').trim().slice(0, 120);
    if (!area) continue;
    const neighborhoodName = String(obj.neighborhoodName ?? obj.neighborhood_name ?? '').trim().slice(0, 120);
    const count = Math.max(1, Math.min(999, Math.floor(Number(obj.count) || 1)));
    const lastSeenText = String(obj.lastSeenText ?? obj.last_seen_text ?? '').trim().slice(0, 60);
    const key = area.toLowerCase();
    const existing = byKey.get(key);
    if (existing) {
      existing.count += count;
      if (!existing.neighborhoodName && neighborhoodName) existing.neighborhoodName = neighborhoodName;
      if (!existing.lastSeenText && lastSeenText) existing.lastSeenText = lastSeenText;
    } else {
      byKey.set(key, { area, neighborhoodName, count, lastSeenText });
    }
  }
  return Array.from(byKey.values());
}

function runInBackground(task: Promise<unknown>): void {
  try {
    if (typeof EdgeRuntime !== 'undefined' && typeof EdgeRuntime?.waitUntil === 'function') {
      EdgeRuntime.waitUntil(
        task.catch((err) => console.error('[ingest-raw-post] background task failed', err)),
      );
      return;
    }
  } catch {
    // Fallback below
  }
  task.catch((err) => console.error('[ingest-raw-post] background task failed', err));
}

async function classifyRunPendingPosts(
  adminClient: AdminClient,
  openAiKey: string,
  mmRunId: string,
): Promise<void> {
  if (!openAiKey || !mmRunId) return;
  for (let pass = 0; pass < 4; pass++) {
    const res = await runAiClassificationEngine(adminClient, openAiKey, {
      mode: 'next_pending',
      limit: 50,
      section: 'All Posts',
      filters: { mm_run_id: mmRunId },
      claimedBy: null,
      claimSource: 'auto',
    });
    if (res.noPending || res.failedBatches > 0 || res.analyzed === 0) {
      break;
    }
  }
}

Deno.serve(async (req: Request) => {
  const { corsHeaders, earlyResponse } = handlePreflightOrForbiddenOrigin(req, {
    allowHeaders: 'authorization, x-client-info, apikey, content-type, x-api-key',
    allowChromeExtensions: true,
  });
  if (earlyResponse) return earlyResponse;

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  const ipLimited = await enforceRateLimit(
    null,
    { bucket: `ingest:ip:${getClientIpKey(req)}`, maxRequests: 360, windowSeconds: 60 },
    corsHeaders,
  );
  if (ipLimited) return ipLimited;

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: 'Server environment is missing Supabase credentials' }, 500);
  }

  const rawAuth = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  const providedKey = ((req.headers.get('x-api-key') ?? '').trim() || rawAuth).trim();
  if (!providedKey) {
    return json({ error: 'Missing x-api-key header' }, 401);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: settingsRow, error: settingsErr } = await adminClient
    .from('settings')
    .select('ingest_api_key_hash, included_keywords, ai_auto_enabled, ai_auto_consecutive_failures')
    .eq('id', 1)
    .single();

  if (settingsErr || !settingsRow?.ingest_api_key_hash) {
    return json({ error: 'Ingestion key is not configured' }, 401);
  }

  const providedHash = await sha256Hex(providedKey);
  if (!timingSafeEqual(providedHash, settingsRow.ingest_api_key_hash)) {
    return json({ error: 'Invalid API key' }, 401);
  }

  const rateLimited = await enforceRateLimit(
    { rpc: async (name, args) => await adminClient.rpc(name, args) },
    { bucket: 'ingest:global', maxRequests: 300, windowSeconds: 60 },
    corsHeaders,
  );
  if (rateLimited) return rateLimited;

  const openAiKey = Deno.env.get('OPENAI_API_KEY') ?? '';
  const aiActive = Boolean(
    settingsRow.ai_auto_enabled &&
      (settingsRow.ai_auto_consecutive_failures ?? 0) < 5 &&
      openAiKey,
  );
  const aiDisabledReason = !settingsRow.ai_auto_enabled
    ? 'auto_ai_disabled'
    : (settingsRow.ai_auto_consecutive_failures ?? 0) >= 5
      ? 'ai_circuit_breaker'
      : !openAiKey
        ? 'missing_openai_key'
        : null;

  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return json({ error: 'Invalid JSON payload' }, 400);
  }

  // Allow M&M's extension "Test connection" probe without inserting a post row
  if (
    payload &&
    typeof payload === 'object' &&
    !Array.isArray(payload) &&
    (payload as Record<string, unknown>).test === true
  ) {
    return json({ ok: true, test: true, message: 'Test connection succeeded (not stored)' });
  }

  // Handle M&M's extension run-completion signal so Reese's tracks finished runs and resolves profile IDs
  if (
    payload &&
    typeof payload === 'object' &&
    !Array.isArray(payload) &&
    String((payload as Record<string, unknown>).event ?? '').trim() === 'run_completed'
  ) {
    const body = payload as Record<string, unknown>;
    const ixProfileIdInput = String(body.profileId ?? body.ixProfileId ?? '').trim();
    const profileNameInput = String(body.profileName ?? body.accountUsed ?? '').trim();
    const accountAreaInput = String(body.accountArea ?? '').trim();
    const runIdInput = String(body.runId ?? '').trim();
    const completedAt = parseIsoOrNull(body.completedAt) ?? new Date().toISOString();

    if (!ixProfileIdInput && !profileNameInput) {
      return json({ error: 'profileId or profileName is required for run_completed' }, 400);
    }

    let matchedProfile: { id: string; ix_profile_id: string; profile_name: string } | null = null;
    if (ixProfileIdInput) {
      const { data: byId } = await adminClient
        .from('browser_profiles')
        .select('id, ix_profile_id, profile_name')
        .eq('ix_profile_id', ixProfileIdInput)
        .maybeSingle();
      if (byId) matchedProfile = byId;
    }

    if (!matchedProfile && profileNameInput) {
      const { data: candidates } = await adminClient
        .from('browser_profiles')
        .select('id, ix_profile_id, profile_name, is_active, last_launched_at')
        .ilike('profile_name', escapeLikePattern(profileNameInput))
        .order('is_active', { ascending: false })
        .order('last_launched_at', { ascending: false, nullsFirst: false })
        .limit(10);

      const targetLower = profileNameInput.toLowerCase();
      const exact = (candidates ?? []).find(
        (row) => String(row.profile_name ?? '').trim().toLowerCase() === targetLower,
      );
      if (exact) {
        matchedProfile = {
          id: exact.id,
          ix_profile_id: exact.ix_profile_id,
          profile_name: exact.profile_name,
        };
      }
    }

    const sanitizedStats = sanitizeRunStats(body.stats, accountAreaInput, runIdInput);

    if (matchedProfile) {
      const { error: updErr } = await adminClient
        .from('browser_profiles')
        .update({
          last_completed_at: completedAt,
          last_run_stats: sanitizedStats,
        })
        .eq('id', matchedProfile.id);

      if (updErr) {
        return json({ error: updErr.message }, 500);
      }

      try {
        await adminClient.from('activity_log').insert({
          actor_name: matchedProfile.profile_name || profileNameInput || 'Extension',
          action: 'profile_run_completed',
          entity_type: 'browser_profile',
          entity_id: String(matchedProfile.id),
          details: {
            profile_name: matchedProfile.profile_name,
            ix_profile_id: matchedProfile.ix_profile_id,
            completed_at: completedAt,
            stats: sanitizedStats,
          },
        });
      } catch {
        // Non-blocking audit log insert
      }
    }

    return json({
      ok: true,
      event: 'run_completed',
      matched: Boolean(matchedProfile),
      profileId: matchedProfile?.id ?? null,
      ixProfileId: matchedProfile?.ix_profile_id ?? (ixProfileIdInput || null),
      profileName: matchedProfile?.profile_name ?? profileNameInput,
      completedAt,
    });
  }

  // Handle M&M's extension Qualified queue polling (AI progress + Qualified posts needing detail/profile check)
  if (
    payload &&
    typeof payload === 'object' &&
    !Array.isArray(payload) &&
    String((payload as Record<string, unknown>).event ?? '').trim() === 'check_qualified_queue'
  ) {
    const body = payload as Record<string, unknown>;
    const runIdInput = String(body.runId ?? body.run_id ?? '').trim();
    if (!runIdInput) {
      return json({ error: 'runId is required for check_qualified_queue' }, 400);
    }

    const claimLimit = Math.max(1, Math.min(25, Math.floor(Number(body.limit ?? 10) || 10)));

    const { data: pendingAiRows, error: pendingAiErr } = await adminClient
      .from('raw_posts')
      .select('id, post_text')
      .eq('mm_run_id', runIdInput)
      .eq('status', 'New')
      .eq('duplicate_detected', false)
      .eq('section', 'All Posts')
      .limit(200);

    if (pendingAiErr) {
      return json({ error: pendingAiErr.message }, 500);
    }

    const eligiblePendingIds = (pendingAiRows ?? [])
      .filter((row) => String(row.post_text ?? '').trim().length >= 20)
      .map((row) => Number(row.id));

    if (aiActive && eligiblePendingIds.length > 0) {
      const { data: activeClaims } = await adminClient
        .from('raw_post_ai_claims')
        .select('post_id')
        .in('post_id', eligiblePendingIds)
        .gte('expires_at', new Date().toISOString());

      const claimedSet = new Set((activeClaims ?? []).map((c) => Number(c.post_id)));
      const hasUnclaimed = eligiblePendingIds.some((id) => !claimedSet.has(id));
      if (hasUnclaimed) {
        runInBackground(classifyRunPendingPosts(adminClient, openAiKey, runIdInput));
      }
    }

    const { data: qualifiedRows, error: qualifiedErr } = await adminClient
      .from('raw_posts')
      .select(
        'id, post_link, canonical_post_id, name, area, neighborhood_name, post_text, post_images, status, section, enrichment_status',
      )
      .eq('mm_run_id', runIdInput)
      .eq('status', 'Qualified')
      .eq('duplicate_detected', false)
      .neq('section', 'Duplicate')
      .eq('enrichment_status', 'pending')
      .order('id', { ascending: true })
      .limit(claimLimit);

    if (qualifiedErr) {
      return json({ error: qualifiedErr.message }, 500);
    }

    const leads = (qualifiedRows ?? []).map((row) => ({
      rawPostId: row.id,
      postLink: row.post_link,
      postId: row.canonical_post_id || '',
      name: row.name || '',
      area: row.area || '',
      neighborhoodName: row.neighborhood_name || '',
      postText: row.post_text || '',
      postImages: Array.isArray(row.post_images) ? row.post_images : [],
      status: row.status,
      section: row.section,
    }));

    const pendingAiCount = aiActive ? eligiblePendingIds.length : 0;
    return json({
      ok: true,
      event: 'check_qualified_queue',
      runId: runIdInput,
      aiEnabled: aiActive,
      aiDisabledReason,
      pendingAiCount,
      done: !aiActive || pendingAiCount === 0,
      leads,
    });
  }

  // Handle M&M's extension enrichment submission (full post text, images, neighborhood, profile link, phones & historical areas)
  if (
    payload &&
    typeof payload === 'object' &&
    !Array.isArray(payload) &&
    String((payload as Record<string, unknown>).event ?? '').trim() === 'submit_qualified_enrichment'
  ) {
    const body = payload as Record<string, unknown>;
    const rawPostIdNum = Number(body.rawPostId ?? body.raw_post_id ?? 0);
    const postLinkInput = String(body.postLink ?? body.post_link ?? '').trim();
    const rawStatus = String(body.enrichmentStatus ?? body.enrichment_status ?? 'completed').trim();
    const allowedStatuses = new Set(['completed', 'missing_post', 'failed', 'skipped']);
    const enrichmentStatus = allowedStatuses.has(rawStatus) ? rawStatus : 'completed';

    if (!rawPostIdNum && !postLinkInput) {
      return json({ error: 'rawPostId or postLink is required for submit_qualified_enrichment' }, 400);
    }

    let existingQuery = adminClient
      .from('raw_posts')
      .select(
        'id, name, status, post_link, post_text, area, neighborhood_name, post_images, author_profile_url, section, section_changed_by_name, enrichment_status, profile_phone_numbers',
      );
    existingQuery = rawPostIdNum > 0
      ? existingQuery.eq('id', rawPostIdNum)
      : existingQuery.eq('post_link', postLinkInput);

    const { data: existingRow, error: fetchErr } = await existingQuery.maybeSingle();
    if (fetchErr) {
      return json({ error: fetchErr.message }, 500);
    }
    if (!existingRow) {
      return json({ ok: true, event: 'submit_qualified_enrichment', matched: false });
    }

    const nowIso = new Date().toISOString();
    const enrichmentError = String(body.enrichmentError ?? body.enrichment_error ?? '').trim() || null;
    const updatePatch: Record<string, unknown> = {
      enrichment_status: enrichmentStatus,
      enrichment_error: enrichmentStatus === 'completed' ? null : enrichmentError,
      enriched_at: nowIso,
    };

    let movedBackToAllPosts = false;
    let movedToNumberNotFound = false;
    let nextSection = existingRow.section;

    if (enrichmentStatus === 'completed') {
      const existingText = String(existingRow.post_text ?? '').trim();
      const incomingText = String(body.postText ?? body.post_text ?? '').trim();
      const existingLooksTruncated = existingText.includes('\u2026') || /\.\.\.$/.test(existingText);
      if (incomingText && (!existingText || existingLooksTruncated || incomingText.length > existingText.length)) {
        updatePatch.post_text = incomingText;
      }

      const existingArea = String(existingRow.area ?? '').trim();
      const incomingArea = String(body.area ?? '').trim();
      if (
        incomingArea &&
        (!existingArea || STATE_SUFFIX_RE.test(incomingArea) || !STATE_SUFFIX_RE.test(existingArea))
      ) {
        updatePatch.area = incomingArea;
      }

      const incomingNeighborhood = String(
        body.neighborhoodName ?? body.neighborhood_name ?? '',
      ).trim();
      if (incomingNeighborhood) {
        updatePatch.neighborhood_name = incomingNeighborhood;
      }

      const mergedImages = normalizeImageList([
        ...(Array.isArray(existingRow.post_images) ? existingRow.post_images : []),
        ...(Array.isArray(body.postImages)
          ? body.postImages
          : Array.isArray(body.post_images)
            ? body.post_images
            : []),
      ]);
      updatePatch.post_images = mergedImages;

      const canonicalProfile = canonicalizeProfileUrl(
        body.authorProfileUrl ?? body.author_profile_url,
      );
      if (canonicalProfile) {
        updatePatch.author_profile_url = canonicalProfile;
      }

      const sanitizedPhones = sanitizeProfilePhones(
        body.profilePhoneNumbers ?? body.profile_phone_numbers,
      );
      const sanitizedHistorical = sanitizeHistoricalAreas(
        body.historicalAreas ?? body.historical_areas,
      );
      updatePatch.profile_phone_numbers = sanitizedPhones;
      updatePatch.historical_areas = sanitizedHistorical;
      updatePatch.profile_posts_scanned = toFiniteCount(
        body.profilePostsScanned ?? body.profile_posts_scanned,
      );

      const finalPostText = String(updatePatch.post_text ?? existingRow.post_text ?? '').trim();
      const hasAnyPhone =
        extractUsPhonesFromText(finalPostText).length > 0 || sanitizedPhones.length > 0;

      if (hasAnyPhone) {
        if (
          existingRow.section === 'Number Not Found' &&
          (existingRow.section_changed_by_name === 'System (AI · incomplete name, no phone)' ||
            existingRow.section_changed_by_name === 'System (profile enrichment · incomplete name, no phone)')
        ) {
          updatePatch.section = 'All Posts';
          updatePatch.section_changed_by_name = 'System (profile enrichment · phone found)';
          nextSection = 'All Posts';
          movedBackToAllPosts = true;
        }
      } else if (
        existingRow.status === 'Qualified' &&
        existingRow.section === 'All Posts' &&
        isIncompletePersonName(existingRow.name)
      ) {
        updatePatch.section = 'Number Not Found';
        updatePatch.section_changed_by_name = 'System (profile enrichment · incomplete name, no phone)';
        nextSection = 'Number Not Found';
        movedToNumberNotFound = true;
      }
    } else if (enrichmentStatus === 'missing_post') {
      const existingProfilePhones = Array.isArray(existingRow.profile_phone_numbers)
        ? existingRow.profile_phone_numbers.length
        : 0;
      const hasAnyPhone =
        extractUsPhonesFromText(existingRow.post_text).length > 0 || existingProfilePhones > 0;
      if (
        !hasAnyPhone &&
        existingRow.status === 'Qualified' &&
        existingRow.section === 'All Posts' &&
        isIncompletePersonName(existingRow.name)
      ) {
        updatePatch.section = 'Number Not Found';
        updatePatch.section_changed_by_name = 'System (profile enrichment · incomplete name, no phone)';
        nextSection = 'Number Not Found';
        movedToNumberNotFound = true;
      }
    }

    const { error: updateErr } = await adminClient
      .from('raw_posts')
      .update(updatePatch)
      .eq('id', existingRow.id);

    if (updateErr) {
      return json({ error: updateErr.message }, 500);
    }

    return json({
      ok: true,
      event: 'submit_qualified_enrichment',
      matched: true,
      rawPostId: existingRow.id,
      enrichmentStatus,
      section: nextSection,
      movedBackToAllPosts,
      movedToNumberNotFound,
    });
  }

  const requestBody = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : null;
  const batchVersion = requestBody?.batch_version === 1;
  const rawItems: unknown[] = Array.isArray(payload)
    ? payload
    : Array.isArray(requestBody?.posts)
      ? requestBody.posts
      : requestBody && !batchVersion ? [requestBody] : [];

  if (rawItems.length === 0) {
    return json({ error: 'No posts supplied' }, 400);
  }
  if (rawItems.length > 100) {
    return json({ error: 'Maximum 100 posts per request' }, 400);
  }

  type PostResult = {
    index: number;
    status: 'inserted' | 'already_received' | 'invalid' | 'retry';
    duplicate_detected: boolean;
  };

  const keywords = Array.isArray(settingsRow.included_keywords) ? settingsRow.included_keywords : [];
  const batchRunId = String(requestBody?.runId ?? requestBody?.run_id ?? '').trim();
  const batchRunIds = new Set<string>();
  const nowIso = new Date().toISOString();
  const indexes: number[] = [];
  const rows = [];
  const results: PostResult[] = [];

  for (const [index, raw] of rawItems.entries()) {
    const item = raw && typeof raw === 'object' && !Array.isArray(raw)
      ? raw as Record<string, unknown>
      : null;
    const postText = String(item?.post_text ?? item?.postText ?? '').trim();
    const postLink = String(item?.post_link ?? item?.postLink ?? '').trim();
    if (!item || !postText || !postLink) {
      if (!batchVersion) {
        return json({ error: 'Each post requires non-empty post_text and post_link' }, 400);
      }
      results.push({ index, status: 'invalid', duplicate_detected: false });
      continue;
    }

    const rawKeyword = String(
      item.included_keyword ?? item.includedKeyword ?? item.matchedKeywords ?? '',
    ).trim();
    const itemRunId = String(item.run_id ?? item.runId ?? batchRunId).trim();
    const itemNeighborhood = String(
      item.neighborhood_name ?? item.neighborhoodName ?? '',
    ).trim();
    if (itemRunId) {
      batchRunIds.add(itemRunId);
    }

    indexes.push(index);
    rows.push({
      name: String(item.name ?? '').trim(),
      area: String(item.area ?? '').trim(),
      neighborhood_name: itemNeighborhood || null,
      post_text: postText,
      post_link: postLink,
      post_images: normalizeImageList(item.post_images ?? item.postImages),
      posted_at: parseIsoOrNull(item.posted_at ?? item.postedAt),
      captured_at: parseIsoOrNull(item.captured_at ?? item.capturedAt) ?? nowIso,
      included_keyword: rawKeyword || matchKeyword(postText, keywords),
      account: String(item.account ?? item.accountUsed ?? '').trim(),
      account_area: String(item.account_area ?? item.accountArea ?? '').trim(),
      mm_run_id: itemRunId || null,
    });
  }

  if (rows.length) {
    const { data, error } = await adminClient.rpc('ingest_raw_post_batch', { p_posts: rows });
    if (error) {
      console.error('[ingest-raw-post] batch failed', { code: error.code, size: rows.length });
      return json({ error: 'Could not store posts. Retry delivery.' }, 503);
    }
    if (!Array.isArray(data) || data.length !== rows.length) {
      return json({ error: 'Could not confirm all post results. Retry delivery.' }, 503);
    }

    const seen = new Set<number>();
    for (const item of data) {
      const index = indexes[item?.item_index];
      const status = item?.status;
      if (!Number.isInteger(item?.item_index) || index === undefined || seen.has(index) ||
        !['inserted', 'already_received', 'invalid', 'retry'].includes(status) ||
        typeof item?.duplicate_detected !== 'boolean') {
        return json({ error: 'Could not confirm all post results. Retry delivery.' }, 503);
      }
      seen.add(index);
      results.push({ index, status, duplicate_detected: item.duplicate_detected });
    }
  }

  if (!batchVersion) {
    if (results.some((result) => result.status === 'retry')) {
      return json({ error: 'Could not store all posts. Retry delivery.' }, 503);
    }
    if (results.some((result) => result.status === 'invalid')) {
      return json({ error: 'A post contains invalid data' }, 400);
    }
  }

  const inserted = results.filter((result) => result.status === 'inserted');
  const hasNewEligible = inserted.some((result) => !result.duplicate_detected);
  if (aiActive && hasNewEligible && batchRunIds.size > 0) {
    for (const runIdToClassify of batchRunIds) {
      runInBackground(classifyRunPendingPosts(adminClient, openAiKey, runIdToClassify));
    }
  }

  return json({
    ok: true,
    received: rawItems.length,
    inserted: inserted.length,
    flagged_duplicates: inserted.filter((result) => result.duplicate_detected).length,
    skipped_retries: results.filter((result) => result.status === 'already_received').length,
    ...(batchVersion ? { batch_version: 1, results: results.sort((a, b) => a.index - b.index) } : {}),
  });
});
