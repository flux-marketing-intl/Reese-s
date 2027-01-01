import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  Check,
  CheckCheck,
  ChevronUp,
  Clock,
  Copy,
  ImagePlus,
  Loader2,
  Minus,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  useCancelQueuedMessage,
  useChatBridgeStatus,
  useChatThread,
  useCleanChatOutbox,
  useClearChatConversation,
  useDeleteOutboxMessage,
  useMarkChatRead,
  useSendChatMessage,
} from '../../hooks/useChat';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  compressAndUploadChatImages,
  isSupportedImageFile,
  MAX_OUTBOUND_MMS_IMAGES,
} from '../../lib/chatMediaUpload';
import { ChatAttachmentList } from './ChatAttachmentGallery';
import {
  bridgeIsOnline,
  getOutgoingMessageDeliveryState,
  isChatUnread,
  type OutgoingDeliveryTone,
} from '../../lib/chatStatus';
import { formatUsPhoneDisplay } from '../../lib/chatPhone';
import type {
  ChatMessage,
  ChatMessageReaction,
  ChatOutboxItem,
  ChatProtocol,
} from '../../types/database';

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
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true });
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

const DELIVERY_TONE_CLASSES: Record<OutgoingDeliveryTone, string> = {
  read: 'text-[var(--accent)]',
  delivered: 'text-[var(--status-olive)]',
  sent: 'text-[var(--status-olive)]',
  pending: 'text-[var(--muted)]',
  warning: 'text-[var(--status-ochre)]',
  failed: 'text-[var(--status-brick)]',
};

function DeliveryIcon({ tone }: { tone: OutgoingDeliveryTone }) {
  switch (tone) {
    case 'read':
    case 'delivered':
      return <CheckCheck size={11} strokeWidth={2.25} className="shrink-0" />;
    case 'sent':
      return <Check size={11} strokeWidth={2.25} className="shrink-0" />;
    case 'warning':
      return <AlertTriangle size={11} strokeWidth={2} className="shrink-0" />;
    case 'failed':
      return <AlertCircle size={11} strokeWidth={2} className="shrink-0" />;
    default:
      return <Clock size={10.5} strokeWidth={2} className="shrink-0" />;
  }
}

