import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ref, onValue, off } from "firebase/database";
import { getDatabaseInstance } from "@/lib/firebase/config";
import { auth } from "@/lib/firebase/config";
import { useAuthStore } from "@/stores/auth/authStore";
import {
  clearTyping,
  registerTypingOnDisconnect,
  setTyping,
  setUserOffline,
  startPresenceTracking,
} from "@/lib/services/presenceService";
import { presenceService } from "@/lib/services/presenceService";
import { logger } from "@/lib/utils/logger";

const DEFAULT_TYPING_IDLE_MS = 4500;

type ParticipantOptions = {
  roomId: string | null | undefined;
  peerId: string | null | undefined;
  currentUserId?: string | null;
  enabled?: boolean;
  typingIdleMs?: number;
};

type ParticipantPresence = {
  isPeerOnline: boolean;
  isPeerTyping: boolean;
  typingUsers: string[];
  announceTyping: (isTyping: boolean) => void;
  forceResetTyping: () => void;
};

const normalizeId = (value?: string | null) => {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

export const useRealtimeChatParticipant = ({
  roomId,
  peerId,
  currentUserId,
  enabled = true,
  typingIdleMs = DEFAULT_TYPING_IDLE_MS,
}: ParticipantOptions): ParticipantPresence => {
  const activeRoomId = normalizeId(roomId);
  const activePeerId = normalizeId(peerId);
  const selfId =
    normalizeId(currentUserId) ?? normalizeId(auth.currentUser?.uid) ?? null;

  const [isPeerOnline, setIsPeerOnline] = useState(false);
  const [typingUsers, setTypingUsers] = useState<string[]>([]);

  const typingIdleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingRef = useRef(false);
  const latestRoomRef = useRef<string | null>(activeRoomId);

  useEffect(() => {
    if (!enabled) {
      latestRoomRef.current = activeRoomId;
      return;
    }

    if (
      latestRoomRef.current &&
      latestRoomRef.current !== activeRoomId &&
      isTypingRef.current
    ) {
      try {
        presenceService.setTyping(latestRoomRef.current, false);
      } catch (error) {
        logger.warn("Failed to reset typing state for previous room", {
          error,
        });
      } finally {
        isTypingRef.current = false;
      }
    }

    latestRoomRef.current = activeRoomId;
  }, [activeRoomId, enabled]);

  useEffect(() => {
    if (!enabled || !activePeerId) {
      setIsPeerOnline(false);
      return () => undefined;
    }

    return presenceService.subscribeToUserPresence(activePeerId, (state) => {
      setIsPeerOnline(state === "online");
    });
  }, [activePeerId, enabled]);

  useEffect(() => {
    if (!enabled || !activeRoomId) {
      setTypingUsers([]);
      return () => undefined;
    }

    presenceService.registerTypingOnDisconnect(activeRoomId);

    return presenceService.subscribeToTyping(activeRoomId, (typingMap) => {
      try {
        const keys = Object.keys(typingMap || {});
        setTypingUsers(keys.filter((key) => Boolean(typingMap[key])));
      } catch (error) {
        logger.warn("Failed to parse typing map", { error });
      }
    });
  }, [activeRoomId, enabled]);

  const stopTyping = useCallback(() => {
    if (!enabled || !latestRoomRef.current) {
      return;
    }

    if (typingIdleRef.current) {
      clearTimeout(typingIdleRef.current);
      typingIdleRef.current = null;
    }

    if (isTypingRef.current) {
      presenceService.setTyping(latestRoomRef.current, false);
      isTypingRef.current = false;
    }
  }, [enabled]);

  const announceTyping = useCallback(
    (isTyping: boolean) => {
      if (!enabled || !latestRoomRef.current) {
        return;
      }

      if (!isTyping) {
        stopTyping();
        return;
      }

      if (typingIdleRef.current) {
        clearTimeout(typingIdleRef.current);
      }

      if (!isTypingRef.current) {
        presenceService.setTyping(latestRoomRef.current, true);
        isTypingRef.current = true;
      }

      typingIdleRef.current = setTimeout(() => {
        presenceService.setTyping(latestRoomRef.current!, false);
        isTypingRef.current = false;
        typingIdleRef.current = null;
      }, typingIdleMs);
    },
    [enabled, stopTyping, typingIdleMs],
  );

  useEffect(() => () => stopTyping(), [stopTyping]);

  const isPeerTyping = useMemo(() => {
    if (typingUsers.length === 0) {
      return false;
    }
    return typingUsers.some((id) => id && id !== selfId);
  }, [selfId, typingUsers]);

  return {
    isPeerOnline,
    isPeerTyping,
    typingUsers,
    announceTyping,
    forceResetTyping: stopTyping,
  };
};

// Type definitions for new hooks
export interface UserPresence {
  userId: string;
  status: "online" | "offline" | "away";
  lastSeen: number;
  platform?: "web" | "mobile" | "desktop";
}

export interface TypingIndicator {
  userId: string;
  userName: string;
  chatRoomId: string;
  isTyping: boolean;
  timestamp: number;
}

// Helper function to subscribe to user presence
function subscribeToUserPresence(
  userId: string,
  callback: (presence: UserPresence | null) => void,
): () => void {
  const database = getDatabaseInstance();
  if (!database) {
    logger.error("Firebase Database is not initialized");
    return () => {};
  }
  const presenceRef = ref(database, `presence/${userId}`);

  const unsubscribe = onValue(presenceRef, (snapshot) => {
    const data = snapshot.val();
    if (data) {
      callback({
        userId: data.userId || userId,
        status: data.status || "offline",
        lastSeen:
          typeof data.lastSeen === "number"
            ? data.lastSeen
            : data.lastSeen?.seconds
              ? data.lastSeen.seconds * 1000
              : Date.now(),
        platform: data.platform,
      });
    } else {
      callback(null);
    }
  });

  return () => {
    off(presenceRef);
  };
}

// Helper function to subscribe to multiple users presence
function subscribeToMultipleUserPresence(
  userIds: string[],
  callback: (presences: Record<string, UserPresence>) => void,
): () => void {
  const database = getDatabaseInstance();
  if (!database) {
    logger.error("Firebase Database is not initialized");
    return () => {};
  }
  const db = database;
  const uniqueUserIds = Array.from(new Set(userIds)).filter(Boolean);
  if (uniqueUserIds.length === 0) {
    callback({});
    return () => {};
  }

  // PERF: subscribe only to the users we need (avoid reading the whole /presence node).
  const currentPresences: Record<string, UserPresence> = {};
  const unsubscribes = uniqueUserIds.map((uid) => {
    const userPresenceRef = ref(db, `presence/${uid}`);
    return onValue(userPresenceRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        currentPresences[uid] = {
          userId: data.userId || uid,
          status: data.status || "offline",
          lastSeen:
            typeof data.lastSeen === "number"
              ? data.lastSeen
              : data.lastSeen?.seconds
                ? data.lastSeen.seconds * 1000
                : Date.now(),
          platform: data.platform,
        };
      } else {
        delete currentPresences[uid];
      }

      callback({ ...currentPresences });
    });
  });

  return () => {
    unsubscribes.forEach((u) => u());
  };
}

