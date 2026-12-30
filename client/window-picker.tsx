import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Image, Pressable, Text, View } from "react-native";
import { inspectWindowRpc, listWindowsRpc } from "../shared/workflows";
import type { RpcOutput } from "@getpaseo/plugin";
import { errorText } from "./errors";
import { Button, row, textStyles } from "./panel-ui";
import { capabilityText, windowLabels } from "./panel-state";

export type WindowChoice = RpcOutput<typeof listWindowsRpc>[number];
export const windowKey = ({ pid, id, instance }: { pid: number; id: number; instance: string }) => `${pid}:${id}:${instance}`;

export function useWindows(enabled: boolean) {
  const list = useRpc(listWindowsRpc);
  return useQuery({ queryKey: ["computerise-windows"], queryFn: () => list({}), refetchInterval: 5_000, enabled });
}

type PickerProps = { theme: PluginTheme; label: string; windows: readonly WindowChoice[] | undefined; error: unknown; value: string | null; onChange(key: string | null): void; empty: string };

// Shows the list until a window is chosen, then only that window.
export function WindowPicker({ theme, label, windows, error, value, onChange, empty }: PickerProps) {
  const styles = textStyles(theme);
  if (!windows) return <Text style={error ? styles.danger : styles.muted}>{error ? errorText(error) : "Loading windows"}</Text>;
  const labels = windowLabels(windows);
  const chosen = windows.findIndex((window) => windowKey(window) === value);
  if (chosen !== -1) {
    return (
      <View style={row}>
        <Text style={[styles.strong, { flexShrink: 1 }]}>{labels[chosen]}</Text>
        <Button theme={theme} tone="quiet" label="Change" accessibilityLabel={`Change ${label.toLowerCase()}`} onPress={() => onChange(null)} />
      </View>
    );
  }
  return (
    <View accessibilityLabel={label} style={{ gap: 6 }}>
      <Text style={styles.text}>{label}</Text>
      {error ? <Text style={styles.danger}>This list is not updating: {errorText(error)}</Text> : null}
      {value !== null && <Text style={styles.warning}>The window you chose is no longer on screen. Choose another.</Text>}
      {windows.length === 0 && <Text style={styles.muted}>{empty}</Text>}
      {windows.map((window, index) => (
        <Pressable key={windowKey(window)} accessibilityRole="button" accessibilityLabel={`Choose ${labels[index]}`} onPress={() => onChange(windowKey(window))} style={({ pressed }) => ({ minHeight: 44, justifyContent: "center", paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: theme.colors.border, opacity: pressed ? 0.75 : 1 })}>
          <Text numberOfLines={2} style={styles.text}>{labels[index]}</Text>
        </Pressable>
      ))}
    </View>
  );
}

// Give it a key that changes with the window and whenever access changes, so an old preview is dropped.
export function WindowInspector({ theme, window }: { theme: PluginTheme; window: WindowChoice }) {
  const inspect = useRpc(inspectWindowRpc);
  const styles = textStyles(theme);
  const inspection = useMutation({ mutationFn: (preview: boolean) => inspect({ pid: window.pid, id: window.id, preview }) });
  const found = inspection.data;
  return (
    <View style={{ gap: 8 }}>
      <View style={row}>
        <Button theme={theme} label="Check controls" onPress={() => inspection.mutate(false)} disabled={inspection.isPending} />
        <Button theme={theme} label="Take a preview" onPress={() => inspection.mutate(true)} disabled={inspection.isPending} />
      </View>
      {inspection.isPending && <Text style={styles.muted}>Reading the window</Text>}
      {inspection.error && <Text accessibilityLiveRegion="assertive" style={styles.danger}>{errorText(inspection.error)}</Text>}
      {found && (
        <>
          <Text style={styles.text}>{found.controls} controls. {found.capabilities.length ? `Some support: ${capabilityText(found.capabilities)}.` : "None list an action agents can use."}</Text>
          <Text style={styles.muted}>Not every control supports every action.{found.jpegBase64 ? " The preview is a still image and is not saved." : ""}</Text>
          {found.jpegBase64 && <Image accessibilityLabel={`Preview of ${found.name}`} source={{ uri: `data:image/jpeg;base64,${found.jpegBase64}` }} resizeMode="contain" style={{ width: "100%", aspectRatio: (found.width ?? 1) / (found.height ?? 1), borderRadius: 8 }} />}
        </>
      )}
    </View>
  );
}
