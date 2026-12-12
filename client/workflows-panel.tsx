import { useRpc, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Image, Pressable, Text, TextInput, View } from "react-native";
import { inspectWindowRpc, listWindowsRpc, recipeSchema, workflowManageRpc } from "../shared/workflows";
import { errorText } from "./errors";
import { fontSize } from "./font-size";

export function WorkflowsPanel({ theme, onPrivacyChange }: PluginWorkspacePanelProps & { onPrivacyChange?(): void }) {
  const manage = useRpc(workflowManageRpc);
  const list = useRpc(listWindowsRpc);
  const inspect = useRpc(inspectWindowRpc);
  const state = useQuery({ queryKey: ["computerise-workflows"], queryFn: () => manage({ kind: "status" }), refetchInterval: 2000 });
  const windows = useQuery({ queryKey: ["computerise-windows"], queryFn: () => list({}), refetchInterval: 5000 });
  const [agentId, setAgentId] = useState("");
  const [selected, setSelected] = useState<{ pid: number; id: number; instance: string; bundleId: string | null } | null>(null);
  const [draft, setDraft] = useState('{"id":"example","title":"Example","parameters":[],"steps":[{"kind":"verify","selector":{"label":"Save"},"condition":{"selector":{"label":"Save"},"state":"exists"},"timeoutMs":5000}]}');
  const [draftError, setDraftError] = useState<string | null>(null);
  const change = useMutation({ mutationFn: manage, onSuccess: () => void state.refetch() });
  const inspection = useMutation({ mutationFn: (preview: boolean) => { if (!selected) throw new Error("Choose a window first"); return inspect({ pid: selected.pid, id: selected.id, preview }); } });
  const text = { color: theme.colors.foreground };
  const muted = { color: theme.colors.foregroundMuted };
  const input = { color: theme.colors.foreground, backgroundColor: theme.colors.surface2, borderRadius: 6, padding: 12, minHeight: 44 };
  const button = (label: string, action: () => void, disabled = false) => <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={action} style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 12, paddingVertical: 10, backgroundColor: theme.colors.surface2, borderRadius: 6, opacity: disabled ? 0.5 : 1 }}><Text style={text}>{label}</Text></Pressable>;
  const saveRecipe = () => {
    try { const recipe = recipeSchema.parse(JSON.parse(draft)); setDraftError(null); change.mutate({ kind: "recipe-save", recipe }); }
    catch (error) { setDraftError(errorText(error)); }
  };
  return <View style={{ gap: 12 }}>
    <Text style={[text, { fontSize: fontSize(theme, "xl", 18), fontWeight: "600" }]}>Window workflows</Text>
    <Text style={muted}>Inspect a window before granting access. Previews are historical and are not retained by this panel after selection changes.</Text>
    {windows.isPending && <Text style={muted}>Loading readable windows</Text>}
    {windows.error && <Text style={{ color: theme.colors.statusDanger }}>{errorText(windows.error)}</Text>}
    {windows.data?.length === 0 && <Text style={muted}>No readable windows on screen.</Text>}
    {windows.data?.map((window) => <Pressable key={`${window.pid}:${window.id}`} accessibilityRole="radio" accessibilityLabel={`${window.name}: ${window.title}`} aria-checked={selected?.id === window.id && selected?.pid === window.pid} onPress={() => { setSelected(window); inspection.reset(); }} style={{ minHeight: 44, padding: 10, borderWidth: 1, borderColor: selected?.id === window.id ? theme.colors.accent : theme.colors.border, borderRadius: 6 }}><Text style={text}>{window.name}: {window.title || "Untitled window"}</Text><Text style={muted}>Process {window.pid} · Window {window.id}</Text></Pressable>)}
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {button("Inspect capabilities", () => inspection.mutate(false), !selected || inspection.isPending)}
      {button("Capture selected window", () => inspection.mutate(true), !selected || inspection.isPending)}
    </View>
    {inspection.error && <Text style={{ color: theme.colors.statusDanger }}>{errorText(inspection.error)}</Text>}
    {inspection.data && <View style={{ gap: 8 }}><Text style={text}>{inspection.data.controls} controls observed · {inspection.data.capabilities.join(", ") || "No supported actions advertised"}</Text><Text style={muted}>Capabilities vary by control. A successful inspection is not proof that every operation works.</Text>{inspection.data.jpegBase64 && <Image accessibilityLabel={`Historical preview of ${inspection.data.name}`} source={{ uri: `data:image/jpeg;base64,${inspection.data.jpegBase64}` }} resizeMode="contain" style={{ width: "100%", aspectRatio: (inspection.data.width ?? 1) / (inspection.data.height ?? 1) }} />}</View>}
    <Text style={[text, { fontWeight: "600" }]}>Agent app/window access</Text>
    <TextInput accessibilityLabel="Agent ID for workflow permissions" placeholder="Agent ID" placeholderTextColor={theme.colors.foregroundMuted} value={agentId} onChangeText={setAgentId} style={input} />
    <Text style={muted}>Outside Bypass, exact-window restrictions disable foreground coordinate tools. Bypass ignores saved app/window restrictions; they resume when Bypass ends. Pause still blocks the agent in every mode.</Text>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {button("Allow only selected window", () => { if (selected?.bundleId) { inspection.reset(); change.mutate({ kind: "scope", agentId: agentId.trim(), scope: { apps: [selected.bundleId], windows: [{ pid: selected.pid, id: selected.id, instance: selected.instance }] } }); onPrivacyChange?.(); } }, !agentId.trim() || !selected?.bundleId || change.isPending)}
      {button("Allow only selected app", () => { if (selected?.bundleId) { inspection.reset(); change.mutate({ kind: "scope", agentId: agentId.trim(), scope: { apps: [selected.bundleId] } }); onPrivacyChange?.(); } }, !agentId.trim() || !selected?.bundleId || change.isPending)}
      {button("Deny all windows", () => { inspection.reset(); change.mutate({ kind: "scope", agentId: agentId.trim(), scope: { apps: [] } }); onPrivacyChange?.(); }, !agentId.trim() || change.isPending)}
      {button("Remove agent restrictions", () => change.mutate({ kind: "scope", agentId: agentId.trim(), scope: null }), !agentId.trim() || change.isPending)}
      {button(state.data?.paused.includes(agentId.trim()) ? "Resume agent" : "Pause agent", () => change.mutate({ kind: "pause", agentId: agentId.trim(), paused: !state.data?.paused.includes(agentId.trim()) }), !agentId.trim() || change.isPending)}
    </View>
    {agentId.trim() && <Text style={muted}>Scope: {state.data?.scopes[agentId.trim()] ? JSON.stringify(state.data.scopes[agentId.trim()]) : "Unrestricted"}</Text>}
    <Text style={[text, { fontWeight: "600" }]}>Control queue</Text>
    <Text style={muted}>Owner: {state.data?.holder ?? "none"} · Waiting: {state.data?.queue.join(", ") || "none"}. Agents can acquire, yield or cancel through control_queue.</Text>
    <Text style={[text, { fontWeight: "600" }]}>Reviewed recipes</Text>
    <Text style={muted}>Save typed steps as JSON. Agents preview parameters with preview_recipe, then run_recipe under their own permissions. Preview never executes input.</Text>
    <TextInput accessibilityLabel="Recipe JSON" multiline value={draft} onChangeText={setDraft} style={[input, { minHeight: 180 }]} />
    {button("Validate and save recipe", saveRecipe, change.isPending)}
    {draftError && <Text style={{ color: theme.colors.statusDanger }}>{draftError}</Text>}
    {state.data?.recipes.map((recipe) => <View key={recipe.id} style={{ gap: 6 }}><Text style={text}>{recipe.title} ({recipe.id}) · {recipe.steps.length} steps</Text>{button(`Load ${recipe.title} for review`, () => setDraft(JSON.stringify(recipe, null, 2)))}{button(`Delete recipe ${recipe.title}`, () => change.mutate({ kind: "recipe-delete", id: recipe.id }), change.isPending)}</View>)}
    {(change.error || state.error) && <Text style={{ color: theme.colors.statusDanger }}>{errorText(change.error ?? state.error)}</Text>}
  </View>;
}
