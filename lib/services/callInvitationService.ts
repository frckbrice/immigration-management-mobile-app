/**
 * Call Invitation Service
 * Handles call invitation API calls and Firebase real-time subscriptions
 * Compliant with web platform implementation
 */

import { apiClient } from "../api/axios";
import { logger } from "../utils/logger";
import { getCallRoomId, getInvitationId } from "../utils/callUtils";
import { database, getDatabaseInstance } from "../firebase/config";
import { ref, onValue, off, get, Unsubscribe } from "firebase/database";

export interface CallInvitation {
  id: string; // Full ID: "call-{roomId}"
  fromUserId: string; // Firebase UID of caller
  fromUserName: string; // Display name of caller
  toUserId: string; // Firebase UID of recipient
  toUserName: string; // Display name of recipient
  roomId: string; // Room ID for ZegoCloud (sorted Firebase UIDs)
  callMode: "video" | "audio";
  status:
    | "pending"
    | "ringing"
    | "accepted"
    | "rejected"
    | "cancelled"
    | "ended";
  createdAt: number; // Unix timestamp (milliseconds)
  answeredAt?: number; // Unix timestamp when answered/rejected
  endedAt?: number; // Unix timestamp when ended
}

const ACTIVE_CALL_STATUSES = new Set(["pending", "ringing"] as const);
// Safety TTL to avoid showing stale ringing calls forever if the backend/web never cleaned them up.
// Keep this generous to avoid missing legitimate long rings.
const MAX_ACTIVE_INVITATION_AGE_MS = 5 * 60 * 1000; // 5 minutes

export interface CreateCallInvitationParams {
  toFirebaseId: string; // Firebase UID of recipient (NOT PostgreSQL ID)
  toUserName: string; // Display name of recipient
  callMode: "video" | "audio";
}

export interface CreateCallInvitationResponse {
  invitationId: string; // Format: "call-{roomId}"
  roomId: string; // Room ID for ZegoCloud (sorted Firebase UIDs)
  status: "ringing";
}

/**
 * Create a call invitation via API
 * Uses Firebase UID (NOT PostgreSQL ID)
 */
export async function createCallInvitation(
  params: CreateCallInvitationParams,
): Promise<CreateCallInvitationResponse> {
  try {
    const response = await apiClient.post<{
      success: boolean;
      data: CreateCallInvitationResponse;
      error?: string;
    }>("/calls/invite", {
      toFirebaseId: params.toFirebaseId, // Firebase UID
      toUserName: params.toUserName,
      callMode: params.callMode,
    });

    if (!response.data?.success || !response.data?.data) {
      const errorMessage =
        response.data?.error || "Failed to create invitation";
      logger.error("[CallInvitation] Failed to create invitation", {
        error: errorMessage,
      });
      throw new Error(errorMessage);
    }

    logger.info("[CallInvitation] Invitation created", {
      invitationId: response.data.data.invitationId,
      roomId: response.data.data.roomId,
    });

    return response.data.data;
  } catch (error: any) {
    logger.error("[CallInvitation] Error creating invitation", {
      error: error.message || error,
      toFirebaseId: params.toFirebaseId?.substring(0, 8),
    });

    if (error.response?.data?.error) {
      throw new Error(error.response.data.error);
    }

    if (error.message) {
      throw error;
    }

    throw new Error("Failed to create call invitation");
  }
}

/**
 * Accept a call invitation
 * @param invitationId - Full invitation ID: "call-{roomId}"
 */
export async function acceptCall(
  invitationId: string,
): Promise<{
  success: boolean;
  data: { invitationId: string; status: "accepted" };
}> {
  try {
    logger.info("[CallInvitation] Calling API to accept call", {
      invitationId,
      endpoint: `/calls/${invitationId}`,
      note: 'This will update Firebase status to "accepted" - web app will see the change',
    });

    const response = await apiClient.post<{
      success: boolean;
      data: { invitationId: string; status: "accepted" };
    }>(`/calls/${invitationId}`);

    if (!response.data?.success) {
      logger.error("[CallInvitation] API returned failure", {
        invitationId,
        response: response.data,
      });
      throw new Error("Failed to accept call");
    }

    logger.info("[CallInvitation] Call accepted - Firebase updated", {
      invitationId,
      status: response.data.data?.status,
      note: "Web app should receive Firebase update via listener",
    });
    return response.data;
  } catch (error: any) {
    logger.error("[CallInvitation] Error accepting call", {
      error: error.message || error,
      invitationId,
      note: "Firebase was NOT updated - web app will not see acceptance",
    });
    throw error;
  }
}

/**
 * Reject a call invitation
 * @param invitationId - Full invitation ID: "call-{roomId}"
 */
export async function rejectCall(invitationId: string): Promise<void> {
  try {
    await apiClient.delete(`/calls/${invitationId}`, {
      // Prevent noisy error logs (e.g. offline) from surfacing to the user during rejection.
      headers: { "X-Ignore-Error-Log": "true" } as any,
    });
    logger.info("[CallInvitation] Call rejected", { invitationId });
  } catch (error: any) {
    const msg = String(error?.message || error);
    // Rejection is user intent; treat transient failures as non-fatal and keep logs low-noise.
    logger.warn("[CallInvitation] Failed to reject call (non-fatal)", {
      error: msg,
      invitationId,
    });
    // Continue anyway - user wants to reject
  }
}

/**
 * Cancel a call invitation (caller only)
 * @param invitationId - Full invitation ID: "call-{roomId}"
 */