function OutboxBubble({
  item,
  onCancel,
  onRetry,
  onDelete,
  cancelling,
  retrying,
  deleting,
}: {
  item: ChatOutboxItem;
  onCancel: (item: ChatOutboxItem) => void;
  onRetry: (item: ChatOutboxItem) => void;
  onDelete: (item: ChatOutboxItem) => void;
  cancelling: boolean;
  retrying: boolean;
  deleting: boolean;
}) {
  const failed = item.status === 'rejected';
  const unclear = item.status === 'ambiguous';
  const attachments = item.attachments ?? [];
  const canDelete = item.status !== 'confirmed' && item.status !== 'canceled';

  return (
    <div className="flex flex-col items-end gap-1">
      <div
        className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm px-3 py-2 text-[13px] leading-snug ${
          failed
            ? 'border border-[var(--status-brick)]/60 bg-[var(--status-brick)]/10 text-[var(--text)]'
            : unclear
              ? 'border border-[var(--status-ochre)]/60 bg-[var(--surface)] text-[var(--text)]'
              : 'bg-[var(--accent)]/85 text-[var(--accent-text)]'
        }`}
      >
        {item.body}
        <ChatAttachmentList
          attachments={attachments}
          outgoing
          hasBody={Boolean(item.body)}
        />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 text-[11px] text-[var(--muted)] px-1">
        {item.status === 'queued' && (
          <>
            <span className="inline-flex items-center gap-1">
              <Clock size={10.5} strokeWidth={2} />
              <span>Queued · not sent yet</span>
            </span>
            <button
              type="button"
              disabled={cancelling || deleting}
              onClick={() => onCancel(item)}
              className="underline hover:text-[var(--text)] cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
          </>
        )}
        {item.status === 'sending' && (
          <span className="inline-flex items-center gap-1">
            <Loader2 size={10.5} className="animate-spin" /> Sending…
          </span>
        )}
        {item.status === 'accepted' && (
          <span className="inline-flex items-center gap-1">
            <Clock size={10.5} strokeWidth={2} />
            <span>Sent to phone · confirming…</span>
          </span>
        )}
        {failed && (
          <>
            <span className="inline-flex items-center gap-1 font-medium text-[var(--status-brick)]">
              <AlertCircle size={11} strokeWidth={2} />
              <span>Not sent{item.detail ? `: ${item.detail}` : ''}</span>
            </span>
            <button
              type="button"
              disabled={retrying || deleting}
              onClick={() => onRetry(item)}
              className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline cursor-pointer disabled:opacity-50"
            >
              <RotateCcw size={10} strokeWidth={2} />
              <span>Retry</span>
            </button>
          </>
        )}
        {unclear && (
          <span className="inline-flex items-center gap-1 font-medium text-[var(--status-ochre)]">
            <AlertTriangle size={11} className="shrink-0" />
            <span>Unclear if it was sent. Check your phone before sending again.</span>
          </span>
        )}
        {canDelete && item.status !== 'queued' && (
          <button
            type="button"
            disabled={deleting}
            onClick={() => onDelete(item)}
            title="Delete this stuck or unclear message from the queue"
            className="inline-flex items-center gap-1 underline hover:text-[var(--status-brick)] cursor-pointer disabled:opacity-50"
          >
            <Trash2 size={10} strokeWidth={2} />
            <span>{deleting ? 'Deleting…' : 'Delete'}</span>
          </button>
        )}
      </div>
    </div>
  );
}

function ReactionBadges({
  reactions,
  outgoing,
}: {
  reactions: ChatMessageReaction[];
  outgoing: boolean;
}) {
  if (!reactions || reactions.length === 0) return null;
  return (
    <div className={`flex flex-wrap gap-1 px-1 ${outgoing ? 'justify-end' : 'justify-start'}`}>
      {reactions.map((r) => {
        const who =
          r.from_me && r.from_contact
            ? 'You and contact'
            : r.from_me
              ? 'You'
              : 'Contact';
        return (
          <span
            key={r.emoji}
            title={`${who} reacted ${r.emoji}`}
            className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11.5px] leading-none shadow-[var(--shadow-2xs)] ${
              r.from_me
                ? 'border-[var(--accent)]/40 bg-[var(--accent-subtle)] text-[var(--text)]'
                : 'border-[var(--hairline)] bg-[var(--surface)] text-[var(--text)]'
            }`}
          >
            <span aria-hidden="true">{r.emoji}</span>
            {r.count > 1 && (
              <span className="font-mono-tabular text-[10.5px] font-medium text-[var(--text-secondary)]">
                {r.count}
              </span>
            )}
          </span>
        );
      })}
    </div>
  );
}

function MessageBubble({ message }: { message: ChatMessage }) {
  const outgoing = message.direction === 'outgoing';
  const attachments = message.attachments ?? [];
  const reactions = message.reactions ?? [];
  const delivery = outgoing ? getOutgoingMessageDeliveryState(message.status) : null;
  const bubbleClass = outgoing
    ? delivery?.tone === 'failed'
      ? 'rounded-2xl rounded-br-sm border border-[var(--status-brick)]/60 bg-[var(--status-brick)]/10 text-[var(--text)]'
      : delivery?.tone === 'warning'
        ? 'rounded-2xl rounded-br-sm border border-[var(--status-ochre)]/60 bg-[var(--accent)]/85 text-[var(--accent-text)]'
        : 'rounded-2xl rounded-br-sm bg-[var(--accent)] text-[var(--accent-text)]'
    : 'rounded-2xl rounded-bl-sm bg-[var(--surface-subtle)] text-[var(--text)] border border-[var(--hairline)]';

  return (
    <div className={`flex flex-col gap-1 ${outgoing ? 'items-end' : 'items-start'}`}>
      <div className={`max-w-[85%] whitespace-pre-wrap break-words px-3 py-2 text-[13px] leading-snug ${bubbleClass}`}>
        {message.body}
        <ChatAttachmentList
          attachments={attachments}
          outgoing={outgoing}
          hasBody={Boolean(message.body)}
        />
      </div>
      <ReactionBadges reactions={reactions} outgoing={outgoing} />
      <div
        className={`flex flex-wrap items-center gap-x-1.5 gap-y-0.5 px-1 text-[10.5px] ${
          outgoing ? 'justify-end' : 'justify-start'
        }`}
      >
        <span className="font-mono-tabular text-[var(--muted)]">
          {timeLabel(message.sent_at)}
          {outgoing && message.origin === 'phone' ? ' · from phone' : ''}
        </span>
        {delivery && (
          <span
            title={delivery.detail}
            className={`inline-flex items-center gap-1 font-medium ${DELIVERY_TONE_CLASSES[delivery.tone]}`}
          >
            <span aria-hidden="true" className="text-[var(--muted)]">
              ·
            </span>
            <DeliveryIcon tone={delivery.tone} />
            <span>{delivery.label}</span>
          </span>
        )}
      </div>
    </div>
  );
}

