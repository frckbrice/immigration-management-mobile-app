/**
 * Incoming Call Dialog Component
 * Shows when receiving a call invitation from web or mobile
 */

import React from "react";
import { View, Text, StyleSheet, Pressable, Modal } from "react-native";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAppTheme, useThemeColors } from "@/lib/hooks/useAppTheme";
import { useTranslation } from "@/lib/hooks/useTranslation";
import { CallInvitation } from "@/lib/services/callInvitationService";

export interface IncomingCallDialogProps {
  invitation: CallInvitation | null;
  onAccept: () => void;
  onReject: () => void;
  visible: boolean;
}

export function IncomingCallDialog({
  invitation,
  onAccept,
  onReject,
  visible,
}: IncomingCallDialogProps) {
  const theme = useAppTheme();
  const colors = useThemeColors();
  const { t } = useTranslation();

  if (!invitation || !visible) {
    return null;
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onReject}
    >
      <View style={styles.overlay}>
        <SafeAreaView style={styles.container}>
          <View
            style={[
              styles.dialog,
              {
                backgroundColor: theme.dark
                  ? colors.surfaceElevated
                  : colors.surface,
              },
            ]}
          >
            <View style={styles.header}>
              <MaterialCommunityIcons
                name={invitation.callMode === "video" ? "video" : "phone"}
                size={48}
                color={colors.primary}
              />
              <Text style={[styles.callerName, { color: colors.text }]}>
                {invitation.fromUserName}
              </Text>
              <Text style={[styles.callType, { color: colors.muted }]}>
                {invitation.callMode === "video"
                  ? t("video.incomingVideoCall") || "Incoming Video Call"
                  : t("video.incomingVoiceCall") || "Incoming Voice Call"}
              </Text>
            </View>

            <View style={styles.actions}>
              <Pressable
                style={[
                  styles.rejectButton,
                  { backgroundColor: colors.danger },
                ]}
                onPress={onReject}
              >
                <MaterialCommunityIcons
                  name="phone-hangup"
                  size={24}
                  color="#FFFFFF"
                />
              </Pressable>
              <Pressable
                style={[
                  styles.acceptButton,
                  { backgroundColor: colors.success },
                ]}
                onPress={onAccept}
              >
                <MaterialCommunityIcons
                  name={invitation.callMode === "video" ? "video" : "phone"}
                  size={24}
                  color="#FFFFFF"
                />
              </Pressable>
            </View>
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.7)",
    justifyContent: "center",
    alignItems: "center",
  },
  container: {
    width: "100%",
    alignItems: "center",
  },
  dialog: {
    width: "85%",
    maxWidth: 400,
    borderRadius: 24,
    padding: 32,
    alignItems: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 8,
  },
  header: {
    alignItems: "center",
    marginBottom: 32,
  },
  callerName: {
    fontSize: 24,
    fontWeight: "700",
    marginTop: 16,
    textAlign: "center",
  },
  callType: {
    fontSize: 14,
    marginTop: 8,
    textAlign: "center",
  },
  actions: {
    flexDirection: "row",
    gap: 24,
    width: "100%",
    justifyContent: "center",
  },
  rejectButton: {
    width: 64,
    height: 64,
    borderRadius: 32,
    justifyContent: "center",
    alignItems: "center",
  },
  acceptButton: {
    width: 64,
    height: 64,
    borderRadius: 32,
    justifyContent: "center",
    alignItems: "center",
  },
});
