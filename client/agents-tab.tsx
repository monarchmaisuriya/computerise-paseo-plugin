import type { PluginTheme, RpcOutput } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { modeSchema, type Mode, setModeRpc } from "../shared/contracts";
import { MODE_DESCRIPTIONS } from "../shared/modes";
import { type Scope, workflowManageRpc } from "../shared/workflows";
import { errorText } from "./errors";
import { Button, row, textStyles } from "./panel-ui";
import { limitText } from "./panel-state";
import { useWindows, type WindowChoice, WindowInspector, windowKey, WindowPicker } from "./window-picker";

const SHORT_LABELS: Record<Mode, string> = { off: "Off", ask: "Ask", auto: "Automatic", bypass: "Bypass" };
const SUMMARIES: Record<Mode, string> = {
  off: "Cannot see or control this Mac.",
  ask: "Can look at the screen. Asks before each action.",
  auto: "Acts without asking, except Command, Control and Option shortcuts.",
  bypass: "Acts in any app without asking.",
};

export type AgentRowProps = {
  theme: PluginTheme;
  agent: { id: string; title: string };
  mode: Mode;
  // What is special about this agent now, such as its limit.
  notes: string[];
  paused: boolean;
  windows: readonly WindowChoice[] | undefined;
  windowsError: unknown;
  // Changes when access does, so an old window preview is dropped.
  previewKey: string;
  busy: boolean;
  error: string | null;
  onMode(mode: Mode): void;
  onPause(paused: boolean): void;
  onLimit(scope: Scope | null): void;
};

export function AgentRow({ theme, agent, mode, notes, paused, windows, windowsError, previewKey, busy, error, onMode, onPause, onLimit }: AgentRowProps) {
  const [confirming, setConfirming] = useState(false);
  const [open, setOpen] = useState(false);
  const [modeSeen, setModeSeen] = useState(mode);
  if (modeSeen !== mode) {
    setModeSeen(mode);
    setConfirming(false);
  }
  const styles = textStyles(theme);
  const choose = (choice: Mode) => {
    if (choice === "bypass") return setConfirming(mode !== "bypass");
    setConfirming(false);
    // Sent even when it looks chosen already: the mode shown can be a few seconds old.
    onMode(choice);
  };
  return (
    <View style={{ gap: 8, padding: 12, paddingTop: 4, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 10, backgroundColor: theme.colors.surface1 }}>
      <View style={[row, { justifyContent: "space-between" }]}>
        <Text style={[styles.strong, { flexShrink: 1 }]}>{agent.title}</Text>
        <Button theme={theme} tone="quiet" label={open ? "Less" : "More"} accessibilityLabel={`${open ? "Less" : "More"} for ${agent.title}`} expanded={open} onPress={() => setOpen(!open)} />
      </View>
      {notes.map((note) => <Text key={note} style={styles.text}>{note}</Text>)}
      <View accessibilityRole="radiogroup" accessibilityLabel={`What ${agent.title} may do`} style={row}>
        {modeSchema.options.map((choice) => <Button key={choice} theme={theme} label={SHORT_LABELS[choice]} checked={mode === choice} disabled={busy} onPress={() => choose(choice)} />)}
      </View>
      <Text style={mode === "bypass" ? styles.warning : styles.muted}>{SUMMARIES[mode]}</Text>
      {confirming && (
        <View accessibilityLiveRegion="polite" style={{ gap: 8, padding: 12, borderWidth: 1, borderColor: theme.colors.statusWarning, borderRadius: 8 }}>
          <Text style={styles.strong}>Turn on Bypass for {agent.title}?</Text>
          <Text style={styles.text}>It can act in any app without asking, including terminals, system and password apps, and Paseo's own permission controls. It ignores blocked apps, hidden apps and limits. What it sees goes to its model provider.</Text>
          <Text style={styles.text}>Stop, pause and Escape twice still work. Use it only for agents you trust.</Text>
          <View style={row}>
            <Button theme={theme} label="Cancel" onPress={() => setConfirming(false)} />
            <Button theme={theme} tone="danger" label="Turn on Bypass" disabled={busy} onPress={() => { setConfirming(false); onMode("bypass"); }} />
          </View>
        </View>
      )}
      {error && <Text accessibilityLiveRegion="assertive" style={styles.danger}>{error}</Text>}
      {open && (
        <View style={{ gap: 12 }}>
          <Text style={styles.muted}>New agents start in Ask. Automatic still asks for Command, Control and Option shortcuts.</Text>
          {mode === "bypass" && <Text style={styles.muted}>{MODE_DESCRIPTIONS.bypass} Foreground input is refused while you use the mouse or keyboard.</Text>}
          <View style={row}>
            <Button theme={theme} label={paused ? "Resume agent" : "Pause agent"} disabled={busy} onPress={() => onPause(!paused)} />
            <Button theme={theme} label="Remove limit" disabled={busy} onPress={() => onLimit(null)} />
          </View>
          <LimitEditor theme={theme} previewKey={previewKey} windows={windows} windowsError={windowsError} busy={busy} onLimit={onLimit} />
        </View>
      )}
    </View>
  );
}

