/**
 * Video Call Container Component for React Native
 * Integrates ZegoCloud video and voice calling
 * 
 * Required packages:
 * - @zegocloud/zego-uikit-prebuilt-call-rn (main package - installs most dependencies automatically)
 * 
 * Installation:
 * pnpm add @zegocloud/zego-uikit-prebuilt-call-rn
 * 
 * Additional packages (may be auto-installed as peer dependencies):
 * - react-native-sound
 * - react-native-keep-awake@4.0.0
 * - react-native-encrypted-storage
 * - react-native-device-info
 * 
 * Note: react-native-screens and react-native-safe-area-context are already in your project
 * 
 * This component is designed to work with the same token API as the web platform.
 */

import React, { useEffect, useRef, useState } from "react";
import { View, Text, StyleSheet, ActivityIndicator, Pressable } from "react-native";
import { useVideoToken } from "@/lib/hooks/useVideoToken";
import { useTranslation } from "@/lib/hooks/useTranslation";
import { useAppTheme, useThemeColors } from "@/lib/hooks/useAppTheme";
import { logger } from "@/lib/utils/logger";

export interface VideoCallContainerProps {
    roomId: string;
    userId: string;
    userName: string;
    onLeaveRoom?: () => void;
    onError?: (error: Error) => void;
    kitToken?: string;
    canPublish?: boolean;
    canLogin?: boolean;
    streamIds?: string[];
    metadata?: Record<string, unknown>;
    expiresInSeconds?: number;
    callType?: "video" | "voice";
}

/**
 * Video Call Container Component
 * 
 * This component handles ZegoCloud video/voice calls in React Native.
 * It fetches tokens from the backend API and initializes the ZegoCloud SDK.
 * 
 * IMPORTANT: You need to install a ZegoCloud React Native SDK package.
 * Check ZegoCloud documentation for the latest React Native package.
 * 
 * Example installation:
 * npm install react-native-zego-express-engine
 * # or
 * npm install @zegocloud/zego-uikit-react-native
 */
