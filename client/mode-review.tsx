import type { PluginButtonContentProps } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { MODE_DESCRIPTIONS, MODE_LABELS } from "../shared/modes";
import type { ModeReview, ModeReviewController } from "./mode-coverage";
import { errorText } from "./errors";
import { fontSize } from "./font-size";

export function ModeCoverageReview({ theme, layout, close, controller }: PluginButtonContentProps & { controller: ModeReviewController }) {
  const [review, setReview] = useState<ModeReview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  const pending = useRef(false);
  useEffect(() => {
    let active = true;
    void controller.preview().then((value) => { if (active) setReview(value); }, (error: unknown) => { if (active) setMessage(errorText(error)); });
    return () => { active = false; };
  }, [controller]);
  const refresh = async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setReview(null);
    setMessage(null);
    setOutcome(null);
    try { setReview(await controller.preview()); }
    catch (error) { setMessage(errorText(error)); }
    finally { pending.current = false; setBusy(false); }
  };
  const apply = async () => {
    if (!review || pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage(null);
    try { setOutcome(await controller.apply(review)); }
    catch (error) { setMessage(errorText(error)); }
    finally { setReview(null); pending.current = false; setBusy(false); }
  };
  const equipped = review?.chats.filter((chat) => chat.current !== null).length ?? 0;
  const button = (label: string, onPress: () => void, disabled = false, primary = false) => <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled, busy: primary && busy }} disabled={disabled} onPress={onPress} style={({ pressed }) => ({ minHeight: 44, minWidth: 0, flexShrink: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: 12, paddingVertical: 10, borderRadius: 999, backgroundColor: primary ? theme.colors.accent : pressed ? theme.colors.surface2 : theme.colors.surface0, opacity: disabled ? 0.55 : 1 })}><Text style={{ color: primary ? theme.colors.accentForeground : theme.colors.foreground, fontSize: fontSize(theme, "base", 14), lineHeight: fontSize(theme, "base", 20), fontWeight: "500", textAlign: "center", flexShrink: 1 }}>{label}</Text></Pressable>;
  return <View style={{ height: 440, flexShrink: 1, minHeight: 0, width: layout.compact ? "100%" : 420, maxWidth: "100%", maxHeight: "100%", alignSelf: "center", overflow: "hidden", backgroundColor: theme.colors.surface0 }}>
    <Text accessibilityRole="header" style={{ color: theme.colors.foreground, fontWeight: "500", fontSize: fontSize(theme, "base", 14), lineHeight: fontSize(theme, "base", 20), flexShrink: 0, padding: layout.compact ? 14 : 16, borderBottomWidth: 1, borderColor: theme.colors.border }}>Review workspace permissions</Text>
    <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ padding: layout.compact ? 14 : 16, gap: 12 }}>
      {!review && !message && !outcome && <Text style={{ color: theme.colors.foregroundMuted }}>Loading complete chat coverage</Text>}
      {review && <>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize(theme, "base", 13), lineHeight: fontSize(theme, "base", 18) }}>{equipped} equipped chats; {review.chats.length - equipped} excluded (no computer tools).</Text>
        <Text style={{ color: theme.colors.foreground, fontSize: fontSize(theme, "base", 14), lineHeight: fontSize(theme, "base", 20) }}><Text style={{ color: review.mode === "bypass" ? theme.colors.statusWarning : theme.colors.foreground, fontWeight: "500" }}>{MODE_LABELS[review.mode]}: </Text>{MODE_DESCRIPTIONS[review.mode]}</Text>
        {review.chats.map((chat) => <View key={chat.id} style={{ minWidth: 0, gap: 4, paddingTop: 12, borderTopWidth: 1, borderColor: theme.colors.border }}>
          <Text style={{ color: theme.colors.foreground, fontSize: fontSize(theme, "base", 14), lineHeight: fontSize(theme, "base", 20) }}>{chat.title}</Text>
          <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: fontSize(theme, "sm", 12), lineHeight: fontSize(theme, "sm", 18), flexShrink: 1 }}>{chat.id}</Text>
          <Text style={{ color: chat.current === null ? theme.colors.foregroundMuted : theme.colors.foreground, fontSize: fontSize(theme, "base", 13), lineHeight: fontSize(theme, "base", 18) }}>{chat.current === null ? "Excluded: no computer tools; unchanged" : `${MODE_LABELS[chat.current]} → ${MODE_LABELS[review.mode]}`}</Text>
        </View>)}
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize(theme, "sm", 12), lineHeight: fontSize(theme, "sm", 18) }}>Only these equipped chats will be changed. The server rechecks workspace membership and modes before admitting the change. A failed save or an intervening safer change may leave a partial or unconfirmed result. Refresh before trying again.</Text>
      </>}
      {message && <Text accessibilityRole="alert" style={{ color: theme.colors.statusDanger }}>{message}</Text>}
      {outcome && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.foreground }}>{outcome}</Text>}
    </ScrollView>
    <View style={{ flexShrink: 0, padding: layout.compact ? 14 : 16, gap: 8, borderTopWidth: 1, borderColor: theme.colors.border }}>
      {review && button(`Apply ${MODE_LABELS[review.mode]} to ${equipped} chats`, () => void apply(), busy || equipped === 0, true)}
      <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: 8 }}>
        {button("Close", close)}
        {button("Refresh review", () => void refresh(), busy)}
      </View>
    </View>
  </View>;
}
