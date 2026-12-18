import type { PluginButtonContentProps } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { MODE_DESCRIPTIONS, MODE_LABELS } from "../shared/modes";
import type { ModeReview, ModeReviewController } from "./mode-coverage";
import { errorText } from "./errors";
import { fontSize } from "./font-size";

const chats = (count: number) => `${count} ${count === 1 ? "chat" : "chats"}`;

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
  const pad = layout.compact ? 14 : 16;
  const body = { fontSize: fontSize(theme, "base", 14), lineHeight: fontSize(theme, "base", 20) };
  const small = { color: theme.colors.foregroundMuted, fontSize: fontSize(theme, "sm", 12), lineHeight: fontSize(theme, "sm", 16) };
  const warning = review?.mode === "bypass";
  // The spoken label names the mode and the count; the visible text drops the mode, which the
  // heading already shows.
  const button = (label: string, onPress: () => void, disabled = false, primary = false, text = label) => <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled, busy: primary && busy }} disabled={disabled} onPress={onPress} style={({ pressed }) => ({ minHeight: layout.compact ? 44 : 36, minWidth: 0, flexShrink: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: primary ? 16 : 10, borderRadius: 8, backgroundColor: primary ? theme.colors.accent : pressed ? theme.colors.surface2 : "transparent", opacity: disabled ? 0.5 : 1 })}><Text numberOfLines={1} style={{ ...body, color: primary ? theme.colors.accentForeground : theme.colors.foregroundMuted, fontWeight: primary ? "600" : "500" }}>{text}</Text></Pressable>;
  return <View style={{ height: 440, flexShrink: 1, minHeight: 0, width: layout.compact ? "100%" : 400, maxWidth: "100%", maxHeight: "100%", alignSelf: "center", overflow: "hidden", backgroundColor: theme.colors.surface0 }}>
    <View style={{ flexShrink: 0, paddingHorizontal: pad, paddingTop: pad, paddingBottom: 8, gap: 2 }}>
      <Text accessibilityRole="header" style={{ ...body, fontSize: fontSize(theme, "base", 15), color: warning ? theme.colors.statusWarning : theme.colors.foreground, fontWeight: "600" }}>{review ? MODE_LABELS[review.mode] : "Computer mode"}</Text>
      {review && <Text style={small}>Changes {chats(equipped)}{review.chats.length > equipped ? ` · ${review.chats.length - equipped} without computer tools left as is` : ""}</Text>}
    </View>
    <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ paddingHorizontal: pad, paddingBottom: pad, gap: 12 }}>
      {!review && !message && !outcome && <Text style={{ ...body, color: theme.colors.foregroundMuted }}>Loading chats…</Text>}
      {review && <>
        <Text style={{ ...body, color: theme.colors.foreground, ...(warning ? { paddingLeft: 10, borderLeftWidth: 2, borderColor: theme.colors.statusWarning } : {}) }}>{MODE_DESCRIPTIONS[review.mode]}</Text>
        <View style={{ borderTopWidth: 1, borderColor: theme.colors.border }}>
          {review.chats.map((chat) => <View key={chat.id} style={{ minWidth: 0, paddingVertical: 8, gap: 2, borderBottomWidth: 1, borderColor: theme.colors.border, opacity: chat.current === null ? 0.6 : 1 }}>
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
              <Text numberOfLines={1} style={{ ...body, flex: 1, minWidth: 0, color: theme.colors.foreground }}>{chat.title}</Text>
              <Text style={{ ...small, flexShrink: 0 }}>{chat.current === null ? "No computer tools" : `${MODE_LABELS[chat.current]} → ${MODE_LABELS[review.mode]}`}</Text>
            </View>
            <Text selectable numberOfLines={1} style={small}>{chat.id}</Text>
          </View>)}
        </View>
        <Text style={small}>Modes are rechecked when you apply. If a chat changes first or a save fails, the result may be partial: refresh before trying again.</Text>
      </>}
      {message && <Text accessibilityRole="alert" style={{ ...body, color: theme.colors.statusDanger }}>{message}</Text>}
      {outcome && <Text accessibilityLiveRegion="polite" style={{ ...body, color: theme.colors.foreground }}>{outcome}</Text>}
    </ScrollView>
    <View style={{ flexShrink: 0, flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8, paddingHorizontal: pad, paddingVertical: 12, borderTopWidth: 1, borderColor: theme.colors.border }}>
      <View style={{ flexDirection: "row", gap: 4 }}>
        {button("Close", close)}
        {button("Refresh", () => void refresh(), busy)}
      </View>
      {review && button(`Apply ${MODE_LABELS[review.mode]} to ${chats(equipped)}`, () => void apply(), busy || equipped === 0, true, `Apply to ${chats(equipped)}`)}
    </View>
  </View>;
}
