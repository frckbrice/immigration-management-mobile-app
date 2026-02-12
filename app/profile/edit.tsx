import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  Platform,
  TouchableOpacity,
  ActivityIndicator,
  ScrollView,
  KeyboardAvoidingView,
  TextInput,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { Stack, useRouter } from "expo-router";
import { useTheme } from "@react-navigation/native";
import { useTranslation } from "@/lib/hooks/useTranslation";
import { useBottomSheetAlert } from "@/components/BottomSheetAlert";
import type { UserProfile } from "@/lib/types";
import { IconSymbol } from "@/components/IconSymbol";
import { BackButton } from "@/components/BackButton";
import FormInput from "@/components/FormInput";
import { useToast } from "@/components/Toast";
import { useProfileStore } from "@/stores/profile/profileStore";
import { ScreenBackground } from "@/components/ScreenBackground";
import { useAppTheme, useThemeColors } from "@/lib/hooks/useAppTheme";
import { sanitizeUserFacingMessage } from "@/lib/utils/sanitizeError";
import { logger } from "@/lib/utils/logger";

export default function EditProfileScreen() {
  const theme = useTheme();
  const appTheme = useAppTheme();
  const colors = useThemeColors();
  const router = useRouter();
  const { t } = useTranslation();
  const { showAlert } = useBottomSheetAlert();
  const { showToast } = useToast();
  const insets = useSafeAreaInsets();
  const profile = useProfileStore((state) => state.profile);
  const fetchProfile = useProfileStore((state) => state.fetchProfile);
  const updateProfile = useProfileStore((state) => state.updateProfile);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [initialProfile, setInitialProfile] = useState<UserProfile | null>(
    null,
  );
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [street, setStreet] = useState("");
  const [city, setCity] = useState("");
  const [country, setCountry] = useState("");
  const hasRequestedProfile = useRef(false);
  const scrollViewRef = useRef<ScrollView>(null);
  const streetInputRef = useRef<TextInput>(null);
  const cityInputRef = useRef<TextInput>(null);
  const countryInputRef = useRef<TextInput>(null);

  useEffect(() => {
    if (!profile) {
      if (!hasRequestedProfile.current) {
        hasRequestedProfile.current = true;
        fetchProfile().finally(() => setLoading(false));
      }
      return;
    }

    const nextFirst = profile.firstName || extractFirstName(profile);
    const nextLast = profile.lastName || extractLastName(profile);

    setInitialProfile(profile);
    setFirstName(nextFirst);
    setLastName(nextLast);
    setEmail(profile.email || "");
    setPhone(profile.phone || "");
    // Load address fields - prefer structured fields, fallback to parsing address string
    setStreet(profile.street || "");
    setCity(profile.city || "");
    setCountry(profile.country || "");
    // If structured fields don't exist but address does, try to parse it
    if (!profile.street && !profile.city && !profile.country && profile.address) {
      const addressParts = profile.address.split(",").map((part) => part.trim());
      if (addressParts.length >= 1) setStreet(addressParts[0] || "");
      if (addressParts.length >= 2) setCity(addressParts[1] || "");
      if (addressParts.length >= 3) setCountry(addressParts[2] || "");
    }
    setLoading(false);
  }, [profile, fetchProfile]);

  const isDirty = useMemo(() => {
    if (!initialProfile) return false;
    const normalized = {
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      phone: phone.trim(),
      street: street.trim(),
      city: city.trim(),
      country: country.trim(),
    };
    return (
      normalized.firstName !==
        (initialProfile.firstName || extractFirstName(initialProfile)) ||
      normalized.lastName !==
        (initialProfile.lastName || extractLastName(initialProfile)) ||
      normalized.phone !== (initialProfile.phone || "") ||
      normalized.street !== (initialProfile.street || "") ||
      normalized.city !== (initialProfile.city || "") ||
      normalized.country !== (initialProfile.country || "")
    );
  }, [initialProfile, firstName, lastName, phone, street, city, country]);

  const onSave = async () => {
    if (!initialProfile) {
      return;
    }

    if (!isDirty) {
      showToast({
        type: "info",
        title: t("common.info"),
        message: t("profile.noChanges", {
          defaultValue: "No changes to save. Update a field first.",
        }),
      });
      return;
    }

    try {
      setSaving(true);
      const trimmedFirst = firstName.trim();
      const trimmedLast = lastName.trim();

      // Validate required fields
      if (!trimmedFirst || !trimmedLast) {
        showAlert({
          title: t("common.error"),
          message: t("validation.required") || "First name and last name are required.",
        });
        setSaving(false);
        return;
      }

      // Build payload - name field doesn't exist in DB, so we don't send it
      // Address fields: DB expects street, city, country as separate optional fields
      const trimmedStreet = street.trim();
      const trimmedCity = city.trim();
      const trimmedCountry = country.trim();

      const payload: Partial<UserProfile> = {
        firstName: trimmedFirst,
        lastName: trimmedLast,
        phone: phone.trim(), // Empty string is valid to clear the field
        // Send street, city, country as separate fields (all optional)
        // Empty strings will be converted to null by backend
        street: trimmedStreet || undefined,
        city: trimmedCity || undefined,
        country: trimmedCountry || undefined,
      };

      // Optimistically update the profile store before API call completes
      // This ensures the profile page shows updated name immediately
      const currentProfile = profile;
      if (currentProfile) {
        const optimisticProfile: UserProfile = {
          ...currentProfile,
          firstName: trimmedFirst,
          lastName: trimmedLast,
          phone: phone.trim(),
          street: trimmedStreet || undefined,
          city: trimmedCity || undefined,
          country: trimmedCountry || undefined,
          // Derive name from firstName + lastName for immediate display
          name: buildFullNameFromParts(trimmedFirst, trimmedLast),
        };
        // Optimistically update store state immediately
        useProfileStore.setState({ profile: optimisticProfile });
      }

      const updated = await updateProfile(payload);

      // Update with server response (which may have additional fields)
      // The store's updateProfile already updates the state, but we ensure name is set
      const finalProfile: UserProfile = {
        ...updated,
        // Ensure name is derived from firstName + lastName for display
        name: buildFullNameFromParts(
          updated.firstName || trimmedFirst,
          updated.lastName || trimmedLast,
        ),
      };
      // Update store with final profile including derived name
      useProfileStore.setState({ profile: finalProfile });

      setInitialProfile(finalProfile);
      setFirstName(finalProfile.firstName || extractFirstName(finalProfile));
      setLastName(finalProfile.lastName || extractLastName(finalProfile));
      setEmail(finalProfile.email || "");
      setPhone(finalProfile.phone || "");
      setStreet(finalProfile.street || "");
      setCity(finalProfile.city || "");
      setCountry(finalProfile.country || "");

      showToast({
        type: "success",
        title: t("common.success"),
        message: t("profile.profileUpdated", {
          defaultValue: "Your profile has been updated successfully.",
        }),
      });
    } catch (e: any) {
      logger.error("Profile update error", e);
      const errorMessage = sanitizeUserFacingMessage(
        e?.response?.data?.error || e?.message,
        t("errors.generic"),
      );
      showAlert({
        title: t("common.error"),
        message: errorMessage,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {Platform.OS === "ios" && (
        <Stack.Screen options={{ headerShown: false }} />
      )}
      <ScreenBackground>
        <SafeAreaView
          style={[
            styles.safeArea,
            { backgroundColor: "transparent" },
          ]}
          edges={["top", "bottom"]}
        >
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          keyboardVerticalOffset={Platform.OS === "ios" ? 64 : 0}
        >
          <ScrollView
              ref={scrollViewRef}
            contentContainerStyle={[
              styles.scrollContent,
              { paddingBottom: Math.max(insets.bottom, 200) }, // Extra padding for keyboard
            ]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
          >
            <View style={styles.headerRow}>
              <BackButton
                onPress={() => router.back()}
                style={{ marginRight: 12 }}
              />
              <View style={styles.headerTextGroup}>
                <Text
                    style={[styles.screenTitle, { color: colors.text }]}
                >
                  {t("profile.editProfile")}
                </Text>
                <Text
                  style={[
                    styles.screenSubtitle,
                      { color: appTheme.dark ? "#8E8E93" : "#64748B" },
                  ]}
                >
                  {t("profile.editProfileSubtitle", {
                    defaultValue:
                      "Update your personal details so we can stay in touch.",
                  })}
                </Text>
              </View>
              <View style={styles.headerSpacer} />
            </View>

            {loading ? (
              <View style={styles.loadingState}>
                <ActivityIndicator />
                <Text
                  style={[
                    styles.loadingText,
                      { color: appTheme.dark ? "#8E8E93" : "#64748B" },
                  ]}
                >
                  {t("common.loading")}
                </Text>
              </View>
            ) : (
              <View
                style={[
                  styles.card,
                  {
                    backgroundColor: appTheme.dark ? "#111827" : colors.surface,
                    borderColor: appTheme.dark ? "#1F2937" : "#E2E8F0",
                    paddingBottom: insets.bottom,
                  },
                ]}
              >
                <View style={[styles.nameRow, { paddingTop: insets.top }]}>
                  <FormInput
                    label={t("profile.firstName", {
                      defaultValue: "First Name",
                    })}
                    placeholder={t("profile.firstName", {
                      defaultValue: "First Name",
                    })}
                    value={firstName}
                    onChangeText={setFirstName}
                    autoCapitalize="words"
                    containerStyle={styles.nameField}
                  />
                  <FormInput
                    label={t("profile.lastName", { defaultValue: "Last Name" })}
                    placeholder={t("profile.lastName", {
                      defaultValue: "Last Name",
                    })}
                    value={lastName}
                    onChangeText={setLastName}
                    autoCapitalize="words"
                    containerStyle={styles.nameField}
                  />
                </View>
                <FormInput
                  label={t("profile.email")}
                  placeholder={t("profile.email")}
                  value={email}
                  editable={false}
                  style={{ opacity: 0.75 }}
                  helperText={t("profile.emailReadOnly", {
                    defaultValue: "Email cannot be changed",
                  })}
                />
                <FormInput
                  label={t("profile.phone")}
                  placeholder={t("profile.phonePlaceholder", {
                    defaultValue: "Add a phone number for quick contact",
                  })}
                  value={phone}
                  onChangeText={setPhone}
                  keyboardType="phone-pad"
                />

                    <View style={styles.addressSection}>
                      <Text style={[styles.addressSectionLabel, { color: colors.text }]}>
                        {t("profile.address", { defaultValue: "Address" })}
                      </Text>
                      <FormInput
                        ref={streetInputRef}
                        label={t("profile.street", { defaultValue: "Street" })}
                        placeholder={t("profile.streetPlaceholder", {
                          defaultValue: "Street address",
                        })}
                        value={street}
                        onChangeText={setStreet}
                        returnKeyType="next"
                        onSubmitEditing={() => cityInputRef.current?.focus()}
                        onFocus={() => {
                          setTimeout(() => {
                            scrollViewRef.current?.scrollToEnd({ animated: true });
                          }, 300);
                        }}
                      />
                      <FormInput
                        ref={cityInputRef}
                        label={t("profile.city", { defaultValue: "City" })}
                        placeholder={t("profile.cityPlaceholder", {
                          defaultValue: "City",
                        })}
                        value={city}
                        onChangeText={setCity}
                        returnKeyType="next"
                        onSubmitEditing={() => countryInputRef.current?.focus()}
                        onFocus={() => {
                          setTimeout(() => {
                            scrollViewRef.current?.scrollToEnd({ animated: true });
                          }, 300);
                        }}
                      />
                      <FormInput
                        ref={countryInputRef}
                        label={t("profile.country", { defaultValue: "Country" })}
                        placeholder={t("profile.countryPlaceholder", {
                          defaultValue: "Country",
                        })}
                        value={country}
                        onChangeText={setCountry}
                        returnKeyType="done"
                        onSubmitEditing={() => countryInputRef.current?.blur()}
                        onFocus={() => {
                          setTimeout(() => {
                            scrollViewRef.current?.scrollToEnd({ animated: true });
                          }, 300);
                        }}
                      />
                    </View>

                <View style={styles.divider} />

                <View style={styles.metaRow}>
                  <IconSymbol
                    name="info.circle"
                    size={18}
                        color={appTheme.dark ? "#8E8E93" : "#64748B"}
                  />
                  <Text
                    style={[
                      styles.metaText,
                          { color: appTheme.dark ? "#8E8E93" : "#64748B" },
                    ]}
                  >
                    {t("profile.syncNotice", {
                      defaultValue:
                        "Your updates sync instantly across all your devices.",
                    })}
                  </Text>
                </View>
              </View>
            )}
          </ScrollView>
        </KeyboardAvoidingView>

        <View
          style={[
            styles.actionBar,
            {
              backgroundColor: appTheme.dark ? "#000000E6" : "transparent",
              borderTopColor: appTheme.dark ? "#2C2C2E" : "#E2E8F0",
            },
          ]}
        >
            <TouchableOpacity
            style={[
              styles.secondaryButton,
                { borderColor: appTheme.dark ? "#1F2937" : "#CBD5F5" },
            ]}
            onPress={() => router.back()}
            disabled={saving}
              activeOpacity={0.7}
          >
            <Text
              style={[
                styles.secondaryButtonText,
                  { color: appTheme.dark ? "#E2E8F0" : "#1E293B" },
              ]}
            >
              {t("common.cancel")}
            </Text>
            </TouchableOpacity>
            <TouchableOpacity
            style={[
              styles.primaryButton,
              { opacity: saving || !isDirty ? 0.6 : 1 },
            ]}
            onPress={onSave}
            disabled={saving || !isDirty}
              activeOpacity={0.8}
          >
            {saving ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.primaryButtonText}>{t("common.save")}</Text>
            )}
            </TouchableOpacity>
        </View>
      </SafeAreaView>
      </ScreenBackground>
    </>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  flex: {
    flex: 1,
  },
  nameRow: {
    flexDirection: "row",
    gap: 12,
    flexWrap: "wrap",
  },
  nameField: {
    flex: 1,
    minWidth: "48%",
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: Platform.OS === "ios" ? 12 : 20,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 24,
  },
  headerSpacer: {
    width: 40,
    height: 40,
  },
  headerTextGroup: {
    flex: 1,
    gap: 4,
  },
  screenTitle: {
    fontSize: 24,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  screenSubtitle: {
    fontSize: 14,
  },
  loadingState: {
    paddingVertical: 60,
    alignItems: "center",
    gap: 12,
  },
  loadingText: {
    fontSize: 14,
  },
  card: {
    borderRadius: 16,
    paddingHorizontal: 18,
    paddingTop: 4,
    paddingBottom: 12,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: "#00C853",
    shadowOpacity: 0.6,
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 8,
    elevation: 6,
    gap: 6,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "#33415533",
    marginVertical: 12,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  metaText: {
    fontSize: 13,
    flex: 1,
  },
  addressSection: {
    marginTop: 8,
    gap: 8,
  },
  addressSectionLabel: {
    fontSize: 16,
    fontWeight: "600",
    marginBottom: 4,
  },
  actionBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingVertical: 18,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  secondaryButton: {
    flex: 1,
    marginRight: 12,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14,
    shadowColor: "#00C853",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    // elevation: 3,
  },
  secondaryButtonText: {
    fontSize: 15,
    fontWeight: "600",
  },
  primaryButton: {
    flex: 1,
    borderRadius: 14,
    backgroundColor: "#2563EB",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14,
    shadowColor: "#00C853",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.6,
    shadowRadius: 8,
    elevation: 6,
  },
  primaryButtonText: {
    fontSize: 15,
    fontWeight: "700",
    color: "#fff",
  },
});

function buildFullNameFromParts(first: string, last: string) {
  return [first, last]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ");
}

function extractFirstName(profile: UserProfile) {
  if (profile.firstName) return profile.firstName;
  if (!profile.name) return "";
  return profile.name.split(" ")[0] || "";
}

function extractLastName(profile: UserProfile) {
  if (profile.lastName) return profile.lastName;
  if (!profile.name) return "";
  const parts = profile.name.split(" ");
  return parts.length > 1 ? parts.slice(1).join(" ") : "";
}
