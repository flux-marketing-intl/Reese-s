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
  showFirstMessageStatus?: boolean;
  className?: string;
}

export function QuickChatButton({
  phone, name, showTime = true, showFirstMessageStatus = false, className = '',
}: QuickChatButtonProps) {
  const { openChat } = useChat();
  const e164 = normalizeUsPhone(phone);
  const summary = useChatSummary(e164);

  if (!phone?.trim()) return null;

  if (!e164) {
    return (
      <span
        title="Quick Chat supports US numbers only"
        aria-label="Quick Chat unavailable: not a US number"
        className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--muted)] opacity-40 ${className}`}
      >
        <MessageSquare size={14} strokeWidth={1.75} />
      </span>
    );
  }

  const unread = isChatUnread(summary.data);
  const incoming = summary.data?.last_direction === 'incoming';
  const needsFirstMessage = showFirstMessageStatus && summary.isSuccess && !summary.data?.last_outgoing_at;
  const protocol = summary.data?.protocol;
  const protocolText = protocol === 'rcs' ? 'RCS' : protocol === 'sms' ? 'SMS' : '';
  const status = unread ? 'Unread message' : incoming ? 'Last message from contact' : needsFirstMessage ? 'First message not sent' : '';
  const age = showTime ? shortAge(summary.data?.last_message_at) : '';
  const labelParts = [
    protocolText ? `Open ${protocolText} chat with ${name}` : `Open chat with ${name}`,
    status ? status.toLowerCase() : '',
  ].filter(Boolean);
  const tooltipParts = [protocolText, status || 'Quick Chat'].filter(Boolean);

  return (
    <button
      type="button"
      aria-label={labelParts.join(' · ')}
      title={tooltipParts.join(' · ')}
      onClick={(e) => {
        e.stopPropagation();
        openChat({ phone: e164, name });
      }}
      className={`relative inline-flex h-7 max-md:min-h-[40px] max-md:min-w-[40px] max-md:justify-center shrink-0 items-center gap-1 rounded-lg px-1.5 max-md:px-2 hover:bg-[var(--surface-hover)] cursor-pointer transition-ui ${
        needsFirstMessage ? 'text-[var(--accent)]' : 'text-[var(--muted)] hover:text-[var(--text)]'
      } ${className}`}
    >
      <span className="relative inline-flex items-center">
        <MessageSquare size={14} strokeWidth={needsFirstMessage || unread ? 2 : 1.75} />
        {(unread || incoming) && (
          <span
            aria-hidden="true"
            className={`absolute -right-1 -top-1 h-2 w-2 rounded-full ring-2 ring-[var(--surface)] ${
              unread ? 'bg-[var(--status-brick)]' : 'bg-[var(--status-ochre)]'
            }`}
          />
        )}
      </span>
      {protocolText && (
        <span
          className={`font-mono-tabular rounded px-1 py-0.5 text-[9.5px] font-semibold uppercase leading-none tracking-wide ${
            protocol === 'rcs'
              ? 'bg-[var(--accent-subtle)] text-[var(--accent)]'
              : 'border border-[var(--hairline)] bg-[var(--surface-subtle)] text-[var(--text-secondary)]'
          }`}
        >
          {protocolText}
        </span>
      )}
      {age && <span className="font-mono-tabular text-[11px]">{age}</span>}
    </button>
  );
}
