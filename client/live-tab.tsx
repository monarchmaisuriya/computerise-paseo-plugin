import { type PluginWorkspacePanelProps, useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { liveEndRpc, liveSendRpc, liveStartRpc, type LiveStatus, liveStatusRpc } from "../shared/live";
import { errorText } from "./errors";
import { liveStateText } from "./live-state";
import { Button, inputStyle, row, textStyles } from "./panel-ui";
import { useWindows, windowKey, WindowPicker } from "./window-picker";

const LIVE_QUERY = ["computerise-live"];

export function useLiveStatus() {
  const status = useRpc(liveStatusRpc);
  return useQuery({ queryKey: LIVE_QUERY, queryFn: () => status({}), refetchInterval: 1_500 });
}

export function LiveTab({ theme, navigation, stopped, active }: PluginWorkspacePanelProps & { stopped: boolean; active: boolean }) {
  const startRpc = useRpc(liveStartRpc);
  const sendRpc = useRpc(liveSendRpc);
  const endRpc = useRpc(liveEndRpc);
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState<string | null>(null);
  const [instruction, setInstruction] = useState("");
  const query = useLiveStatus();
  const session = query.data?.session ?? null;
  const windows = useWindows(active && query.isSuccess && !session);
  const choices = windows.data?.filter((window) => window.controllable);
  const chosen = choices?.find((window) => windowKey(window) === picked);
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

  const styles = textStyles(theme);
  const correcting = session?.state === "working" || session?.state === "held";
  const pending = query.data?.pending ?? null;
  const starting = pending === "starting" || (submit.isPending && !session);
  const blocked = pending ? (pending === "starting" ? "The session is still starting." : "The last message is still being delivered. You can end the session.") : stopped ? "Computer use is stopped. Resume it above to continue."
    : session && !session.window ? "The window was closed or its app restarted. End this session, then start a new one."
    : !session && !chosen ? "Choose a window first."
    : !instruction.trim() ? "Type an instruction to continue." : null;
  const ready = !blocked && !submit.isPending && (session !== null || chosen !== undefined);
  const send = () => { if (ready) submit.mutate(instruction.trim()); };
  const sendLabel = submit.isPending ? (session ? "Sending" : "Starting") : correcting ? "Send correction" : session ? "Send" : "Start";
  const agentId = session?.agentId;
  const failure = end.error ?? submit.error;

  if (query.isPending) return <Text style={styles.muted}>Looking for a live session</Text>;
  if (!query.data) return <View style={{ gap: 8, alignItems: "flex-start" }}><Text style={styles.danger}>{errorText(query.error)}</Text><Button theme={theme} label="Try again" onPress={() => void query.refetch()} disabled={query.isFetching} /></View>;
  return (
    <View style={{ gap: 16 }}>
      {query.error && <Text style={styles.danger}>This session's state is not updating: {errorText(query.error)}</Text>}
      {session ? (
        <View style={{ gap: 4 }}>
          <Text style={styles.strong}>{session.window ? `${session.window.name}: ${session.window.title || "untitled window"}` : "Window not found"}</Text>
          <Text accessibilityLiveRegion="polite" style={session.state === "held" ? styles.danger : styles.text}>{liveStateText(session)}</Text>
          <Text style={styles.muted}>It acts in this window without asking. The window's text goes to OpenAI and stays in the chat.</Text>
        </View>
      ) : (
        <>
          <View style={{ gap: 4 }}>
            <Text style={styles.text}>Tell an agent what to do in one window, and correct it as it works. It uses your Codex plan.</Text>
            <Text style={styles.warning}>It acts in that window without asking, even when an action cannot be undone. The window's text goes to OpenAI and stays in the chat.</Text>
          </View>
          <WindowPicker theme={theme} label="Window to control" windows={choices} error={windows.error} value={picked} onChange={setPicked} empty="No window can be controlled. Open an app on this desktop that is not blocked in Computer settings." />
        </>
      )}
      <View style={{ gap: 6 }}>
        <Text style={styles.text}>{correcting ? "Correction" : "Instruction"}</Text>
        <TextInput accessibilityLabel={correcting ? "Correction for the live agent" : "Instruction for the live agent"} value={instruction} onChangeText={setInstruction} onSubmitEditing={send} submitBehavior="submit" maxLength={2_000} style={inputStyle(theme)} />
        {correcting && <Text style={styles.muted}>Correct it here, not in its chat: only this box cancels waiting actions first.</Text>}
        {blocked && <Text style={styles.muted}>{blocked}</Text>}
        {starting && <Text accessibilityLiveRegion="polite" style={styles.muted}>Checking Codex's tools and starting the agent. This can take several seconds.</Text>}
      </View>
      <View style={row}>
        <Button theme={theme} tone="primary" label={sendLabel} onPress={send} disabled={!ready} />
        {agentId && <Button theme={theme} label={end.isPending ? "Ending" : "End session"} onPress={() => end.mutate(agentId)} disabled={end.isPending} />}
        {agentId && navigation && <Button theme={theme} label="Open chat" onPress={() => navigation.openAgent({ agentId })} />}
      </View>
      {(failure || query.data.failure) && <Text accessibilityLiveRegion="assertive" style={styles.danger}>{failure ? errorText(failure) : query.data.failure}</Text>}
    </View>
  );
}
