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
 * IMPORTANT: This component is designed to work with the same token API as the web platform.
 * Room IDs MUST be generated using sorted Firebase UIDs for cross-platform compatibility.
 * See lib/utils/callUtils.ts for room ID generation utilities.
 *
 * For web platform support, use a separate web-specific component with ZegoCloud web SDK.
 */

import React, { useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  Pressable,
  Platform,
} from "react-native";
import { useVideoToken } from "@/lib/hooks/useVideoToken";
import { useTranslation } from "@/lib/hooks/useTranslation";
import { useAppTheme, useThemeColors } from "@/lib/hooks/useAppTheme";
import { logger } from "@/lib/utils/logger";
import { getZegoAppId } from "@/lib/services/videoService";

// Safe import of ZegoCloud SDK - may not be available if native modules aren't linked
let ZegoUIKitPrebuiltCall: any = null;
try {
  const zegoModule = require("@zegocloud/zego-uikit-prebuilt-call-rn");
  ZegoUIKitPrebuiltCall =
    zegoModule?.ZegoUIKitPrebuiltCall || zegoModule?.default || null;
} catch (error) {
  logger.error("[VideoCall] Failed to import ZegoCloud SDK", {
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
    note: "Native modules require linking and app rebuild. Install peer dependencies: react-native-sound, react-native-keep-awake, react-native-encrypted-storage, react-native-device-info",
  });
}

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
    if (kitToken) {
      logger.info("[VideoCall] Token ready for ZegoCloud SDK", {
        roomId: roomId.substring(0, 8),
        userId: userId.substring(0, 8),
        hasToken: !!kitToken,
        appId: tokenQuery.data?.appId,
      });
    }
  }, [kitToken, roomId, userId, tokenQuery.data?.appId]);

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
    // Log technical details for developers
    logger.error("[VideoCall] Token request failed", {
      error:
        tokenError instanceof Error ? tokenError.message : String(tokenError),
      roomId: roomId.substring(0, 8),
      userId: userId.substring(0, 8),
    });

    const trialExpired =
      tokenError instanceof Error &&
      (tokenError.message?.includes("404") ||
        tokenError.message?.toLowerCase().includes("trial"));
    const errorMessage = trialExpired
      ? t("video.trialExpired") ||
        "Your 30-day trial has expired.\nUpgrade your account to continue using the service."
      : callType === "voice"
        ? t("video.voiceCallUnableToStart") ||
          "Unable to start the voice call. Please try again later."
        : t("video.videoCallUnableToStart") ||
          "Unable to start the video call. Please try again later.";

    return (
      <View
        style={[
          styles.container,
          styles.errorContainer,
          { backgroundColor: colors.surfaceElevated },
        ]}
      >
        <Text style={[styles.errorText, { color: colors.danger }]}>
          {errorMessage}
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
    // Log technical details for developers
    logger.warn("[VideoCall] No token available", {
      roomId: roomId.substring(0, 8),
      userId: userId.substring(0, 8),
      hasKitTokenProp: !!kitTokenProp,
      tokenQueryState: {
        isLoading: tokenQuery.isLoading,
        isError: !!tokenQuery.error,
        hasData: !!tokenQuery.data,
      },
    });

    return (
      <View
        style={[
          styles.container,
          styles.errorContainer,
          { backgroundColor: colors.surfaceElevated },
        ]}
      >
        <Text style={[styles.errorText, { color: colors.danger }]}>
          {callType === "voice"
            ? t("video.voiceCallUnavailable") ||
              "Voice calling is temporarily unavailable. Please try again later or contact support."
            : t("video.videoCallUnavailable") ||
              "Video calling is temporarily unavailable. Please try again later or contact support."}
        </Text>
      </View>
    );
  }

  // Use ZegoCloud SDK
  const appId = tokenQuery.data?.appId || getZegoAppId() || 0;

  if (!appId) {
    // Log technical details for developers
    logger.error("[VideoCall] ZegoCloud App ID not configured", {
      roomId: roomId.substring(0, 8),
      userId: userId.substring(0, 8),
      tokenAppId: tokenQuery.data?.appId,
      envAppId: getZegoAppId(),
    });

    return (
      <View
        style={[
          styles.container,
          styles.errorContainer,
          { backgroundColor: colors.surfaceElevated },
        ]}
      >
        <Text style={[styles.errorText, { color: colors.danger }]}>
          {callType === "voice"
            ? t("video.voiceCallUnavailable") ||
              "Voice calling is temporarily unavailable. Please try again later or contact support."
            : t("video.videoCallUnavailable") ||
              "Video calling is temporarily unavailable. Please try again later or contact support."}
        </Text>
      </View>
    );
  }

  // Web platform not supported - ZegoCloud React Native SDK is native-only
  if (Platform.OS === "web") {
    logger.warn("[VideoCall] Video calls not supported on web platform", {
      roomId: roomId.substring(0, 8),
      note: "Use web-specific ZegoCloud SDK for web platform",
    });

    return (
      <View
        style={[
          styles.container,
          styles.errorContainer,
          { backgroundColor: colors.surfaceElevated },
        ]}
      >
        <Text style={[styles.errorText, { color: colors.danger }]}>
          {t("video.webNotSupported") ||
            "Video calls are not available on web. Please use the mobile app."}
        </Text>
      </View>
    );
  }

  // Check if SDK is available (requires native linking and rebuild)
  if (!ZegoUIKitPrebuiltCall) {
    // Log technical details for developers
    logger.error("[VideoCall] ZegoCloud SDK not linked", {
      roomId: roomId.substring(0, 8),
      userId: userId.substring(0, 8),
      appId,
      note: "Native modules require linking and app rebuild",
    });

    return (
      <View
        style={[
          styles.container,
          styles.errorContainer,
          { backgroundColor: colors.surfaceElevated },
        ]}
      >
        <Text style={[styles.errorText, { color: colors.danger }]}>
          {callType === "voice"
            ? t("video.voiceCallUnavailable") ||
              "Voice calling is temporarily unavailable. Please try again later or contact support."
            : t("video.videoCallUnavailable") ||
              "Video calling is temporarily unavailable. Please try again later or contact support."}
        </Text>
      </View>
    );
  }

  // Ensure userName is not null or empty (ZegoCloud requires a non-null string)
  const safeUserName = userName?.trim() || userId || "User";
  // Zego Call Kit can crash on Android if appSign is null (expects a string)
  // If you use token-based auth, keep this as an empty string.
  const appSign = process.env.EXPO_PUBLIC_ZEGOCLOUD_APP_SIGN ?? "";

  // Validate all required parameters before rendering
  if (!appId || !kitToken || !userId || !roomId) {
    logger.error("[VideoCall] Missing required ZegoCloud parameters", {
      hasAppId: !!appId,
      hasToken: !!kitToken,
      hasUserId: !!userId,
      hasRoomId: !!roomId,
    });
    return (
      <View
        style={[
          styles.container,
          styles.errorContainer,
          { backgroundColor: colors.surfaceElevated },
        ]}
      >
        <Text style={[styles.errorText, { color: colors.danger }]}>
          {callType === "voice"
            ? t("video.voiceCallUnavailable") ||
              "Voice calling is temporarily unavailable. Please try again later or contact support."
            : t("video.videoCallUnavailable") ||
              "Video calling is temporarily unavailable. Please try again later or contact support."}
        </Text>
      </View>
    );
  }

  return (
    <ZegoUIKitPrebuiltCall
      appID={appId}
      appSign={appSign}
      token={kitToken}
      userID={userId}
      userName={safeUserName}
      callID={roomId}
      config={{
        // Fired when the user hangs up (or remote ends the call).
        // We must close our modal / return to the app for good UX.
        onCallEnd: (callID: string, reason: any, duration?: number) => {
          logger.info("[VideoCall] Call ended", { callID, reason, duration });
          onLeaveRoom?.();
        },
        onLeave: () => {
          logger.info("[VideoCall] User left the call", { roomId, userId });
          onLeaveRoom?.();
        },
        turnOnCameraWhenJoining: callType === "video",
        turnOnMicrophoneWhenJoining: true,
        // Prevent native crash: Zego expects a boolean here (not undefined)
        // Video calls typically start on speaker, voice calls on earpiece.
        useSpeakerWhenJoining: callType === "video",
      }}
    />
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
