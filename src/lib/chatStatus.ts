import type { ChatConversationSummary } from '../types/database';

const ms = (value: string | null | undefined) => {
  const t = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(t) ? t : 0;
};

/** The contact sent a message that nobody has opened the chat since. */
export function isChatUnread(
  c: Pick<ChatConversationSummary, 'last_incoming_at' | 'last_read_at'> | null | undefined,
): boolean {
  return ms(c?.last_incoming_at) > ms(c?.last_read_at);
}

/** Compact age for a button: "now", "5m", "3h", "2d", "4w". */
export function shortAge(value: string | null | undefined, now = Date.now()): string {
  const t = ms(value);
  if (!t) return '';
  const sec = Math.max(0, Math.floor((now - t) / 1000));
  if (sec < 60) return 'now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  const day = Math.floor(hr / 24);
  if (day < 14) return `${day}d`;
  return `${Math.floor(day / 7)}w`;
}

/** The phone link counts as healthy only if the connector reported "connected" recently. */
export function bridgeIsOnline(
  status: { state: string; updated_at: string } | null | undefined,
  now = Date.now(),
): boolean {
  if (!status || status.state !== 'connected') return false;
  return now - ms(status.updated_at) < 3 * 60 * 1000;
}

export type OutgoingDeliveryTone = 'sent' | 'delivered' | 'read' | 'pending' | 'warning' | 'failed';

export interface OutgoingDeliveryInfo {
  tone: OutgoingDeliveryTone;
  label: string;
  detail: string;
}

const OUTGOING_STATUS_MAP: Record<string, OutgoingDeliveryInfo> = {
  outgoing_displayed: {
    tone: 'read',
    label: 'Read',
    detail: 'Recipient opened the message',
  },
  outgoing_delivered: {
    tone: 'delivered',
    label: 'Delivered',
    detail: 'Delivered to recipient phone',
  },
  outgoing_complete: {
    tone: 'sent',
    label: 'Sent',
    detail: 'Sent from your phone',
  },
  outgoing_sending: {
    tone: 'pending',
    label: 'Sending…',
    detail: 'Still sending on your phone',
  },
  outgoing_resending: {
    tone: 'pending',
    label: 'Sending…',
    detail: 'Retrying send on your phone',
  },
  outgoing_validating: {
    tone: 'pending',
    label: 'Sending…',
    detail: 'Validating recipient before sending',
  },
  outgoing_send_after_processing: {
    tone: 'pending',
    label: 'Sending…',
    detail: 'Preparing message to send',
  },
  outgoing_yet_to_send: {
    tone: 'pending',
    label: 'Not sent yet',
    detail: 'Queued on your phone to send',
  },
  outgoing_draft: {
    tone: 'pending',
    label: 'Draft · not sent',
    detail: 'Saved as draft, not sent',
  },
  outgoing_scheduled: {
    tone: 'pending',
    label: 'Scheduled · not sent yet',
    detail: 'Scheduled to send later',
  },
  outgoing_awaiting_retry: {
    tone: 'warning',
    label: 'Not sent yet · retrying',
    detail: 'Phone has not sent this yet and is waiting to retry',
  },
  outgoing_not_delivered_yet: {
    tone: 'warning',
    label: 'Sent · not delivered yet',
    detail: 'Sent from phone, awaiting delivery confirmation',
  },
  outgoing_revocation_pending: {
    tone: 'warning',
    label: 'Canceling send…',
    detail: 'Attempting to cancel before delivery',
  },
  outgoing_canceled: {
    tone: 'failed',
    label: 'Not sent · canceled',
    detail: 'Canceled on your phone',
  },
  outgoing_deleted: {
    tone: 'failed',
    label: 'Not sent · deleted',
    detail: 'Message was deleted',
  },
  outgoing_restricted: {
    tone: 'failed',
    label: 'Not sent · restricted',
    detail: 'Restricted or blocked on your phone',
  },
  outgoing_failed_too_large: {
    tone: 'failed',
    label: 'Not sent · too large',
    detail: 'Failed: message or attachment is too large',
  },
  outgoing_failed_emergency_number: {
    tone: 'failed',
    label: 'Not sent · emergency number',
    detail: 'Failed: cannot send to emergency number',
  },
  message_status_outgoing_failed_emergency_protocol_determination_message: {
    tone: 'failed',
    label: 'Not sent · emergency number',
    detail: 'Failed: cannot send to emergency number',
  },
  outgoing_failed_recipient_lost_rcs: {
    tone: 'failed',
    label: 'Not sent · RCS unavailable',
    detail: 'Failed: recipient no longer supports RCS',
  },
  outgoing_failed_recipient_lost_encryption: {
    tone: 'failed',
    label: 'Not sent · RCS unavailable',
    detail: 'Failed: recipient lost end-to-end encryption',
  },
  outgoing_failed_no_retry_no_fallback: {
    tone: 'failed',
    label: 'Not sent · failed',
    detail: 'Failed permanently with no SMS fallback',
  },
  outgoing_failed_recipient_did_not_decrypt: {
    tone: 'failed',
    label: 'Not sent · decrypt error',
    detail: 'Failed: recipient could not decrypt message',
  },
  outgoing_failed_recipient_did_not_decrypt_no_more_retry: {
    tone: 'failed',
    label: 'Not sent · decrypt error',
    detail: 'Failed: recipient could not decrypt message',
  },
  outgoing_failed_to_encrypt: {
    tone: 'failed',
    label: 'Not sent · encrypt error',
    detail: 'Failed: could not encrypt message',
  },
  outgoing_failed_recipient_negative_delivery: {
    tone: 'failed',
    label: 'Not sent · rejected',
    detail: 'Failed: delivery rejected by recipient carrier',
  },
  outgoing_failed_generic: {
    tone: 'failed',
    label: 'Not sent · failed',
    detail: 'Failed to send from your phone',
  },
};

/** Maps a bridge/Google Messages status string on an outgoing message to clear delivery UI state. */
export function getOutgoingMessageDeliveryState(status: string | null | undefined): OutgoingDeliveryInfo {
  const key = String(status ?? '').trim().toLowerCase();
  if (key && OUTGOING_STATUS_MAP[key]) {
    return OUTGOING_STATUS_MAP[key];
  }
  if (key.includes('failed')) {
    return {
      tone: 'failed',
      label: 'Not sent · failed',
      detail: `Failed to send (${key})`,
    };
  }
  if (key.startsWith('outgoing_')) {
    return {
      tone: 'pending',
      label: 'Sending…',
      detail: `Phone reported status: ${key}`,
    };
  }
  return {
    tone: 'pending',
    label: 'Status unknown',
    detail: 'Delivery status has not been reported yet',
  };
}
