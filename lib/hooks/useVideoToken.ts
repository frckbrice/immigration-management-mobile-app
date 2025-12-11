/**
 * React Hook for ZegoCloud Video Token
 * Fetches and manages video call tokens using React Query
 */

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { requestVideoToken, TokenRequestOptions, TokenResponse } from "../services/videoService";
import { logger } from "../utils/logger";

export interface UseVideoTokenParams extends TokenRequestOptions {
    enabled?: boolean;
}

/**
 * Hook to fetch and manage ZegoCloud video/voice call tokens
 * Uses React Query for caching and automatic refetching
 */
export function useVideoToken({
    roomId,
    userId,
    userName,
    canPublish = true,
    canLogin = true,
    streamIds,
    metadata,
    expiresInSeconds,
    enabled = true,
}: UseVideoTokenParams) {
    const metadataKey = useMemo(
        () => (metadata ? JSON.stringify(metadata) : undefined),
        [metadata]
    );
    const streamKey = useMemo(
        () => (streamIds ? streamIds.join(",") : undefined),
        [streamIds]
    );

    return useQuery<TokenResponse>({
        queryKey: [
            "video-token",
            roomId,
            userId,
            canPublish,
            canLogin,
            streamKey,
            metadataKey,
            expiresInSeconds,
        ],
        enabled: enabled && Boolean(roomId && userId && userName),
        staleTime: Math.max((expiresInSeconds ?? 1800) * 1000 - 30000, 30000), // 30 seconds before expiry
        refetchOnWindowFocus: false,
        queryFn: async () => {
            logger.info("[useVideoToken] Fetching token", {
                roomId: roomId?.substring(0, 8),
                userId: userId?.substring(0, 8),
            });

            return requestVideoToken({
                roomId,
                userId,
                userName,
                canPublish,
                canLogin,
                streamIds,
                metadata,
                expiresInSeconds,
            });
        },
    });
}

