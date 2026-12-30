import { type PluginWorkspacePanelProps, usePaseo, useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Image, Pressable, ScrollView, Text, View } from "react-native";
import { answerApprovalRpc, type ApprovalScope, panelHealthRpc, panelScreenshotRpc, panelStatusRpc, type PermissionAction, permissionActionRpc, type ScreenRecording, setModeRpc, setStopRpc, type Mode } from "../shared/contracts";
import { modeSchema } from "../shared/contracts";
import { MODE_DESCRIPTIONS, MODE_LABELS } from "../shared/modes";
import { errorText } from "./errors";
import { fontSize } from "./font-size";
import { readiness } from "./panel-state";
import { listComputerAgents } from "./agents";
import { LiveCard } from "./live-card";
import { WorkflowsPanel } from "./workflows-panel";
import { useState } from "react";

function modeLabel(mode: Mode): string {
  return MODE_LABELS[mode];
}

function screenRecordingLabel(state: ScreenRecording): string {
  return state === "granted" ? "granted" : state === "missing" ? "missing: grant it to Paseo, then reopen Paseo" : "not checked yet";
}

export function ComputerPanel(props: PluginWorkspacePanelProps) {
  const { theme, layout, workspaceId } = props;
  const paseo = usePaseo();
  const status = useRpc(panelStatusRpc);
  const image = useRpc(panelScreenshotRpc);
  const healthRpc = useRpc(panelHealthRpc);
  const setMode = useRpc(setModeRpc);
  const setStop = useRpc(setStopRpc);
  const answer = useRpc(answerApprovalRpc);
  const permission = useRpc(permissionActionRpc);
  const queryClient = useQueryClient();
  const [privacyEpoch, setPrivacyEpoch] = useState(0);
  const query = useQuery({ queryKey: ["computerise-panel"], queryFn: () => status({}), refetchInterval: 2_000 });
  // Its own query, so a long engine call never holds back the controls above.
  const healthQuery = useQuery({ queryKey: ["computerise-panel-health"], queryFn: () => healthRpc({}), refetchInterval: 5_000 });
  const health = healthQuery.data;
  const shotId = query.data?.screenshot?.id ?? null;
  const shotQuery = useQuery({ queryKey: ["computerise-panel-shot", shotId], queryFn: () => image({ id: shotId as string }), enabled: shotId !== null, staleTime: Infinity });
  const agentQuery = useQuery({ queryKey: ["computerise-panel-agents", workspaceId], queryFn: () => listComputerAgents((options) => paseo.agents.list(options)), refetchInterval: 5_000 });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["computerise-panel"] });
  const clearPreviews = () => { setPrivacyEpoch((epoch) => epoch + 1); queryClient.removeQueries({ queryKey: ["computerise-panel-shot"] }); };
  const stop = useMutation({ mutationFn: (stopped: boolean) => { clearPreviews(); return setStop({ stopped }); }, onSuccess: refresh });
  const decide = useMutation({ mutationFn: (input: { requestId: string; agentId: string; allow: boolean; scope: ApprovalScope }) => answer(input), onSuccess: refresh });
  const change = useMutation({ mutationFn: ({ agentId, mode }: { agentId: string; mode: Mode }) => { clearPreviews(); return setMode({ agentId, mode }); }, onSuccess: refresh });
  const fix = useMutation({ mutationFn: (action: PermissionAction) => permission({ action }), onSuccess: (fresh) => queryClient.setQueryData(["computerise-panel-health"], fresh) });
  const styles = {
    screen: { flex: 1, backgroundColor: theme.colors.surface0 } as const,
    content: { padding: layout.compact ? 14 : 22, gap: 14 } as const,
    title: { color: theme.colors.foreground, fontSize: fontSize(theme, "2xl", layout.compact ? 20 : 24), fontWeight: "700" as const },
    heading: { color: theme.colors.foreground, fontSize: fontSize(theme, "lg", 16), fontWeight: "600" as const },
    text: { color: theme.colors.foreground } as const,
    muted: { color: theme.colors.foregroundMuted } as const,
    card: { borderWidth: 1, borderColor: theme.colors.border, borderRadius: 10, padding: 12, gap: 8, backgroundColor: theme.colors.surface1 } as const,
    row: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 8 },
  };
  const button = (label: string, onPress: () => void, primary = false, disabled = false, key?: string) => (
    <Pressable key={key} accessibilityRole={key ? "radio" : "button"} accessibilityLabel={label} aria-checked={key ? primary : undefined} aria-disabled={disabled} accessibilityState={{ disabled, ...(key ? { checked: primary } : {}) }} disabled={disabled} onPress={onPress} style={{ minHeight: 44, justifyContent: "center", borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, opacity: disabled ? 0.55 : 1, backgroundColor: primary ? theme.colors.accent : theme.colors.surface2 }}>
      <Text style={{ color: primary ? theme.colors.accentForeground : theme.colors.foreground }}>{label}</Text>
    </Pressable>
  );
  if (query.isPending) return <View style={[styles.screen, styles.content]}><Text style={styles.muted}>Loading computer status</Text></View>;
  if (query.error) return <View style={[styles.screen, styles.content]}><Text style={styles.heading}>Computer status unavailable</Text><Text style={{ color: theme.colors.statusDanger }}>{errorText(query.error)}</Text>{button("Try again", () => void query.refetch(), false, query.isFetching)}</View>;
  const data = query.data;
  const titleOf = (agentId: string) => agentQuery.data?.find(({ agent }) => agent.id === agentId)?.agent.title ?? agentId;
  const state = readiness(data.stopped, health);
  const workspaceAgents = agentQuery.data?.filter(({ agent }) => agent.workspaceId === workspaceId) ?? [];
  const stateColor = state.tone === "danger" ? theme.colors.statusDanger : state.tone === "warning" ? theme.colors.statusWarning : theme.colors.foreground;
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Computer</Text>
      <Text style={styles.muted}>Permissions for this workspace. Stop applies to every agent on this host.</Text>
      <View style={styles.card}>
        <Text accessibilityLiveRegion="polite" style={[styles.heading, { color: stateColor }]}>{state.title}</Text>
        <Text style={styles.muted}>{state.detail}</Text>
        <Text style={styles.text}>{data.holder ? `Using this Mac: ${titleOf(data.holder)}` : "No agent is using the screen"}</Text>
        {!health ? (
          <Text style={styles.muted}>{healthQuery.error ? `Permissions: ${errorText(healthQuery.error)}` : "Checking permissions"}</Text>
        ) : (
          <>
            {health.engineError ? (
              <Text style={{ color: theme.colors.statusDanger }}>Engine: {health.engineError}</Text>
            ) : (
              <Text style={health.accessibility === "missing" ? { color: theme.colors.statusWarning } : styles.muted}>Accessibility: {health.accessibility === "missing" ? "missing: grant it to Paseo" : "granted"}</Text>
            )}
            <Text style={health.screenRecording === "missing" ? { color: theme.colors.statusWarning } : styles.muted}>Screen Recording: {screenRecordingLabel(health.screenRecording)}</Text>
            {(health.accessibility === "missing" || health.screenRecording !== "granted") && (
              <View style={styles.row}>
                {health.accessibility === "missing" && button("Ask macOS for Accessibility", () => fix.mutate("ask-macos-for-accessibility"), false, fix.isPending)}
                {health.accessibility === "missing" && button("Open Accessibility settings", () => fix.mutate("open-accessibility-settings"), false, fix.isPending)}
                {health.screenRecording !== "granted" && button("Check Screen Recording", () => fix.mutate("check-screen-recording"), false, fix.isPending)}
                {health.screenRecording !== "granted" && button("Open Screen Recording settings", () => fix.mutate("open-screen-recording-settings"), false, fix.isPending)}
              </View>
            )}
            {fix.error && <Text style={{ color: theme.colors.statusDanger }}>{errorText(fix.error)}</Text>}
          </>
        )}
        <View style={styles.row}>
          {data.stopped ? button("Resume computer use", () => stop.mutate(false), true, stop.isPending) : button("Stop all computer use", () => stop.mutate(true), true, stop.isPending)}
          {button("Refresh", () => void query.refetch(), false, query.isFetching)}
        </View>
      </View>

      <LiveCard {...props} stopped={data.stopped} />
      <WorkflowsPanel key={`${privacyEpoch}:${data.stopped}`} {...props} onPrivacyChange={clearPreviews} />
      <View style={styles.card}>
        <Text style={styles.heading}>Agent permissions</Text>
        <Text style={styles.muted}>Ask is the default. Automatic still asks before global shortcuts. Bypass grants unrestricted app access without approvals.</Text>
        <Text style={{ color: theme.colors.statusWarning }}>Bypass ignores app blocks, hidden-app rules and app/window restrictions. It can operate terminals, system and credential apps, and Paseo permission controls. Visible content goes to the model provider. Stop, pause and Escape twice still work, and foreground input is still refused while you use the mouse or keyboard. Use only for trusted agents.</Text>
        {agentQuery.isPending && <Text style={styles.muted}>Loading agents</Text>}
        {agentQuery.error && <Text style={{ color: theme.colors.statusDanger }}>Could not load agents: {errorText(agentQuery.error)}</Text>}
        {!agentQuery.isPending && !agentQuery.error && workspaceAgents.length === 0 && <Text style={styles.muted}>No agents in this workspace. Create a chat to configure its computer access.</Text>}
        {workspaceAgents.map(({ agent }) => {
          if (!Object.hasOwn(data.modes, agent.id)) return <Text key={agent.id} style={styles.muted}>{agent.title ?? agent.id}: no computer tools; agents get them when they are created while Computerise is on</Text>;
          const mode = data.modes[agent.id];
          return <View key={agent.id} style={{ gap: 8, paddingVertical: 8 }}>
            <Text style={[styles.text, { fontWeight: "600" }]}>{agent.title ?? agent.id}{data.holder === agent.id ? " (controlling)" : ""}</Text>
            <Text style={mode === "bypass" ? { color: theme.colors.statusWarning } : styles.muted}>{modeLabel(mode)}: {MODE_DESCRIPTIONS[mode]}</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel={`Computer permissions for ${agent.title ?? agent.id}`} style={styles.row}>
              {modeSchema.options.map((choice) => button(modeLabel(choice), () => change.mutate({ agentId: agent.id, mode: choice }), mode === choice, change.isPending, choice))}
            </View>
          </View>;
        })}
      </View>

      <View style={styles.card}>
        <Text style={styles.heading}>Pending approvals ({data.pending.length})</Text>
        {data.pending.length === 0 && <Text style={styles.muted}>No computer actions are waiting.</Text>}
        {data.pending.map((pending) => (
          <View key={pending.requestId} style={{ gap: 6 }}>
            <Text style={styles.text}>{pending.action}</Text>
            <Text style={styles.muted}>{pending.app} · {titleOf(pending.agentId)}</Text>
            <View style={styles.row}>
              {button("Allow", () => decide.mutate({ requestId: pending.requestId, agentId: pending.agentId, allow: true, scope: "once" }), true, decide.isPending)}
              {pending.appScope !== null && button(`Allow ${pending.appScope} this turn`, () => decide.mutate({ requestId: pending.requestId, agentId: pending.agentId, allow: true, scope: "app-for-turn" }), false, decide.isPending)}
              {button("Deny", () => decide.mutate({ requestId: pending.requestId, agentId: pending.agentId, allow: false, scope: "once" }), false, decide.isPending)}
            </View>
          </View>
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.heading}>Last captured screenshot</Text>
        <Text style={styles.muted}>Not a live view. Screen images and accessibility text returned to agents go to their model provider.</Text>
        {data.screenshot ? (
          <>
            {shotQuery.data?.id === data.screenshot.id ? (
              <Image accessibilityLabel="Last computer screenshot" resizeMode="contain" source={{ uri: `data:image/jpeg;base64,${shotQuery.data.jpegBase64}` }} style={{ width: "100%", aspectRatio: data.screenshot.width / data.screenshot.height, backgroundColor: theme.colors.surface2, borderRadius: 8 }} />
            ) : (
              <Text style={shotQuery.error ? { color: theme.colors.statusWarning } : styles.muted}>{shotQuery.error ? errorText(shotQuery.error) : "Loading screenshot"}</Text>
            )}
            <Text style={styles.muted}>{data.screenshot.width} × {data.screenshot.height} · {titleOf(data.screenshot.agentId)} · {new Date(data.screenshot.time).toLocaleTimeString()}</Text>
          </>
        ) : <Text style={styles.muted}>No agent has taken a screenshot yet.</Text>}
      </View>

      <View style={styles.card}>
        <Text style={styles.heading}>Recent actions</Text>
        {data.recent.length === 0 && <Text style={styles.muted}>No computer tool calls yet.</Text>}
        {data.recent.map((entry, index) => <View key={`${entry.time}-${index}`} style={{ gap: 2, paddingVertical: 4 }}><Text style={entry.outcome === "ok" ? styles.text : { color: theme.colors.statusWarning }}>{entry.tool}{entry.chars !== undefined ? ` (${entry.chars} characters)` : ""}: {entry.outcome}</Text><Text style={styles.muted}>{new Date(entry.time).toLocaleTimeString()} · {entry.agentId ? titleOf(entry.agentId) : "Unbound caller"}{entry.target ? ` · ${entry.target}` : ""}</Text></View>)}
      </View>
      {(stop.error || decide.error || change.error) && <Text style={{ color: theme.colors.statusDanger }}>{errorText(stop.error ?? decide.error ?? change.error)}</Text>}
    </ScrollView>
  );
}