function LimitEditor({ theme, previewKey, windows, windowsError, busy, onLimit }: { theme: PluginTheme; previewKey: string; windowsError: unknown; windows: readonly WindowChoice[] | undefined; busy: boolean; onLimit(scope: Scope): void }) {
  const [value, setValue] = useState<string | null>(null);
  const styles = textStyles(theme);
  const chosen = windows?.find((window) => windowKey(window) === value);
  const apps = chosen?.bundleId ? [chosen.bundleId] : null;
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.strong}>Limit what it can use</Text>
      <Text style={styles.muted}>A limit also turns off tools that use the whole screen. Bypass ignores the limit until Bypass ends.</Text>
      <WindowPicker theme={theme} label="Window or app to allow" windows={windows} error={windowsError} value={value} onChange={setValue} empty="No windows on screen." />
      {chosen && !apps && <Text style={styles.warning}>This app has no bundle ID, so an agent cannot be limited to it.</Text>}
      <View style={row}>
        {chosen && apps && <Button theme={theme} label="Allow only this window" disabled={busy} onPress={() => onLimit({ apps, windows: [{ pid: chosen.pid, id: chosen.id, instance: chosen.instance }] })} />}
        {chosen && apps && <Button theme={theme} label={`Allow only ${chosen.name}`} disabled={busy} onPress={() => onLimit({ apps })} />}
        <Button theme={theme} label="Allow no windows" disabled={busy} onPress={() => onLimit({ apps: [] })} />
      </View>
      {chosen && <WindowInspector key={`${value}:${previewKey}`} theme={theme} window={chosen} />}
    </View>
  );
}

type AgentsTabProps = {
  theme: PluginTheme;
  active: boolean;
  workspaceId: string;
  agents: { id: string; title: string; workspaceId: string | null }[] | undefined;
  agentsError: unknown;
  modes: Record<string, Mode>;
  holder: string | null;
  previewKey: string;
  workflows: RpcOutput<typeof workflowManageRpc> | undefined;
  workflowsError: unknown;
  // Clears previews and screenshots, whose reader may just have lost access.
  onAccessChange(): void;
  onChanged(): void;
};

export function AgentsTab({ theme, active, workspaceId, agents, agentsError, modes, holder, previewKey, workflows, workflowsError, onAccessChange, onChanged }: AgentsTabProps) {
  const setMode = useRpc(setModeRpc);
  const manage = useRpc(workflowManageRpc);
  const windows = useWindows(active);
  const [showOthers, setShowOthers] = useState(false);
  const mode = useMutation({ mutationFn: (input: { agentId: string; mode: Mode }) => { access.reset(); onAccessChange(); return setMode(input); }, onSuccess: onChanged });
  const access = useMutation({
    mutationFn: (input: { kind: "scope"; agentId: string; scope: Scope | null } | { kind: "pause"; agentId: string; paused: boolean }) => { mode.reset(); onAccessChange(); return manage(input); },
    onSuccess: onChanged,
  });
  const styles = textStyles(theme);
  const agentsProblem = agentsError ? `Could not load agents: ${errorText(agentsError)}` : null;
  if (!agents) return <Text style={agentsProblem ? styles.danger : styles.muted}>{agentsProblem ?? "Loading agents"}</Text>;
  const equipped = (id: string) => Object.hasOwn(modes, id);
  const here = agents.filter((agent) => agent.workspaceId === workspaceId);
  const mine = here.filter(({ id }) => equipped(id));
  const without = here.filter(({ id }) => !equipped(id));
  // Agents Paseo no longer lists keep their saved access until they are archived, so they stay reachable by ID.
  const others = Object.keys(modes).filter((id) => !here.some((agent) => agent.id === id)).map((id) => agents.find((agent) => agent.id === id) ?? { id, title: id });
  const line = (agent: { id: string; title: string }) => {
    const scope = workflows?.scopes[agent.id];
    const paused = workflows?.paused.includes(agent.id) ?? false;
    const place = workflows?.queue.indexOf(agent.id) ?? -1;
    const limit = limitText(scope, windows.data);
    const failed = mode.variables?.agentId === agent.id && mode.error ? mode.error : access.variables?.agentId === agent.id ? access.error : null;
    const notes = [
      ...(agent.id === holder ? ["Using this Mac now"] : []),
      ...(place === -1 ? [] : [`Waiting for the screen: number ${place + 1}`]),
      ...(paused ? ["Paused"] : []),
      ...(limit ? [modes[agent.id] === "bypass" ? `${limit} (ignored in Bypass)` : limit] : []),
    ];
    return (
      <AgentRow
        key={agent.id} theme={theme} agent={agent} mode={modes[agent.id]} notes={notes} paused={paused} windows={windows.data} windowsError={windows.error} previewKey={previewKey}
        busy={mode.isPending || access.isPending} error={failed ? errorText(failed) : null}
        onMode={(choice) => mode.mutate({ agentId: agent.id, mode: choice })}
        onPause={(pause) => access.mutate({ kind: "pause", agentId: agent.id, paused: pause })}
        onLimit={(limitTo) => access.mutate({ kind: "scope", agentId: agent.id, scope: limitTo })}
      />
    );
  };
  return (
    <View style={{ gap: 12 }}>
      {agentsProblem && <Text style={styles.danger}>{agentsProblem}</Text>}
      {workflowsError ? <Text style={styles.danger}>Limits and pauses could not be read: {errorText(workflowsError)}</Text> : null}
      {mine.length === 0 && <Text style={styles.muted}>No agent in this workspace can use the computer yet. Start a new chat to add one.</Text>}
      {mine.map(line)}
      {without.length > 0 && <Text style={styles.muted}>Without computer tools: {without.map(({ title }) => title).join(", ")}. Agents get them when they are created while Computerise is on.</Text>}
      {others.length > 0 && <View style={row}><Button theme={theme} label={showOthers ? "Hide agents from other workspaces" : `Show agents from other workspaces (${others.length})`} expanded={showOthers} onPress={() => setShowOthers(!showOthers)} /></View>}
      {showOthers && others.map(line)}
    </View>
  );
}