export async function cancelCall(invitationId: string): Promise<void> {
  try {
    await apiClient.patch(`/calls/${invitationId}`, undefined, {
      // Avoid noisy logs if user is offline; cancellation is best-effort UX.
      headers: { "X-Ignore-Error-Log": "true" } as any,
    });
    logger.info("[CallInvitation] Call cancelled", { invitationId });
  } catch (error: any) {
    logger.warn("[CallInvitation] Error cancelling call (non-fatal)", {
      error: error.message || error,
      invitationId,
    });
    throw error; // caller decides whether to surface
  }
}

/**
 * End a call
 * @param invitationId - Full invitation ID: "call-{roomId}"
 */
export async function endCall(invitationId: string): Promise<void> {
  try {
    await apiClient.put(`/calls/${invitationId}`, undefined, {
      // Avoid noisy logs if user is offline; ending is best-effort UX.
      headers: { "X-Ignore-Error-Log": "true" } as any,
    });
    logger.info("[CallInvitation] Call ended", { invitationId });
  } catch (error: any) {
    logger.warn("[CallInvitation] Error ending call (non-fatal)", {
      error: error.message || error,
      invitationId,
    });
    throw error;
  }
}

/**
 * Subscribe to incoming calls for current user
 * Listens to all invitations and filters for current user
 *
 * @param currentUserFirebaseId - Firebase UID of current user
 * @param callback - Called when an active invitation is found or cleared
 * @returns Unsubscribe function
 */
export function subscribeToIncomingCalls(
  currentUserFirebaseId: string,
  callback: (invitation: CallInvitation | null) => void,
): Unsubscribe {
  const db = database || getDatabaseInstance();
  if (!db) {
    logger.error(
      "[CallInvitation] Database not available, cannot subscribe to incoming calls",
    );
    // Return a no-op unsubscribe function
    return () => {};
  }
  const invitationsRef = ref(db, "callInvitations");

  const unsubscribe = onValue(invitationsRef, (snapshot) => {
    if (!snapshot.exists()) {
      callback(null);
      return;
    }

    const invitations = snapshot.val();
    let best: CallInvitation | null = null;
    let bestCreatedAt = -1;
    const now = Date.now();

    // Find invitation for current user
    for (const invitationId in invitations) {
      const invitation = invitations[invitationId];

      // Check if this invitation is for current user and is active
      if (invitation?.toUserId !== currentUserFirebaseId) continue;
      if (!ACTIVE_CALL_STATUSES.has(invitation?.status)) continue;

      const createdAt =
        typeof invitation?.createdAt === "number" ? invitation.createdAt : -1;
      const isStale =
        createdAt > 0 && now - createdAt > MAX_ACTIVE_INVITATION_AGE_MS;
      if (isStale) continue;

      // Prefer the most recent invitation
      if (createdAt >= bestCreatedAt) {
        bestCreatedAt = createdAt;
        best = {
          ...invitation,
          id: invitationId,
        } as CallInvitation;
      }
    }

    callback(best);
  });

  return () => {
    if (db) {
      off(invitationsRef);
    }
  };
}

/**
 * Subscribe to call status changes for a specific invitation
 *
 * @param invitationId - Full invitation ID: "call-{roomId}"
 * @param callback - Called when invitation status changes
 * @returns Unsubscribe function
 */
export function subscribeToCallStatus(
  invitationId: string,
  callback: (invitation: CallInvitation | null) => void,
): Unsubscribe {
  const db = database || getDatabaseInstance();
  if (!db) {
    logger.error(
      "[CallInvitation] Database not available, cannot subscribe to call status",
    );
    // Return a no-op unsubscribe function
    return () => {};
  }
  const invitationRef = ref(db, `callInvitations/${invitationId}`);

  const unsubscribe = onValue(invitationRef, (snapshot) => {
    if (!snapshot.exists()) {
      callback(null);
      return;
    }

    const invitation = snapshot.val();
    callback({
      ...invitation,
      id: invitationId,
    } as CallInvitation);
  });

  return () => {
    if (db) {
      off(invitationRef);
    }
  };
}

/**
 * Get a specific call invitation from Firebase
 * Useful when app opens from notification tap
 *
 * @param invitationId - Full invitation ID: "call-{roomId}"
 * @returns Promise with invitation or null if not found/inactive
 */
export async function getCallInvitation(
  invitationId: string,
): Promise<CallInvitation | null> {
  const db = database || getDatabaseInstance();
  if (!db) {
    logger.error(
      "[CallInvitation] Database not available, cannot get invitation",
    );
    return null;
  }

  try {
    const invitationRef = ref(db, `callInvitations/${invitationId}`);
    const snapshot = await get(invitationRef);

    if (!snapshot.exists()) {
      logger.info("[CallInvitation] Invitation not found", { invitationId });
      return null;
    }

    const invitation = snapshot.val();

    // Only return if still active
    if (ACTIVE_CALL_STATUSES.has(invitation.status)) {
      const createdAt =
        typeof invitation?.createdAt === "number" ? invitation.createdAt : -1;
      if (
        createdAt > 0 &&
        Date.now() - createdAt > MAX_ACTIVE_INVITATION_AGE_MS
      ) {
        logger.info("[CallInvitation] Invitation is stale, ignoring", {
          invitationId,
          createdAt,
        });
        return null;
      }
      return {
        ...invitation,
        id: invitationId,
      } as CallInvitation;
    }

    logger.info("[CallInvitation] Invitation found but not active", {
      invitationId,
      status: invitation.status,
    });
    return null;
  } catch (error: any) {
    logger.error("[CallInvitation] Error getting invitation", {
      error: error.message || error,
      invitationId,
    });
    return null;
  }
}

// Export utility functions for convenience
export { getCallRoomId, getInvitationId } from "../utils/callUtils";
