import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Image, Text, View } from "react-native";
import { type Activity, panelScreenshotRpc, type ScreenshotInfo } from "../shared/contracts";
import { errorText } from "./errors";
import { Button, row, Section, textStyles } from "./panel-ui";
import { activityRows } from "./panel-state";

const SHOWN = 10;

export function ActivityTab({ theme, active, recent, screenshot, titleOf }: { theme: PluginTheme; active: boolean; recent: Activity[]; screenshot: ScreenshotInfo | null; titleOf(agentId: string): string }) {
  const load = useRpc(panelScreenshotRpc);
  const [all, setAll] = useState(false);
  const id = screenshot?.id ?? null;
  const image = useQuery({ queryKey: ["computerise-panel-shot", id], queryFn: () => load({ id: id as string }), enabled: active && id !== null, staleTime: Infinity });
  const styles = textStyles(theme);
  const rows = activityRows(recent);
  return (
    <View style={{ gap: 24 }}>
      <Section theme={theme} title="Recent actions">
        {rows.length === 0 && <Text style={styles.muted}>Nothing yet. What agents do on this Mac appears here.</Text>}
        {(all ? rows : rows.slice(0, SHOWN)).map((entry, index) => (
          <View key={`${entry.time}-${index}`} style={{ gap: 2 }}>
            <Text style={entry.failed ? styles.warning : styles.text}>{entry.text}</Text>
            <Text style={styles.muted}>{new Date(entry.time).toLocaleTimeString()} · {entry.agentId ? titleOf(entry.agentId) : "Unknown caller"}{entry.target ? ` · ${entry.target}` : ""}</Text>
          </View>
        ))}
        {rows.length > SHOWN && <View style={row}><Button theme={theme} label={all ? "Show fewer" : `Show all ${rows.length}`} expanded={all} onPress={() => setAll(!all)} /></View>}
      </Section>
      <Section theme={theme} title="Last screenshot">
        {screenshot ? (
          <>
            {image.data?.id === screenshot.id ? (
              <Image accessibilityLabel="Last screenshot an agent took" resizeMode="contain" source={{ uri: `data:image/jpeg;base64,${image.data.jpegBase64}` }} style={{ width: "100%", aspectRatio: screenshot.width / screenshot.height, backgroundColor: theme.colors.surface2, borderRadius: 8 }} />
            ) : (
              <Text style={image.error ? styles.warning : styles.muted}>{image.error ? errorText(image.error) : "Loading screenshot"}</Text>
            )}
            <Text style={styles.muted}>{new Date(screenshot.time).toLocaleTimeString()} · {titleOf(screenshot.agentId)} · {screenshot.width} × {screenshot.height}</Text>
          </>
        ) : (
          <Text style={styles.muted}>No agent has taken a screenshot yet.</Text>
        )}
        <Text style={styles.muted}>This is not a live view. Screenshots and window text go to the agent's model provider.</Text>
      </Section>
    </View>
  );
}
