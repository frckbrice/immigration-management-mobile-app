/**
 * Call Utilities
 * Utilities for generating call room IDs and invitation IDs
 * Must match web implementation exactly for compatibility
 */

/**
 * Generate call room ID from two Firebase UIDs
 * MUST match web implementation: sorts alphabetically and joins with '-'
 *
 * @param userId1 - Firebase UID of first user
 * @param userId2 - Firebase UID of second user
 * @returns Room ID string (e.g., "abc123xyz-def456uvw")
 */
export function getCallRoomId(userId1: string, userId2: string): string {
  // Sort alphabetically to ensure both platforms generate same ID
  return [userId1, userId2].sort().join("-");
}

/**
 * Generate invitation ID from room ID
 * MUST match web implementation: prefix with "call-"
 *
 * @param roomId - Room ID generated from getCallRoomId()
 * @returns Invitation ID string (e.g., "call-abc123xyz-def456uvw")
 */
export function getInvitationId(roomId: string): string {
  return `call-${roomId}`;
}

/**
 * Extract room ID from invitation ID
 *
 * @param invitationId - Full invitation ID (e.g., "call-abc123xyz-def456uvw")
 * @returns Room ID string (e.g., "abc123xyz-def456uvw") or null if invalid
 */
export function extractRoomIdFromInvitationId(
  invitationId: string,
): string | null {
  if (invitationId.startsWith("call-")) {
    return invitationId.substring(5);
  }
  return null;
}
