import type { PluginButtonContentProps } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { MODE_DESCRIPTIONS, MODE_LABELS } from "../shared/modes";
import type { ModeReview, ModeReviewController } from "./mode-coverage";
import { errorText } from "./errors";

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
  const button = (label: string, onPress: () => void, disabled = false) => <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 12, borderRadius: 8, backgroundColor: theme.colors.surface2, opacity: disabled ? 0.55 : 1 }}><Text style={{ color: theme.colors.foreground }}>{label}</Text></Pressable>;
  return <View style={{ flex: 1, minHeight: 0, width: "100%", backgroundColor: theme.colors.surface0 }}>
    <Text accessibilityRole="header" style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 16, padding: layout.compact ? 14 : 16 }}>Review workspace permissions</Text>
    <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ padding: layout.compact ? 14 : 16, gap: 12 }}>
      {!review && !message && !outcome && <Text style={{ color: theme.colors.foregroundMuted }}>Loading complete chat coverage</Text>}
      {review && <>
        <Text style={{ color: theme.colors.foreground }}>{equipped} equipped chats; {review.chats.length - equipped} excluded (no computer tools).</Text>
        <Text style={{ color: theme.colors.foreground }}>{MODE_LABELS[review.mode]}: {MODE_DESCRIPTIONS[review.mode]}</Text>
        {review.chats.map((chat) => <View key={chat.id} style={{ gap: 4 }}>
          <Text style={{ color: theme.colors.foreground, fontWeight: "600" }}>{chat.title}</Text>
          <Text selectable style={{ color: theme.colors.foregroundMuted }}>{chat.id}</Text>
          <Text style={{ color: theme.colors.foreground }}>{chat.current === null ? "Excluded: no computer tools; unchanged" : `${MODE_LABELS[chat.current]} → ${MODE_LABELS[review.mode]}`}</Text>
        </View>)}
        <Text style={{ color: theme.colors.foregroundMuted }}>Only these equipped chats will be changed. The server rechecks workspace membership and modes before admitting the change. A failed save or an intervening safer change may leave a partial or unconfirmed result. Refresh before trying again.</Text>
      </>}
      {message && <Text accessibilityRole="alert" style={{ color: theme.colors.statusDanger }}>{message}</Text>}
      {outcome && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.foreground }}>{outcome}</Text>}
    </ScrollView>
    <View style={{ padding: layout.compact ? 14 : 16, gap: 8 }}>
      {review && button(`Apply ${MODE_LABELS[review.mode]} to ${equipped} chats`, () => void apply(), busy || equipped === 0)}
      {button("Refresh review", () => void refresh(), busy)}
      {button("Close", close)}
    </View>
  </View>;
}
