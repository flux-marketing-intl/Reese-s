import { Buffer } from 'node:buffer';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createClient } from 'jsr:@supabase/supabase-js@2.121.0';
import {
  enforceRateLimit,
  getClientIpKey,
  handlePreflightOrForbiddenOrigin,
} from '../_shared/security.ts';
import { parseBusinesses } from './businesses.ts';

const MAX_BODY_BYTES = 256 * 1024;

Deno.serve(async (req) => {
  const { corsHeaders, earlyResponse } = handlePreflightOrForbiddenOrigin(req, {
    allowHeaders: 'content-type, x-api-key',
    allowChromeExtensions: true,
    serverOnly: true,
    env: { ALLOWED_EXTENSION_IDS: Deno.env.get('TECHNICIAN_INGEST_EXTENSION_IDS') },
  });
  if (earlyResponse) return earlyResponse;

  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const providedKey = req.headers.get('x-api-key')?.trim() ?? '';
  if (!providedKey || providedKey.length > 256) return json({ error: 'Valid x-api-key required' }, 401);

  const ipLimit = await enforceRateLimit(
    null,
    { bucket: `technician-ingest:ip:${getClientIpKey(req)}`, maxRequests: 90, windowSeconds: 60 },
    corsHeaders,
  );
  if (ipLimit) return ipLimit;

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return json({ error: 'Ingestion is unavailable' }, 503);
  const client = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { data: settings, error: settingsError } = await client.from('settings')
    .select('ingest_api_key_hash').eq('id', 1).maybeSingle();
  if (settingsError) return json({ error: 'Ingestion is unavailable' }, 503);

  const keyHash = settings?.ingest_api_key_hash ?? '';
  if (!/^[a-f0-9]{64}$/i.test(keyHash) || !timingSafeEqual(
    createHash('sha256').update(providedKey).digest(),
    Buffer.from(keyHash, 'hex'),
  )) {
    return json({ error: 'Invalid ingestion key' }, 401);
  }

  const rateLimit = await enforceRateLimit(
    { rpc: async (name, args) => client.rpc(name, args) },
    { bucket: 'technician-ingest:global', maxRequests: 60, windowSeconds: 60 },
    corsHeaders,
  );
  if (rateLimit) return rateLimit;

  if (Number(req.headers.get('content-length')) > MAX_BODY_BYTES) {
    return json({ error: 'Import body is too large' }, 413);
  }
  let payload: unknown;
  try {
    const body = await req.arrayBuffer();
    if (body.byteLength > MAX_BODY_BYTES) return json({ error: 'Import body is too large' }, 413);
    payload = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return json({ error: 'Invalid JSON payload' }, 400);
  }
  if ((payload as { test?: unknown } | null)?.test === true) return json({ ok: true, test: true });

  let businesses;
  try {
    businesses = parseBusinesses(payload);
  } catch (error) {
    return json({ error: (error as Error).message }, 400);
  }

  const { data: changed, error } = await client.rpc('import_technician_businesses', {
    p_businesses: businesses,
  });
  if (error) {
    console.error('[ingest-technician-business] save failed', error.code);
    return json({ error: 'Businesses could not be saved' }, 500);
  }

  return json({ ok: true, received: businesses.length, changed, unchanged: businesses.length - changed });
});
