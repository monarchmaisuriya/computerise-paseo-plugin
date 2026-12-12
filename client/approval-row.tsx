import { type PluginTimelineItemProps, useRpc } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { z } from "zod";
import { answerApprovalRpc, type ApprovalScope, type approvalRowSchema } from "../shared/contracts";
import { errorText } from "./errors";
import { fontSize } from "./font-size";

type Data = z.infer<typeof approvalRowSchema>;

export function ApprovalRow({ agentId, item, theme, layout }: PluginTimelineItemProps<Data>) {
  const answer = useRpc(answerApprovalRpc);
  const decision = useMutation({ mutationFn: (input: { requestId: string; agentId: string; allow: boolean; scope: ApprovalScope }) => answer(input) });
  const pending = item.data.status === "pending";
  const identity = `${agentId}:${item.data.requestId}`;
  const [acknowledged, setAcknowledged] = useState<string | null>(null);
  const request = useRef({ identity, sending: false, selected: "" });
  if (request.current.identity !== identity) request.current = { identity, sending: false, selected: "" };
  const current = request.current;
  const sent = acknowledged === identity;
  const ownsMutation = decision.variables?.requestId === item.data.requestId && decision.variables?.agentId === agentId;
  const submitting = ownsMutation && decision.isPending;
  const busy = pending && (submitting || sent);
  const touch = layout.compact || layout.platform !== "web";
  const submit = (label: string, allow: boolean, scope: ApprovalScope) => {
    if (!pending || current.sending || submitting || sent || request.current !== current) return;
    current.sending = true;
    current.selected = label;
    void decision.mutateAsync({ requestId: item.data.requestId, agentId, allow, scope }).then(
      () => { if (request.current === current) setAcknowledged(identity); },
      () => { current.sending = false; },
    );
  };
  const button = (label: string, allow: boolean, primary: boolean, scope: ApprovalScope = "once") => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label} computer action: ${item.data.action}`}
      accessibilityState={{ disabled: !pending || busy, busy: submitting && current.selected === label }}
      disabled={!pending || busy}
      onPress={() => submit(label, allow, scope)}
      style={({ pressed, hovered = false }: { pressed: boolean; hovered?: boolean }) => ({ minHeight: touch ? 44 : 36, minWidth: 0, flexShrink: 1, justifyContent: "center", alignItems: "center", borderRadius: 6, borderWidth: 1, borderColor: theme.colors.border, paddingHorizontal: 12, paddingVertical: 8, opacity: busy ? 0.5 : pressed ? 0.9 : 1, backgroundColor: hovered ? theme.colors.surface2 : theme.colors.surface1 })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minWidth: 0 }}>
        <Icon name={allow ? "Check" : "X"} size={14} color={primary ? theme.colors.foreground : theme.colors.foregroundMuted} />
        <Text style={{ color: primary ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: fontSize(theme, "base", 14), lineHeight: fontSize(theme, "base", 20), fontWeight: "400", flexShrink: 1, textAlign: "center" }}>{busy && current.selected === label ? sent ? "Sent" : "Sending..." : label}</Text>
      </View>
    </Pressable>
  );
  return (
    <View style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, padding: 12, gap: 8, minWidth: 0, backgroundColor: theme.colors.surface1 }}>
      <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.foreground, fontSize: fontSize(theme, "base", 14), lineHeight: fontSize(theme, "base", 22), fontWeight: "400" }}>{sent && pending ? "Decision sent" : busy ? "Sending your decision..." : pending ? "Computer action needs approval" : `Computer action: ${item.data.status}`}</Text>
      <Text selectable style={{ color: theme.colors.foreground, fontSize: fontSize(theme, "base", 14), lineHeight: fontSize(theme, "base", 20), flexShrink: 1 }}>{item.data.action}</Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize(theme, "base", 13), lineHeight: fontSize(theme, "base", 20), flexShrink: 1 }}>Target: {item.data.app}</Text>
      {pending && (
        <View style={{ flexDirection: layout.compact ? "column" : "row", flexWrap: "wrap", alignItems: layout.compact ? "stretch" : "center", gap: 8, minWidth: 0 }}>
          {button("Allow", true, true)}
          {item.data.appScope !== null && button(`Allow ${item.data.appScope} this turn`, true, false, "app-for-turn")}
          {button("Deny", false, false)}
        </View>
      )}
      {pending && ownsMutation && decision.error && <Text accessibilityRole="alert" style={{ color: theme.colors.statusDanger, fontSize: fontSize(theme, "base", 13), lineHeight: fontSize(theme, "base", 20) }}>{errorText(decision.error)}</Text>}
    </View>
  );
}
