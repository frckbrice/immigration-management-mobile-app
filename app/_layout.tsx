import React, {
  useEffect,
  Component,
  ErrorInfo,
  ReactNode,
  useRef,
  useCallback,
} from "react";
import { useColorScheme, View, Text, StyleSheet } from "react-native";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { ThemeProvider } from "@react-navigation/native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "react-native-reanimated";
import { WidgetProvider } from "@/contexts/WidgetContext";
import { initializeAuthListener, useAuthStore } from "@/stores/auth/authStore";
import { logger } from "@/lib/utils/logger";
import {
  setupNotificationListeners,
  getLastNotificationResponse,
  handleNotificationNavigation,
} from "@/lib/services/pushNotifications";
import { BottomSheetAlertProvider } from "@/components/BottomSheetAlert";
import { ToastProvider } from "@/components/Toast";
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";
import { useToast } from "@/components/Toast";
import { ScrollProvider } from "@/contexts/ScrollContext";
import { palette, themes } from "@/styles/theme";
import "@/lib/i18n";
import { useSettingsStore } from "@/stores/settings/settingsStore";
import i18n from "@/lib/i18n";
import * as Linking from "expo-linking";
import { useRouter } from "expo-router";
import { usePresenceManagement } from "@/lib/hooks/useRealtimeChat";
import {
  subscribeToIncomingCalls,
  CallInvitation,
  getCallInvitation,
  subscribeToCallStatus,
  endCall,
} from "@/lib/services/callInvitationService";
import { IncomingCallDialog } from "@/components/IncomingCallDialog";
import { acceptCall, rejectCall } from "@/lib/services/callInvitationService";
import { VideoCallContainer } from "@/components/VideoCallContainer";
import { useTranslation } from "@/lib/hooks/useTranslation";
import { Vibration } from "react-native";
import { ScreenBackground } from "@/components/ScreenBackground";
import { sanitizeUserFacingMessage } from "@/lib/utils/sanitizeError";
// Safely import SystemBars with fallback
let SystemBars: React.ComponentType<{ style: "light" | "dark" }> | null = null;
try {
  const edgeToEdgeModule = require("react-native-edge-to-edge");
  SystemBars = edgeToEdgeModule?.SystemBars || null;
} catch (error) {
  logger.warn("SystemBars not available, will skip rendering", error);
}

// Error Boundary Component
class ErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    logger.error("ErrorBoundary caught an error", { error, errorInfo });
    logger?.error("App Error Boundary:", {
      error: error.message,
      stack: error.stack,
      errorInfo,
    });
  }

  render() {
    if (this.state.hasError) {
      return (
        <View style={styles.errorContainer}>
          <Text style={styles.errorTitle}>
            {i18n.t("errors.somethingWentWrong")}
          </Text>
          <Text style={styles.errorText}>
            {this.state.error?.message || i18n.t("common.unknownError")}
          </Text>
          <Text style={styles.errorHint}>{i18n.t("errors.restartApp")}</Text>
        </View>
      );
    }

    return this.props.children;
  }
}

SplashScreen.preventAutoHideAsync();

logger.info("[App] _layout.tsx loaded");

// Create React Query client
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 5 * 60 * 1000, // 5 minutes
    },
  },
});

