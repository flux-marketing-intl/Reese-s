import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { useThrottledInvalidate } from './useThrottledInvalidate';
import type {
  ChatAttachmentMeta,
  ChatBridgeStatus,
  ChatConversation,
  ChatConversationSummary,
  ChatMessage,
  ChatOutboxItem,
} from '../types/database';

const SUMMARY_COLUMNS =
  'phone_e164,protocol,last_message_at,last_incoming_at,last_outgoing_at,last_direction,last_read_at';

// ---------------------------------------------------------------------------
// Batched summary lookup. Every Quick Chat button asks for its own phone; the
// requests made within a few milliseconds are merged into ONE database read, so
// a table of 50 rows costs one query, not 50.
// ---------------------------------------------------------------------------
interface Waiter {
  resolve: (row: ChatConversationSummary | null) => void;
  reject: (err: unknown) => void;
}

const waiting = new Map<string, Waiter[]>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

async function flushSummaries() {
  flushTimer = null;
  const batch = new Map(waiting);
  waiting.clear();
  const phones = [...batch.keys()];
  try {
    const rows = new Map<string, ChatConversationSummary>();
    for (let i = 0; i < phones.length; i += 100) {
      const { data, error } = await supabase
        .from('chat_conversations')
        .select(SUMMARY_COLUMNS)
        .in('phone_e164', phones.slice(i, i + 100));
      if (error) throw error;
      for (const row of (data ?? []) as ChatConversationSummary[]) rows.set(row.phone_e164, row);
    }
    for (const [phone, waiters] of batch) {
      for (const w of waiters) w.resolve(rows.get(phone) ?? null);
    }
  } catch (err) {
    for (const waiters of batch.values()) for (const w of waiters) w.reject(err);
  }
}

function loadSummary(phone: string): Promise<ChatConversationSummary | null> {
  return new Promise((resolve, reject) => {
    const list = waiting.get(phone) ?? [];
    list.push({ resolve, reject });
    waiting.set(phone, list);
    if (flushTimer === null) flushTimer = setTimeout(() => void flushSummaries(), 20);
  });
}

