import { MessageSquare } from 'lucide-react';
import { useChat } from '../../contexts/ChatContext';
import { useChatSummary } from '../../hooks/useChat';
import { normalizeUsPhone } from '../../lib/chatPhone';
import { isChatUnread, shortAge } from '../../lib/chatStatus';

interface QuickChatButtonProps {
  /** The number as stored on the lead / technician (any US format). */
  phone: string | null | undefined;
  /** Name shown in the chat window header. */
  name: string;
  /** Show the time of the last message next to the icon. */
  showTime?: boolean;
  className?: string;
}

/**
 * Opens a floating chat for one person. Shows a dot when the contact sent the newest
 * message and the chat has not been opened since. Non-US numbers get a disabled button.
 */
export function QuickChatButton({ phone, name, showTime = true, className = '' }: QuickChatButtonProps) {
  const { openChat } = useChat();
  const e164 = normalizeUsPhone(phone);
  const summary = useChatSummary(e164);

  if (!phone?.trim()) return null;

  if (!e164) {
    return (
      <span
        title="Quick Chat supports US numbers only"
        aria-label="Quick Chat unavailable: not a US number"
        className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] text-[var(--muted)] opacity-40 ${className}`}
      >
        <MessageSquare size={14} strokeWidth={1.5} />
      </span>
    );
  }

  const unread = isChatUnread(summary.data);
  const age = showTime ? shortAge(summary.data?.last_message_at) : '';

  return (
    <button
      type="button"
      aria-label={unread ? `Open chat with ${name} (unread reply)` : `Open chat with ${name}`}
      title={unread ? 'New reply' : 'Quick Chat'}
      onClick={(e) => {
        e.stopPropagation();
        openChat({ phone: e164, name });
      }}
      className={`relative inline-flex h-6 shrink-0 items-center gap-1 rounded-[4px] px-1.5 text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer transition-ui ${
        unread ? 'text-[var(--accent)]' : ''
      } ${className}`}
    >
      <MessageSquare size={14} strokeWidth={unread ? 2 : 1.5} />
      {age && <span className="font-mono-tabular text-[10.5px]">{age}</span>}
      {unread && (
        <span
          aria-hidden="true"
          className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[var(--status-brick)] ring-2 ring-[var(--surface)]"
        />
      )}
    </button>
  );
}
