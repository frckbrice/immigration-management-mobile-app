/**
 * Video Call Service
 * Handles ZegoCloud video and voice call token generation
 * Compatible with both web and mobile platforms
 */

import { apiClient } from "../api/axios";
import { logger } from "../utils/logger";

export interface TokenRequestOptions {
    roomId: string;
    userId: string;
    userName: string;
    canPublish?: boolean;
    canLogin?: boolean;
    streamIds?: string[];
    metadata?: Record<string, unknown>;
    expiresInSeconds?: number;
}

export interface TokenResponse {
    token: string;
    appId: number;
    userId: string;
    roomId: string;
    expiresAt: string;
    issuedAt: string;
    durationSeconds: number;
}

export interface ApiResponse {
    success: boolean;
    data?: TokenResponse;
    error?: string;
}

/**
 * Request a ZegoCloud video/voice call token from the backend API
 * This endpoint is shared between web and mobile platforms
 */
export async function requestVideoToken(
    options: TokenRequestOptions
): Promise<TokenResponse> {
    try {
        const { roomId, userId, userName, canPublish, canLogin, streamIds, metadata, expiresInSeconds } = options;

        if (!roomId || !userId || !userName) {
            throw new Error("roomId, userId, and userName are required");
        }

        const body = {
            roomId,
            canPublish: canPublish ?? true,
            canLogin: canLogin ?? true,
            streamIds,
            metadata: {
                requestedBy: userId,
                requestedByName: userName,
                platform: "mobile",
                ...metadata,
            },
            expiresInSeconds,
        };

        logger.info("[VideoService] Requesting video token", {
            roomId: roomId.substring(0, 8),
            userId: userId.substring(0, 8),
        });

        const response = await apiClient.post<ApiResponse>("/api/video/token", body);

        if (!response.data?.success || !response.data?.data?.token) {
            const errorMessage = response.data?.error || "Invalid response from video token service";
            logger.error("[VideoService] Invalid token response", { error: errorMessage });
            throw new Error(errorMessage);
        }

        logger.info("[VideoService] Token received successfully", {
            roomId: roomId.substring(0, 8),
            expiresAt: response.data.data.expiresAt,
        });

        return response.data.data;
    } catch (error: any) {
        logger.error("[VideoService] Failed to request video token", {
            error: error.message || error,
            roomId: options.roomId?.substring(0, 8),
        });

        if (error.response?.data?.error) {
            throw new Error(error.response.data.error);
        }

        if (error.message) {
            throw error;
        }

        throw new Error("Failed to fetch video token");
    }
}

/**
 * Get ZegoCloud App ID from environment
 * This should be the same App ID used by the web platform
 */
export function getZegoAppId(): number | null {
    const appId =
        process.env.EXPO_PUBLIC_ZEGOCLOUD_APP_ID ||
        process.env.EXPO_PUBLIC_APP_ID ||
        null;

    if (!appId) {
        logger.warn("[VideoService] ZegoCloud App ID not configured");
        return null;
    }

    const parsed = Number.parseInt(appId, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
        logger.error("[VideoService] Invalid ZegoCloud App ID", { appId });
        return null;
    }

    return parsed;
}

