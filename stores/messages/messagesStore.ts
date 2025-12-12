import { create } from "zustand";
import { messagesService } from "../../lib/services/messagesService";
import {
  chatService,
  ChatMessage,
  Conversation,
} from "../../lib/services/chat";
import { mergeMessageIntoList } from "../../lib/utils/chatMessages";
import { logger } from "../../lib/utils/logger";
import type { Message } from "../../lib/types";

const EMAIL_CACHE_TTL = 2 * 60 * 1000; // 2 minutes
const CONVERSATIONS_CACHE_TTL = 60 * 1000; // 1 minute
const CHAT_MESSAGES_CACHE_TTL = 60 * 1000; // 1 minute
const MAX_CHAT_MESSAGES = 200;

interface MessagesState {
  messages: Message[];
  emailInbox: Message[];
  emailSent: Message[];
  chatMessages: ChatMessage[];
  chatMessagesCache: Record<
    string,
    {
      messages: ChatMessage[];
      hasMore: boolean;
      totalCount: number;
      lastFetchedAt: number;
    }
  >;
  conversations: Conversation[];
  unreadChatTotal: number;
  unreadEmailTotal: number;
  isLoading: boolean;
  error: string | null;
  conversationsError: string | null;
  isConversationsLoading: boolean;
  currentConversationId: string | null;
  currentCaseId: string | null;
  currentRoomId: string | null;
  unsubscribeMessages: (() => void) | null;
  unsubscribeConversations: (() => void) | null;
  lastMessagesFetchedAt: number | null;
  lastConversationsFetchedAt: number | null;
  lastConversationsUserId: string | null;

