export interface CorsPolicyOptions {
  allowHeaders?: string;
  allowMethods?: string;
  /** Chrome extension ingestion endpoint: allow chrome-extension://<id> origins (never arbitrary websites). */
  allowChromeExtensions?: boolean;
  /** Internal / daemon-only endpoint: disallow browser origins unless explicitly in ALLOWED_ORIGINS. */
  serverOnly?: boolean;
  /** Optional explicit env map override for deterministic unit testing. */
  env?: Record<string, string | undefined>;
}

const DEFAULT_ALLOW_HEADERS = 'authorization, x-client-info, apikey, content-type';
const LOCAL_DEV_ORIGIN_RE = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/i;
const CHROME_EXT_ORIGIN_RE = /^chrome-extension:\/\/([a-p]{32})$/i;

function readEnv(key: string, envOverride?: Record<string, string | undefined>): string {
  if (envOverride && Object.prototype.hasOwnProperty.call(envOverride, key)) {
    return (envOverride[key] ?? '').trim();
  }
  const denoEnv = (globalThis as { Deno?: { env?: { get(k: string): string | undefined } } }).Deno?.env;
  return (denoEnv?.get(key) ?? '').trim();
}

function normalizeOrigin(origin: string): string | null {
  try {
    const u = new URL(origin);
    if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'chrome-extension:') {
      return null;
    }
    return `${u.protocol}//${u.host}`.toLowerCase();
  } catch {
    return null;
  }
}

function getConfiguredOriginSet(envOverride?: Record<string, string | undefined>): Set<string> {
  const rawList = [
    readEnv('ALLOWED_ORIGINS', envOverride),
    readEnv('SITE_URL', envOverride),
  ]
    .filter(Boolean)
    .join(',');

  const allowed = new Set<string>();
  for (const part of rawList.split(',')) {
    const trimmed = part.trim();
    if (!trimmed || trimmed === '*') continue;
    const norm = normalizeOrigin(trimmed);
    if (norm) allowed.add(norm);
  }
  return allowed;
}

function getConfiguredExtensionIds(envOverride?: Record<string, string | undefined>): Set<string> | null {
  const raw = readEnv('ALLOWED_EXTENSION_IDS', envOverride);
  if (!raw) return null;
  const ids = new Set<string>();
  for (const part of raw.split(',')) {
    const trimmed = part.trim().toLowerCase();
    if (/^[a-p]{32}$/.test(trimmed)) ids.add(trimmed);
  }
  return ids;
}

export function isOriginAllowed(
  rawOrigin: string | null,
  options: CorsPolicyOptions = {},
): { allowed: boolean; originHeader: string | null } {
  if (!rawOrigin || !rawOrigin.trim()) {
    // Non-browser caller (curl, pg_net, PC connector, Edge-to-Edge): no CORS wildcard needed.
    return { allowed: true, originHeader: null };
  }

  const trimmed = rawOrigin.trim();
  const normalized = normalizeOrigin(trimmed);
  if (!normalized) {
    return { allowed: false, originHeader: null };
  }

  const configuredOrigins = getConfiguredOriginSet(options.env);
  if (configuredOrigins.has(normalized)) {
    return { allowed: true, originHeader: trimmed };
  }

  if (options.allowChromeExtensions) {
    const extMatch = normalized.match(CHROME_EXT_ORIGIN_RE);
    if (extMatch) {
      const allowIds = getConfiguredExtensionIds(options.env);
      if (!allowIds || allowIds.has(extMatch[1].toLowerCase())) {
        return { allowed: true, originHeader: trimmed };
      }
      return { allowed: false, originHeader: null };
    }
  }

  if (!options.serverOnly) {
    const allowLocalhost = readEnv('ALLOW_LOCALHOST_CORS', options.env).toLowerCase() !== 'false';
    if (allowLocalhost && LOCAL_DEV_ORIGIN_RE.test(normalized)) {
      return { allowed: true, originHeader: trimmed };
    }
  }

  return { allowed: false, originHeader: null };
}

export function buildCorsHeaders(
  req: Request,
  options: CorsPolicyOptions = {},
): { allowed: boolean; headers: Record<string, string> } {
  const originCheck = isOriginAllowed(req.headers.get('origin'), options);
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': options.allowHeaders ?? DEFAULT_ALLOW_HEADERS,
    'Access-Control-Allow-Methods': options.allowMethods ?? 'POST, OPTIONS',
    Vary: 'Origin',
  };
  if (originCheck.allowed && originCheck.originHeader) {
    headers['Access-Control-Allow-Origin'] = originCheck.originHeader;
  }
  return { allowed: originCheck.allowed, headers };
}

