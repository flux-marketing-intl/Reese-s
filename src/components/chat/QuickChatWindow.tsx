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

export const CHAT_WINDOW_WIDTH = 356;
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

function ProtocolLabel({ protocol }: { protocol: ChatProtocol }) {
  if (protocol === 'unknown') return null;
  const rcs = protocol === 'rcs';
  return (
    <span
      title={rcs ? 'This chat uses RCS' : 'This chat uses SMS/MMS'}
      className={`font-mono-tabular text-[10.5px] font-semibold ${
        rcs ? 'text-[var(--accent)]' : 'text-[var(--muted)]'
      }`}
    >
      · {rcs ? 'RCS' : 'SMS'}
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
    <div className="flex flex-col items-end gap-1">
      <div
        className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm px-3 py-2 text-[13px] leading-snug ${
          failed || unclear
            ? 'border border-[var(--status-brick)]/60 bg-[var(--surface)] text-[var(--text)]'
            : 'bg-[var(--accent)]/80 text-[var(--accent-text)]'
        }`}
      >
        {item.body}
      </div>
      <div className="flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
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
            <AlertTriangle size={11} />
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
    <div className={`flex flex-col gap-1 ${outgoing ? 'items-end' : 'items-start'}`}>
      <div
        className={`max-w-[85%] whitespace-pre-wrap break-words px-3 py-2 text-[13px] leading-snug ${
          outgoing
            ? 'rounded-2xl rounded-br-sm bg-[var(--accent)] text-[var(--accent-text)]'
            : 'rounded-2xl rounded-bl-sm bg-[var(--surface-subtle)] text-[var(--text)] border border-[var(--hairline)]'
        }`}
      >
        {message.body}
        {attachments.length > 0 && (
          <div className={`flex flex-col gap-0.5 ${message.body ? 'mt-1.5' : ''}`}>
            {attachments.map((a, i) => (
              <span key={i} className="inline-flex items-center gap-1 text-[11.5px] opacity-90">
                <Paperclip size={11} />
                {a.name || a.mime || 'Attachment'}
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="font-mono-tabular text-[10.5px] text-[var(--muted)] px-1">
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

  useEffect(() => {
    if (!conv || minimized || document.hidden || !isChatUnread(conv)) return;
    const key = `${conv.id}:${conv.last_incoming_at}`;
    if (markedRef.current === key) return;
    markedRef.current = key;
    markRead.mutate(conv.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conv?.id, conv?.last_incoming_at, conv?.last_read_at, conv?.last_direction, minimized]);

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
      y: clamp(e.clientY - drag.dy, 56, Math.max(56, window.innerHeight - el.offsetHeight)),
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
      className={`pointer-events-auto fixed z-[45] flex flex-col overflow-hidden rounded-xl border border-[var(--hairline)] bg-[var(--surface)] text-[var(--text)] ${
        minimized ? '' : narrow ? 'h-[70vh]' : 'h-[480px] max-h-[calc(100vh-76px)]'
      }`}
    >
      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        className={`flex shrink-0 items-center justify-between gap-2 border-b border-[var(--hairline)] bg-[var(--surface-subtle)] px-3.5 py-2.5 ${
          narrow ? '' : 'cursor-move touch-none select-none'
        }`}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13.5px] font-semibold text-[var(--text)]">
              {chat.name || 'Chat'}
            </span>
            {conv && <ProtocolLabel protocol={conv.protocol} />}
          </div>
          <div className="font-mono-tabular text-[11px] text-[var(--muted)]">
            {formatUsPhoneDisplay(chat.phone)}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label={minimized ? 'Expand chat' : 'Minimize chat'}
            onClick={() => setMinimized((v) => !v)}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] transition-ui cursor-pointer"
          >
            <Minus size={14} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            aria-label="Close chat"
            onClick={onClose}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] transition-ui cursor-pointer"
          >
            <X size={14} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {!minimized && (
        <>
          {!online && (
            <div className="flex shrink-0 items-start gap-2 border-b border-[var(--hairline)] bg-[var(--status-ochre)]/12 px-3.5 py-2 text-[11.5px] text-[var(--text)]">
              <AlertTriangle size={13} className="mt-0.5 shrink-0 text-[var(--status-ochre)]" />
              <span>
                The phone link is offline. New replies may be missing, and your messages will send once it
                reconnects.
              </span>
            </div>
          )}

          <div ref={listRef} className="flex-1 space-y-2.5 overflow-y-auto bg-[var(--bg)]/40 px-3.5 py-3">
            {(conversation.isLoading || (Boolean(conv) && messages.isLoading)) && (
              <div className="py-8 text-center text-[12.5px] text-[var(--muted)]">Loading…</div>
            )}
            {conversation.isError && (
              <div className="py-8 text-center text-[12.5px] text-[var(--status-brick)]">
                Could not load this chat.
              </div>
            )}
            {!conversation.isLoading && messageList.length === 0 && pending.length === 0 && !conversation.isError && (
              <div className="py-8 text-center text-[12.5px] text-[var(--muted)]">
                No messages yet. Write the first one below.
              </div>
            )}
            {messageList.map((m) => {
              const label = dayLabel(m.sent_at);
              const showDay = label !== lastDay;
              lastDay = label;
              return (
                <div key={m.id} className="space-y-2.5">
                  {showDay && (
                    <div className="text-center text-[11px] font-medium text-[var(--muted)] py-1">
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

          <div className="shrink-0 border-t border-[var(--hairline)] bg-[var(--surface)] p-2.5">
            <div className="flex items-end gap-2">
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
                placeholder="Message (Enter to send, Shift+Enter for new line)"
                aria-label="Message"
                className="min-h-[42px] max-h-28 w-full resize-none rounded-lg border border-[var(--hairline)] bg-[var(--bg)] px-3 py-2 text-[13px] text-[var(--text)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none transition-ui"
              />
              <button
                type="button"
                aria-label="Send message"
                disabled={!canSend}
                onClick={submit}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--accent-text)] hover:bg-[var(--accent-hover)] disabled:pointer-events-none disabled:opacity-50 transition-ui cursor-pointer shadow-[var(--shadow-xs)]"
              >
                {send.isPending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} strokeWidth={1.75} />}
              </button>
            </div>
            {draft.length > MAX_LENGTH - 500 && (
              <div className="mt-1 text-right font-mono-tabular text-[10.5px] text-[var(--muted)]">
                {draft.length}/{MAX_LENGTH}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
