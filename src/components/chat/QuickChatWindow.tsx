import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Loader2, Minus, Paperclip, Send, X } from 'lucide-react';
import {
  useCancelQueuedMessage,
  useChatBridgeStatus,
  useChatThread,
  useMarkChatRead,
  useSendChatMessage,
} from '../../hooks/useChat';
import { useToast } from '../../contexts/ToastContext';
import { bridgeIsOnline, isChatUnread } from '../../lib/chatStatus';
import { formatUsPhoneDisplay } from '../../lib/chatPhone';
import type { ChatMessage, ChatOutboxItem, ChatProtocol } from '../../types/database';

export const CHAT_WINDOW_WIDTH = 340;
const MAX_LENGTH = 4000;

export interface OpenChat {
  /** E.164 number, e.g. +15125550199 */
  phone: string;
  name: string;
}

interface QuickChatWindowProps {
  chat: OpenChat;
  /** Position from the right edge when the window has not been dragged. */
  index: number;
  narrow: boolean;
  onClose: () => void;
}

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function ProtocolBadge({ protocol }: { protocol: ChatProtocol }) {
  if (protocol === 'unknown') return null;
  const rcs = protocol === 'rcs';
  return (
    <span
      title={rcs ? 'This chat uses RCS' : 'This chat uses SMS/MMS'}
      className={`rounded-[3px] px-1 py-px font-mono-tabular text-[10px] font-medium ${
        rcs
          ? 'bg-[var(--accent)] text-[var(--accent-text)]'
          : 'border border-[var(--hairline)] text-[var(--muted)]'
      }`}
    >
      {rcs ? 'RCS' : 'SMS'}
    </span>
  );
}

function OutboxBubble({
  item,
  onCancel,
  cancelling,
}: {
  item: ChatOutboxItem;
  onCancel: (item: ChatOutboxItem) => void;
  cancelling: boolean;
}) {
  const failed = item.status === 'rejected';
  const unclear = item.status === 'ambiguous';
  return (
    <div className="flex flex-col items-end gap-0.5">
      <div
        className={`max-w-[85%] whitespace-pre-wrap break-words rounded-[8px] px-2.5 py-1.5 text-[12.5px] ${
          failed || unclear
            ? 'border border-[var(--status-brick)] text-[var(--text)]'
            : 'bg-[var(--accent)]/70 text-[var(--accent-text)]'
        }`}
      >
        {item.body}
      </div>
      <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--muted)]">
        {item.status === 'queued' && (
          <>
            <span>Queued</span>
            <button
              type="button"
              disabled={cancelling}
              onClick={() => onCancel(item)}
              className="underline hover:text-[var(--text)] cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
          </>
        )}
        {item.status === 'sending' && (
          <span className="inline-flex items-center gap-1">
            <Loader2 size={10} className="animate-spin" /> Sending…
          </span>
        )}
        {item.status === 'accepted' && <span>Sent to phone</span>}
        {failed && (
          <span className="text-[var(--status-brick)]">
            Not sent{item.detail ? `: ${item.detail}` : ''}
          </span>
        )}
        {unclear && (
          <span className="inline-flex items-center gap-1 text-[var(--status-ochre)]">
            <AlertTriangle size={10} />
            Unclear if it was sent. Check your phone before sending again.
          </span>
        )}
      </div>
    </div>
  );
}

