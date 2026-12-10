import type { ChatConversationSummary } from '../types/database';

const ms = (value: string | null | undefined) => {
  const t = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(t) ? t : 0;
};

/** The contact sent the newest message and nobody has opened the chat since. */
export function isChatUnread(
  c: Pick<ChatConversationSummary, 'last_direction' | 'last_incoming_at' | 'last_read_at'> | null | undefined,
): boolean {
  if (!c || c.last_direction !== 'incoming') return false;
  return ms(c.last_incoming_at) > ms(c.last_read_at);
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