/** Unread dot / last-message time for one phone (E.164). Returns null data when no chat exists. */
export function useChatSummary(phone: string | null) {
  return useQuery<ChatConversationSummary | null>({
    queryKey: ['chat', 'summary', phone],
    queryFn: () => loadSummary(phone as string),
    enabled: Boolean(phone),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

// ---------------------------------------------------------------------------
// App-wide live updates for conversation summaries and the bridge status.
// ---------------------------------------------------------------------------
export function useChatRealtime() {
  const queryClient = useQueryClient();
  const invalidate = useThrottledInvalidate(queryClient, 1500);

  useEffect(() => {
    const channel = supabase
      .channel('chat-conversations-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_conversations' }, (event) => {
        const phones = new Set(
          [event.new, event.old]
            .map((row) => (row as { phone_e164?: string }).phone_e164)
            .filter((phone): phone is string => Boolean(phone)),
        );
        const chatKeys = phones.size
          ? [...phones].flatMap((phone) => [['chat', 'summary', phone], ['chat', 'conversation', phone]])
          : [['chat', 'summary'], ['chat', 'conversation']];
        invalidate([...chatKeys, ['technicians_list', true, true]]);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_bridge_status' }, () => {
        invalidate([['chat', 'bridge']]);
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [invalidate]);
}

export function useChatBridgeStatus() {
  return useQuery<ChatBridgeStatus | null>({
    queryKey: ['chat', 'bridge'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('chat_bridge_status')
        .select('*')
        .eq('id', 1)
        .maybeSingle();
      if (error) throw error;
      return (data as ChatBridgeStatus | null) ?? null;
    },
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
}

// ---------------------------------------------------------------------------
// One open chat: conversation row, recent messages, and messages still waiting
// to be sent by the connector.
// ---------------------------------------------------------------------------
export function useChatThread(phone: string) {
  const queryClient = useQueryClient();
  const invalidate = useThrottledInvalidate(queryClient, 800);

  const conversation = useQuery<ChatConversation | null>({
    queryKey: ['chat', 'conversation', phone],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('chat_conversations')
        .select('*')
        .eq('phone_e164', phone)
        .maybeSingle();
      if (error) throw error;
      return (data as ChatConversation | null) ?? null;
    },
    refetchInterval: 30_000,
  });
  const conversationId = conversation.data?.id ?? null;

  const messages = useQuery<ChatMessage[]>({
    queryKey: ['chat', 'messages', conversationId],
    enabled: Boolean(conversationId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('chat_messages')
        .select('*')
        .eq('conversation_id', conversationId as string)
        .order('sent_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(200);
      if (error) throw error;
      return ((data ?? []) as ChatMessage[]).reverse();
    },
    refetchInterval: 30_000,
  });

  const outbox = useQuery<ChatOutboxItem[]>({
    queryKey: ['chat', 'outbox', conversationId],
    enabled: Boolean(conversationId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('chat_outbox')
        .select('*')
        .eq('conversation_id', conversationId as string)
        .in('status', ['queued', 'sending', 'accepted', 'rejected', 'ambiguous'])
        .order('created_at', { ascending: true })
        .limit(20);
      if (error) throw error;
      return (data ?? []) as ChatOutboxItem[];
    },
    refetchInterval: 10_000,
  });

  useEffect(() => {
    if (!conversationId) return;
    const filter = `conversation_id=eq.${conversationId}`;
    const channel = supabase
      .channel(`chat-thread-${conversationId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_messages', filter }, () => {
        invalidate([['chat', 'messages', conversationId]]);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_outbox', filter }, () => {
        invalidate([['chat', 'outbox', conversationId]]);
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [conversationId, invalidate]);

  return { conversation, messages, outbox };
}

export type SendChatInput = string | { body?: string; attachments?: ChatAttachmentMeta[] };

/** Queue a text and/or MMS images. The connector on the PC picks it up and sends it through Google Messages. */
export function useSendChatMessage(phone: string) {
  const queryClient = useQueryClient();
  const { user, profile } = useAuth();

  return useMutation({
    mutationFn: async (input: SendChatInput) => {
      if (!user) throw new Error('Not signed in');
      const trimmedBody = (typeof input === 'string' ? input : (input.body ?? '')).trim();
      const attachments = typeof input === 'string' ? [] : (input.attachments ?? []);
      if (!trimmedBody && attachments.length === 0) {
        throw new Error('Enter a message or attach an image');
      }

      const { data: conversationId, error: openError } = await supabase.rpc('chat_open_conversation', {
        p_phone: phone,
      });
      if (openError) throw openError;

      const convId = conversationId as string;
      const authorName = profile?.full_name ?? '';

      if (attachments.length > 0) {
        // The bridge requires media and text to be sent separately so the phone does not drop the media.
        const { error: mmsError } = await supabase.from('chat_outbox').insert({
          conversation_id: convId,
          body: '',
          attachments,
          created_by: user.id,
          created_by_name: authorName,
        });
        if (mmsError) throw mmsError;
      }

      if (trimmedBody) {
        const { error: textError } = await supabase.from('chat_outbox').insert({
          conversation_id: convId,
          body: trimmedBody,
          attachments: [],
          created_by: user.id,
          created_by_name: authorName,
        });
        if (textError) throw textError;
      }

      return convId;
    },
    onSuccess: (conversationId) => {
      void queryClient.invalidateQueries({ queryKey: ['chat', 'conversation', phone] });
      void queryClient.invalidateQueries({ queryKey: ['chat', 'outbox', conversationId] });
    },
  });
}

/** A message that is still only "queued" can be withdrawn. Anything the connector already tried cannot. */
export function useCancelQueuedMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (item: ChatOutboxItem) => {
      const { data, error } = await supabase
        .from('chat_outbox')
        .update({ status: 'canceled' })
        .eq('id', item.id)
        .eq('status', 'queued')
        .select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw new Error('Already being sent; it can no longer be cancelled.');
    },
    onSettled: (_data, _err, item) => {
      void queryClient.invalidateQueries({ queryKey: ['chat', 'outbox', item.conversation_id] });
    },
  });
}

export function useDeleteOutboxMessage(phone: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (item: ChatOutboxItem) => {
      const { error } = await supabase
        .from('chat_outbox')
        .delete()
        .eq('id', item.id)
        .in('status', ['queued', 'sending', 'accepted', 'rejected', 'ambiguous', 'canceled']);
      if (error) throw error;
    },
    onSettled: (_data, _err, item) => {
      void queryClient.invalidateQueries({ queryKey: ['chat', 'outbox', item.conversation_id] });
      void queryClient.invalidateQueries({ queryKey: ['chat', 'conversation', phone] });
    },
  });
}

export function useCleanChatOutbox(phone: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (conversationId: string) => {
      const { error } = await supabase
        .from('chat_outbox')
        .delete()
        .eq('conversation_id', conversationId)
        .in('status', ['queued', 'sending', 'accepted', 'rejected', 'ambiguous', 'canceled']);
      if (error) throw error;
    },
    onSettled: (_data, _err, conversationId) => {
      void queryClient.invalidateQueries({ queryKey: ['chat', 'outbox', conversationId] });
      void queryClient.invalidateQueries({ queryKey: ['chat', 'conversation', phone] });
    },
  });
}

export function useClearChatConversation(phone: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (conversationId: string) => {
      const { error } = await supabase
        .from('chat_conversations')
        .delete()
        .eq('id', conversationId);
      if (error) throw error;
    },
    onSuccess: (_data, conversationId) => {
      queryClient.setQueryData(['chat', 'conversation', phone], null);
      queryClient.setQueryData(['chat', 'messages', conversationId], []);
      queryClient.setQueryData(['chat', 'outbox', conversationId], []);
      void queryClient.invalidateQueries({ queryKey: ['chat', 'summary', phone] });
      void queryClient.invalidateQueries({ queryKey: ['chat', 'conversation', phone] });
      void queryClient.invalidateQueries({ queryKey: ['chat', 'messages', conversationId] });
      void queryClient.invalidateQueries({ queryKey: ['chat', 'outbox', conversationId] });
      void queryClient.invalidateQueries({ queryKey: ['technicians_list', true, true] });
    },
  });
}

export function useMarkChatRead(phone: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (conversationId: string) => {
      const { error } = await supabase.rpc('chat_mark_read', { p_conversation_id: conversationId });
      if (error) throw error;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['chat', 'summary', phone] });
      void queryClient.invalidateQueries({ queryKey: ['chat', 'conversation', phone] });
    },
  });
}
