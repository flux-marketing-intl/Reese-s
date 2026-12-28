export const MAX_REQUEST_BYTES = 1_048_576; // 1 MB
export const MAX_UPLOAD_ATTACHMENT_BYTES = 524_288; // 512 KB binary (~683 KB base64)
export const MAX_INGEST_MESSAGES = 200;
export const MAX_REACTIONS_PER_MESSAGE = 50;
export const MAX_MESSAGE_BODY_CHARS = 20_000;
export const DEFAULT_CLAIM_LIMIT = 5;
export const MAX_CLAIM_LIMIT = 10;

export type ChatProtocol = 'rcs' | 'sms' | 'unknown';
export type ChatDirection = 'incoming' | 'outgoing';
export type ChatOrigin = '' | 'crm' | 'phone';
export type ChatOutboxStatus =
  | 'queued'
  | 'sending'
  | 'accepted'
  | 'confirmed'
  | 'rejected'
  | 'ambiguous'
  | 'canceled';
export type ReportOutboxTargetStatus = 'accepted' | 'confirmed' | 'rejected' | 'ambiguous';

export type SupportedImageMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';

export interface ValidatedAttachment {
  attachment_id?: string;
  name?: string;
  mime?: string;
  size?: number;
  storage_path?: string;
  width?: number;
  height?: number;
}

export interface ValidatedUploadAttachmentPayload {
  raw_phone: string;
  attachment_id: string;
  bytes: Uint8Array;
  mime: SupportedImageMime;
  ext: 'jpg' | 'png' | 'webp' | 'gif';
}

export interface ValidatedDownloadAttachmentPayload {
  storage_path: string;
}

export interface ValidatedReaction {
  emoji: string;
  count: number;
  from_me: boolean;
  from_contact: boolean;
}

export interface ValidatedIngestMessage {
  bridge_message_id: string;
  direction: ChatDirection;
  body: string;
  attachments: ValidatedAttachment[];
  reactions: ValidatedReaction[];
  status: string;
  origin: ChatOrigin;
  outbox_id: string | null;
  sent_at: string;
}

export interface ValidatedIngestConversation {
  raw_phone: string;
  bridge_conversation_id: string | null;
  protocol: ChatProtocol;
  messages: ValidatedIngestMessage[];
}

export interface ValidatedIngestPayload {
  backfill: boolean;
  conversations: ValidatedIngestConversation[];
}

export interface ValidatedHeartbeatPayload {
  state: string;
  detail: string;
}

export interface ValidatedReportOutboxPayload {
  id: string;
  status: ReportOutboxTargetStatus;
  detail?: string;
  bridge_conversation_id: string | null;
}

export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const VALID_PROTOCOLS = new Set<string>(['rcs', 'sms', 'unknown']);
const VALID_DIRECTIONS = new Set<string>(['incoming', 'outgoing']);
const VALID_ORIGINS = new Set<string>(['', 'crm', 'phone']);
const VALID_REPORT_STATUSES = new Set<string>(['accepted', 'confirmed', 'rejected', 'ambiguous']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const STORAGE_PATH_RE = /^[a-zA-Z0-9][a-zA-Z0-9/_-]{2,200}\.(jpg|jpeg|png|webp|gif)$/i;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Allowed status transitions for report_outbox:
 *   sending   -> accepted | confirmed | rejected | ambiguous
 *   accepted  -> confirmed | rejected | ambiguous
 *   ambiguous -> confirmed | rejected
 */
export const ALLOWED_FROM_STATUS_FOR_TARGET: Record<
  ReportOutboxTargetStatus,
  readonly ChatOutboxStatus[]
> = {
  accepted: ['sending'],
  confirmed: ['sending', 'accepted', 'ambiguous'],
  rejected: ['sending', 'accepted', 'ambiguous'],
  ambiguous: ['sending', 'accepted'],
};

export function isOutboxTransitionAllowed(
  fromStatus: ChatOutboxStatus,
  toStatus: ReportOutboxTargetStatus,
): boolean {
  return ALLOWED_FROM_STATUS_FOR_TARGET[toStatus].includes(fromStatus);
}

export async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function verifyConnectorKey(
  providedKey: string | null | undefined,
  expectedSha256Hex: string | null | undefined,
): Promise<{ ok: true } | { ok: false; status: 401 | 500; error: string }> {
  const key = (providedKey ?? '').trim();
  if (!key) {
    return { ok: false, status: 401, error: 'Missing x-connector-key header' };
  }

  const expected = (expectedSha256Hex ?? '').trim().toLowerCase();
  if (!SHA256_HEX_RE.test(expected)) {
    return { ok: false, status: 500, error: 'Connector key hash is not configured' };
  }

  const providedHash = await sha256Hex(key);
  if (!timingSafeEqualHex(providedHash, expected)) {
    return { ok: false, status: 401, error: 'Invalid connector key' };
  }

  return { ok: true };
}

/**
 * Normalizes a US NANP phone number to +1XXXXXXXXXX, mirroring public.chat_normalize_us_phone.
 */
export function normalizeUsPhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const digits = raw.replace(/\D/g, '');
  if (/^[2-9][0-9]{2}[2-9][0-9]{6}$/.test(digits)) return `+1${digits}`;
  if (/^1[2-9][0-9]{2}[2-9][0-9]{6}$/.test(digits)) return `+${digits}`;
  return null;
}