export function handlePreflightOrForbiddenOrigin(
  req: Request,
  options: CorsPolicyOptions = {},
): { corsHeaders: Record<string, string>; earlyResponse: Response | null } {
  const { allowed, headers } = buildCorsHeaders(req, options);
  if (!allowed) {
    return {
      corsHeaders: headers,
      earlyResponse: new Response(JSON.stringify({ error: 'Origin not allowed' }), {
        status: 403,
        headers: { ...headers, 'Content-Type': 'application/json' },
      }),
    };
  }
  if (req.method === 'OPTIONS') {
    return {
      corsHeaders: headers,
      earlyResponse: new Response('ok', { headers }),
    };
  }
  return { corsHeaders: headers, earlyResponse: null };
}

export function getClientIpKey(req: Request): string {
  const raw =
    req.headers.get('cf-connecting-ip') ??
    req.headers.get('x-real-ip') ??
    (req.headers.get('x-forwarded-for') ?? '').split(',')[0] ??
    '';
  const cleaned = raw.trim().slice(0, 64);
  return cleaned || 'unknown';
}

interface LocalBucket {
  count: number;
  windowStartMs: number;
}

const localRateBuckets = new Map<string, LocalBucket>();

export function checkInMemoryRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowSeconds: number,
  nowMs = Date.now(),
): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  const windowMs = Math.max(1, windowSeconds) * 1000;
  const max = Math.max(1, maxRequests);

  if (localRateBuckets.size > 500) {
    for (const [k, b] of localRateBuckets) {
      if (nowMs - b.windowStartMs >= windowMs) {
        localRateBuckets.delete(k);
      }
    }
  }

  const existing = localRateBuckets.get(bucketKey);
  if (!existing || nowMs - existing.windowStartMs >= windowMs) {
    localRateBuckets.set(bucketKey, { count: 1, windowStartMs: nowMs });
    return { allowed: true, remaining: max - 1, retryAfterSeconds: 0 };
  }

  existing.count += 1;
  if (existing.count > max) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((existing.windowStartMs + windowMs - nowMs) / 1000),
    );
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }

  return {
    allowed: true,
    remaining: Math.max(0, max - existing.count),
    retryAfterSeconds: 0,
  };
}

export function resetInMemoryRateLimitsForTest(): void {
  localRateBuckets.clear();
}

export function rateLimitExceededResponse(
  retryAfterSeconds: number,
  corsHeaders: Record<string, string>,
): Response {
  return new Response(
    JSON.stringify({
      error: `Rate limit exceeded. Try again in ${retryAfterSeconds}s.`,
    }),
    {
      status: 429,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json',
        'Retry-After': String(Math.max(1, retryAfterSeconds)),
        'X-RateLimit-Remaining': '0',
      },
    },
  );
}

export interface RateLimitCheckClient {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): Promise<{
    data: Array<{ allowed?: boolean; retry_after_seconds?: number }> | null;
    error: { code?: string; message?: string } | null;
  }>;
}

export async function enforceRateLimit(
  client: RateLimitCheckClient | null,
  params: { bucket: string; maxRequests: number; windowSeconds: number },
  corsHeaders: Record<string, string>,
): Promise<Response | null> {
  const localCheck = checkInMemoryRateLimit(
    params.bucket,
    params.maxRequests,
    params.windowSeconds,
  );
  if (!localCheck.allowed) {
    return rateLimitExceededResponse(localCheck.retryAfterSeconds, corsHeaders);
  }

  if (!client) {
    return null;
  }

  try {
    const { data, error } = await client.rpc('check_edge_rate_limit', {
      p_key: params.bucket,
      p_max_requests: params.maxRequests,
      p_window_seconds: params.windowSeconds,
    });

    if (error) {
      // Fail open to in-memory isolate limiter only if the migration RPC has not been applied yet.
      if (error.code === 'PGRST202' || error.code === '42883') {
        return null;
      }
      console.warn(`[rate-limit] rpc_error code=${error.code ?? 'unknown'}`);
      return null;
    }

    const row = Array.isArray(data) ? data[0] : null;
    if (row && row.allowed === false) {
      return rateLimitExceededResponse(row.retry_after_seconds ?? params.windowSeconds, corsHeaders);
    }
  } catch {
    // Keep endpoint available if transient DB rate-limit lookup fails after isolate guard passed
  }

  return null;
}
