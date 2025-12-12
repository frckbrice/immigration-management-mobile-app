// Firebase presence & typing utilities shared across web and mobile clients
// Handles robust online/offline tracking and per-chat typing indicators

import {
  onDisconnect,
  onValue,
  off,
  ref,
  remove,
  serverTimestamp,
  set,
  Unsubscribe,
} from "firebase/database";
import { auth, getDatabaseInstance } from "@/lib/firebase/config";
import { logger } from "@/lib/utils/logger";

type PresencePlatform = "web" | "mobile" | "desktop";

interface PresenceRecord {
  userId: string;
  status: "online" | "offline";
  lastSeen: object | number;
  platform?: PresencePlatform;
}

interface TypingRecord {
  userId: string;
  userName?: string;
  isTyping: boolean;
  timestamp: object | number;
}

const connectionListeners = new Map<string, Unsubscribe>();

function createPresenceRecord(
  userId: string,
  status: "online" | "offline",
  platform: PresencePlatform,
): PresenceRecord {
  return {
    userId,
    status,
    lastSeen: serverTimestamp(),
    platform,
  };
}

/**
 * Begin tracking a user's presence. Automatically registers an onDisconnect handler
 * so the user flips to offline even if the browser/app crashes or loses network.
 *
 * Returns a cleanup function that stops listening to the connection status.
 */
export function setUserOnline(
  userUid: string,
  platform: PresencePlatform = "mobile",
): () => void {
  if (!userUid) {
    return () => undefined;
  }

  const database = getDatabaseInstance();
  if (!database) {
    logger.warn("Firebase Database is not available for presence tracking");
    return () => undefined;
  }

  // Avoid duplicating listeners for the same user
  const existingListener = connectionListeners.get(userUid);
  if (existingListener) {
    existingListener();
  }

  const userStatusRef = ref(database, `presence/${userUid}`);
  const connectedRef = ref(database, ".info/connected");
  const offlineRecord = createPresenceRecord(userUid, "offline", platform);
  const onlineRecord = createPresenceRecord(userUid, "online", platform);

  const unsubscribe = onValue(
    connectedRef,
    (snapshot) => {
      const isConnected = snapshot.val();
      if (!isConnected) {
        return;
      }

      onDisconnect(userStatusRef)
        .set(offlineRecord)
        .catch((error) => {
          logger.error("Failed to register presence onDisconnect handler", {
            error,
            userUid: userUid.substring(0, 8),
          });
        })
        .then(() => {
          set(userStatusRef, onlineRecord).catch((error) => {
            logger.error("Failed to set user online status", {
              error,
              userUid: userUid.substring(0, 8),
            });
          });
        });
    },
    (error) => {
      logger.error("Presence connection listener error", {
        error,
        userUid: userUid.substring(0, 8),
      });
    },
  );

  connectionListeners.set(userUid, unsubscribe);

  return () => {
    const listener = connectionListeners.get(userUid);
    if (listener) {
      listener();
      connectionListeners.delete(userUid);
      off(connectedRef);
    }
  };
}

/**
 * Backwards-compatible alias used by hooks.
 * Keeps API stable even if presence implementation evolves.
 */
export function startPresenceTracking(
  userUid: string,
  platform: PresencePlatform = "mobile",
): () => void {
  return setUserOnline(userUid, platform);
}

/**
 * Explicitly mark a user as offline. Useful during manual logout or cleanup.
 */
export function setUserOffline(
  userUid: string,
  platform: PresencePlatform = "mobile",
): Promise<void> | undefined {
  if (!userUid) {
    return undefined;
  }

  const database = getDatabaseInstance();
  if (!database) {
    return undefined;
  }

  const userStatusRef = ref(database, `presence/${userUid}`);
  const offlineRecord = createPresenceRecord(userUid, "offline", platform);

  try {
    const disconnectListener = connectionListeners.get(userUid);
    if (disconnectListener) {
      disconnectListener();
      connectionListeners.delete(userUid);
    }
    return set(userStatusRef, offlineRecord).catch((error: any) => {
      const code = String(error?.code || "");
      const msg = String(error?.message || "");
      if (code === "PERMISSION_DENIED" || msg.includes("permission_denied")) {
        // Expected if user is already logged out when cleanup runs.
        return;
      }
      logger.warn("Failed to set user offline status (non-fatal)", {
        error,
        userUid: userUid.substring(0, 8),
      });
    });
  } catch (error) {
    logger.error("Failed to set user offline status", {
      error,
      userUid: userUid.substring(0, 8),
    });
    return undefined;
  }
}

/**
 * Update the typing state for a given chat room.
 * Stores lightweight records at /typing/{chatId}/{userUid}.
 */
