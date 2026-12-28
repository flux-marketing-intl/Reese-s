import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  enforceRateLimit,
  getClientIpKey,
  handlePreflightOrForbiddenOrigin,
} from '../_shared/security.ts';
import {
  ALLOWED_FROM_STATUS_FOR_TARGET,
  HttpError,
  deduplicateConversationMessages,
  isOutboxTransitionAllowed,
  normalizeUsPhone,
  readJsonBodyWithinLimit,
  resolveMessageOrigin,
  sanitizeAttachments,
  sha256Hex,
  sniffImageFormat,
  validateClaimOutboxPayload,
  validateDownloadAttachmentPayload,
  validateHeartbeatPayload,
  validateIngestPayload,
  validateReportOutboxPayload,
  validateUploadAttachmentPayload,
  verifyConnectorKey,
  type ChatOutboxStatus,
  type ValidatedAttachment,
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

type AdminClient = ReturnType<typeof createClient>;

async function fetchKnownWhitelist(adminClient: AdminClient): Promise<Set<string>> {
  const { data, error } = await adminClient.rpc('chat_known_contact_numbers');
  if (error) {
    throw new HttpError(500, 'Failed to load contact whitelist');
  }
  const rows = Array.isArray(data) ? data : [];
  return new Set(rows.filter((n): n is string => typeof n === 'string' && n.length > 0));
}

Deno.serve(async (req: Request) => {
  const { corsHeaders, earlyResponse } = handlePreflightOrForbiddenOrigin(req, {
    allowHeaders: 'content-type, x-connector-key',
    serverOnly: true,
  });
  if (earlyResponse) return earlyResponse;

  const json = (data: unknown, status = 200) => jsonResponse(data, status, corsHeaders);

  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  const ipLimited = await enforceRateLimit(
    null,
    { bucket: `chat-connector:ip:${getClientIpKey(req)}`, maxRequests: 240, windowSeconds: 60 },
    corsHeaders,
  );
  if (ipLimited) return ipLimited;

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const expectedKeyHash = Deno.env.get('CHAT_CONNECTOR_KEY_SHA256') ?? '';
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: 'Server environment is missing Supabase credentials' }, 500);
  }

  const authCheck = await verifyConnectorKey(req.headers.get('x-connector-key'), expectedKeyHash);
  if (!authCheck.ok) {
    return json({ error: authCheck.error }, authCheck.status);
  }

  let action = 'unknown';

  try {
    const payload = await readJsonBodyWithinLimit(req);
    action = typeof payload.action === 'string' ? payload.action.trim() : '';
    if (!action) {
      return json({ error: 'Missing action field' }, 400);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const rateLimited = await enforceRateLimit(
      adminClient,
      { bucket: 'chat-connector:global', maxRequests: 180, windowSeconds: 60 },
      corsHeaders,
    );
    if (rateLimited) return rateLimited;

    if (action === 'heartbeat') {
      const { state, detail } = validateHeartbeatPayload(payload);
      const { error } = await adminClient.from('chat_bridge_status').upsert(
        {
          id: 1,
          state,
          detail,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' },
      );
      if (error) {
        throw new HttpError(500, 'Failed to update bridge status');
      }
      console.info('[chat-connector] action=heartbeat');
      return json({ ok: true });
    }

    if (action === 'whitelist') {
      const known = await fetchKnownWhitelist(adminClient);
      const numbers = Array.from(known);
      console.info(`[chat-connector] action=whitelist count=${numbers.length}`);
      return json({ numbers });
    }

    if (action === 'ingest') {
      const { backfill, conversations } = validateIngestPayload(payload);
      const knownNumbers = await fetchKnownWhitelist(adminClient);

      let saved = 0;
      const skipped: Array<{ phone: string; reason: string }> = [];

      for (const conv of conversations) {
        const normalizedPhone = normalizeUsPhone(conv.raw_phone);
        if (!normalizedPhone) {
          skipped.push({ phone: conv.raw_phone, reason: 'invalid_us_phone' });
          continue;
        }
        if (!knownNumbers.has(normalizedPhone)) {
          skipped.push({ phone: normalizedPhone, reason: 'not_in_whitelist' });
          continue;
        }

        const nowIso = new Date().toISOString();

        const { data: existingConv, error: selectConvErr } = await adminClient
          .from('chat_conversations')
          .select('id, bridge_conversation_id, protocol')
          .eq('phone_e164', normalizedPhone)
          .maybeSingle();

        if (selectConvErr) {
          throw new HttpError(500, 'Failed to look up conversation');
        }

        let conversationId: string | null = existingConv?.id ?? null;

        if (!conversationId) {
          const { data: insertedConv, error: insertConvErr } = await adminClient
            .from('chat_conversations')
            .insert({
              phone_e164: normalizedPhone,
              bridge_conversation_id: conv.bridge_conversation_id,
              protocol: conv.protocol,
              ...(backfill ? { last_read_at: nowIso } : {}),
            })
            .select('id')
            .single();

          if (insertConvErr) {
            if (insertConvErr.code === '23505') {
              // Concurrent creation race on phone_e164: re-read existing conversation.
              const { data: raceConv, error: raceErr } = await adminClient
                .from('chat_conversations')
                .select('id, bridge_conversation_id')
                .eq('phone_e164', normalizedPhone)
                .single();
              if (raceErr || !raceConv) {
                throw new HttpError(500, 'Failed to resolve conversation');
              }
              conversationId = raceConv.id;
              const { error: updRaceErr } = await adminClient
                .from('chat_conversations')
                .update({
                  protocol: conv.protocol,
                  bridge_conversation_id:
                    conv.bridge_conversation_id ?? raceConv.bridge_conversation_id,
                  updated_at: nowIso,
                })
                .eq('id', conversationId);
              if (updRaceErr) {
                throw new HttpError(500, 'Failed to update conversation metadata');
              }
            } else {
              throw new HttpError(500, 'Failed to create conversation');
            }
          } else {
            conversationId = insertedConv.id;
          }
        } else {
          const { error: updConvErr } = await adminClient
            .from('chat_conversations')
            .update({
              protocol: conv.protocol,
              bridge_conversation_id:
                conv.bridge_conversation_id ?? existingConv?.bridge_conversation_id ?? null,
              updated_at: nowIso,
            })
            .eq('id', conversationId);
          if (updConvErr) {
            throw new HttpError(500, 'Failed to update conversation');
          }
        }

        if (!conversationId) {
          throw new HttpError(500, 'Missing conversation identifier');
        }

        if (conv.messages.length === 0) {
          continue;
        }

        const dedupedMessages = deduplicateConversationMessages(conv.messages);

        const candidateOutboxIds = Array.from(
          new Set(
            dedupedMessages
              .filter((m) => m.origin === 'crm' && m.outbox_id !== null)
              .map((m) => m.outbox_id as string),
          ),
        );

        const validOutboxIds = new Set<string>();
        const outboxAttachmentsById = new Map<string, ValidatedAttachment[]>();
        if (candidateOutboxIds.length > 0) {
          const { data: matchedOutbox, error: outboxLookupErr } = await adminClient
            .from('chat_outbox')
            .select('id, attachments')
            .eq('conversation_id', conversationId)
            .in('id', candidateOutboxIds);
          if (outboxLookupErr) {
            throw new HttpError(500, 'Failed to verify outbox origin');
          }
          for (const row of matchedOutbox ?? []) {
            if (typeof row.id === 'string') {
              const idLower = row.id.toLowerCase();
              validOutboxIds.add(idLower);
              try {
                outboxAttachmentsById.set(idLower, sanitizeAttachments(row.attachments ?? []));
              } catch {
                // Keep empty if historical row has non-standard metadata
              }
            }
          }
        }

        const messageRows = dedupedMessages.map((msg) => {
          const verifiedOrigin = resolveMessageOrigin(msg.origin, msg.outbox_id, validOutboxIds);
          let attachments = msg.attachments;
          if (verifiedOrigin.origin === 'crm' && verifiedOrigin.outbox_id && attachments.length > 0) {
            const outboxAtts = outboxAttachmentsById.get(verifiedOrigin.outbox_id) ?? [];
            if (outboxAtts.length > 0) {
              attachments = attachments.map((att, idx) => {
                if (att.storage_path) return att;
                const fallback = outboxAtts[idx];
                if (!fallback?.storage_path) return att;
                return {
                  ...att,
                  storage_path: fallback.storage_path,
                  mime: fallback.mime ?? att.mime,
                  size: fallback.size ?? att.size,
                  width: fallback.width ?? att.width,
                  height: fallback.height ?? att.height,
                };
              });
            }
          }
          return {
            conversation_id: conversationId,
            bridge_message_id: msg.bridge_message_id,
            direction: msg.direction,
            body: msg.body,
            attachments,
            reactions: msg.reactions,
            status: msg.status,
            origin: verifiedOrigin.origin,
            outbox_id: verifiedOrigin.outbox_id,
            sent_at: msg.sent_at,
          };
        });

        const { data: upsertedRows, error: upsertMsgErr } = await adminClient
          .from('chat_messages')
          .upsert(messageRows, { onConflict: 'conversation_id,bridge_message_id' })
          .select('id');

        if (upsertMsgErr) {
          throw new HttpError(500, 'Failed to save messages');
        }

        saved += upsertedRows?.length ?? messageRows.length;
      }

      console.info(
        `[chat-connector] action=ingest conversations=${conversations.length} saved=${saved} skipped=${skipped.length}`,
      );
      return json({ ok: true, saved, skipped });
    }

    if (action === 'claim_outbox') {
      const limit = validateClaimOutboxPayload(payload);
      const { data, error } = await adminClient.rpc('chat_claim_outbox', { p_limit: limit });
      if (error) {
        throw new HttpError(500, 'Failed to claim outbox items');
      }

      const items = (Array.isArray(data) ? data : []).map((row) => ({
        id: row.id as string,
        body: row.body as string,
        attachments: sanitizeAttachments(row.attachments ?? []),
        phone: row.phone_e164 as string,
        bridge_conversation_id: (row.bridge_conversation_id as string | null) ?? null,
      }));

      console.info(`[chat-connector] action=claim_outbox count=${items.length}`);
      return json({ items });
    }

    if (action === 'list_sending') {
      const { data, error } = await adminClient
        .from('chat_outbox')
        .select('id, body, attachments, status, conversation:chat_conversations!inner(phone_e164, bridge_conversation_id)')
        .in('status', ['sending', 'accepted'])
        .order('created_at', { ascending: true })
        .order('id', { ascending: true });

      if (error) {
        throw new HttpError(500, 'Failed to list sending outbox items');
      }

      const items = (data ?? []).map((row) => {
        const convRaw = Array.isArray(row.conversation) ? row.conversation[0] : row.conversation;
        const convObj = (convRaw ?? {}) as {
          phone_e164?: string;
          bridge_conversation_id?: string | null;
        };
        return {
          id: row.id as string,
          body: row.body as string,
          attachments: sanitizeAttachments(row.attachments ?? []),
          phone: convObj.phone_e164 ?? '',
          bridge_conversation_id: convObj.bridge_conversation_id ?? null,
          status: row.status as ChatOutboxStatus,
        };
      });

      console.info(`[chat-connector] action=list_sending count=${items.length}`);
      return json({ items });
    }

    if (action === 'report_outbox') {
      const { id, status, detail, bridge_conversation_id } = validateReportOutboxPayload(payload);
      const allowedPrev = ALLOWED_FROM_STATUS_FOR_TARGET[status];

      const updateFields: Record<string, unknown> = { status };
      if (detail !== undefined) {
        updateFields.detail = detail;
      }

      const { data: updatedRows, error: updateErr } = await adminClient
        .from('chat_outbox')
        .update(updateFields)
        .eq('id', id)
        .in('status', [...allowedPrev])
        .select('id, conversation_id');

      if (updateErr) {
        throw new HttpError(500, 'Failed to update outbox item');
      }

      if (!updatedRows || updatedRows.length === 0) {
        const { data: currentRow, error: lookupErr } = await adminClient
          .from('chat_outbox')
          .select('id, status')
          .eq('id', id)
          .maybeSingle();

        if (lookupErr) {
          throw new HttpError(500, 'Failed to inspect outbox item');
        }
        if (!currentRow) {
          return json({ error: 'Outbox item not found' }, 404);
        }
        const currentStatus = currentRow.status as ChatOutboxStatus;
        if (!isOutboxTransitionAllowed(currentStatus, status)) {
          return json(
            { error: `Invalid status transition from ${currentStatus} to ${status}` },
            409,
          );
        }
        return json({ error: 'Outbox item changed concurrently' }, 409);
      }

      if (bridge_conversation_id) {
        const convId = updatedRows[0].conversation_id as string;
        const { error: convUpdateErr } = await adminClient
          .from('chat_conversations')
          .update({
            bridge_conversation_id,
            updated_at: new Date().toISOString(),
          })
          .eq('id', convId);

        if (convUpdateErr) {
          throw new HttpError(500, 'Failed to store bridge_conversation_id on conversation');
        }
      }

      console.info(`[chat-connector] action=report_outbox status=${status}`);
      return json({ ok: true });
    }

    if (action === 'upload_attachment') {
      const { raw_phone, attachment_id, bytes, mime, ext } = validateUploadAttachmentPayload(payload);
      const normalizedPhone = normalizeUsPhone(raw_phone);
      if (!normalizedPhone) {
        throw new HttpError(400, 'Valid US phone number is required');
      }

      const knownNumbers = await fetchKnownWhitelist(adminClient);
      if (!knownNumbers.has(normalizedPhone)) {
        return json({ error: 'Phone is not in contact whitelist' }, 403);
      }

      const idDigest = (await sha256Hex(attachment_id)).slice(0, 32);
      const storagePath = `${normalizedPhone.slice(1)}/${idDigest}.${ext}`;

      const { error: uploadErr } = await adminClient.storage
        .from('chat-attachments')
        .upload(storagePath, bytes, {
          contentType: mime,
          upsert: true,
          cacheControl: '31536000',
        });

      if (uploadErr) {
        throw new HttpError(500, 'Failed to store chat attachment');
      }

      console.info(
        `[chat-connector] action=upload_attachment mime=${mime} bytes=${bytes.byteLength}`,
      );
      return json({
        ok: true,
        storage_path: storagePath,
        mime,
        size: bytes.byteLength,
      });
    }

    if (action === 'download_attachment') {
      const { storage_path } = validateDownloadAttachmentPayload(payload);
      const { data: blob, error: dlErr } = await adminClient.storage
        .from('chat-attachments')
        .download(storage_path);

      if (dlErr || !blob) {
        return json({ error: 'Attachment not found' }, 404);
      }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (bytes.byteLength === 0 || bytes.byteLength > 2_097_152) {
        return json({ error: 'Attachment exceeds download limit' }, 413);
      }
      const detected = sniffImageFormat(bytes);
      const contentType = detected?.mime ?? (blob.type || 'application/octet-stream');

      console.info(
        `[chat-connector] action=download_attachment mime=${contentType} bytes=${bytes.byteLength}`,
      );
      return new Response(bytes, {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': contentType,
          'Content-Length': String(bytes.byteLength),
        },
      });
    }

    return json({ error: `Unsupported action: ${action}` }, 400);
  } catch (err) {
    if (err instanceof HttpError) {
      console.warn(`[chat-connector] action=${action} status=${err.status}`);
      return json({ error: err.message }, err.status);
    }
    console.error(`[chat-connector] action=${action} unexpected_error`);
    return json({ error: 'Internal server error' }, 500);
  }
});