// Helper function to subscribe to typing indicators
function subscribeToTyping(
  chatRoomId: string,
  currentUserId: string | null,
  callback: (typingUsers: TypingIndicator[]) => void,
): () => void {
  const database = getDatabaseInstance();
  if (!database) {
    logger.error("Firebase Database is not initialized");
    return () => {};
  }
  const typingRef = ref(database, `typing/${chatRoomId}`);

  const unsubscribe = onValue(typingRef, (snapshot) => {
    const typingUsers: TypingIndicator[] = [];
    const now = Date.now();

    snapshot.forEach((childSnapshot) => {
      const typing = childSnapshot.val();
      const userId = childSnapshot.key;
      if (
        typing &&
        userId &&
        userId !== currentUserId &&
        typing.isTyping === true
      ) {
        // Check if typing indicator is not expired (older than 5 seconds)
        const timestamp =
          typeof typing.timestamp === "number"
            ? typing.timestamp
            : typing.timestamp?.seconds
              ? typing.timestamp.seconds * 1000
              : now;
        if (now - timestamp < 5000) {
          typingUsers.push({
            userId,
            userName: typing.userName || "User",
            chatRoomId,
            isTyping: true,
            timestamp,
          });
        }
      }
    });
    callback(typingUsers);
  });

  return () => {
    off(typingRef);
  };
}

/**
 * Hook for user online presence
 * Shows online/offline/away status
 */
export function useUserPresence(userId: string | null) {
  const [presence, setPresence] = useState<UserPresence | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!userId) {
      setPresence(null);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);

    const unsubscribe = subscribeToUserPresence(userId, (newPresence) => {
      setPresence(newPresence);
      setIsLoading(false);
    });

    return () => {
      unsubscribe();
    };
  }, [userId]);

  return { presence, isLoading };
}

/**
 * Hook for multiple users presence (for chat lists)
 * Shows who's online in the conversation list
 */