export function isValidUuid(val: unknown): val is string {
  return typeof val === 'string' && UUID_RE.test(val.trim());
}

export async function readJsonBodyWithinLimit(
  req: Request,
  maxBytes = MAX_REQUEST_BYTES,
): Promise<Record<string, unknown>> {
  const contentLengthHeader = req.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new HttpError(413, 'Request body exceeds 1 MB limit');
    }
  }

  if (!req.body) {
    throw new HttpError(400, 'Request body is required');
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new HttpError(413, 'Request body exceeds 1 MB limit');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) {
    throw new HttpError(400, 'Request body is required');
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(combined));
  } catch {
    throw new HttpError(400, 'Invalid JSON payload');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'Request body must be a JSON object');
  }

  return parsed as Record<string, unknown>;
}

export function validateHeartbeatPayload(
  payload: Record<string, unknown>,
): ValidatedHeartbeatPayload {
  if (typeof payload.state !== 'string' || !payload.state.trim()) {
    throw new HttpError(400, 'heartbeat requires a non-empty state string');
  }
  const state = payload.state.trim();
  if (state.length > 100) {
    throw new HttpError(400, 'state exceeds maximum length of 100 characters');
  }

  let detail = '';
  if (payload.detail !== undefined && payload.detail !== null) {
    if (typeof payload.detail !== 'string') {
      throw new HttpError(400, 'detail must be a string');
    }
    detail = payload.detail.slice(0, 1000);
  }

  return { state, detail };
}

export function validateClaimOutboxPayload(payload: Record<string, unknown>): number {
  if (payload.limit === undefined || payload.limit === null) {
    return DEFAULT_CLAIM_LIMIT;
  }
  if (
    typeof payload.limit !== 'number' ||
    !Number.isInteger(payload.limit) ||
    payload.limit < 1 ||
    payload.limit > MAX_CLAIM_LIMIT
  ) {
    throw new HttpError(400, `limit must be an integer between 1 and ${MAX_CLAIM_LIMIT}`);
  }
  return payload.limit;
}

export function sanitizeAttachments(raw: unknown): ValidatedAttachment[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new HttpError(400, 'attachments must be an array');
  }
  const out: ValidatedAttachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new HttpError(400, 'Each attachment must be an object');
    }
    const obj = item as Record<string, unknown>;
    const clean: ValidatedAttachment = {};
    if (obj.attachment_id !== undefined && obj.attachment_id !== null) {
      if (typeof obj.attachment_id !== 'string') {
        throw new HttpError(400, 'attachment.attachment_id must be a string');
      }
      const id = obj.attachment_id.trim();
      if (id.length > 256) {
        throw new HttpError(400, 'attachment.attachment_id exceeds maximum length');
      }
      if (id) clean.attachment_id = id;
    }
    if (obj.name !== undefined && obj.name !== null) {
      if (typeof obj.name !== 'string') throw new HttpError(400, 'attachment.name must be a string');
      clean.name = obj.name;
    }
    if (obj.mime !== undefined && obj.mime !== null) {
      if (typeof obj.mime !== 'string') throw new HttpError(400, 'attachment.mime must be a string');
      clean.mime = obj.mime;
    }
    if (obj.size !== undefined && obj.size !== null) {
      if (typeof obj.size !== 'number' || !Number.isFinite(obj.size) || obj.size < 0) {
        throw new HttpError(400, 'attachment.size must be a non-negative number');
      }
      clean.size = obj.size;
    }
    if (obj.storage_path !== undefined && obj.storage_path !== null) {
      if (typeof obj.storage_path !== 'string') {
        throw new HttpError(400, 'attachment.storage_path must be a string');
      }
      const storagePath = obj.storage_path.trim();
      if (
        !storagePath ||
        storagePath.includes('..') ||
        storagePath.includes('//') ||
        !STORAGE_PATH_RE.test(storagePath)
      ) {
        throw new HttpError(400, 'attachment.storage_path is invalid');
      }
      clean.storage_path = storagePath;
    }
    if (obj.width !== undefined && obj.width !== null) {
      if (
        typeof obj.width !== 'number' ||
        !Number.isInteger(obj.width) ||
        obj.width < 1 ||
        obj.width > 16_384
      ) {
        throw new HttpError(400, 'attachment.width must be a positive integer');
      }
      clean.width = obj.width;
    }
    if (obj.height !== undefined && obj.height !== null) {
      if (
        typeof obj.height !== 'number' ||
        !Number.isInteger(obj.height) ||
        obj.height < 1 ||
        obj.height > 16_384
      ) {
        throw new HttpError(400, 'attachment.height must be a positive integer');
      }
      clean.height = obj.height;
    }
    out.push(clean);
  }
  return out;
}

