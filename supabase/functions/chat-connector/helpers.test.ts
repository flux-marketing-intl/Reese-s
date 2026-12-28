import {
  ALLOWED_FROM_STATUS_FOR_TARGET,
  HttpError,
  MAX_INGEST_MESSAGES,
  MAX_MESSAGE_BODY_CHARS,
  MAX_REQUEST_BYTES,
  MAX_UPLOAD_ATTACHMENT_BYTES,
  deduplicateConversationMessages,
  isOutboxTransitionAllowed,
  normalizeUsPhone,
  readJsonBodyWithinLimit,
  resolveMessageOrigin,
  sanitizeReactions,
  sha256Hex,
  sniffImageFormat,
  timingSafeEqualHex,
  validateClaimOutboxPayload,
  validateDownloadAttachmentPayload,
  validateHeartbeatPayload,
  validateIngestPayload,
  validateReportOutboxPayload,
  validateUploadAttachmentPayload,
  verifyConnectorKey,
  type ChatOutboxStatus,
  type ReportOutboxTargetStatus,
} from './helpers.ts';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

function assertEqual<T>(actual: T, expected: T, msg: string): void {
  if (actual !== expected) {
    throw new Error(`${msg}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

async function assertRejectsHttp(
  promise: Promise<unknown>,
  expectedStatus: number,
  msg: string,
): Promise<void> {
  let thrown: unknown = null;
  try {
    await promise;
  } catch (err) {
    thrown = err;
  }
  assert(thrown instanceof HttpError, `${msg}: expected HttpError`);
  assertEqual((thrown as HttpError).status, expectedStatus, `${msg} status`);
}

function assertThrowsHttp(fn: () => unknown, expectedStatus: number, msg: string): void {
  let thrown: unknown = null;
  try {
    fn();
  } catch (err) {
    thrown = err;
  }
  assert(thrown instanceof HttpError, `${msg}: expected HttpError`);
  assertEqual((thrown as HttpError).status, expectedStatus, `${msg} status`);
}

Deno.test('verifyConnectorKey validates SHA-256 hex in constant time', async () => {
  const secretKey = 'super-secret-connector-key';
  const digest = await sha256Hex(secretKey);
  assertEqual(digest.length, 64, 'sha256 hex length');

  const valid = await verifyConnectorKey(secretKey, digest);
  assertEqual(valid.ok, true, 'exact key passes');

  const upperExpected = await verifyConnectorKey(secretKey, digest.toUpperCase());
  assertEqual(upperExpected.ok, true, 'uppercase expected hash normalizes cleanly');

  const missing = await verifyConnectorKey(null, digest);
  assertEqual(missing.ok, false, 'missing key fails');
  if (!missing.ok) assertEqual(missing.status, 401, 'missing key returns 401');

  const blank = await verifyConnectorKey('   ', digest);
  assertEqual(blank.ok, false, 'blank key fails');
  if (!blank.ok) assertEqual(blank.status, 401, 'blank key returns 401');

  const wrong = await verifyConnectorKey('wrong-key', digest);
  assertEqual(wrong.ok, false, 'wrong key fails');
  if (!wrong.ok) assertEqual(wrong.status, 401, 'wrong key returns 401');

  const badServerConfig = await verifyConnectorKey(secretKey, 'not-a-sha256');
  assertEqual(badServerConfig.ok, false, 'invalid server secret hash fails');
  if (!badServerConfig.ok) assertEqual(badServerConfig.status, 500, 'invalid server config returns 500');

  assertEqual(timingSafeEqualHex('abcd', 'abcd'), true, 'equal hex matches');
  assertEqual(timingSafeEqualHex('abcd', 'abce'), false, 'mismatch hex fails');
  assertEqual(timingSafeEqualHex('abcd', 'abc'), false, 'different length fails');
  assertEqual(timingSafeEqualHex('', ''), false, 'empty string fails');
});

Deno.test('normalizeUsPhone handles US NANP variants and rejects invalid numbers', () => {
  assertEqual(normalizeUsPhone('(512) 555-0142'), '+15125550142', '10-digit formatted');
  assertEqual(normalizeUsPhone('1-512-555-0142'), '+15125550142', '11-digit with 1 prefix');
  assertEqual(normalizeUsPhone('+15125550142'), '+15125550142', 'already E.164');
  assertEqual(normalizeUsPhone('0125550142'), null, 'area code starting with 0 rejected');
  assertEqual(normalizeUsPhone('5121550142'), null, 'exchange starting with 1 rejected');
  assertEqual(normalizeUsPhone('+44 7700 900077'), null, 'UK number rejected');
  assertEqual(normalizeUsPhone(null), null, 'null rejected');
  assertEqual(normalizeUsPhone(''), null, 'empty rejected');
});

Deno.test('readJsonBodyWithinLimit enforces 1 MB cap across content-length and stream', async () => {
  const validReq = new Request('http://localhost/fn', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'whitelist' }),
  });
  const parsed = await readJsonBodyWithinLimit(validReq);
  assertEqual(parsed.action, 'whitelist', 'valid json object parses');

  const invalidJsonReq = new Request('http://localhost/fn', {
    method: 'POST',
    body: '{not-json',
  });
  await assertRejectsHttp(readJsonBodyWithinLimit(invalidJsonReq), 400, 'invalid json rejected');

  const headerOversizeReq = new Request('http://localhost/fn', {
    method: 'POST',
    headers: { 'Content-Length': String(MAX_REQUEST_BYTES + 1) },
    body: '{}',
  });
  await assertRejectsHttp(readJsonBodyWithinLimit(headerOversizeReq), 413, 'content-length > 1MB');

  const streamOversizeReq = new Request('http://localhost/fn', {
    method: 'POST',
    body: new Uint8Array(MAX_REQUEST_BYTES + 10),
  });
  await assertRejectsHttp(readJsonBodyWithinLimit(streamOversizeReq), 413, 'stream > 1MB');
});

Deno.test('validateHeartbeatPayload & validateClaimOutboxPayload enforce field constraints', () => {
  const hb = validateHeartbeatPayload({ state: 'connected', detail: 'Phone ready' });
  assertEqual(hb.state, 'connected', 'state trimmed');
  assertEqual(hb.detail, 'Phone ready', 'detail captured');

  assertThrowsHttp(() => validateHeartbeatPayload({ state: '   ' }), 400, 'blank state');
  assertThrowsHttp(() => validateHeartbeatPayload({ state: 'ok', detail: 123 }), 400, 'non-string detail');

  assertEqual(validateClaimOutboxPayload({}), 5, 'default limit is 5');
  assertEqual(validateClaimOutboxPayload({ limit: 1 }), 1, 'min limit 1 accepted');
  assertEqual(validateClaimOutboxPayload({ limit: 10 }), 10, 'max limit 10 accepted');
  assertThrowsHttp(() => validateClaimOutboxPayload({ limit: 0 }), 400, 'limit 0 rejected');
  assertThrowsHttp(() => validateClaimOutboxPayload({ limit: 11 }), 400, 'limit 11 rejected');
  assertThrowsHttp(() => validateClaimOutboxPayload({ limit: 2.5 }), 400, 'float limit rejected');
});

Deno.test('validateIngestPayload enforces 200-message and 20000-char limits + schema', () => {
  const valid = validateIngestPayload({
    backfill: true,
    conversations: [
      {
        phone: '(512) 555-0142',
        bridge_conversation_id: '  conv-1 ',
        protocol: 'rcs',
        messages: [
          {
            bridge_message_id: 'msg-1',
            direction: 'incoming',
            body: 'Hello!',
            attachments: [{ name: 'photo.jpg', mime: 'image/jpeg', size: 1234 }],
            status: 'delivered',
            origin: '',
            sent_at: '2026-12-11T10:00:00Z',
          },
        ],
      },
    ],
  });
  assertEqual(valid.backfill, true, 'backfill preserved');
  assertEqual(valid.conversations[0].bridge_conversation_id, 'conv-1', 'bridge_conversation_id trimmed');
  assertEqual(valid.conversations[0].messages[0].sent_at, '2026-12-11T10:00:00.000Z', 'ISO date normalized');

  const tooManyMsgs = Array.from({ length: MAX_INGEST_MESSAGES + 1 }, (_, idx) => ({
    bridge_message_id: `m-${idx}`,
    direction: 'incoming',
    body: 'hi',
    attachments: [],
    status: 'received',
    origin: '',
    sent_at: '2026-12-11T10:00:00Z',
  }));
  assertThrowsHttp(
    () =>
      validateIngestPayload({
        conversations: [
          { phone: '+15125550142', bridge_conversation_id: 'c1', protocol: 'sms', messages: tooManyMsgs },
        ],
      }),
    400,
    '201 messages rejected',
  );

  assertThrowsHttp(
    () =>
      validateIngestPayload({
        conversations: [
          {
            phone: '+15125550142',
            bridge_conversation_id: 'c1',
            protocol: 'sms',
            messages: [
              {
                bridge_message_id: 'm1',
                direction: 'outgoing',
                body: 'x'.repeat(MAX_MESSAGE_BODY_CHARS + 1),
                attachments: [],
                status: 'sent',
                origin: 'phone',
                sent_at: '2026-12-11T10:00:00Z',
              },
            ],
          },
        ],
      }),
    400,
    '>20000 chars rejected',
  );

  assertThrowsHttp(
    () =>
      validateIngestPayload({
        conversations: [
          {
            phone: '+15125550142',
            bridge_conversation_id: 'c1',
            protocol: 'whatsapp',
            messages: [],
          },
        ],
      }),
    400,
    'invalid protocol rejected',
  );
});

Deno.test('resolveMessageOrigin and deduplicateConversationMessages protect integrity', () => {
  const validIds = new Set(['11111111-1111-1111-1111-111111111111']);

  const verifiedCrm = resolveMessageOrigin(
    'crm',
    '11111111-1111-1111-1111-111111111111',
    validIds,
  );
  assertEqual(verifiedCrm.origin, 'crm', 'matching outbox keeps origin=crm');
  assertEqual(
    verifiedCrm.outbox_id,
    '11111111-1111-1111-1111-111111111111',
    'matching outbox keeps outbox_id',
  );

  const spoofedCrm = resolveMessageOrigin(
    'crm',
    '22222222-2222-2222-2222-222222222222',
    validIds,
  );
  assertEqual(spoofedCrm.origin, 'phone', 'unmatched outbox downgrades crm to phone');
  assertEqual(spoofedCrm.outbox_id, null, 'unmatched outbox clears outbox_id');

  const missingOutbox = resolveMessageOrigin('crm', null, validIds);
  assertEqual(missingOutbox.origin, 'phone', 'null outbox downgrades crm to phone');

  const incoming = resolveMessageOrigin('', '11111111-1111-1111-1111-111111111111', validIds);
  assertEqual(incoming.origin, '', 'non-crm keeps empty origin');
  assertEqual(incoming.outbox_id, null, 'non-crm does not attach outbox_id');

  const deduped = deduplicateConversationMessages([
    { bridge_message_id: 'm1', status: 'queued' },
    { bridge_message_id: 'm2', status: 'sent' },
    { bridge_message_id: 'm1', status: 'delivered' },
  ]);
  assertEqual(deduped.length, 2, 'duplicate bridge_message_id collapsed');
  assertEqual(deduped[0].status, 'delivered', 'latest status preserved');
});

Deno.test('report_outbox validates payloads and enforces exact transition rules', () => {
  const validId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const parsed = validateReportOutboxPayload({
    id: validId.toUpperCase(),
    status: 'confirmed',
    detail: 'Delivered by carrier',
    bridge_conversation_id: 'bridge-42',
  });
  assertEqual(parsed.id, validId, 'UUID normalized lowercase');
  assertEqual(parsed.status, 'confirmed', 'target status accepted');
  assertEqual(parsed.bridge_conversation_id, 'bridge-42', 'bridge_conversation_id kept');

  assertThrowsHttp(
    () => validateReportOutboxPayload({ id: 'bad-id', status: 'confirmed' }),
    400,
    'invalid UUID rejected',
  );
  assertThrowsHttp(
    () => validateReportOutboxPayload({ id: validId, status: 'canceled' }),
    400,
    'canceled not allowed via report_outbox',
  );

  const expectedMatrix: Array<[ChatOutboxStatus, ReportOutboxTargetStatus, boolean]> = [
    ['queued', 'accepted', false],
    ['queued', 'confirmed', false],
    ['queued', 'rejected', false],
    ['queued', 'ambiguous', false],

    ['sending', 'accepted', true],
    ['sending', 'confirmed', true],
    ['sending', 'rejected', true],
    ['sending', 'ambiguous', true],

    ['accepted', 'accepted', false],
    ['accepted', 'confirmed', true],
    ['accepted', 'rejected', true],
    ['accepted', 'ambiguous', true],

    ['ambiguous', 'accepted', false],
    ['ambiguous', 'confirmed', true],
    ['ambiguous', 'rejected', true],
    ['ambiguous', 'ambiguous', false],

    ['confirmed', 'accepted', false],
    ['confirmed', 'confirmed', false],
    ['confirmed', 'rejected', false],
    ['confirmed', 'ambiguous', false],

    ['rejected', 'accepted', false],
    ['rejected', 'confirmed', false],
    ['rejected', 'rejected', false],
    ['rejected', 'ambiguous', false],

    ['canceled', 'accepted', false],
    ['canceled', 'confirmed', false],
    ['canceled', 'rejected', false],
    ['canceled', 'ambiguous', false],
  ];

  for (const [from, to, expected] of expectedMatrix) {
    assertEqual(
      isOutboxTransitionAllowed(from, to),
      expected,
      `transition ${from} -> ${to}`,
    );
    assertEqual(
      ALLOWED_FROM_STATUS_FOR_TARGET[to].includes(from),
      expected,
      `lookup map ${from} -> ${to}`,
    );
  }
});

Deno.test('ingest attachment metadata and upload_attachment validate storage fields and image bytes', () => {
  const withStorage = validateIngestPayload({
    conversations: [
      {
        phone: '+15125550142',
        bridge_conversation_id: 'c1',
        protocol: 'rcs',
        messages: [
          {
            bridge_message_id: 'm1',
            direction: 'incoming',
            body: '',
            attachments: [
              {
                attachment_id: 'att-1',
                name: 'photo.jpg',
                mime: 'image/jpeg',
                size: 42100,
                storage_path: '15125550142/0123456789abcdef0123456789abcdef.jpg',
                width: 600,
                height: 450,
              },
            ],
            status: 'delivered',
            origin: '',
            sent_at: '2026-12-25T10:00:00Z',
          },
        ],
      },
    ],
  });
  assertEqual(
    withStorage.conversations[0].messages[0].attachments[0].storage_path,
    '15125550142/0123456789abcdef0123456789abcdef.jpg',
    'valid storage_path retained',
  );

  assertThrowsHttp(
    () =>
      validateIngestPayload({
        conversations: [
          {
            phone: '+15125550142',
            bridge_conversation_id: 'c1',
            protocol: 'rcs',
            messages: [
              {
                bridge_message_id: 'm1',
                direction: 'incoming',
                body: '',
                attachments: [{ storage_path: '../secret.jpg' }],
                status: 'delivered',
                origin: '',
                sent_at: '2026-12-25T10:00:00Z',
              },
            ],
          },
        ],
      }),
    400,
    'path traversal storage_path rejected',
  );

  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const jpegB64 = btoa(String.fromCharCode(...jpegBytes));
  const parsedUpload = validateUploadAttachmentPayload({
    phone: '(512) 555-0142',
    attachment_id: 'att-xyz',
    data_base64: jpegB64,
  });
  assertEqual(parsedUpload.mime, 'image/jpeg', 'JPEG magic bytes detected');
  assertEqual(parsedUpload.ext, 'jpg', 'JPEG ext chosen');
  assertEqual(parsedUpload.bytes.byteLength, jpegBytes.byteLength, 'decoded byte length');

  assertEqual(
    sniffImageFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))?.mime,
    'image/png',
    'PNG magic sniff',
  );
  assertEqual(
    sniffImageFormat(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))?.mime,
    'image/gif',
    'GIF89a magic sniff',
  );
  assertEqual(
    sniffImageFormat(
      new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]),
    )?.mime,
    'image/webp',
    'WebP magic sniff',
  );

  assertThrowsHttp(
    () =>
      validateUploadAttachmentPayload({
        phone: '+15125550142',
        attachment_id: 'att-bad',
        data_base64: btoa('<html><script>alert(1)</script></html>'),
      }),
    400,
    'non-image bytes rejected',
  );

  const huge = new Uint8Array(MAX_UPLOAD_ATTACHMENT_BYTES + 1);
  huge[0] = 0xff;
  huge[1] = 0xd8;
  huge[2] = 0xff;
  let hugeBin = '';
  for (let i = 0; i < huge.length; i++) hugeBin += String.fromCharCode(huge[i]);
  assertThrowsHttp(
    () =>
      validateUploadAttachmentPayload({
        phone: '+15125550142',
        attachment_id: 'att-huge',
        data_base64: btoa(hugeBin),
      }),
    413,
    'oversize binary rejected',
  );

  const dlValid = validateDownloadAttachmentPayload({
    storage_path: 'outbound/11111111-1111-1111-1111-111111111111/photo.jpg',
  });
  assertEqual(
    dlValid.storage_path,
    'outbound/11111111-1111-1111-1111-111111111111/photo.jpg',
    'valid outbound download path accepted',
  );
  assertThrowsHttp(
    () => validateDownloadAttachmentPayload({ storage_path: 'outbound/../secret.jpg' }),
    400,
    'traversal download path rejected',
  );
  assertThrowsHttp(
    () => validateDownloadAttachmentPayload({ storage_path: 'outbound/uid/script.svg' }),
    400,
    'unsupported extension rejected',
  );

  const reactionIngest = validateIngestPayload({
    conversations: [
      {
        phone: '+15125550142',
        bridge_conversation_id: 'c1',
        protocol: 'rcs',
        messages: [
          {
            bridge_message_id: 'm1',
            direction: 'outgoing',
            body: 'Hello',
            attachments: [],
            reactions: [
              { emoji: '👍', count: 1, from_me: false, from_contact: true },
              { emoji: '👍', count: 1, from_me: true, from_contact: false },
            ],
            status: 'outgoing_delivered',
            origin: 'crm',
            sent_at: '2026-12-28T15:12:16Z',
          },
        ],
      },
    ],
  });
  const parsedReactions = reactionIngest.conversations[0].messages[0].reactions;
  assertEqual(parsedReactions.length, 1, 'duplicate emojis merged cleanly');
  assertEqual(parsedReactions[0].count, 2, 'merged reaction count');
  assertEqual(parsedReactions[0].from_me, true, 'from_me preserved');
  assertEqual(parsedReactions[0].from_contact, true, 'from_contact preserved');

  assertEqual(sanitizeReactions(undefined).length, 0, 'missing reactions defaults empty');
  assertThrowsHttp(() => sanitizeReactions([{ emoji: '   ' }]), 400, 'blank emoji rejected');
});