function AppContent() {
  logger.debug("[App] AppContent rendering");

  // Safely get color scheme with fallback
  let colorScheme: "light" | "dark" | null | undefined = "light";
  try {
    const scheme = useColorScheme();
    // Handle 'unspecified' and null cases
    colorScheme = scheme === "light" || scheme === "dark" ? scheme : "light";
  } catch (error) {
    logger.warn("Failed to get color scheme, using light as default", error);
    colorScheme = "light";
  }

  const [loaded] = useFonts({
    SpaceMono: require("@/assets/fonts/SpaceMono-Regular.ttf"),
  });

  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const registerPushToken = useAuthStore((state) => state.registerPushToken);
  const settings = useSettingsStore((state) => state.settings);
  const fetchSettings = useSettingsStore((state) => state.fetchSettings);
  const { showToast } = useToast();
  const router = useRouter();
  const user = useAuthStore((state) => state.user);
  // Presence should be tracked globally so the agent can see this user online,
  // and this client can reliably read the agent's presence updates.
  usePresenceManagement("mobile");
  const [incomingCall, setIncomingCall] = React.useState<CallInvitation | null>(
    null,
  );
  const [activeCall, setActiveCall] = React.useState<{
    roomId: string;
    callMode: "video" | "voice";
    invitationId: string;
  } | null>(null);

  // Keep refs for timers/subscriptions (avoid stale closures)
  const incomingCallRef = useRef<CallInvitation | null>(null);
  const activeCallRef = useRef<typeof activeCall>(null);
  const incomingStatusUnsubRef = useRef<(() => void) | null>(null);
  const activeStatusUnsubRef = useRef<(() => void) | null>(null);
  const incomingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const vibrationTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    incomingCallRef.current = incomingCall;
  }, [incomingCall]);
  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  const stopIncomingAlert = useCallback(() => {
    try {
      if (vibrationTimerRef.current) {
        clearInterval(vibrationTimerRef.current);
        vibrationTimerRef.current = null;
      }
      Vibration.cancel();
    } catch {
      // ignore
    }
  }, []);

  const startIncomingAlert = useCallback(() => {
    stopIncomingAlert();
    // Simple vibration loop (no audio) - stops on accept/reject/cancel/timeout.
    vibrationTimerRef.current = setInterval(() => {
      try {
        Vibration.vibrate([0, 500, 250, 500], false);
      } catch {
        // ignore
      }
    }, 1500);
  }, [stopIncomingAlert]);

  logger.debug("[App] AppContent state", { loaded, isAuthenticated });

  useEffect(() => {
    // Hide splash screen after fonts load, or after a timeout
    if (loaded) {
      SplashScreen.hideAsync();
    } else {
      // Fallback: hide splash screen after 2 seconds even if fonts haven't loaded
      const timeout = setTimeout(() => {
        SplashScreen.hideAsync();
      }, 2000);
      return () => clearTimeout(timeout);
    }
  }, [loaded]);

  useEffect(() => {
    // Initialize auth state listener on app start
    initializeAuthListener();
    logger.info("App layout initialized");
  }, []);

  useEffect(() => {
    if (!settings) {
      fetchSettings();
    }
  }, [settings, fetchSettings]);

  // Setup push notifications
  useEffect(() => {
    let cleanup: (() => void) | undefined;

    const setupNotifications = async () => {
      // Setup notification listeners
      cleanup = setupNotificationListeners({
        onNotificationReceived: async ({ notification, data }) => {
          const title =
            notification.request.content.title?.trim() ||
            i18n.t("notifications.newNotification");
          const body = notification.request.content.body?.trim();
          const fallbackMessage =
            typeof data?.message === "string" && data.message.trim().length > 0
              ? data.message.trim()
              : undefined;
          const message =
            body || fallbackMessage || i18n.t("notifications.openAppMessage");

          showToast({
            title,
            message,
            duration: 5000,
          });

          // Refresh messages when NEW_EMAIL notification is received
          if (data?.type === "NEW_EMAIL") {
            try {
              const { useMessagesStore } =
                await import("@/stores/messages/messagesStore");
              useMessagesStore.getState().fetchMessages(true);
              logger.info("Refreshed messages after NEW_EMAIL notification");
            } catch (error) {
              logger.warn(
                "Failed to refresh messages after NEW_EMAIL notification",
                error,
              );
            }
          }

          // For INCOMING_CALL notifications, check if invitation is still active and show dialog
          if (data?.type === "INCOMING_CALL" && data?.invitationId) {
            logger.info("[App] INCOMING_CALL notification received", {
              invitationId: data.invitationId,
              roomId: data.roomId,
              callMode: data.callMode,
            });

            // Primary: try Firebase (source of truth).
            // Fallback: if Firebase rules block reads ("Permission denied"), still show the dialog
            // using the push payload so the user can accept/reject via API.
            try {
              const invitation = await getCallInvitation(data.invitationId);
              if (invitation) {
                logger.info(
                  "[App] Found active invitation from notification (Firebase), showing dialog",
                  { invitationId: invitation.id },
                );
                setIncomingCall(invitation);
              } else if (incomingCall?.id === data.invitationId) {
                // If we previously showed a dialog for this invitation, clear it once it's no longer active.
                setIncomingCall(null);
              }
            } catch (error: any) {
              const msg = String(error?.message || error);
              logger.warn("[App] Could not read invitation from Firebase", {
                invitationId: data.invitationId,
                error: msg,
              });

              // Permission denied: show dialog anyway from push payload.
              if (
                msg.toLowerCase().includes("permission denied") &&
                user?.uid &&
                data.roomId &&
                data.fromUserId
              ) {
                setIncomingCall({
                  id: data.invitationId,
                  fromUserId: data.fromUserId,
                  fromUserName: data.fromUserName || "Caller",
                  toUserId: user.uid,
                  toUserName: user.displayName || user.email || "User",
                  roomId: data.roomId,
                  callMode: data.callMode === "audio" ? "audio" : "video",
                  status: "ringing",
                  createdAt: Date.now(),
                });
              } else if (incomingCall?.id === data.invitationId) {
                // Don't keep stale dialogs around on other failures.
                setIncomingCall(null);
              }
              // Otherwise: rely on Firebase listener if/when it becomes available.
            }
          }
        },
      });

      // Check for cold start notification
      const lastNotification = await getLastNotificationResponse();
      if (lastNotification) {
        logger.info("App opened from notification", lastNotification);

        // For INCOMING_CALL, fetch and show invitation immediately if still active
        if (
          lastNotification.type === "INCOMING_CALL" &&
          lastNotification.invitationId &&
          user?.uid
        ) {
          try {
            const invitation = await getCallInvitation(
              lastNotification.invitationId,
            );
            if (
              invitation &&
              (invitation.status === "pending" ||
                invitation.status === "ringing")
            ) {
              logger.info(
                "[App] Found active invitation on cold start, showing dialog",
                {
                  invitationId: invitation.id,
                },
              );
              setIncomingCall(invitation);
            } else if (incomingCall?.id === lastNotification.invitationId) {
              setIncomingCall(null);
            }
          } catch (error: any) {
            const msg = String(error?.message || error);
            logger.warn(
              "[App] Could not read invitation on cold start (Firebase)",
              {
                invitationId: lastNotification.invitationId,
                error: msg,
              },
            );

            if (
              msg.toLowerCase().includes("permission denied") &&
              user?.uid &&
              lastNotification.roomId &&
              lastNotification.fromUserId
            ) {
              setIncomingCall({
                id: lastNotification.invitationId,
                fromUserId: lastNotification.fromUserId,
                fromUserName: lastNotification.fromUserName || "Caller",
                toUserId: user.uid,
                toUserName: user.displayName || user.email || "User",
                roomId: lastNotification.roomId,
                callMode:
                  lastNotification.callMode === "audio" ? "audio" : "video",
                status: "ringing",
                createdAt: Date.now(),
              });
            } else if (incomingCall?.id === lastNotification.invitationId) {
              setIncomingCall(null);
            }
            // Otherwise: rely on Firebase listener if/when it becomes available.
          }
        }

        await handleNotificationNavigation(lastNotification);
      }
    };

    setupNotifications();

    return () => {
      if (cleanup) cleanup();
    };
  }, [showToast]);

  // Register push token when authenticated
  useEffect(() => {
    if (isAuthenticated) {
      // Defer push token registration to avoid blocking UI
      setTimeout(() => {
        registerPushToken();
      }, 2000);
    }
  }, [isAuthenticated, registerPushToken]);

  // Listen for incoming calls
  useEffect(() => {
    if (!isAuthenticated || !user?.uid) {
      return;
    }

    logger.info("[App] Setting up incoming call listener", {
      userId: user.uid.substring(0, 8),
    });

    const unsubscribe = subscribeToIncomingCalls(user.uid, (invitation) => {
      if (
        invitation &&
        (invitation.status === "pending" || invitation.status === "ringing")
      ) {
        logger.info("[App] Incoming call received", {
          invitationId: invitation.id,
          fromUserId: invitation.fromUserId.substring(0, 8),
          callMode: invitation.callMode,
        });
        setIncomingCall(invitation);
      } else {
        setIncomingCall(null);
      }
    });

    return () => {
      logger.info("[App] Cleaning up incoming call listener");
      unsubscribe();
    };
  }, [isAuthenticated, user?.uid]);

  // Layer 1 (source of truth): Always subscribe to this invitation status when incoming dialog is shown.
  // Layer 2 (fail-safe): 65s no-answer timer for callee.
  useEffect(() => {
    const current = incomingCall?.id;
    if (!current || !user?.uid) {
      // cleanup if dialog closed
      if (incomingStatusUnsubRef.current) {
        incomingStatusUnsubRef.current();
        incomingStatusUnsubRef.current = null;
      }
      if (incomingTimerRef.current) {
        clearTimeout(incomingTimerRef.current);
        incomingTimerRef.current = null;
      }
      stopIncomingAlert();
      return;
    }

    // Start vibration only while ringing screen is visible
    startIncomingAlert();

    // Subscribe to invitation node
    if (incomingStatusUnsubRef.current) {
      incomingStatusUnsubRef.current();
    }
    incomingStatusUnsubRef.current = subscribeToCallStatus(current, (inv) => {
      // Node deleted OR call ended/cancelled/rejected => close immediately
      if (!inv || ["cancelled", "rejected", "ended"].includes(inv.status)) {
        stopIncomingAlert();
        setIncomingCall(null);
        // If we were in-call for this invitation, close that too.
        if (activeCallRef.current?.invitationId === current) {
          setActiveCall(null);
        }
      }
    });

    // 65s fail-safe no answer timer
    if (incomingTimerRef.current) {
      clearTimeout(incomingTimerRef.current);
    }
    incomingTimerRef.current = setTimeout(async () => {
      const latest = incomingCallRef.current;
      if (!latest || latest.id !== current) return;

      // Only reject if still ringing/pending (best effort)
      try {
        await rejectCall(current);
      } catch {
        // ignore (reject is non-fatal)
      } finally {
        stopIncomingAlert();
        setIncomingCall(null);
      }
    }, 65000);

    return () => {
      if (incomingStatusUnsubRef.current) {
        incomingStatusUnsubRef.current();
        incomingStatusUnsubRef.current = null;
      }
      if (incomingTimerRef.current) {
        clearTimeout(incomingTimerRef.current);
        incomingTimerRef.current = null;
      }
      stopIncomingAlert();
    };
  }, [incomingCall?.id, user?.uid, startIncomingAlert, stopIncomingAlert]);

  // Always subscribe to active call status (in-call) so remote end/cancel propagates immediately.
  useEffect(() => {
    const invitationId = activeCall?.invitationId;
    if (!invitationId) {
      if (activeStatusUnsubRef.current) {
        activeStatusUnsubRef.current();
        activeStatusUnsubRef.current = null;
      }
      return;
    }

    if (activeStatusUnsubRef.current) {
      activeStatusUnsubRef.current();
    }
    activeStatusUnsubRef.current = subscribeToCallStatus(
      invitationId,
      (inv) => {
        if (!inv || ["cancelled", "rejected", "ended"].includes(inv.status)) {
          setActiveCall(null);
        }
      },
    );

    return () => {
      if (activeStatusUnsubRef.current) {
        activeStatusUnsubRef.current();
        activeStatusUnsubRef.current = null;
      }
    };
  }, [activeCall?.invitationId]);

  // Handle incoming call actions
  const handleAcceptCall = async () => {
    if (!incomingCall) return;

    try {
      logger.info("[App] Accepting incoming call", {
        invitationId: incomingCall.id,
        roomId: incomingCall.roomId.substring(0, 8),
      });

      // Call API to accept - this will update Firebase status to 'accepted'
      // The web app listens to Firebase and will see the status change
      const result = await acceptCall(incomingCall.id);

      logger.info("[App] Call accepted successfully, Firebase updated", {
        invitationId: result.data?.invitationId,
        status: result.data?.status,
        note: "Web app should see status change via Firebase listener",
      });

      // Set active call to join ZegoCloud
      setActiveCall({
        roomId: incomingCall.roomId, // Use exact roomId from invitation
        callMode:
          incomingCall.callMode === "audio" ? "voice" : incomingCall.callMode,
        invitationId: incomingCall.id,
      });

      stopIncomingAlert();
      setIncomingCall(null);
    } catch (error: any) {
      logger.error("[App] Failed to accept call", {
        error: error.message,
        invitationId: incomingCall.id,
        note: "Firebase was NOT updated - web app will not see acceptance",
      });
      showToast({
        title: i18n.t("video.error") || "Call Error",
        message: sanitizeUserFacingMessage(
          error.message,
          i18n.t("errors.generic") || "Something went wrong. Please try again.",
        ),
        duration: 3000,
      });
      stopIncomingAlert();
      setIncomingCall(null);
    }
  };

  const handleRejectCall = async () => {
    if (!incomingCall) return;

    try {
      logger.info("[App] Rejecting incoming call", {
        invitationId: incomingCall.id,
      });
      await rejectCall(incomingCall.id);
      stopIncomingAlert();
      setIncomingCall(null);
    } catch (error: any) {
      // Don't surface errors to the user; rejection is best-effort.
      logger.warn("[App] Failed to reject call (non-fatal)", {
        error: error.message,
      });
      // Continue anyway - user wants to reject
      stopIncomingAlert();
      setIncomingCall(null);
    }
  };

  // Handle deep links for password reset
  useEffect(() => {
    const handleDeepLink = async () => {
      try {
        const initialUrl = await Linking.getInitialURL();
        if (initialUrl) {
          const parsed = Linking.parse(initialUrl);
          // Check if it's a password reset link
          if (
            parsed.queryParams?.oobCode &&
            parsed.queryParams?.mode === "resetPassword"
          ) {
            const oobCode = parsed.queryParams.oobCode as string;
            logger.info("Password reset deep link detected", { oobCode });
            router.replace({
              pathname: "/reset-password",
              params: { oobCode },
            });
          }
        }
      } catch (error) {
        logger.warn("Failed to handle initial deep link", error);
      }
    };

    handleDeepLink();

    // Listen for deep links when app is already open
    const subscription = Linking.addEventListener("url", (event) => {
      const parsed = Linking.parse(event.url);
      if (
        parsed.queryParams?.oobCode &&
        parsed.queryParams?.mode === "resetPassword"
      ) {
        const oobCode = parsed.queryParams.oobCode as string;
        logger.info("Password reset deep link received", { oobCode });
        router.replace({
          pathname: "/reset-password",
          params: { oobCode },
        });
      }
    });

    return () => {
      subscription.remove();
    };
  }, [router]);

  // Render app even if fonts haven't loaded yet (they'll load asynchronously)
  const themePreference = settings?.themePreference ?? "system";
  const resolvedTheme =
    themePreference === "system" ? (colorScheme ?? "light") : themePreference;
  const isDarkTheme = resolvedTheme === "dark";
  const activeTheme = isDarkTheme ? themes.dark : themes.light;

  return (
    <ThemeProvider value={activeTheme}>
      {SystemBars && <SystemBars style={isDarkTheme ? "light" : "dark"} />}
      <ScreenBackground>
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="getstarted" />
          <Stack.Screen name="onboarding" />
          <Stack.Screen name="login" />
          <Stack.Screen name="register" />
          <Stack.Screen name="forgot-password" />
          <Stack.Screen name="reset-password" />
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="chat" />
          <Stack.Screen name="case/[id]" />
          <Stack.Screen name="cases/new" />
          <Stack.Screen name="documents/upload" />
          <Stack.Screen name="modal" options={{ presentation: "modal" }} />
          <Stack.Screen
            name="formsheet"
            options={{ presentation: "formSheet" }}
          />
          <Stack.Screen
            name="transparent-modal"
            options={{ presentation: "transparentModal" }}
          />
        </Stack>
        <StatusBar style={isDarkTheme ? "light" : "dark"} />

        {/* Global Incoming Call Dialog */}
        <IncomingCallDialog
          invitation={incomingCall}
          visible={!!incomingCall}
          onAccept={handleAcceptCall}
          onReject={handleRejectCall}
        />

        {/* Global Active Call (when call is accepted) */}
        {activeCall && user && (
          <VideoCallContainer
            roomId={activeCall.roomId}
            userId={user.uid}
            userName={(
              user.displayName ||
              user.email ||
              user.uid ||
              "User"
            ).trim()}
            callType={activeCall.callMode}
            onLeaveRoom={() => {
              logger.info("[App] Leaving active call", {
                invitationId: activeCall.invitationId,
              });
              // Best-effort end call so web/mobile stays in sync, but never block UI.
              endCall(activeCall.invitationId).catch(() => undefined);
              setActiveCall(null);
            }}
            onError={(error) => {
              logger.error("[App] Call error", { error: error.message });
              showToast({
                title: i18n.t("video.error") || "Call Error",
              message: sanitizeUserFacingMessage(
                error.message,
                i18n.t("errors.generic") || "Something went wrong. Please try again.",
              ),
                duration: 3000,
              });
              endCall(activeCall.invitationId).catch(() => undefined);
              setActiveCall(null);
            }}
          />
        )}
      </ScreenBackground>
    </ThemeProvider>
  );
}