export function useMultipleUserPresence(userIds: string[]) {
  const [presences, setPresences] = useState<Record<string, UserPresence>>({});
  const [isLoading, setIsLoading] = useState(true);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!userIds || userIds.length === 0) {
      setPresences({});
      setIsLoading(false);
      return;
    }

    setIsLoading(true);

    // PRODUCTION: Stop loading after 1 second even if no data
    timeoutRef.current = setTimeout(() => {
      setIsLoading(false);
    }, 1000);

    const unsubscribe = subscribeToMultipleUserPresence(
      userIds,
      (newPresences) => {
        // Clear timeout if Firebase responds
        if (timeoutRef.current) {
          clearTimeout(timeoutRef.current);
        }

        // Only use real Firebase data
        setPresences(newPresences);
        setIsLoading(false);
      },
    );

    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      unsubscribe();
    };
  }, [userIds.join(",")]); // PERFORMANCE: Use join instead of JSON.stringify

  return { presences, isLoading };
}

/**
 * Hook for typing indicators
 * Shows "X is typing..." in real-time
 */
export function useTypingIndicators(chatRoomId: string | null) {
  const [typingUsers, setTypingUsers] = useState<TypingIndicator[]>([]);
  const firebaseUserId = auth?.currentUser?.uid ?? null;

  useEffect(() => {
    if (!chatRoomId || !firebaseUserId) {
      setTypingUsers([]);
      return;
    }

    const unsubscribe = subscribeToTyping(
      chatRoomId,
      firebaseUserId,
      setTypingUsers,
    );

    return () => {
      unsubscribe();
    };
  }, [chatRoomId, firebaseUserId]);

  return { typingUsers };
}

/**
 * Hook for setting current user's typing status
 * PERFORMANCE: Throttled to max 1 write per second, auto-clear after 3s
 */
export function useTypingStatus(chatRoomId: string | null) {
  const { user } = useAuthStore();
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingRef = useRef(false);
  const lastTypingUpdateRef = useRef<number>(0);
  const userName = useMemo(() => {
    if (!user) return undefined;
    const displayName = user.displayName;
    if (displayName) return displayName;
    return user.email ?? undefined;
  }, [user]);

  const firebaseUserId = auth?.currentUser?.uid ?? null;

  const startTyping = useCallback(() => {
    if (!chatRoomId || !firebaseUserId) return;

    const now = Date.now();
    const timeSinceLastUpdate = now - lastTypingUpdateRef.current;

    // PERFORMANCE: Only update Firebase if more than 1 second since last update
    if (!isTypingRef.current || timeSinceLastUpdate > 1000) {
      setTyping(firebaseUserId, userName, chatRoomId, true);
      lastTypingUpdateRef.current = now;
      isTypingRef.current = true;
    }

    // Clear existing timeout
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }

    // Auto-stop typing after 3 seconds of no activity
    typingTimeoutRef.current = setTimeout(() => {
      const currentFirebaseUserId = auth?.currentUser?.uid ?? firebaseUserId;
      if (!currentFirebaseUserId || !chatRoomId) return;
      setTyping(currentFirebaseUserId, userName, chatRoomId, false);
      isTypingRef.current = false;
    }, 3000);
  }, [chatRoomId, firebaseUserId, userName]);

  const stopTyping = useCallback(() => {
    if (!chatRoomId || !firebaseUserId) return;

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }

    if (isTypingRef.current) {
      setTyping(firebaseUserId, userName, chatRoomId, false);
      isTypingRef.current = false;
    }
  }, [chatRoomId, firebaseUserId, userName]);

  // Cleanup on unmount
  useEffect(() => {
    if (!chatRoomId || !firebaseUserId) return;

    registerTypingOnDisconnect(chatRoomId, firebaseUserId);

    return () => {
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }
      const currentFirebaseUserId = auth?.currentUser?.uid ?? firebaseUserId;
      if (!chatRoomId || !currentFirebaseUserId) return;
      clearTyping(chatRoomId, currentFirebaseUserId);
    };
  }, [chatRoomId, firebaseUserId]);

  return { startTyping, stopTyping };
}

/**
 * Hook for managing user's online presence
 * Automatically sets user online and handles disconnect
 */
export function usePresenceManagement(
  platform: "web" | "mobile" | "desktop" = "mobile",
) {
  const { user } = useAuthStore();
  const firebaseUserId = auth?.currentUser?.uid ?? null;

  useEffect(() => {
    if (!user || !firebaseUserId) return;

    const detach = startPresenceTracking(firebaseUserId, platform);

    return () => {
      detach();
      setUserOffline(firebaseUserId, platform);
    };
  }, [user, platform, firebaseUserId]);
}
