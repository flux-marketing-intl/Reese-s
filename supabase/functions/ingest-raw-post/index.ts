import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  enforceRateLimit,
  getClientIpKey,
  handlePreflightOrForbiddenOrigin,
} from '../_shared/security.ts';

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
    { bucket: `ingest:ip:${getClientIpKey(req)}`, maxRequests: 120, windowSeconds: 60 },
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
    .select('ingest_api_key_hash, included_keywords')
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
    adminClient,
    { bucket: 'ingest:global', maxRequests: 60, windowSeconds: 60 },
    corsHeaders,
  );
  if (rateLimited) return rateLimited;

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

  const rawItems: Record<string, unknown>[] = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as Record<string, unknown>).posts)
      ? ((payload as Record<string, unknown>).posts as Record<string, unknown>[])
      : payload && typeof payload === 'object'
        ? [payload as Record<string, unknown>]
        : [];

  if (rawItems.length === 0) {
    return json({ error: 'No posts supplied' }, 400);
  }
  if (rawItems.length > 100) {
    return json({ error: 'Maximum 100 posts per request' }, 400);
  }

  const keywords = Array.isArray(settingsRow.included_keywords) ? settingsRow.included_keywords : [];
  const nowIso = new Date().toISOString();

  const rows = [];
  for (const item of rawItems) {
    const postText = String(item.post_text ?? item.postText ?? '').trim();
    const postLink = String(item.post_link ?? item.postLink ?? '').trim();
    if (!postText || !postLink) {
      return json({ error: 'Each post requires non-empty post_text and post_link' }, 400);
    }

    const rawKeyword = String(
      item.included_keyword ?? item.includedKeyword ?? item.matchedKeywords ?? '',
    ).trim();
    const computedKeyword = rawKeyword || matchKeyword(postText, keywords);

    rows.push({
      name: String(item.name ?? '').trim(),
      area: String(item.area ?? '').trim(),
      post_text: postText,
      post_link: postLink,
      post_images: normalizeImageList(item.post_images ?? item.postImages),
      status: 'New',
      section: 'All Posts',
      posted_at: parseIsoOrNull(item.posted_at ?? item.postedAt),
      captured_at: parseIsoOrNull(item.captured_at ?? item.capturedAt) ?? nowIso,
      included_keyword: computedKeyword,
      account: String(item.account ?? item.accountUsed ?? '').trim(),
      account_area: String(item.account_area ?? item.accountArea ?? '').trim(),
    });
  }

  let inserted = 0;
  let flaggedDuplicates = 0;
  let skippedRetries = 0;

  // Process rows sequentially so the first occurrence in a batch becomes the original
  // and subsequent canonical/detail matches see it in the BEFORE INSERT trigger.
  for (const row of rows) {
    const { data: ins, error: upsertErr } = await adminClient
      .from('raw_posts')
      .upsert(row, { onConflict: 'post_link', ignoreDuplicates: true })
      .select('id, duplicate_detected');

    if (upsertErr) {
      return json({ error: upsertErr.message }, 500);
    }

    if (ins && ins.length > 0) {
      inserted++;
      if (ins[0].duplicate_detected) {
        flaggedDuplicates++;
      }
    } else {
      skippedRetries++;
    }
  }

  return json({
    ok: true,
    received: rows.length,
    inserted,
    flagged_duplicates: flaggedDuplicates,
    skipped_retries: skippedRetries,
  });
});