export default function RootLayout() {
  logger.debug("[App] RootLayout rendering");

  try {
    return (
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <GestureHandlerRootView style={{ flex: 1 }}>
            <BottomSheetModalProvider>
              <ScrollProvider>
                <BottomSheetAlertProvider>
                  <ToastProvider>
                    <WidgetProvider>
                      <AppContent />
                    </WidgetProvider>
                  </ToastProvider>
                </BottomSheetAlertProvider>
              </ScrollProvider>
            </BottomSheetModalProvider>
          </GestureHandlerRootView>
        </QueryClientProvider>
      </ErrorBoundary>
    );
  } catch (error) {
    logger.error("[App] RootLayout error", error);
    return (
      <View style={styles.errorContainer}>
        <Text style={styles.errorTitle}>
          {i18n.t("errors.rootLayoutError")}
        </Text>
        <Text style={styles.errorText}>
          {error instanceof Error
            ? error.message
            : i18n.t("common.unknownError")}
        </Text>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  errorContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
    backgroundColor: palette.background,
  },
  errorTitle: {
    fontSize: 20,
    fontWeight: "bold",
    marginBottom: 10,
    color: palette.danger,
  },
  errorText: {
    fontSize: 14,
    color: palette.textMuted,
    textAlign: "center",
    marginBottom: 20,
  },
  errorHint: {
    fontSize: 12,
    color: palette.textSecondary,
    fontStyle: "italic",
  },
});