export function setTyping(
  userUid: string,
  userName: string | undefined,
  chatRoomId: string,
  isTyping: boolean,
): Promise<void> | undefined {
  if (!userUid || !chatRoomId) {
    return undefined;
  }

  const database = getDatabaseInstance();
  if (!database) {
    return undefined;
  }

  const typingRef = ref(database, `typing/${chatRoomId}/${userUid}`);

  const typingRecord: TypingRecord = {
    userId: userUid,
    userName,
    isTyping,
    timestamp: serverTimestamp(),
  };

  // When not typing we still persist the record with isTyping=false so listeners receive updates.
  // Never throw from here: callers often don't await, and on logout this becomes noisy.
  return set(typingRef, typingRecord).catch((error: any) => {
    const code = String(error?.code || "");
    const msg = String(error?.message || "");
    if (code === "PERMISSION_DENIED" || msg.includes("permission_denied")) {
      return;
    }
    logger.warn("Failed to update typing indicator (non-fatal)", {
      error,
      chatRoomId: chatRoomId.substring(0, 8),
      userUid: userUid.substring(0, 8),
      isTyping,
    });
  });
}

/**
 * Ensure the typing flag is cleared if the client disconnects unexpectedly.
 */
export function registerTypingOnDisconnect(
  chatRoomId: string,
  userUid: string,
): void {
  if (!chatRoomId || !userUid) {
    return;
  }

  const database = getDatabaseInstance();
  if (!database) {
    return;
  }

  const typingRef = ref(database, `typing/${chatRoomId}/${userUid}`);

  onDisconnect(typingRef)
    .remove()
    .catch((error) => {
      logger.error("Failed to register typing onDisconnect cleanup", {
        error,
        chatRoomId: chatRoomId.substring(0, 8),
        userUid: userUid.substring(0, 8),
      });
    });
}

/**
 * Immediately removes the typing record for a user within a chat.
 */
export function clearTyping(
  chatRoomId: string,
  userUid: string,
): Promise<void> | undefined {
  if (!chatRoomId || !userUid) {
    return undefined;
  }

  const database = getDatabaseInstance();
  if (!database) {
    return undefined;
  }

  const typingRef = ref(database, `typing/${chatRoomId}/${userUid}`);
  return remove(typingRef).catch((error: any) => {
    const code = String(error?.code || "");
    const msg = String(error?.message || "");
    if (code === "PERMISSION_DENIED" || msg.includes("permission_denied")) {
      return;
    }
    logger.warn("Failed to clear typing indicator (non-fatal)", {
      error,
      chatRoomId: chatRoomId.substring(0, 8),
      userUid: userUid.substring(0, 8),
    });
  });
}

// Legacy compatibility exports for existing code
export const presenceService = {
  setTyping(roomId: string | null | undefined, isTyping: boolean) {
    const user = auth.currentUser;
    if (!user || !roomId) {
      return;
    }
    setTyping(user.uid, undefined, roomId, isTyping);
  },

  subscribeToUserPresence(
    userId: string | null | undefined,
    callback: (state: "online" | "offline") => void,
  ): () => void {
    if (!userId) {
      callback("offline");
      return () => {};
    }

    const database = getDatabaseInstance();
    if (!database) {
      callback("offline");
      return () => {};
    }

    const presenceRef = ref(database, `presence/${userId}`);

    const unsubscribe = onValue(presenceRef, (snapshot) => {
      const presence = snapshot.val();
      if (presence?.status === "online") {
        callback("online");
        return;
      }
      callback("offline");
    });

    return () => {
      off(presenceRef);
    };
  },

  subscribeToTyping(
    roomId: string | null | undefined,
    callback: (typingMap: Record<string, boolean>) => void,
  ): () => void {
    if (!roomId) {
      callback({});
      return () => {};
    }

    const database = getDatabaseInstance();
    if (!database) {
      callback({});
      return () => {};
    }

    const typingRef = ref(database, `typing/${roomId}`);
    const unsubscribe = onValue(typingRef, (snapshot) => {
      const data = snapshot.val() || {};
      const normalized: Record<string, boolean> = {};
      snapshot.forEach((childSnapshot) => {
        const typing = childSnapshot.val();
        const userId = childSnapshot.key;
        if (userId && typing?.isTyping === true) {
          // Check if typing indicator is not expired (older than 5 seconds)
          const now = Date.now();
          const timestamp = typing.timestamp;
          const typingTime =
            typeof timestamp === "number"
              ? timestamp
              : timestamp?.seconds
                ? timestamp.seconds * 1000
                : now;
          if (now - typingTime < 5000) {
            normalized[userId] = true;
          }
        }
      });
      callback(normalized);
    });

    return () => {
      off(typingRef);
    };
  },

  registerTypingOnDisconnect(roomId: string | null | undefined) {
    const user = auth.currentUser;
    if (!user || !roomId) {
      return;
    }
    registerTypingOnDisconnect(roomId, user.uid);
  },
};
