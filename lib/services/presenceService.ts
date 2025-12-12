// Firebase presence & typing utilities shared across web and mobile clients
// Handles robust online/offline tracking and per-chat typing indicators

import {
  onDisconnect,
  onValue,
  ref,
  remove,
  serverTimestamp,
  set,
  Unsubscribe,
} from "firebase/database";
import { AppState } from "react-native";
import { auth, getDatabaseInstance } from "@/lib/firebase/config";
import { logger } from "@/lib/utils/logger";

type PresencePlatform = "web" | "mobile" | "desktop";
type PresenceStatus = "online" | "offline" | "away";

interface PresenceRecord {
  userId: string;
  status: PresenceStatus;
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
const presenceAppStateListeners = new Map<string, { remove: () => void }>();
const heartbeatTimers = new Map<string, ReturnType<typeof setInterval>>();
const latestPresenceStatus = new Map<string, PresenceStatus>();

function createPresenceRecord(
  userId: string,
  status: PresenceStatus,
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
  return startPresenceTracking(userUid, platform);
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
    stopPresenceTracking(userUid);
    latestPresenceStatus.set(userUid, "offline");
    return set(userStatusRef, offlineRecord);
  } catch (error) {
    logger.error("Failed to set user offline status", {
      error,
      userUid: userUid.substring(0, 8),
    });
    return undefined;
  }
}

/**
 * Explicitly mark a user as away (backgrounded).
 * Best-effort; should not block UI.
 */
export function setUserAway(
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
  latestPresenceStatus.set(userUid, "away");
  return set(userStatusRef, createPresenceRecord(userUid, "away", platform));
}

function stopPresenceTracking(userUid: string) {
  const existingListener = connectionListeners.get(userUid);
  if (existingListener) {
    existingListener();
    connectionListeners.delete(userUid);
  }

  const appStateSub = presenceAppStateListeners.get(userUid);
  if (appStateSub) {
    appStateSub.remove();
    presenceAppStateListeners.delete(userUid);
  }

  const timer = heartbeatTimers.get(userUid);
  if (timer) {
    clearInterval(timer);
    heartbeatTimers.delete(userUid);
  }
}

/**
 * Fully compatible mobile presence tracking (contract match):
 * - presence/{uid}: { userId, status: online|offline|away, lastSeen: serverTimestamp(), platform }
 * - Uses /.info/connected + onDisconnect to ensure offline when connection drops
 * - Uses AppState transitions to set away/online
 * - Heartbeat refreshes lastSeen while active + connected
 */
export function startPresenceTracking(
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
  stopPresenceTracking(userUid);

  const userStatusRef = ref(database, `presence/${userUid}`);
  const connectedRef = ref(database, ".info/connected");
  const offlineRecord = createPresenceRecord(userUid, "offline", platform);

  const applyForegroundStatus = (nextAppState: string) => {
    if (nextAppState === "active") {
      latestPresenceStatus.set(userUid, "online");
      set(
        userStatusRef,
        createPresenceRecord(userUid, "online", platform),
      ).catch(() => undefined);
      return;
    }

    latestPresenceStatus.set(userUid, "away");
    set(userStatusRef, createPresenceRecord(userUid, "away", platform)).catch(
      () => undefined,
    );
  };

  // Track app state transitions (away/online)
  const appStateSub = AppState.addEventListener(
    "change",
    applyForegroundStatus,
  );
  presenceAppStateListeners.set(userUid, appStateSub);

  // Default to current app state
  applyForegroundStatus(AppState.currentState);

  // Connection listener manages onDisconnect + (re-)setting current status
  const unsubscribeConnected = onValue(
    connectedRef,
    (snapshot) => {
      const isConnected = snapshot.val() === true;
      if (!isConnected) {
        return;
      }

      onDisconnect(userStatusRef)
        .set(offlineRecord)
        .catch(() => undefined)
        .then(() => {
          // Re-apply current status (online/away) whenever we reconnect.
          const status = latestPresenceStatus.get(userUid) ?? "online";
          set(
            userStatusRef,
            createPresenceRecord(userUid, status, platform),
          ).catch(() => undefined);
        });

      // Heartbeat: keep lastSeen fresh while active (and connected)
      const existing = heartbeatTimers.get(userUid);
      if (existing) {
        clearInterval(existing);
      }
      const timer = setInterval(() => {
        if (latestPresenceStatus.get(userUid) !== "online") {
          return;
        }
        set(
          userStatusRef,
          createPresenceRecord(userUid, "online", platform),
        ).catch(() => undefined);
      }, 30_000);
      heartbeatTimers.set(userUid, timer);
    },
    () => undefined,
  );

  connectionListeners.set(userUid, unsubscribeConnected);

  return () => {
    stopPresenceTracking(userUid);
    // Best-effort explicit offline on cleanup
    set(
      userStatusRef,
      createPresenceRecord(userUid, "offline", platform),
    ).catch(() => undefined);
  };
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
  return set(typingRef, typingRecord).catch((error) => {
    logger.error("Failed to update typing indicator", {
      error,
      chatRoomId: chatRoomId.substring(0, 8),
      userUid: userUid.substring(0, 8),
      isTyping,
    });
    throw error;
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
  return remove(typingRef).catch((error) => {
    logger.error("Failed to clear typing indicator", {
      error,
      chatRoomId: chatRoomId.substring(0, 8),
      userUid: userUid.substring(0, 8),
    });
    throw error;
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
      unsubscribe();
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
      unsubscribe();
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