export function QuickChatWindow({ chat, index, narrow, onClose }: QuickChatWindowProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const { conversation, messages, outbox } = useChatThread(chat.phone);
  const bridge = useChatBridgeStatus();
  const send = useSendChatMessage(chat.phone);
  const cancel = useCancelQueuedMessage();
  const deleteOutbox = useDeleteOutboxMessage(chat.phone);
  const cleanOutbox = useCleanChatOutbox(chat.phone);
  const clearChat = useClearChatConversation(chat.phone);
  const markRead = useMarkChatRead(chat.phone);

  const [minimized, setMinimized] = useState(false);
  const [cleanMenuMode, setCleanMenuMode] = useState<'closed' | 'menu' | 'confirm-clear'>('closed');
  const [deletingOutboxId, setDeletingOutboxId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [stagedFiles, setStagedFiles] = useState<Array<{ id: string; file: File; previewUrl: string }>>([]);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ dx: number; dy: number; moved: boolean } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const stagedFilesRef = useRef(stagedFiles);
  stagedFilesRef.current = stagedFiles;
  const markedRef = useRef<string | null>(null);
  const isNearBottomRef = useRef(true);
  const initialScrolledRef = useRef(false);

  useEffect(() => {
    return () => {
      for (const item of stagedFilesRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  const conv = conversation.data;
  const unread = isChatUnread(conv);
  const messageList = useMemo(() => messages.data ?? [], [messages.data]);
  const pending = useMemo(() => {
    const seen = new Set(messageList.map((m) => m.outbox_id).filter(Boolean));
    return (outbox.data ?? []).filter((o) => !seen.has(o.id));
  }, [messageList, outbox.data]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    isNearBottomRef.current = true;
    setShowJumpToLatest(false);
  }, []);

  useEffect(() => {
    if (!conv || minimized || !unread) return;
    const key = `${conv.id}:${conv.last_incoming_at}`;
    const markVisibleChatRead = () => {
      if (document.hidden || markedRef.current === key) return;
      markedRef.current = key;
      markRead.mutate(conv.id, {
        onError: () => { if (markedRef.current === key) markedRef.current = null; },
      });
    };
    markVisibleChatRead();
    document.addEventListener('visibilitychange', markVisibleChatRead);
    return () => document.removeEventListener('visibilitychange', markVisibleChatRead);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conv?.id, conv?.last_incoming_at, conv?.last_read_at, conv?.last_direction, minimized, unread]);

  // Smart auto-scroll: only jump to bottom if user is already near bottom (or on initial open)
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el || minimized) return;
    if (!initialScrolledRef.current || isNearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      initialScrolledRef.current = true;
      setShowJumpToLatest(false);
    } else {
      setShowJumpToLatest(true);
    }
  }, [messageList.length, pending.length, minimized]);

  // Keep dragged desktop chat window clamped within viewport when window resizes
  useEffect(() => {
    if (narrow || !pos) return;
    const onResize = () => {
      const el = rootRef.current;
      if (!el) return;
      setPos((prev) =>
        prev
          ? {
              x: clamp(prev.x, 0, Math.max(0, window.innerWidth - el.offsetWidth)),
              y: clamp(prev.y, 56, Math.max(56, window.innerHeight - el.offsetHeight)),
            }
          : null,
      );
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [narrow, pos]);

  const addStagedFiles = useCallback(
    (incoming: File[]) => {
      const valid: File[] = [];
      let rejectedCount = 0;
      for (const f of incoming) {
        if (isSupportedImageFile(f)) {
          valid.push(f);
        } else {
          rejectedCount++;
        }
      }
      if (rejectedCount > 0) {
        toast('Only JPG, PNG, WebP, or GIF images can be sent via MMS', 'error');
      }
      if (valid.length === 0) return;

      setStagedFiles((prev) => {
        const available = MAX_OUTBOUND_MMS_IMAGES - prev.length;
        if (available <= 0) {
          toast(`Maximum ${MAX_OUTBOUND_MMS_IMAGES} photos per message`, 'error');
          return prev;
        }
        const slice = valid.slice(0, available);
        if (valid.length > slice.length) {
          toast(`Only the first ${available} photo(s) were added (max ${MAX_OUTBOUND_MMS_IMAGES})`, 'error');
        }
        const nextItems = slice.map((file, idx) => ({
          id: `${Date.now()}-${idx}-${Math.random().toString(16).slice(2)}`,
          file,
          previewUrl: URL.createObjectURL(file),
        }));
        return [...prev, ...nextItems];
      });
    },
    [toast],
  );

  const removeStagedFile = useCallback((id: string) => {
    setStagedFiles((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  }, []);

  const clearAllStagedFiles = useCallback(() => {
    setStagedFiles((prev) => {
      for (const item of prev) {
        URL.revokeObjectURL(item.previewUrl);
      }
      return [];
    });
  }, []);

  const online = bridgeIsOnline(bridge.data);
  const trimmed = draft.trim();
  const isBusy = send.isPending || uploadingMedia;
  const canSend =
    (trimmed.length > 0 || stagedFiles.length > 0) &&
    trimmed.length <= MAX_LENGTH &&
    !isBusy;

  const submit = async () => {
    if (!canSend) return;
    const body = trimmed;
    const filesSnapshot = stagedFiles.map((s) => s.file);
    isNearBottomRef.current = true;

    let uploadedAttachments = undefined;
    if (filesSnapshot.length > 0) {
      if (!user) {
        toast('Please sign in to send photos', 'error');
        return;
      }
      setUploadingMedia(true);
      try {
        uploadedAttachments = await compressAndUploadChatImages(filesSnapshot, user.id);
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not prepare image', 'error');
        setUploadingMedia(false);
        return;
      }
      setUploadingMedia(false);
    }

    send.mutate(
      { body, attachments: uploadedAttachments },
      {
        onSuccess: () => {
          setDraft('');
          clearAllStagedFiles();
          scrollToBottom('smooth');
        },
        onError: (err) => toast(err instanceof Error ? err.message : 'Could not queue the message', 'error'),
      },
    );
  };

  const handleRetryOutbox = (item: ChatOutboxItem) => {
    isNearBottomRef.current = true;
    send.mutate(
      { body: item.body, attachments: item.attachments ?? [] },
      {
        onSuccess: () => {
          toast('Message re-queued');
          scrollToBottom('smooth');
        },
        onError: (err) => toast(err instanceof Error ? err.message : 'Retry failed', 'error'),
      },
    );
  };

  const handleDeleteOutbox = (item: ChatOutboxItem) => {
    setDeletingOutboxId(item.id);
    deleteOutbox.mutate(item, {
      onSuccess: () => toast('Message deleted'),
      onError: (err) => toast(err instanceof Error ? err.message : 'Could not delete message', 'error'),
      onSettled: () => setDeletingOutboxId((cur) => (cur === item.id ? null : cur)),
    });
  };

  const handleCleanOutbox = () => {
    if (!conv?.id) return;
    cleanOutbox.mutate(conv.id, {
      onSuccess: () => {
        setCleanMenuMode('closed');
        toast('Cleaned pending and stuck messages');
      },
      onError: (err) => toast(err instanceof Error ? err.message : 'Could not clean chat queue', 'error'),
    });
  };

  const handleClearChat = () => {
    if (!conv?.id) return;
    clearChat.mutate(conv.id, {
      onSuccess: () => {
        setCleanMenuMode('closed');
        isNearBottomRef.current = true;
        setShowJumpToLatest(false);
        toast('Chat cleared');
      },
      onError: (err) => toast(err instanceof Error ? err.message : 'Could not clear chat', 'error'),
    });
  };

  const hasAnythingToClean = Boolean(conv) || messageList.length > 0 || pending.length > 0;

  const handleCopyPhone = async () => {
    try {
      await navigator.clipboard.writeText(formatUsPhoneDisplay(chat.phone));
      toast('Phone number copied');
    } catch {
      toast('Copy failed', 'error');
    }
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (narrow || (e.target as HTMLElement).closest('button')) return;
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragRef.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const el = rootRef.current;
    if (!drag || !el) return;
    drag.moved = true;
    setPos({
      x: clamp(e.clientX - drag.dx, 0, Math.max(0, window.innerWidth - el.offsetWidth)),
      y: clamp(e.clientY - drag.dy, 56, Math.max(56, window.innerHeight - el.offsetHeight)),
    });
  };
  const onPointerUp = () => {
    const wasDrag = dragRef.current?.moved;
    dragRef.current = null;
    if (!wasDrag && minimized) {
      setMinimized(false);
    }
  };

  const handleListScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 72;
    isNearBottomRef.current = nearBottom;
    if (nearBottom) {
      setShowJumpToLatest(false);
    }
  };

  const style: React.CSSProperties = narrow
    ? { left: 8, right: 8, bottom: 'max(8px, env(safe-area-inset-bottom))' }
    : pos
      ? { left: pos.x, top: pos.y, width: CHAT_WINDOW_WIDTH }
      : { right: 16 + index * (CHAT_WINDOW_WIDTH + 12), bottom: 16, width: CHAT_WINDOW_WIDTH };

  let lastDay = '';

  return (
    <>
      {narrow && !minimized && (
        <div
          aria-hidden="true"
          onClick={() => setMinimized(true)}
          className="fixed inset-0 z-[44] bg-slate-950/30 backdrop-blur-[1px]"
        />
      )}

      <div
        ref={rootRef}
        role="region"
        aria-label={`Chat with ${chat.name}`}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            if (cleanMenuMode !== 'closed') {
              setCleanMenuMode('closed');
              return;
            }
            onClose();
          }
        }}
        onDragOver={(e) => {
          if (minimized) return;
          if (e.dataTransfer?.types?.includes('Files')) {
            e.preventDefault();
            setDragActive(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDragActive(false);
          }
        }}
        onDrop={(e) => {
          setDragActive(false);
          if (minimized) return;
          const dropped = Array.from(e.dataTransfer?.files ?? []);
          if (dropped.length > 0) {
            e.preventDefault();
            addStagedFiles(dropped);
          }
        }}
        style={{ ...style, boxShadow: 'var(--shadow-float)' }}
        className={`pointer-events-auto fixed z-[45] flex flex-col overflow-hidden rounded-xl border bg-[var(--surface)] text-[var(--text)] ${
          dragActive ? 'border-[var(--accent)] ring-2 ring-[var(--accent-ring)]' : 'border-[var(--hairline)]'
        } ${
          minimized ? '' : narrow ? 'h-[min(76dvh,560px)]' : 'h-[480px] max-h-[calc(100vh-76px)]'
        }`}
      >
        <div
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onClick={() => {
            if (narrow && minimized) setMinimized(false);
          }}
          className={`flex shrink-0 items-center justify-between gap-2 border-b border-[var(--hairline)] px-3.5 py-2.5 transition-ui ${
            minimized && unread
              ? 'bg-[var(--surface-selected)]'
              : 'bg-[var(--surface-subtle)]'
          } ${narrow ? (minimized ? 'cursor-pointer' : '') : 'cursor-move touch-none select-none'}`}
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              {minimized && unread && (
                <span
                  aria-label="Unread message"
                  className="inline-block h-2 w-2 shrink-0 rounded-full bg-[var(--status-brick)]"
                />
              )}
              <span className="truncate text-[13.5px] font-semibold text-[var(--text)]">
                {chat.name || 'Chat'}
              </span>
              {conv && <ProtocolLabel protocol={conv.protocol} />}
            </div>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span className="font-mono-tabular text-[11px] text-[var(--muted)]">
                {formatUsPhoneDisplay(chat.phone)}
              </span>
              <button
                type="button"
                aria-label="Copy phone number"
                title="Copy phone number"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleCopyPhone();
                }}
                className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer transition-ui"
              >
                <Copy size={11} strokeWidth={1.75} />
              </button>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={!hasAnythingToClean || cleanOutbox.isPending || clearChat.isPending}
              aria-label="Clean or clear chat"
              title="Clean or clear chat"
              onClick={(e) => {
                e.stopPropagation();
                if (minimized) setMinimized(false);
                setCleanMenuMode((cur) =>
                  cur === 'closed' ? (pending.length > 0 ? 'menu' : 'confirm-clear') : 'closed',
                );
              }}
              className={`inline-flex h-7 w-7 max-md:h-11 max-md:w-11 items-center justify-center rounded-lg transition-ui cursor-pointer disabled:pointer-events-none disabled:opacity-40 ${
                cleanMenuMode !== 'closed'
                  ? 'bg-[var(--status-brick)]/15 text-[var(--status-brick)]'
                  : 'text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--status-brick)]'
              }`}
            >
              <Trash2 size={14} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              aria-label={minimized ? 'Expand chat' : 'Minimize chat'}
              title={minimized ? 'Expand chat' : 'Minimize chat'}
              onClick={(e) => {
                e.stopPropagation();
                setMinimized((v) => !v);
                setCleanMenuMode('closed');
              }}
              className="inline-flex h-7 w-7 max-md:h-11 max-md:w-11 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] transition-ui cursor-pointer"
            >
              {minimized ? (
                <ChevronUp size={15} strokeWidth={1.75} />
              ) : (
                <Minus size={14} strokeWidth={1.75} />
              )}
            </button>
            <button
              type="button"
              aria-label="Close chat"
              title="Close chat (Esc)"
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              className="inline-flex h-7 w-7 max-md:h-11 max-md:w-11 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] transition-ui cursor-pointer"
            >
              <X size={15} strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {!minimized && (
          <>
            {cleanMenuMode !== 'closed' && (
              <div className="shrink-0 border-b border-[var(--hairline)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-[12px]">
                {cleanMenuMode === 'menu' ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[var(--text)]">Clean or clear chat</span>
                      <button
                        type="button"
                        onClick={() => setCleanMenuMode('closed')}
                        className="text-[11px] text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {pending.length > 0 && (
                        <button
                          type="button"
                          disabled={cleanOutbox.isPending || clearChat.isPending}
                          onClick={handleCleanOutbox}
                          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--hairline)] bg-[var(--surface)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-hover)] cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 size={11.5} strokeWidth={1.75} className="text-[var(--status-ochre)]" />
                          <span>
                            {cleanOutbox.isPending
                              ? 'Cleaning…'
                              : `Clean stuck & unclear (${pending.length})`}
                          </span>
                        </button>
                      )}
                      {conv && (
                        <button
                          type="button"
                          disabled={cleanOutbox.isPending || clearChat.isPending}
                          onClick={() => setCleanMenuMode('confirm-clear')}
                          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--status-brick)]/40 bg-[var(--status-brick)]/10 px-2.5 py-1 text-[11.5px] font-medium text-[var(--status-brick)] hover:bg-[var(--status-brick)]/20 cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 size={11.5} strokeWidth={1.75} />
                          <span>Clear entire chat</span>
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p className="text-[11.5px] leading-snug text-[var(--text)]">
                      Clear all messages and queue for this chat in CRM? Messages on your phone will not be deleted.
                    </p>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={clearChat.isPending}
                        onClick={() => setCleanMenuMode('closed')}
                        className="rounded-md border border-[var(--hairline)] bg-[var(--surface)] px-2.5 py-1 text-[11.5px] text-[var(--muted)] hover:text-[var(--text)] cursor-pointer disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={clearChat.isPending}
                        onClick={handleClearChat}
                        className="inline-flex items-center gap-1 rounded-md bg-[var(--status-brick)] px-2.5 py-1 text-[11.5px] font-medium text-white hover:opacity-90 cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 size={11.5} strokeWidth={1.75} />
                        <span>{clearChat.isPending ? 'Clearing…' : 'Delete chat'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {!online && (
              <div className="flex shrink-0 items-start gap-2 border-b border-[var(--hairline)] bg-[var(--status-ochre)]/12 px-3.5 py-2 text-[11.5px] text-[var(--text)]">
                <AlertTriangle size={13} className="mt-0.5 shrink-0 text-[var(--status-ochre)]" />
                <span>
                  The phone link is offline. New replies may be missing, and your messages will send once it
                  reconnects.
                </span>
              </div>
            )}

            <div className="relative flex-1 min-h-0 flex flex-col">
              <div
                ref={listRef}
                onScroll={handleListScroll}
                className="flex-1 space-y-2.5 overflow-y-auto bg-[var(--bg)]/40 px-3.5 py-3"
              >
                {(conversation.isLoading || (Boolean(conv) && messages.isLoading)) && (
                  <div className="py-8 text-center text-[12.5px] text-[var(--muted)]">Loading…</div>
                )}
                {conversation.isError && (
                  <div className="py-8 text-center text-[12.5px] text-[var(--status-brick)]">
                    Could not load this chat.
                  </div>
                )}
                {!conversation.isLoading &&
                  messageList.length === 0 &&
                  pending.length === 0 &&
                  !conversation.isError && (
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
                    retrying={send.isPending}
                    deleting={deletingOutboxId === o.id}
                    onCancel={(item) =>
                      cancel.mutate(item, {
                        onError: (err) =>
                          toast(err instanceof Error ? err.message : 'Could not cancel', 'error'),
                      })
                    }
                    onRetry={handleRetryOutbox}
                    onDelete={handleDeleteOutbox}
                  />
                ))}
              </div>

              {showJumpToLatest && (
                <button
                  type="button"
                  onClick={() => scrollToBottom('smooth')}
                  className="absolute bottom-2.5 left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-ui"
                  style={{ boxShadow: 'var(--shadow-sm)' }}
                >
                  <ArrowDown size={12} strokeWidth={2} className="text-[var(--accent)]" />
                  <span>Jump to latest</span>
                </button>
              )}
            </div>

            <div className="shrink-0 border-t border-[var(--hairline)] bg-[var(--surface)] p-2.5">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                multiple
                className="hidden"
                onChange={(e) => {
                  const chosen = Array.from(e.target.files ?? []);
                  if (chosen.length > 0) addStagedFiles(chosen);
                  e.target.value = '';
                }}
              />
              {stagedFiles.length > 0 && (
                <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--hairline)] bg-[var(--surface-subtle)] p-1.5">
                  {stagedFiles.map((item) => (
                    <div
                      key={item.id}
                      className="relative h-12 w-12 shrink-0 overflow-hidden rounded-md border border-[var(--hairline)] bg-[var(--surface)]"
                    >
                      <img
                        src={item.previewUrl}
                        alt={item.file.name || 'Selected image'}
                        className="h-full w-full object-cover"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        aria-label={`Remove ${item.file.name || 'image'}`}
                        onClick={() => removeStagedFile(item.id)}
                        className="absolute right-0.5 top-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black cursor-pointer disabled:opacity-50"
                      >
                        <X size={10} />
                      </button>
                    </div>
                  ))}
                  {trimmed.length > 0 && (
                    <span className="text-[10.5px] text-[var(--muted)] px-1">
                      Photo sends first, then text
                    </span>
                  )}
                </div>
              )}
              <div className="flex items-end gap-1.5">
                <button
                  type="button"
                  aria-label="Attach photo (MMS)"
                  title="Attach photo (MMS)"
                  disabled={isBusy || stagedFiles.length >= MAX_OUTBOUND_MMS_IMAGES}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-10 w-9 max-md:h-11 max-md:w-11 shrink-0 items-center justify-center rounded-lg border border-[var(--hairline)] bg-[var(--bg)] text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-50 transition-ui cursor-pointer"
                >
                  <ImagePlus size={16} strokeWidth={1.75} />
                </button>
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onPaste={(e) => {
                    const pastedImages = Array.from(e.clipboardData?.files ?? []).filter((f) =>
                      f.type.startsWith('image/'),
                    );
                    if (pastedImages.length > 0) {
                      e.preventDefault();
                      addStagedFiles(pastedImages);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void submit();
                    }
                  }}
                  rows={2}
                  maxLength={MAX_LENGTH}
                  placeholder={
                    stagedFiles.length > 0
                      ? 'Optional message after photo…'
                      : 'Message (Enter to send, Shift+Enter for new line)'
                  }
                  aria-label="Message"
                  className="min-h-[42px] max-h-28 w-full resize-none rounded-lg border border-[var(--hairline)] bg-[var(--bg)] px-3 py-2 text-[13px] text-[var(--text)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none transition-ui"
                />
                <button
                  type="button"
                  aria-label={stagedFiles.length > 0 ? 'Send MMS' : 'Send message'}
                  disabled={!canSend}
                  onClick={() => void submit()}
                  className="inline-flex h-10 w-10 max-md:h-11 max-md:w-11 shrink-0 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--accent-text)] hover:bg-[var(--accent-hover)] disabled:pointer-events-none disabled:opacity-50 transition-ui cursor-pointer shadow-[var(--shadow-xs)]"
                >
                  {isBusy ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <Send size={15} strokeWidth={1.75} />
                  )}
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
    </>
  );
}
