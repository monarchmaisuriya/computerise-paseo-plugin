import type { PluginTheme } from "@getpaseo/plugin";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { fontSize } from "./font-size";

export function textStyles(theme: PluginTheme) {
  const size = fontSize(theme, "base", 14);
  return {
    heading: { color: theme.colors.foreground, fontSize: fontSize(theme, "lg", 16), fontWeight: "600" as const },
    strong: { color: theme.colors.foreground, fontSize: size, fontWeight: "600" as const },
    text: { color: theme.colors.foreground, fontSize: size },
    muted: { color: theme.colors.foregroundMuted, fontSize: size },
    warning: { color: theme.colors.statusWarning, fontSize: size },
    danger: { color: theme.colors.statusDanger, fontSize: size },
  };
}

export const row = { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 } as const;

export function inputStyle(theme: PluginTheme) {
  return { color: theme.colors.foreground, fontSize: fontSize(theme, "base", 14), backgroundColor: theme.colors.surface2, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, padding: 12, minHeight: 44 };
}

type ButtonProps = {
  theme: PluginTheme;
  label: string;
  onPress(): void;
  tone?: "default" | "primary" | "danger" | "quiet";
  disabled?: boolean;
  // For a choice among several; leave out for an action.
  checked?: boolean;
  // For a button that opens and closes something below it.
  expanded?: boolean;
  accessibilityLabel?: string;
};

export function Button({ theme, label, onPress, tone = "default", disabled = false, checked, expanded, accessibilityLabel }: ButtonProps) {
  const { colors } = theme;
  const filled = tone === "primary" || checked === true;
  return (
    <Pressable
      accessibilityRole={checked === undefined ? "button" : "radio"}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled, ...(checked === undefined ? {} : { checked }), ...(expanded === undefined ? {} : { expanded }) }}
      aria-checked={checked}
      aria-expanded={expanded}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({ minHeight: 44, justifyContent: "center", paddingHorizontal: tone === "quiet" ? 8 : 14, borderRadius: 8, borderWidth: 1, borderColor: filled ? colors.accent : tone === "danger" ? colors.statusDanger : tone === "quiet" ? "transparent" : colors.border, backgroundColor: filled ? colors.accent : tone === "default" ? colors.surface2 : "transparent", opacity: disabled ? 0.5 : pressed ? 0.75 : 1 })}
    >
      <Text style={{ color: filled ? colors.accentForeground : tone === "danger" ? colors.statusDanger : colors.foreground, fontSize: fontSize(theme, "base", 14) }}>{label}</Text>
    </Pressable>
  );
}

export function Section({ theme, title, children }: { theme: PluginTheme; title: string; children: ReactNode }) {
  return (
    <View style={{ gap: 10 }}>
      <Text accessibilityRole="header" style={textStyles(theme).heading}>{title}</Text>
      {children}
    </View>
  );
}
