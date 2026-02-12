import React from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useAppTheme } from "@/lib/hooks/useAppTheme";

type ScreenBackgroundProps = {
  children: React.ReactNode;
  style?: ViewStyle;
};

/**
 * Lightweight light-mode background.
 * - Uses a subtle white gradient (very low visual weight).
 * - Falls back to a solid background for dark mode (we’re focusing on light mode).
 */
export function ScreenBackground({ children, style }: ScreenBackgroundProps) {
  const theme = useAppTheme();

  if (theme.dark) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.background }, style]}>
        {children}
      </View>
    );
  }

  return (
    <View style={[styles.container, style]}>
      <LinearGradient
        pointerEvents="none"
        colors={["#FFFFFF", "#F7FAFF", "#FFFFFF"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#FFFFFF",
  },
});


