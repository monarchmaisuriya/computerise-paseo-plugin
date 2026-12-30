import { type PluginWorkspacePanelProps, useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { liveEndRpc, liveSendRpc, liveStartRpc, type LiveStatus, liveStatusRpc } from "../shared/live";
import { listWindowsRpc } from "../shared/workflows";
import { errorText } from "./errors";
import { fontSize } from "./font-size";
import { liveStateText } from "./live-state";

const LIVE_QUERY = ["computerise-live"];

export function LiveCard({ theme, navigation, stopped }: PluginWorkspacePanelProps & { stopped: boolean }) {
  const status = useRpc(liveStatusRpc);
  const startRpc = useRpc(liveStartRpc);
  const sendRpc = useRpc(liveSendRpc);
  const endRpc = useRpc(liveEndRpc);
  const list = useRpc(listWindowsRpc);
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState<string | null>(null);
  const [instruction, setInstruction] = useState("");
  const query = useQuery({ queryKey: LIVE_QUERY, queryFn: () => status({}), refetchInterval: 1_500 });
  const session = query.data?.session ?? null;
  const windows = useQuery({ queryKey: ["computerise-windows"], queryFn: () => list({}), refetchInterval: 5_000, enabled: query.isSuccess && !session });
  const choices = windows.data?.filter((window) => window.controllable) ?? [];
  const keyOf = (window: { pid: number; id: number }) => `${window.pid}:${window.id}`;
  const chosen = choices.find((window) => keyOf(window) === picked);
  const show = (result: LiveStatus) => queryClient.setQueryData(LIVE_QUERY, result);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: LIVE_QUERY });
  const submit = useMutation({
    mutationFn: (text: string) => {
      if (session) return sendRpc({ agentId: session.agentId, instruction: text });
      if (!chosen) throw new Error("Choose a window first");
      return startRpc({ pid: chosen.pid, id: chosen.id, instruction: text });
    },
    // The user may already be typing the next one.
    onSuccess: (result, sent) => { show(result); setInstruction((current) => (current.trim() === sent ? "" : current)); },
    onError: refresh,
  });
  const end = useMutation({ mutationFn: (agentId: string) => endRpc({ agentId }), onSuccess: (result) => { show(result); setPicked(null); submit.reset(); }, onError: refresh });

  const text = { color: theme.colors.foreground };
  const muted = { color: theme.colors.foregroundMuted };
  const danger = { color: theme.colors.statusDanger };
  const button = (label: string, onPress: () => void, primary: boolean, disabled: boolean) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} aria-disabled={disabled} disabled={disabled} onPress={onPress} style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 14, borderRadius: 8, borderWidth: 1, borderColor: primary ? theme.colors.accent : theme.colors.border, backgroundColor: primary ? theme.colors.accent : theme.colors.surface2, opacity: disabled ? 0.5 : 1 }}>
      <Text style={{ color: primary ? theme.colors.accentForeground : theme.colors.foreground }}>{label}</Text>
    </Pressable>
  );
  const correcting = session?.state === "working" || session?.state === "held";
  const pending = query.data?.pending ?? null;
  const starting = pending === "starting" || (submit.isPending && !session);
  const blocked = pending ? (pending === "starting" ? "The session is still starting." : "The last message is still being delivered. You can end the session.") : stopped ? "Computer use is stopped. Resume it above to continue."
    : session && !session.window ? "The window was closed or its app restarted. End this session, then start a new one."
    : !session && !chosen ? "Choose a window first."
    : !instruction.trim() ? "Type an instruction to continue." : null;
  const send = () => { if (!blocked && !submit.isPending) submit.mutate(instruction.trim()); };
  const sendLabel = submit.isPending ? (session ? "Sending" : "Starting") : correcting ? "Send correction" : session ? "Send" : "Start";
  const agentId = session?.agentId;

  return (
    <View style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 10, padding: 12, gap: 10, backgroundColor: theme.colors.surface1 }}>
      <Text accessibilityRole="header" style={[text, { fontSize: fontSize(theme, "lg", 16), fontWeight: "600" }]}>Live control</Text>
      <Text style={muted}>Type instructions for one window and correct them as it works. Uses your Codex plan.</Text>
      <Text style={{ color: theme.colors.statusWarning }}>It acts in that window without asking, including actions you cannot undo. The window's text goes to OpenAI and stays in the chat.</Text>
      {query.isPending && <Text style={muted}>Looking for a live session</Text>}
      {query.error && <View style={{ gap: 8 }}><Text style={danger}>{errorText(query.error)}</Text>{button("Try again", () => void query.refetch(), false, query.isFetching)}</View>}
      {query.isSuccess && (
        <>
          {session ? (
            <View style={{ gap: 4 }}>
              <Text style={[text, { fontWeight: "600" }]}>{session.window ? `${session.window.name}: ${session.window.title || "untitled window"}` : "Window not found"}</Text>
              <Text accessibilityLiveRegion="polite" style={session.state === "held" ? danger : text}>{liveStateText(session)}</Text>
            </View>
          ) : (
            <View accessibilityRole="radiogroup" accessibilityLabel="Window for live control" style={{ gap: 6 }}>
              {windows.isPending && <Text style={muted}>Loading windows</Text>}
              {windows.error && <Text style={danger}>{errorText(windows.error)}</Text>}
              {windows.isSuccess && choices.length === 0 && <Text style={muted}>No window can be controlled. Open an app on this desktop that is not blocked in Computer settings.</Text>}
              {choices.map((window) => {
                const checked = keyOf(window) === picked;
                return (
                  <Pressable key={keyOf(window)} accessibilityRole="radio" accessibilityLabel={`${window.name}: ${window.title || "untitled window"}`} accessibilityState={{ checked }} aria-checked={checked} onPress={() => setPicked(keyOf(window))} style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 12, borderRadius: 8, borderWidth: 1, borderColor: checked ? theme.colors.accent : theme.colors.border }}>
                    <Text numberOfLines={2} style={[text, checked && { fontWeight: "600" }]}>{checked ? "Selected: " : ""}{window.name}: {window.title || "untitled window"}</Text>
                  </Pressable>
                );
              })}
            </View>
          )}
          <View style={{ gap: 6 }}>
            <Text style={text}>{correcting ? "Correction" : "Instruction"}</Text>
            <TextInput accessibilityLabel={correcting ? "Correction for the live agent" : "Instruction for the live agent"} value={instruction} onChangeText={setInstruction} onSubmitEditing={send} submitBehavior="submit" maxLength={2_000} style={{ color: theme.colors.foreground, backgroundColor: theme.colors.surface2, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 6, padding: 12, minHeight: 44 }} />
            {blocked && <Text style={muted}>{blocked}</Text>}
            {correcting && <Text style={muted}>Correct it here, not in its chat: only this box cancels waiting actions first.</Text>}
            {starting && <Text accessibilityLiveRegion="polite" style={muted}>Checking Codex's tools and starting the agent. The first start can take several seconds.</Text>}
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {button(sendLabel, send, true, blocked !== null || submit.isPending)}
            {agentId && button(end.isPending ? "Ending" : "End session", () => end.mutate(agentId), false, end.isPending)}
            {agentId && navigation && button("Open chat", () => navigation.openAgent({ agentId }), false, false)}
          </View>
          {(submit.error || end.error || query.data?.failure) && <Text accessibilityLiveRegion="assertive" style={danger}>{end.error || submit.error ? errorText(end.error ?? submit.error) : query.data?.failure}</Text>}
        </>
      )}
    </View>
  );
}