export function sanitizeReactions(raw: unknown): ValidatedReaction[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new HttpError(400, 'reactions must be an array');
  }
  if (raw.length > MAX_REACTIONS_PER_MESSAGE) {
    throw new HttpError(400, `Maximum ${MAX_REACTIONS_PER_MESSAGE} reactions per message`);
  }
  const byEmoji = new Map<string, ValidatedReaction>();
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new HttpError(400, 'Each reaction must be an object');
    }
    const obj = item as Record<string, unknown>;
    if (typeof obj.emoji !== 'string' || !obj.emoji.trim()) {
      throw new HttpError(400, 'reaction.emoji must be a non-empty string');
    }
    const emoji = obj.emoji.trim();
    if (emoji.length > 32) {
      throw new HttpError(400, 'reaction.emoji exceeds maximum length');
    }

    let count = 1;
    if (obj.count !== undefined && obj.count !== null) {
      if (
        typeof obj.count !== 'number' ||
        !Number.isInteger(obj.count) ||
        obj.count < 1 ||
        obj.count > 1000
      ) {
        throw new HttpError(400, 'reaction.count must be a positive integer');
      }
      count = obj.count;
    }

    if (obj.from_me !== undefined && obj.from_me !== null && typeof obj.from_me !== 'boolean') {
      throw new HttpError(400, 'reaction.from_me must be a boolean');
    }
    if (
      obj.from_contact !== undefined &&
      obj.from_contact !== null &&
      typeof obj.from_contact !== 'boolean'
    ) {
      throw new HttpError(400, 'reaction.from_contact must be a boolean');
    }
    const fromMe = obj.from_me === true;
    const fromContact = obj.from_contact === true;

    const prev = byEmoji.get(emoji);
    if (prev) {
      prev.count = Math.min(1000, prev.count + count);
      prev.from_me = prev.from_me || fromMe;
      prev.from_contact = prev.from_contact || fromContact;
    } else {
      byEmoji.set(emoji, { emoji, count, from_me: fromMe, from_contact: fromContact });
    }
  }
  return Array.from(byEmoji.values());
}

export function sniffImageFormat(
  bytes: Uint8Array,
): { mime: SupportedImageMime; ext: 'jpg' | 'png' | 'webp' | 'gif' } | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' };
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return { mime: 'image/gif', ext: 'gif' };
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

