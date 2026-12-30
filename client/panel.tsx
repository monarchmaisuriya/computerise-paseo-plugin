import { type PluginWorkspacePanelProps, usePaseo, useRpc } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { answerApprovalRpc, type ApprovalScope, panelHealthRpc, panelStatusRpc, type PermissionAction, permissionActionRpc, type ScreenRecording, setStopRpc } from "../shared/contracts";
import { workflowManageRpc } from "../shared/workflows";
import { ActivityTab } from "./activity-tab";
import { listComputerAgents } from "./agents";
import { AgentsTab } from "./agents-tab";
import { errorText } from "./errors";
import { LiveTab, useLiveStatus } from "./live-tab";
import { Button, row, textStyles } from "./panel-ui";
import { permissionFixes, readiness } from "./panel-state";
import { ToolsTab } from "./tools-tab";

const TABS = ["agents", "live", "activity", "tools"] as const;
type Tab = (typeof TABS)[number];
const TAB_LABELS: Record<Tab, string> = { agents: "Agents", live: "Live control", activity: "Activity", tools: "Tools" };

const FIX_LABELS: Record<PermissionAction, string> = {
  "ask-macos-for-accessibility": "Ask macOS for Accessibility",
  "open-accessibility-settings": "Open Accessibility settings",
  "check-screen-recording": "Check Screen Recording",
  "open-screen-recording-settings": "Open Screen Recording settings",
};
const SCREEN_RECORDING: Record<ScreenRecording, string> = { granted: "allowed", missing: "missing. Allow Paseo, then reopen it.", unknown: "not checked yet" };