function MessageBubble({ message }: { message: ChatMessage }) {
  const outgoing = message.direction === 'outgoing';
  const attachments = message.attachments ?? [];
  return (
    <div className={`flex flex-col gap-0.5 ${outgoing ? 'items-end' : 'items-start'}`}>
      <div
        className={`max-w-[85%] whitespace-pre-wrap break-words rounded-[8px] px-2.5 py-1.5 text-[12.5px] ${
          outgoing
            ? 'bg-[var(--accent)] text-[var(--accent-text)]'
            : 'bg-[var(--surface-hover)] text-[var(--text)]'
        }`}
      >
        {message.body}
        {attachments.length > 0 && (
          <div className={`flex flex-col gap-0.5 ${message.body ? 'mt-1' : ''}`}>
            {attachments.map((a, i) => (
              <span key={i} className="inline-flex items-center gap-1 text-[11.5px] opacity-90">
                <Paperclip size={11} />
                {a.name || a.mime || 'Attachment'}
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="text-[10.5px] text-[var(--muted)]">
        {timeLabel(message.sent_at)}
        {outgoing && message.origin === 'phone' ? ' · from phone' : ''}
      </div>
    </div>
  );
}

export function QuickChatWindow({ chat, index, narrow, onClose }: QuickChatWindowProps) {
  const { toast } = useToast();
  const { conversation, messages, outbox } = useChatThread(chat.phone);
  const bridge = useChatBridgeStatus();
  const send = useSendChatMessage(chat.phone);
  const cancel = useCancelQueuedMessage();
  const markRead = useMarkChatRead();

  const [minimized, setMinimized] = useState(false);
  const [draft, setDraft] = useState('');
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const markedRef = useRef<string | null>(null);

  const conv = conversation.data;
  const messageList = useMemo(() => messages.data ?? [], [messages.data]);
  const pending = useMemo(() => {
    const seen = new Set(messageList.map((m) => m.outbox_id).filter(Boolean));
    return (outbox.data ?? []).filter((o) => !seen.has(o.id));
  }, [messageList, outbox.data]);

  // Mark the chat as read while it is open and visible.
  useEffect(() => {
    if (!conv || minimized || document.hidden || !isChatUnread(conv)) return;
    const key = `${conv.id}:${conv.last_incoming_at}`;
    if (markedRef.current === key) return;
    markedRef.current = key;
    markRead.mutate(conv.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conv?.id, conv?.last_incoming_at, conv?.last_read_at, conv?.last_direction, minimized]);

  // Keep the newest message in view.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && !minimized) el.scrollTop = el.scrollHeight;
  }, [messageList.length, pending.length, minimized]);

  const online = bridgeIsOnline(bridge.data);
  const trimmed = draft.trim();
  const canSend = trimmed.length > 0 && trimmed.length <= MAX_LENGTH && !send.isPending;

  const submit = () => {
    if (!canSend) return;
    const body = trimmed;
    send.mutate(body, {
      onSuccess: () => setDraft(''),
      onError: (err) => toast(err instanceof Error ? err.message : 'Could not queue the message', 'error'),
    });
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (narrow || (e.target as HTMLElement).closest('button')) return;
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragRef.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const el = rootRef.current;
    if (!drag || !el) return;
    setPos({
      x: clamp(e.clientX - drag.dx, 0, Math.max(0, window.innerWidth - el.offsetWidth)),
      y: clamp(e.clientY - drag.dy, 44, Math.max(44, window.innerHeight - el.offsetHeight)),
    });
  };
  const onPointerUp = () => {
    dragRef.current = null;
  };

  const style: React.CSSProperties = narrow
    ? { left: 8, right: 8, bottom: 8 }
    : pos
      ? { left: pos.x, top: pos.y, width: CHAT_WINDOW_WIDTH }
      : { right: 16 + index * (CHAT_WINDOW_WIDTH + 12), bottom: 16, width: CHAT_WINDOW_WIDTH };

  let lastDay = '';

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-label={`Chat with ${chat.name}`}
      style={{ ...style, boxShadow: 'var(--shadow-float)' }}
      className={`pointer-events-auto fixed z-[45] flex flex-col overflow-hidden rounded-[8px] border border-[var(--hairline)] bg-[var(--surface)] text-[var(--text)] ${
        minimized ? '' : narrow ? 'h-[70vh]' : 'h-[460px] max-h-[calc(100vh-64px)]'
      }`}
    >
      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        className={`flex shrink-0 items-center justify-between gap-2 border-b border-[var(--hairline)] bg-[var(--surface-hover)] px-3 py-2 ${
          narrow ? '' : 'cursor-move touch-none select-none'
        }`}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13px] font-semibold">{chat.name || 'Chat'}</span>
            {conv && <ProtocolBadge protocol={conv.protocol} />}
          </div>
          <div className="font-mono-tabular text-[11px] text-[var(--muted)]">
            {formatUsPhoneDisplay(chat.phone)}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label={minimized ? 'Expand chat' : 'Minimize chat'}
            onClick={() => setMinimized((v) => !v)}
            className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] text-[var(--muted)] hover:bg-[var(--surface-selected)] hover:text-[var(--text)] cursor-pointer"
          >
            <Minus size={14} strokeWidth={1.5} />
          </button>
          <button
            type="button"
            aria-label="Close chat"
            onClick={onClose}
            className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] text-[var(--muted)] hover:bg-[var(--surface-selected)] hover:text-[var(--text)] cursor-pointer"
          >
            <X size={14} strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {!minimized && (
        <>
          {!online && (
            <div className="flex shrink-0 items-start gap-1.5 border-b border-[var(--hairline)] bg-[var(--status-ochre)]/15 px-3 py-1.5 text-[11.5px] text-[var(--text)]">
              <AlertTriangle size={12} className="mt-0.5 shrink-0 text-[var(--status-ochre)]" />
              <span>
                The phone link is offline. New replies may be missing, and your messages will send once it
                reconnects.
              </span>
            </div>
          )}

          <div ref={listRef} className="flex-1 space-y-2 overflow-y-auto px-3 py-3">
            {(conversation.isLoading || (Boolean(conv) && messages.isLoading)) && (
              <div className="py-6 text-center text-[12px] text-[var(--muted)]">Loading…</div>
            )}
            {conversation.isError && (
              <div className="py-6 text-center text-[12px] text-[var(--status-brick)]">
                Could not load this chat.
              </div>
            )}
            {!conversation.isLoading && messageList.length === 0 && pending.length === 0 && !conversation.isError && (
              <div className="py-6 text-center text-[12px] text-[var(--muted)]">
                No messages yet. Write the first one below.
              </div>
            )}
            {messageList.map((m) => {
              const label = dayLabel(m.sent_at);
              const showDay = label !== lastDay;
              lastDay = label;
              return (
                <div key={m.id} className="space-y-2">
                  {showDay && (
                    <div className="text-center text-[10.5px] uppercase tracking-wide text-[var(--muted)]">
                      {label}
                    </div>
                  )}
                  <MessageBubble message={m} />
                </div>
              );
            })}
            {pending.map((o) => (
              <OutboxBubble
                key={o.id}
                item={o}
                cancelling={cancel.isPending}
                onCancel={(item) =>
                  cancel.mutate(item, {
                    onError: (err) =>
                      toast(err instanceof Error ? err.message : 'Could not cancel', 'error'),
                  })
                }
              />
            ))}
          </div>

          <div className="shrink-0 border-t border-[var(--hairline)] p-2">
            <div className="flex items-end gap-1.5">
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    submit();
                  }
                }}
                rows={2}
                maxLength={MAX_LENGTH}
                placeholder="Message (Enter to send, Shift+Enter for a new line)"
                aria-label="Message"
                className="min-h-[40px] max-h-28 w-full resize-none rounded-[4px] border border-[var(--hairline)] bg-[var(--bg)] px-2.5 py-2 text-[12.5px] text-[var(--text)] placeholder:text-[var(--muted)]"
              />
              <button
                type="button"
                aria-label="Send message"
                disabled={!canSend}
                onClick={submit}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[4px] bg-[var(--accent)] text-[var(--accent-text)] hover:bg-[var(--accent-hover)] disabled:pointer-events-none disabled:opacity-50 cursor-pointer"
              >
                {send.isPending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} strokeWidth={1.75} />}
              </button>
            </div>
            {draft.length > MAX_LENGTH - 500 && (
              <div className="mt-1 text-right text-[10.5px] text-[var(--muted)]">
                {draft.length}/{MAX_LENGTH}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