export function VideoCallContainer({
    roomId,
    userId,
    userName,
    onLeaveRoom,
    onError,
    kitToken: kitTokenProp,
    canPublish = true,
    canLogin = true,
    streamIds,
    metadata,
    expiresInSeconds,
    callType = "video",
}: VideoCallContainerProps) {
    const { t } = useTranslation();
    const theme = useAppTheme();
    const colors = useThemeColors();
    const [initialized, setInitialized] = useState(false);
    const instanceRef = useRef<any>(null);
    const activeTokenRef = useRef<string | null>(null);

    const tokenQuery = useVideoToken({
        roomId,
        userId,
        userName,
        canPublish,
        canLogin,
        streamIds,
        metadata,
        expiresInSeconds,
        enabled: !kitTokenProp,
    });

    const kitToken = kitTokenProp ?? tokenQuery.data?.token ?? null;
    const isLoadingToken = !kitTokenProp && tokenQuery.isLoading;
    const tokenError = !kitTokenProp ? tokenQuery.error : null;

    useEffect(() => {
        if (!kitToken) {
            return;
        }

        if (kitToken === activeTokenRef.current) {
            return;
        }

        activeTokenRef.current = kitToken;

        // Cleanup previous instance
        if (instanceRef.current) {
            try {
                // Destroy previous ZegoCloud instance if method exists
                if (typeof instanceRef.current.destroy === "function") {
                    instanceRef.current.destroy();
                } else if (typeof instanceRef.current.leaveRoom === "function") {
                    instanceRef.current.leaveRoom();
                }
            } catch (error) {
                logger.warn("[VideoCall] Error cleaning up previous instance", { error });
            }
            instanceRef.current = null;
        }

        try {
            // TODO: Uncomment and use when ZegoCloud SDK is installed
            // 
            // import { ZegoUIKitPrebuiltCall } from '@zegocloud/zego-uikit-prebuilt-call-rn';
            // 
            // The component will be rendered in the return statement below
            // No need to initialize here - ZegoUIKitPrebuiltCall handles initialization

            logger.info("[VideoCall] Ready to initialize ZegoCloud SDK", {
                roomId: roomId.substring(0, 8),
                userId: userId.substring(0, 8),
                hasToken: !!kitToken,
                appId: tokenQuery.data?.appId,
            });

            // Set initialized to true - the actual SDK will be rendered in the return statement
            setInitialized(true);
        } catch (error) {
            logger.error("[VideoCall] Failed to initialize ZegoCloud", { error });
            instanceRef.current = null;
            activeTokenRef.current = null;
            onError?.(error as Error);
        }

        return () => {
            if (instanceRef.current) {
                try {
                    if (typeof instanceRef.current.destroy === "function") {
                        instanceRef.current.destroy();
                    } else if (typeof instanceRef.current.leaveRoom === "function") {
                        instanceRef.current.leaveRoom();
                    }
                } catch (error) {
                    logger.warn("[VideoCall] Error during cleanup", { error });
                }
                instanceRef.current = null;
            }
            activeTokenRef.current = null;
            setInitialized(false);
        };
    }, [kitToken, roomId, userId, userName, onError]);

    useEffect(() => {
        return () => {
            if (instanceRef.current) {
                try {
                    if (typeof instanceRef.current.destroy === "function") {
                        instanceRef.current.destroy();
                    } else if (typeof instanceRef.current.leaveRoom === "function") {
                        instanceRef.current.leaveRoom();
                    }
                } catch (error) {
                    logger.warn("[VideoCall] Error during unmount cleanup", { error });
                }
                instanceRef.current = null;
            }
            activeTokenRef.current = null;
        };
    }, []);

    if (isLoadingToken) {
        return (
            <View
                style={[
                    styles.container,
                    styles.loadingContainer,
                    { backgroundColor: colors.surfaceElevated },
                ]}
            >
                <ActivityIndicator size="large" color={colors.primary} />
                <Text style={[styles.loadingText, { color: colors.muted }]}>
                    {t("video.connecting") || "Connecting to secure video session…"}
                </Text>
            </View>
        );
    }

    if (tokenError) {
        return (
            <View
                style={[
                    styles.container,
                    styles.errorContainer,
                    { backgroundColor: colors.surfaceElevated },
                ]}
            >
                <Text style={[styles.errorText, { color: colors.danger }]}>
                    {tokenError instanceof Error
                        ? tokenError.message
                        : t("video.unableToStart") || "Unable to start the video call."}
                </Text>
                <Pressable
                    style={[styles.retryButton, { backgroundColor: colors.primary }]}
                    onPress={() => tokenQuery.refetch()}
                >
                    <Text style={[styles.retryButtonText, { color: "#FFFFFF" }]}>
                        {t("common.tryAgain") || "Try Again"}
                    </Text>
                </Pressable>
            </View>
        );
    }

    if (!kitToken) {
        return (
            <View
                style={[
                    styles.container,
                    styles.errorContainer,
                    { backgroundColor: colors.surfaceElevated },
                ]}
            >
                <Text style={[styles.errorText, { color: colors.danger }]}>
                    {t("video.notConfigured") ||
                        "Video calling is not configured. Please verify your ZegoCloud credentials."}
                </Text>
            </View>
        );
    }

    // TODO: Uncomment when ZegoCloud SDK is installed
    // import { ZegoUIKitPrebuiltCall } from '@zegocloud/zego-uikit-prebuilt-call-rn';
    //
    // Replace the placeholder below with:
    // return (
    //   <ZegoUIKitPrebuiltCall
    //     appID={tokenQuery.data?.appId || 0}
    //     token={kitToken}
    //     userID={userId}
    //     userName={userName}
    //     callID={roomId}
    //     config={{
    //       onLeave: () => {
    //         onLeaveRoom?.();
    //       },
    //       turnOnCameraWhenJoining: callType === 'video',
    //       turnOnMicrophoneWhenJoining: true,
    //     }}
    //   />
    // );

    // Placeholder until SDK is installed
    return (
        <View
            style={[
                styles.container,
                { backgroundColor: colors.background },
                initialized ? styles.visible : styles.hidden,
            ]}
        >
            <View style={styles.placeholderContainer}>
                <Text style={[styles.placeholderText, { color: colors.muted }]}>
                    {t("video.initializing") || "Installing ZegoCloud SDK..."}
                </Text>
                <Text style={[styles.placeholderSubtext, { color: colors.muted }]}>
                    Room: {roomId.substring(0, 8)}... | Token: {kitToken ? "✓" : "✗"}
                </Text>
                <Text style={[styles.placeholderSubtext, { color: colors.muted, marginTop: 8 }]}>
                    Run: pnpm add @zegocloud/zego-uikit-prebuilt-call-rn
                </Text>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        width: "100%",
        height: "100%",
    },
    loadingContainer: {
        justifyContent: "center",
        alignItems: "center",
        padding: 20,
    },
    loadingText: {
        marginTop: 16,
        fontSize: 14,
        textAlign: "center",
    },
    errorContainer: {
        justifyContent: "center",
        alignItems: "center",
        padding: 20,
        gap: 16,
    },
    errorText: {
        fontSize: 14,
        textAlign: "center",
    },
    retryButton: {
        paddingHorizontal: 20,
        paddingVertical: 10,
        borderRadius: 8,
    },
    retryButtonText: {
        fontSize: 14,
        fontWeight: "600",
    },
    placeholderContainer: {
        flex: 1,
        justifyContent: "center",
        alignItems: "center",
        padding: 20,
    },
    placeholderText: {
        fontSize: 16,
        textAlign: "center",
        marginBottom: 8,
    },
    placeholderSubtext: {
        fontSize: 12,
        textAlign: "center",
    },
    visible: {
        opacity: 1,
    },
    hidden: {
        opacity: 0,
    },
});