export function ComputerPanel(props: PluginWorkspacePanelProps) {
  const { theme, layout, workspaceId } = props;
  const paseo = usePaseo();
  const status = useRpc(panelStatusRpc);
  const healthRpc = useRpc(panelHealthRpc);
  const setStop = useRpc(setStopRpc);
  const answer = useRpc(answerApprovalRpc);
  const permission = useRpc(permissionActionRpc);
  const manage = useRpc(workflowManageRpc);
  const queryClient = useQueryClient();
  const [accessChanges, setAccessChanges] = useState(0);
  const [tab, setTab] = useState<Tab | null>(null);
  // A tab stays mounted once opened, so text typed in it is kept.
  const [opened, setOpened] = useState<readonly Tab[]>([]);
  const query = useQuery({ queryKey: ["computerise-panel"], queryFn: () => status({}), refetchInterval: 2_000 });
  // Their own queries, so a long engine call never holds back Stop and approvals.
  const healthQuery = useQuery({ queryKey: ["computerise-panel-health"], queryFn: () => healthRpc({}), refetchInterval: 5_000 });
  const live = useLiveStatus();
  const workflows = useQuery({ queryKey: ["computerise-workflows"], queryFn: () => manage({ kind: "status" }), refetchInterval: 2_000 });
  const agentQuery = useQuery({ queryKey: ["computerise-panel-agents", workspaceId], queryFn: () => listComputerAgents((options) => paseo.agents.list(options)), refetchInterval: 5_000 });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["computerise-panel"] });
    void queryClient.invalidateQueries({ queryKey: ["computerise-workflows"] });
  };
  const clearPreviews = () => { setAccessChanges((count) => count + 1); queryClient.removeQueries({ queryKey: ["computerise-panel-shot"] }); };
  const stop = useMutation({ mutationFn: (stopped: boolean) => { clearPreviews(); return setStop({ stopped }); }, onSuccess: refresh });
  const decide = useMutation({ mutationFn: (input: { requestId: string; agentId: string; allow: boolean; scope: ApprovalScope }) => answer(input), onSettled: refresh });
  const fix = useMutation({ mutationFn: (action: PermissionAction) => permission({ action }), onSuccess: (fresh) => queryClient.setQueryData(["computerise-panel-health"], fresh) });

  const show = (next: Tab) => { setTab(next); setOpened((before) => (before.includes(next) ? before : [...before, next])); };
  const liveKnown = !live.isPending;
  const hasSession = Boolean(live.data?.session ?? live.data?.pending);
  // Decided once, so a session that starts or ends later never moves the user to another tab.
  useEffect(() => { if (tab === null && liveKnown) show(hasSession ? "live" : "agents"); }, [tab, liveKnown, hasSession]);

  const styles = textStyles(theme);
  const padding = layout.compact ? 14 : 20;
  const screen = { flex: 1, backgroundColor: theme.colors.surface0 } as const;
  const data = query.data;
  if (!data) {
    return (
      <View style={[screen, { padding, gap: 12, alignItems: "flex-start" }]}>
        {query.error ? (
          <>
            <Text style={styles.heading}>Computer status unavailable</Text>
            <Text style={styles.danger}>{errorText(query.error)}</Text>
            <Button theme={theme} label="Try again" onPress={() => void query.refetch()} disabled={query.isFetching} />
          </>
        ) : <Text style={styles.muted}>Loading computer status</Text>}
      </View>
    );
  }
  const health = healthQuery.data;
  const agents = agentQuery.data?.map(({ agent }) => ({ id: agent.id, title: agent.title ?? agent.id, workspaceId: agent.workspaceId ?? null }));
  const titleOf = (agentId: string) => agents?.find(({ id }) => id === agentId)?.title ?? agentId;
  const state = readiness(data.stopped, health);
  const waiting = workflows.data?.queue.length ?? 0;
  const fixes = (actions: PermissionAction[]) => actions.map((action) => <Button key={action} theme={theme} label={FIX_LABELS[action]} disabled={fix.isPending} onPress={() => fix.mutate(action)} />);
  const problems = [
    stop.error && `${!stop.variables ? "Could not resume" : data.stopped ? "Stopped, but this could not be saved and may not last after a restart" : "Could not stop"}: ${errorText(stop.error)}`,
    query.error && `This panel is not updating: ${errorText(query.error)}`,
    healthQuery.error && `Permissions could not be checked: ${errorText(healthQuery.error)}`,
  ].filter((problem) => typeof problem === "string");

  // Includes what the header, a command or another client may have changed.
  const previewKey = JSON.stringify([accessChanges, data.stopped, data.modes, workflows.data?.scopes, workflows.data?.paused]);
  const permissions = (
    <>
      {health?.engineError && <Text style={styles.danger}>Computer engine: {health.engineError}</Text>}
      <Text style={health?.accessibility === "missing" ? styles.warning : styles.text}>Accessibility: {!health || health.accessibility === null ? "not known" : health.accessibility === "granted" ? "allowed" : "missing. Allow Paseo to control this Mac."}</Text>
      <Text style={health?.screenRecording === "missing" ? styles.warning : styles.text}>Screen Recording: {health ? SCREEN_RECORDING[health.screenRecording] : "not known"}</Text>
      {fix.error && <Text accessibilityLiveRegion="assertive" style={styles.danger}>{errorText(fix.error)}</Text>}
      <View style={row}>
        {fixes(permissionFixes(health))}
        <Button theme={theme} label="Refresh" disabled={query.isFetching || healthQuery.isFetching} onPress={() => { void query.refetch(); void healthQuery.refetch(); }} />
      </View>
    </>
  );
  const content = (name: Tab) => {
    const active = name === tab;
    if (name === "agents") return <AgentsTab theme={theme} active={active} workspaceId={workspaceId} agents={agents} agentsError={agentQuery.error} modes={data.modes} holder={data.holder} previewKey={previewKey} workflows={workflows.data} workflowsError={workflows.error} onAccessChange={clearPreviews} onChanged={refresh} />;
    if (name === "live") return <LiveTab {...props} active={active} stopped={data.stopped} />;
    if (name === "activity") return <ActivityTab theme={theme} active={active} recent={data.recent} screenshot={data.screenshot} titleOf={titleOf} />;
    return <ToolsTab theme={theme} active={active} previewKey={previewKey} workflows={workflows.data} workflowsError={workflows.error} onChanged={refresh} permissions={permissions} />;
  };

  return (
    <View style={screen}>
      <View style={{ paddingHorizontal: padding, paddingTop: padding, gap: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={[styles.heading, state.tone === "danger" ? { color: theme.colors.statusDanger } : state.tone === "warning" ? { color: theme.colors.statusWarning } : null]}>{state.title}</Text>
            {state.detail && <Text style={styles.muted}>{state.detail}</Text>}
            <Text style={styles.muted}>{data.holder ? `In use by ${titleOf(data.holder)}` : "No agent is using this Mac"}{waiting ? `, ${waiting} waiting` : ""}</Text>
          </View>
          {data.stopped
            ? <Button theme={theme} tone="primary" label="Resume" accessibilityLabel="Resume computer use" disabled={stop.isPending} onPress={() => stop.mutate(false)} />
            : <Button theme={theme} tone="danger" label="Stop all" accessibilityLabel="Stop all computer use" disabled={stop.isPending} onPress={() => stop.mutate(true)} />}
        </View>
        {state.tone === "warning" && !data.stopped && <View style={row}>{fixes(permissionFixes(health))}</View>}
        {state.tone === "warning" && !data.stopped && fix.error && <Text accessibilityLiveRegion="assertive" style={styles.danger}>{errorText(fix.error)}</Text>}
        {problems.map((problem) => <Text key={problem} accessibilityLiveRegion="assertive" style={styles.danger}>{problem}</Text>)}
        {data.pending.length > 0 && (
          <View accessibilityLiveRegion="polite" style={{ borderWidth: 1, borderColor: theme.colors.accent, borderRadius: 10, backgroundColor: theme.colors.surface1 }}>
            <ScrollView style={{ maxHeight: 260 }} contentContainerStyle={{ padding: 12, gap: 16 }}>
              {data.pending.map((pending) => (
                <View key={pending.requestId} style={{ gap: 8 }}>
                  <Text style={styles.strong}>{titleOf(pending.agentId)} wants to act in {pending.app}</Text>
                  <Text style={styles.text}>{pending.action}</Text>
                  <View style={row}>
                    <Button theme={theme} tone="primary" label="Allow" accessibilityLabel={`Allow: ${pending.action}`} disabled={decide.isPending} onPress={() => decide.mutate({ requestId: pending.requestId, agentId: pending.agentId, allow: true, scope: "once" })} />
                    {pending.appScope !== null && <Button theme={theme} label={`Allow ${pending.appScope} this turn`} disabled={decide.isPending} onPress={() => decide.mutate({ requestId: pending.requestId, agentId: pending.agentId, allow: true, scope: "app-for-turn" })} />}
                    <Button theme={theme} label="Deny" accessibilityLabel={`Deny: ${pending.action}`} disabled={decide.isPending} onPress={() => decide.mutate({ requestId: pending.requestId, agentId: pending.agentId, allow: false, scope: "once" })} />
                  </View>
                </View>
              ))}
            </ScrollView>
          </View>
        )}
        {decide.error && (
          <View style={row}>
            <Text accessibilityLiveRegion="assertive" style={[styles.danger, { flexShrink: 1 }]}>{errorText(decide.error)}</Text>
            <Button theme={theme} tone="quiet" label="Dismiss" accessibilityLabel="Dismiss approval error" onPress={() => decide.reset()} />
          </View>
        )}
      </View>
      <View accessibilityRole="tablist" style={{ flexDirection: "row", flexWrap: "wrap", paddingHorizontal: padding - 8, marginTop: 8, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
        {TABS.map((name) => {
          const selected = name === tab;
          const label = name === "live" && hasSession ? "Live control (on)" : TAB_LABELS[name];
          return (
            <Pressable key={name} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected }} aria-selected={selected} onPress={() => show(name)} style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 8, borderBottomWidth: 2, borderBottomColor: selected ? theme.colors.accent : "transparent" }}>
              <Text style={selected ? styles.strong : styles.muted}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
      {tab === null && <Text style={[styles.muted, { padding }]}>Loading</Text>}
      {opened.map((name) => (
        <ScrollView key={name} role="tabpanel" accessibilityLabel={TAB_LABELS[name]} style={{ flex: 1, display: name === tab ? "flex" : "none" }} contentContainerStyle={{ padding, paddingBottom: 32 }}>
          {content(name)}
        </ScrollView>
      ))}
    </View>
  );
}
