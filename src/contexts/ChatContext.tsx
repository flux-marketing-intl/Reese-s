import React, { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { OpenChat } from '../components/chat/QuickChatWindow';
import { useChatRealtime } from '../hooks/useChat';

const QuickChatWindow = lazy(() =>
  import('../components/chat/QuickChatWindow').then((module) => ({ default: module.QuickChatWindow })),
);

interface ChatContextValue {
  openChat: (chat: OpenChat) => void;
  closeChat: (phone: string) => void;
}

const ChatContext = createContext<ChatContextValue | null>(null);

const NARROW_QUERY = '(max-width: 767px)';

function useIsNarrow() {
  const [narrow, setNarrow] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(NARROW_QUERY).matches : false,
  );
  useEffect(() => {
    const mq = window.matchMedia(NARROW_QUERY);
    const onChange = () => setNarrow(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return narrow;
}

/**
 * Owns the floating Quick Chat windows. Up to three are open side by side on a desktop,
 * one on a phone. Opening a number that is already open just keeps it open.
 */
export function ChatProvider({ children }: { children: React.ReactNode }) {
  const [chats, setChats] = useState<OpenChat[]>([]);
  const narrow = useIsNarrow();
  const maxOpen = narrow ? 1 : 3;

  useChatRealtime();

  const openChat = useCallback(
    (chat: OpenChat) => {
      setChats((prev) => {
        const rest = prev.filter((c) => c.phone !== chat.phone);
        // Newest first so it takes the right-most slot; drop the oldest beyond the limit.
        return [chat, ...rest].slice(0, maxOpen);
      });
    },
    [maxOpen],
  );

  const closeChat = useCallback((phone: string) => {
    setChats((prev) => prev.filter((c) => c.phone !== phone));
  }, []);

  const value = useMemo(() => ({ openChat, closeChat }), [openChat, closeChat]);

  return (
    <ChatContext.Provider value={value}>
      {children}
      <Suspense fallback={null}>
        {chats.map((chat, index) => (
          <QuickChatWindow
            key={chat.phone}
            chat={chat}
            index={index}
            narrow={narrow}
            onClose={() => closeChat(chat.phone)}
          />
        ))}
      </Suspense>
    </ChatContext.Provider>
  );
}

export function useChat() {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error('useChat must be used inside ChatProvider');
  return ctx;
}