  fetchMessages: (force?: boolean) => Promise<void>;
  refreshEmailSegments: () => void;
  fetchConversations: (userId: string, force?: boolean) => Promise<void>;
  subscribeToConversations: (userId: string) => () => void;
  loadChatMessages: (params: {
    caseId: string;
    roomId?: string | null;
    clientId?: string | null;
    agentId?: string | null;
    force?: boolean;
  }) => Promise<{
    roomId: string | null;
    messages: ChatMessage[];
    hasMore: boolean;
    totalCount: number;
  }>;
  loadOlderChatMessages: (
    caseId: string,
    beforeTimestamp: number,
    clientId?: string,
    agentId?: string,
  ) => Promise<void>;
  sendChatMessage: (
    caseId: string,
    senderId: string,
    senderName: string,
    senderRole: "CLIENT" | "AGENT" | "ADMIN",
    message: string,
    attachments?: ChatMessage["attachments"],
    clientId?: string,
    agentId?: string,
  ) => Promise<boolean>;
  subscribeToChatMessages: (
    roomId: string,
    onNewMessage: (message: ChatMessage) => void,
    lastKnownTimestamp?: number,
  ) => () => void;
  markChatAsRead: (roomId: string, userId: string) => Promise<void>;
  markAsRead: (messageId: string) => Promise<void>;
  markAsUnread: (messageId: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  setCurrentConversation: (
    conversationId: string | null,
    caseId?: string | null,
  ) => void;
  addChatMessage: (message: ChatMessage) => void;
  setConversationUnread: (roomId: string, unread: number) => void;
  clearError: () => void;
}

const segmentEmails = (messages: Message[]) => {
  const inbox: Message[] = [];
  const sent: Message[] = [];
  let unread = 0;

  messages.forEach((message) => {
    const direction =
      message.direction ||
      ((message.role || "").toLowerCase() === "sent" ? "outgoing" : "incoming");

    // Only count unread for incoming messages (not outgoing)
    if (direction === "incoming") {
      const isUnread = message.unread ?? !message.isRead;
      if (isUnread) {
        unread += 1;
      }
      inbox.push(message);
    } else {
      sent.push(message);
    }
  });

  const sortBySentAt = (collection: Message[]) =>
    [...collection].sort((a, b) => {
      const timeA = a.sentAt ? new Date(a.sentAt).getTime() : 0;
      const timeB = b.sentAt ? new Date(b.sentAt).getTime() : 0;
      return timeB - timeA;
    });

  return {
    inbox: sortBySentAt(inbox),
    sent: sortBySentAt(sent),
    unread,
  };
};

const computeUnreadChatTotal = (conversations: Conversation[]) =>
  conversations.reduce(
    (total, conversation) => total + (conversation.unreadCount || 0),
    0,
  );

export const useMessagesStore = create<MessagesState>((set, get) => ({
  messages: [],
  emailInbox: [],
  emailSent: [],
  chatMessages: [],
  chatMessagesCache: {},
  conversations: [],
  unreadChatTotal: 0,
  unreadEmailTotal: 0,
  isLoading: false,
  error: null,
  conversationsError: null,
  isConversationsLoading: false,
  currentConversationId: null,
  currentCaseId: null,
  currentRoomId: null,
  unsubscribeMessages: null,
  unsubscribeConversations: null,
  lastMessagesFetchedAt: null,
  lastConversationsFetchedAt: null,
  lastConversationsUserId: null,

  fetchMessages: async (force = false) => {
    const { lastMessagesFetchedAt, messages } = get();
    const now = Date.now();
    if (
      !force &&
      lastMessagesFetchedAt &&
      messages.length > 0 &&
      now - lastMessagesFetchedAt < EMAIL_CACHE_TTL
    ) {
      return;
    }

    set({ isLoading: true, error: null });
    try {
      const [inboxMessages, sentMessages] = await Promise.all([
        messagesService.getEmails({
          direction: "incoming",
          page: 1,
          limit: 50,
        }),
        messagesService.getEmails({
          direction: "outgoing",
          page: 1,
          limit: 50,
        }),
      ]);

      const combined = [...inboxMessages, ...sentMessages].sort((a, b) => {
        const timeA = a.sentAt ? new Date(a.sentAt).getTime() : 0;
        const timeB = b.sentAt ? new Date(b.sentAt).getTime() : 0;
        return timeB - timeA;
      });

      const { inbox, sent, unread } = segmentEmails(combined);

      set({
        messages: combined,
        emailInbox: inbox,
        emailSent: sent,
        unreadEmailTotal: unread,
        isLoading: false,
        lastMessagesFetchedAt: Date.now(),
      });
    } catch (error: any) {
      const errorMessage =
        error.response?.data?.error ||
        error.message ||
        "Failed to fetch messages";
      logger.error("Error fetching messages", error);
      set({ error: errorMessage, isLoading: false });
    }
  },

  refreshEmailSegments: () => {
    const { messages } = get();
    const { inbox, sent, unread } = segmentEmails(messages);
    set({
      emailInbox: inbox,
      emailSent: sent,
      unreadEmailTotal: unread,
    });
  },

  fetchConversations: async (userId: string, force = false) => {
    logger.info("fetchConversations:start", { userId, force });
    if (!userId) {
      const existing = get().unsubscribeConversations;
      if (existing) {
        existing();
      }
      set({
        conversations: [],
        unreadChatTotal: 0,
        unsubscribeConversations: null,
        lastConversationsFetchedAt: null,
        lastConversationsUserId: null,
      });
      return;
    }

    const {
      lastConversationsFetchedAt,
      lastConversationsUserId,
      conversations: existingConversations,
    } = get();
    const now = Date.now();

    if (
      !force &&
      lastConversationsFetchedAt &&
      lastConversationsUserId === userId &&
      existingConversations.length > 0 &&
      now - lastConversationsFetchedAt < CONVERSATIONS_CACHE_TTL
    ) {
      logger.info("fetchConversations:cache-hit", {
        userId,
        lastConversationsFetchedAt,
        ageMs: now - lastConversationsFetchedAt,
        existingCount: existingConversations.length,
      });
      return;
    }

    set({ isConversationsLoading: true, conversationsError: null });
    try {
      const conversations = await chatService.loadConversations(userId);
      // Clear any previous errors and set conversations (even if empty)
      logger.info("fetchConversations:success", {
        userId,
        count: conversations.length,
      });
      set({
        conversations,
        unreadChatTotal: computeUnreadChatTotal(conversations),
        isConversationsLoading: false,
        conversationsError: null, // Explicitly clear error on success
        lastConversationsFetchedAt: Date.now(),
        lastConversationsUserId: userId,
      });
    } catch (error: any) {
      const message = error?.message || "Failed to load conversations";
      logger.error("Error loading conversations", error);
      logger.error("fetchConversations:failure", {
        userId,
        message,
      });
      set({
        conversationsError: message,
        isConversationsLoading: false,
      });
    }
  },

  subscribeToConversations: (userId: string) => {
    if (!userId) {
      return () => {};
    }

    const existing = get().unsubscribeConversations;
    if (existing) {
      existing();
    }

    const unsubscribe = chatService.subscribeToConversationSummaries(
      userId,
      (conversations) => {
        set((state) => {
          // Merge backend conversations with local state to preserve optimistic updates
          // If a conversation was marked as read locally (unreadCount: 0), preserve that
          // unless the backend shows a newer last message (indicating new messages arrived)
          const backendConvMap = new Map(conversations.map((c) => [c.id, c]));
          const localConvMap = new Map(
            state.conversations.map((c) => [c.id, c]),
          );

          const mergedConversations = conversations.map((backendConv) => {
            const localConv = localConvMap.get(backendConv.id);
            // If locally marked as read (unreadCount: 0) and backend still shows unread,
            // check if backend has a newer message - if not, preserve the local optimistic update
            if (
              localConv &&
              localConv.unreadCount === 0 &&
              backendConv.unreadCount > 0
            ) {
              const localLastMessageTime = localConv.lastMessageTime ?? 0;
              const backendLastMessageTime = backendConv.lastMessageTime ?? 0;
              // Only preserve local update if backend doesn't have a newer message
              if (backendLastMessageTime <= localLastMessageTime) {
                return { ...backendConv, unreadCount: 0 };
              }
            }
            return backendConv;
          });

          // Add any local conversations that aren't in the backend (shouldn't happen often, but handle it)
          localConvMap.forEach((localConv, id) => {
            if (!backendConvMap.has(id)) {
              mergedConversations.push(localConv);
            }
          });

          return {
            conversations: mergedConversations,
            unreadChatTotal: computeUnreadChatTotal(mergedConversations),
            conversationsError: null, // Clear error on successful update
            lastConversationsFetchedAt: Date.now(),
            lastConversationsUserId: userId,
          };
        });
      },
    );

    // Note: Permission errors are now handled gracefully in chatService
    // The callback will receive an empty array if permission is denied
    // This prevents the app from crashing while still logging the issue

    set({ unsubscribeConversations: unsubscribe });
    return unsubscribe;
  },

  loadChatMessages: async ({
    caseId,
    roomId,
    clientId,
    agentId,
    force = false,
  }: {
    caseId: string;
    roomId?: string | null;
    clientId?: string | null;
    agentId?: string | null;
    force?: boolean;
  }) => {
    set({ error: null, currentCaseId: caseId });
    try {
      let resolvedRoomId = roomId || null;

      if (!resolvedRoomId) {
        if (clientId && agentId) {
          resolvedRoomId = chatService.getChatRoomIdFromPair(clientId, agentId);
        }

        if (!resolvedRoomId && clientId) {
          resolvedRoomId = await chatService.findRoomIdForCase(
            clientId,
            caseId,
          );
        }

        if (!resolvedRoomId) {
          logger.warn("loadChatMessages missing identifiers", {
            caseId,
            roomId,
            clientId,
            agentId,
          });
          set({ chatMessages: [], currentRoomId: null, isLoading: false });
          return { roomId: null, messages: [], hasMore: false, totalCount: 0 };
        }
      }

      const { chatMessagesCache } = get();
      const cacheKey = resolvedRoomId;
      const cacheEntry = chatMessagesCache[cacheKey ?? ""];
      const now = Date.now();

      if (
        !force &&
        cacheEntry &&
        now - cacheEntry.lastFetchedAt < CHAT_MESSAGES_CACHE_TTL
      ) {
        set({
          chatMessages: cacheEntry.messages,
          currentRoomId: resolvedRoomId,
          currentCaseId: caseId,
          isLoading: false,
        });

        return {
          roomId: resolvedRoomId,
          messages: cacheEntry.messages,
          hasMore: cacheEntry.hasMore,
          totalCount: cacheEntry.totalCount,
        };
      }

      set({ isLoading: true, currentRoomId: resolvedRoomId });

      const result = await chatService.loadMessagesForRoom(resolvedRoomId, 50);

      logger.info("Loaded chat messages", {
        caseId,
        roomId: resolvedRoomId,
        messages: result.messages.length,
        hasMore: result.hasMore,
        totalCount: result.totalCount,
      });

      const sorted = (result.messages ?? [])
        .slice()
        .sort((a, b) => a.timestamp - b.timestamp);
      const limited =
        sorted.length > MAX_CHAT_MESSAGES
          ? sorted.slice(sorted.length - MAX_CHAT_MESSAGES)
          : sorted;

      set((state) => ({
        chatMessages: limited,
        currentRoomId: resolvedRoomId,
        currentCaseId: caseId,
        isLoading: false,
        chatMessagesCache: {
          ...state.chatMessagesCache,
          [resolvedRoomId!]: {
            messages: limited,
            hasMore: result.hasMore,
            totalCount: result.totalCount,
            lastFetchedAt: Date.now(),
          },
        },
      }));

      return { ...result, roomId: resolvedRoomId };
    } catch (error: any) {
      const errorMessage = error.message || "Failed to load chat messages";
      logger.error("Error loading chat messages", error);
      set({ error: errorMessage, isLoading: false });
      return { roomId: null, messages: [], hasMore: false, totalCount: 0 };
    }
  },

  loadOlderChatMessages: async (
    caseId: string,
    beforeTimestamp: number,
    clientId?: string,
    agentId?: string,
  ) => {
    try {
      const roomId = get().currentRoomId || caseId;
      if (!roomId) {
        return;
      }
      const result = await chatService.loadOlderMessages(
        roomId,
        beforeTimestamp,
        20,
      );
      set((state) => {
        const existingIds = new Set(state.chatMessages.map((m) => m.id));
        const uniqueNew = result.messages.filter((m) => !existingIds.has(m.id));
        const combined = [...uniqueNew, ...state.chatMessages].sort(
          (a, b) => a.timestamp - b.timestamp,
        );
        const limited =
          combined.length > MAX_CHAT_MESSAGES
            ? combined.slice(combined.length - MAX_CHAT_MESSAGES)
            : combined;
        const existingCache = state.chatMessagesCache[roomId];
        return {
          chatMessages: limited,
          chatMessagesCache: existingCache
            ? {
                ...state.chatMessagesCache,
                [roomId]: {
                  ...existingCache,
                  messages: limited,
                  hasMore: result.hasMore,
                  totalCount: Math.max(
                    existingCache.totalCount,
                    limited.length,
                  ),
                  lastFetchedAt: Date.now(),
                },
              }
            : state.chatMessagesCache,
        };
      });
    } catch (error: any) {
      logger.error("Error loading older chat messages", error);
    }
  },

  sendChatMessage: async (
    caseId: string,
    senderId: string,
    senderName: string,
    senderRole: "CLIENT" | "AGENT" | "ADMIN",
    message: string,
    attachments?: ChatMessage["attachments"],
    clientId?: string,
    agentId?: string,
  ) => {
    try {
      const roomId = get().currentRoomId || caseId;
      if (!roomId) {
        logger.warn("sendChatMessage aborted - no active chat room", {
          caseId,
        });
        return false;
      }

      const success = await chatService.sendMessage(
        roomId,
        senderId,
        senderName,
        senderRole,
        message,
        attachments,
        clientId,
        agentId,
      );
      return success;
    } catch (error: any) {
      logger.error("Error sending chat message", error);
      return false;
    }
  },

  subscribeToChatMessages: (
    roomId: string,
    onNewMessage: (message: ChatMessage) => void,
    lastKnownTimestamp?: number,
  ) => {
    const currentUnsubscribe = get().unsubscribeMessages;
    if (currentUnsubscribe) {
      currentUnsubscribe();
    }

    const unsubscribe = chatService.subscribeToNewMessagesOptimized(
      roomId,
      (newMessage) => {
        onNewMessage(newMessage);

        set((state) => {
          const exists = state.chatMessages.some(
            (m) => m.id === newMessage.id || m.tempId === newMessage.id,
          );
          if (exists) {
            const tempIndex = state.chatMessages.findIndex(
              (m) => m.tempId && m.id === newMessage.id,
            );
            if (tempIndex !== -1) {
              const updated = [...state.chatMessages];
              updated[tempIndex] = newMessage;
              return {
                chatMessages: updated.sort((a, b) => a.timestamp - b.timestamp),
              };
            }
            return state;
          }

          const updated = state.chatMessages
            .filter(
              (m) =>
                !(
                  m.tempId &&
                  m.message === newMessage.message &&
                  Math.abs(m.timestamp - newMessage.timestamp) < 5000
                ),
            )
            .concat([newMessage])
            .sort((a, b) => a.timestamp - b.timestamp);

          const limited =
            updated.length > MAX_CHAT_MESSAGES
              ? updated.slice(updated.length - MAX_CHAT_MESSAGES)
              : updated;

          return { chatMessages: limited };
        });
      },
      lastKnownTimestamp,
    );

    set({ unsubscribeMessages: unsubscribe });
    return unsubscribe;
  },

  markChatAsRead: async (roomId: string, userId: string) => {
    try {
      const activeRoomId = roomId || get().currentRoomId;
      if (!activeRoomId) {
        return;
      }
      await chatService.markChatRoomAsRead(activeRoomId, userId);
      set((state) => {
        const updated = state.conversations.map((conversation) =>
          conversation.id === activeRoomId
            ? { ...conversation, unreadCount: 0 }
            : conversation,
        );
        return {
          conversations: updated,
          unreadChatTotal: computeUnreadChatTotal(updated),
        };
      });
    } catch (error: any) {
      logger.error("Error marking chat as read", error);
    }
  },

  markAsRead: async (messageId: string) => {
    try {
      await messagesService.markAsRead(messageId);
      set((state) => {
        const updateMessage = (message: Message) =>
          message.id === messageId
            ? {
                ...message,
                unread: false,
                isRead: true,
                readAt: new Date().toISOString(),
              }
            : message;
        const updatedMessages = state.messages.map(updateMessage);
        const { inbox, sent, unread } = segmentEmails(updatedMessages);
        return {
          messages: updatedMessages,
          emailInbox: inbox,
          emailSent: sent,
          unreadEmailTotal: unread,
        };
      });
    } catch (error: any) {
      logger.error("Error marking message as read", error);
    }
  },

  markAsUnread: async (messageId: string) => {
    let backendError: any = null;
    try {
      await messagesService.markAsUnread(messageId);
    } catch (error) {
      backendError = error;
    }

    if (backendError) {
      logger.warn("Falling back to optimistic unread state", {
        messageId,
        error: backendError?.message,
      });
    }

    set((state) => {
      const updateMessage = (message: Message) =>
        message.id === messageId
          ? {
              ...message,
              unread: true,
              isRead: false,
              readAt: undefined,
            }
          : message;
      const updatedMessages = state.messages.map(updateMessage);
      const { inbox, sent, unread } = segmentEmails(updatedMessages);
      return {
        messages: updatedMessages,
        emailInbox: inbox,
        emailSent: sent,
        unreadEmailTotal: unread,
      };
    });
  },

  markAllAsRead: async () => {
    try {
      await messagesService.markAllAsRead();
      set((state) => ({
        messages: state.messages.map((m) => ({ ...m, unread: false })),
        emailInbox: state.emailInbox.map((m) => ({ ...m, unread: false })),
        emailSent: state.emailSent.map((m) => ({ ...m, unread: false })),
        unreadEmailTotal: 0,
      }));
    } catch (error: any) {
      logger.error("Error marking all messages as read", error);
    }
  },

  setCurrentConversation: (
    conversationId: string | null,
    caseId?: string | null,
  ) => {
    const currentUnsubscribe = get().unsubscribeMessages;
    if (!conversationId && currentUnsubscribe) {
      currentUnsubscribe();
    }

    set({
      currentConversationId: conversationId,
      currentCaseId: caseId || null,
      currentRoomId: conversationId,
    });
  },

  addChatMessage: (message: ChatMessage) => {
    set((state) => {
      let merged = mergeMessageIntoList(state.chatMessages, message);

      if (merged.length > MAX_CHAT_MESSAGES) {
        merged = merged.slice(merged.length - MAX_CHAT_MESSAGES);
      }

      const roomId = state.currentRoomId;
      if (!roomId) {
        return { chatMessages: merged };
      }

      const existingCache = state.chatMessagesCache[roomId];
      return {
        chatMessages: merged,
        chatMessagesCache: {
          ...state.chatMessagesCache,
          [roomId]: {
            messages: merged,
            hasMore: existingCache?.hasMore ?? true,
            totalCount: Math.max(existingCache?.totalCount ?? 0, merged.length),
            lastFetchedAt: Date.now(),
          },
        },
      };
    });
  },

  setConversationUnread: (roomId: string, unread: number) => {
    set((state) => {
      const updated = state.conversations.map((conversation) =>
        conversation.id === roomId
          ? { ...conversation, unreadCount: unread }
          : conversation,
      );
      return {
        conversations: updated,
        unreadChatTotal: computeUnreadChatTotal(updated),
      };
    });
  },

  clearError: () => {
    set({ error: null, conversationsError: null });
  },
}));
