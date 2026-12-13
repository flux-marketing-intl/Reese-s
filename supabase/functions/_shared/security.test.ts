import {
  buildCorsHeaders,
  checkInMemoryRateLimit,
  handlePreflightOrForbiddenOrigin,
  isOriginAllowed,
  rateLimitExceededResponse,
  resetInMemoryRateLimitsForTest,
} from './security.ts';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

function assertEqual<T>(actual: T, expected: T, msg: string): void {
  if (actual !== expected) {
    throw new Error(`${msg}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

Deno.test('CORS never returns wildcard and enforces ALLOWED_ORIGINS', () => {
  const env = { ALLOWED_ORIGINS: 'https://reeses-crm.vercel.app,https://crm.example.com' };

  const allowedWeb = isOriginAllowed('https://reeses-crm.vercel.app', { env });
  assertEqual(allowedWeb.allowed, true, 'configured vercel origin allowed');
  assertEqual(allowedWeb.originHeader, 'https://reeses-crm.vercel.app', 'exact origin reflected');

  const evilWeb = isOriginAllowed('https://evil-attacker.vercel.app', { env });
  assertEqual(evilWeb.allowed, false, 'other vercel subdomain rejected');
  assertEqual(evilWeb.originHeader, null, 'no ACAO header on rejected origin');

  const wildcardIgnored = isOriginAllowed('https://anything.com', {
    env: { ALLOWED_ORIGINS: '*' },
  });
  assertEqual(wildcardIgnored.allowed, false, 'explicit * in ALLOWED_ORIGINS is ignored');

  const localhostDev = isOriginAllowed('http://localhost:5173', { env });
  assertEqual(localhostDev.allowed, true, 'localhost dev origin allowed by default');

  const localhostDisabled = isOriginAllowed('http://localhost:5173', {
    env: { ...env, ALLOW_LOCALHOST_CORS: 'false' },
  });
  assertEqual(localhostDisabled.allowed, false, 'localhost rejected when disabled');

  const nonBrowser = isOriginAllowed(null, { env });
  assertEqual(nonBrowser.allowed, true, 'non-browser caller allowed without origin header');
  assertEqual(nonBrowser.originHeader, null, 'non-browser gets no wildcard header');

  const reqOptionsAllowed = new Request('http://localhost/fn', {
    method: 'OPTIONS',
    headers: { Origin: 'https://reeses-crm.vercel.app' },
  });
  const built = buildCorsHeaders(reqOptionsAllowed, { env });
  assertEqual(built.allowed, true, 'preflight allowed');
  assertEqual(built.headers['Access-Control-Allow-Origin'], 'https://reeses-crm.vercel.app', 'preflight origin matches');
  assert(built.headers['Access-Control-Allow-Origin'] !== '*', 'never uses wildcard *');
});

Deno.test('Extension and serverOnly CORS modes isolate non-web endpoints', () => {
  const env = { ALLOWED_ORIGINS: 'https://reeses-crm.vercel.app' };
  const extOrigin = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';

  const extOnIngest = isOriginAllowed(extOrigin, { env, allowChromeExtensions: true });
  assertEqual(extOnIngest.allowed, true, 'chrome-extension origin allowed for ingest');

  const evilWebOnIngest = isOriginAllowed('https://evil.com', { env, allowChromeExtensions: true });
  assertEqual(evilWebOnIngest.allowed, false, 'random website rejected on ingest');

  const evilOnServerOnly = new Request('http://localhost/fn', {
    method: 'POST',
    headers: { Origin: 'https://evil.com' },
  });
  const blocked = handlePreflightOrForbiddenOrigin(evilOnServerOnly, { env, serverOnly: true });
  assert(blocked.earlyResponse !== null, 'browser origin blocked on serverOnly endpoint');
  assertEqual(blocked.earlyResponse?.status, 403, 'returns 403 on blocked origin');
});

Deno.test('In-memory rate limiter enforces quota and returns 429 Retry-After', async () => {
  resetInMemoryRateLimitsForTest();

  const first = checkInMemoryRateLimit('apify:user-1', 2, 60, 1000);
  const second = checkInMemoryRateLimit('apify:user-1', 2, 60, 2000);
  const third = checkInMemoryRateLimit('apify:user-1', 2, 60, 3000);

  assertEqual(first.allowed, true, '1st request allowed');
  assertEqual(first.remaining, 1, 'remaining decremented');
  assertEqual(second.allowed, true, '2nd request allowed');
  assertEqual(third.allowed, false, '3rd request blocked');
  assertEqual(third.retryAfterSeconds, 58, 'accurate retry-after window');

  const afterReset = checkInMemoryRateLimit('apify:user-1', 2, 60, 62_000);
  assertEqual(afterReset.allowed, true, 'window resets cleanly after 60s');

  const resp = rateLimitExceededResponse(third.retryAfterSeconds, { Vary: 'Origin' });
  assertEqual(resp.status, 429, 'returns 429 status');
  assertEqual(resp.headers.get('Retry-After'), '58', 'includes Retry-After header');
  const body = await resp.json() as { error?: string };
  assert(Boolean(body.error?.includes('Rate limit exceeded')), 'returns JSON error');
});