export function decodeBase64Bytes(raw: string): Uint8Array {
  const cleaned = raw.replace(/\s+/g, '');
  if (!cleaned || cleaned.length % 4 !== 0 || !BASE64_RE.test(cleaned)) {
    throw new HttpError(400, 'data_base64 must be valid base64');
  }
  const maxEncodedLen = Math.ceil(MAX_UPLOAD_ATTACHMENT_BYTES / 3) * 4;
  if (cleaned.length > maxEncodedLen) {
    throw new HttpError(413, 'Attachment exceeds 512 KB compressed limit');
  }
  let binary: string;
  try {
    binary = atob(cleaned);
  } catch {
    throw new HttpError(400, 'data_base64 must be valid base64');
  }
  if (binary.length === 0) {
    throw new HttpError(400, 'Attachment data is empty');
  }
  if (binary.length > MAX_UPLOAD_ATTACHMENT_BYTES) {
    throw new HttpError(413, 'Attachment exceeds 512 KB compressed limit');
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function validateUploadAttachmentPayload(
  payload: Record<string, unknown>,
): ValidatedUploadAttachmentPayload {
  const rawPhone = typeof payload.phone === 'string' ? payload.phone.trim() : '';
  if (!rawPhone) {
    throw new HttpError(400, 'upload_attachment requires phone');
  }

  if (typeof payload.attachment_id !== 'string' || !payload.attachment_id.trim()) {
    throw new HttpError(400, 'upload_attachment requires a non-empty attachment_id');
  }
  const attachmentId = payload.attachment_id.trim();
  if (attachmentId.length > 256) {
    throw new HttpError(400, 'attachment_id exceeds maximum length');
  }

  if (typeof payload.data_base64 !== 'string' || !payload.data_base64.trim()) {
    throw new HttpError(400, 'upload_attachment requires data_base64');
  }
  const bytes = decodeBase64Bytes(payload.data_base64);
  const detected = sniffImageFormat(bytes);
  if (!detected) {
    throw new HttpError(400, 'Attachment data must be JPEG, PNG, WebP, or GIF');
  }

  return {
    raw_phone: rawPhone,
    attachment_id: attachmentId,
    bytes,
    mime: detected.mime,
    ext: detected.ext,
  };
}

export function validateDownloadAttachmentPayload(
  payload: Record<string, unknown>,
): ValidatedDownloadAttachmentPayload {
  if (typeof payload.storage_path !== 'string' || !payload.storage_path.trim()) {
    throw new HttpError(400, 'download_attachment requires storage_path');
  }
  const storagePath = payload.storage_path.trim();
  if (storagePath.includes('..') || storagePath.includes('//') || !STORAGE_PATH_RE.test(storagePath)) {
    throw new HttpError(400, 'attachment.storage_path is invalid');
  }
  return { storage_path: storagePath };
}

export function validateIngestPayload(payload: Record<string, unknown>): ValidatedIngestPayload {
  if (payload.backfill !== undefined && typeof payload.backfill !== 'boolean') {
    throw new HttpError(400, 'backfill must be a boolean');
  }
  const backfill = payload.backfill === true;

  if (!Array.isArray(payload.conversations)) {
    throw new HttpError(400, 'conversations array is required');
  }

  let totalMessages = 0;
  const conversations: ValidatedIngestConversation[] = [];

  for (const rawConv of payload.conversations) {
    if (!rawConv || typeof rawConv !== 'object' || Array.isArray(rawConv)) {
      throw new HttpError(400, 'Each conversation must be an object');
    }
    const conv = rawConv as Record<string, unknown>;

    const rawPhone = typeof conv.phone === 'string' ? conv.phone.trim() : '';

    let bridgeConvId: string | null = null;
    if (conv.bridge_conversation_id !== undefined && conv.bridge_conversation_id !== null) {
      if (typeof conv.bridge_conversation_id !== 'string') {
        throw new HttpError(400, 'bridge_conversation_id must be a string or null');
      }
      bridgeConvId = conv.bridge_conversation_id.trim() || null;
    }

    const rawProtocol = conv.protocol === undefined || conv.protocol === null ? 'unknown' : conv.protocol;
    if (typeof rawProtocol !== 'string' || !VALID_PROTOCOLS.has(rawProtocol)) {
      throw new HttpError(400, 'protocol must be one of rcs, sms, unknown');
    }
    const protocol = rawProtocol as ChatProtocol;

    if (!Array.isArray(conv.messages)) {
      throw new HttpError(400, 'Each conversation requires a messages array');
    }

    totalMessages += conv.messages.length;
    if (totalMessages > MAX_INGEST_MESSAGES) {
      throw new HttpError(400, `Maximum ${MAX_INGEST_MESSAGES} messages per ingest`);
    }

    const messages: ValidatedIngestMessage[] = [];
    for (const rawMsg of conv.messages) {
      if (!rawMsg || typeof rawMsg !== 'object' || Array.isArray(rawMsg)) {
        throw new HttpError(400, 'Each message must be an object');
      }
      const msg = rawMsg as Record<string, unknown>;

      if (typeof msg.bridge_message_id !== 'string' || !msg.bridge_message_id.trim()) {
        throw new HttpError(400, 'Each message requires a non-empty bridge_message_id');
      }
      const bridgeMessageId = msg.bridge_message_id.trim();

      if (typeof msg.direction !== 'string' || !VALID_DIRECTIONS.has(msg.direction)) {
        throw new HttpError(400, 'message.direction must be incoming or outgoing');
      }
      const direction = msg.direction as ChatDirection;

      let body = '';
      if (msg.body !== undefined && msg.body !== null) {
        if (typeof msg.body !== 'string') {
          throw new HttpError(400, 'message.body must be a string');
        }
        if (msg.body.length > MAX_MESSAGE_BODY_CHARS) {
          throw new HttpError(
            400,
            `Message body exceeds ${MAX_MESSAGE_BODY_CHARS} character limit`,
          );
        }
        body = msg.body;
      }

      const attachments = sanitizeAttachments(msg.attachments);
      const reactions = sanitizeReactions(msg.reactions);

      let status = '';
      if (msg.status !== undefined && msg.status !== null) {
        if (typeof msg.status !== 'string') {
          throw new HttpError(400, 'message.status must be a string');
        }
        status = msg.status;
      }

      const rawOrigin = msg.origin === undefined || msg.origin === null ? '' : msg.origin;
      if (typeof rawOrigin !== 'string' || !VALID_ORIGINS.has(rawOrigin)) {
        throw new HttpError(400, 'message.origin must be "", crm, or phone');
      }
      const origin = rawOrigin as ChatOrigin;

      let outboxId: string | null = null;
      if (msg.outbox_id !== undefined && msg.outbox_id !== null && msg.outbox_id !== '') {
        if (typeof msg.outbox_id !== 'string') {
          throw new HttpError(400, 'message.outbox_id must be a string or null');
        }
        const trimmedOutbox = msg.outbox_id.trim();
        outboxId = isValidUuid(trimmedOutbox) ? trimmedOutbox.toLowerCase() : null;
      }

      if (typeof msg.sent_at !== 'string' || !msg.sent_at.trim()) {
        throw new HttpError(400, 'Each message requires a valid ISO sent_at timestamp');
      }
      const parsedDate = new Date(msg.sent_at);
      if (Number.isNaN(parsedDate.getTime())) {
        throw new HttpError(400, 'message.sent_at must be a valid ISO timestamp');
      }

      messages.push({
        bridge_message_id: bridgeMessageId,
        direction,
        body,
        attachments,
        reactions,
        status,
        origin,
        outbox_id: outboxId,
        sent_at: parsedDate.toISOString(),
      });
    }

    conversations.push({
      raw_phone: rawPhone,
      bridge_conversation_id: bridgeConvId,
      protocol,
      messages,
    });
  }

  return { backfill, conversations };
}

/**
 * Only keep origin='crm' when outbox_id exists in chat_outbox for the same conversation;
 * otherwise downgrade origin='crm' -> 'phone' and clear outbox_id.
 */
export function resolveMessageOrigin(
  origin: ChatOrigin,
  outboxId: string | null,
  validConversationOutboxIds: ReadonlySet<string>,
): { origin: ChatOrigin; outbox_id: string | null } {
  if (origin === 'crm') {
    if (outboxId && validConversationOutboxIds.has(outboxId)) {
      return { origin: 'crm', outbox_id: outboxId };
    }
    return { origin: 'phone', outbox_id: null };
  }
  return { origin, outbox_id: null };
}

/**
 * Deduplicate messages in a single ingest batch by bridge_message_id (last wins) so
 * PostgreSQL ON CONFLICT DO UPDATE does not target the same conflict key twice in one statement.
 */
export function deduplicateConversationMessages<T extends { bridge_message_id: string }>(
  messages: readonly T[],
): T[] {
  const byId = new Map<string, T>();
  for (const msg of messages) {
    byId.set(msg.bridge_message_id, msg);
  }
  return Array.from(byId.values());
}

export function validateReportOutboxPayload(
  payload: Record<string, unknown>,
): ValidatedReportOutboxPayload {
  if (!isValidUuid(payload.id)) {
    throw new HttpError(400, 'report_outbox requires a valid UUID id');
  }
  const id = payload.id.trim().toLowerCase();

  if (typeof payload.status !== 'string' || !VALID_REPORT_STATUSES.has(payload.status)) {
    throw new HttpError(400, 'status must be accepted, confirmed, rejected, or ambiguous');
  }
  const status = payload.status as ReportOutboxTargetStatus;

  let detail: string | undefined;
  if (payload.detail !== undefined && payload.detail !== null) {
    if (typeof payload.detail !== 'string') {
      throw new HttpError(400, 'detail must be a string');
    }
    detail = payload.detail.slice(0, 1000);
  } else if (payload.detail === null) {
    detail = '';
  }

  let bridgeConvId: string | null = null;
  if (payload.bridge_conversation_id !== undefined && payload.bridge_conversation_id !== null) {
    if (typeof payload.bridge_conversation_id !== 'string') {
      throw new HttpError(400, 'bridge_conversation_id must be a string or null');
    }
    bridgeConvId = payload.bridge_conversation_id.trim() || null;
  }

  return {
    id,
    status,
    detail,
    bridge_conversation_id: bridgeConvId,
  };
}
