import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApprovalRow } from "./approval-row";
import type { approvalRowSchema } from "../shared/contracts";
import type { z } from "zod";

const boundary = vi.hoisted(() => ({ answer: vi.fn(), pending: false, error: null as Error | null, variables: undefined as unknown, refs: [] as { current: unknown }[], cursor: 0 }));
vi.mock("@getpaseo/plugin/client", () => ({ useRpc: () => boundary.answer }));
vi.mock("@getpaseo/plugin/client/ui", () => ({ Icon: "Icon" }));
vi.mock("react-native", () => ({ View: "View", Text: "Text", Pressable: "Pressable" }));
vi.mock("react", async (original) => ({ ...await original<object>(),
  useRef(value: unknown) { const index = boundary.cursor++; return boundary.refs[index] ?? (boundary.refs[index] = { current: value }); },
  useState(value: unknown) { const index = boundary.cursor++; const ref = boundary.refs[index] ?? (boundary.refs[index] = { current: value }); return [ref.current, (next: unknown) => { ref.current = next; }]; },
}));
vi.mock("@tanstack/react-query", () => ({ useMutation: ({ mutationFn }: { mutationFn(input: unknown): Promise<unknown> }) => ({
  isPending: boundary.pending, error: boundary.error, variables: boundary.variables,
  mutate: (input: unknown) => { void mutationFn(input); },
  mutateAsync: (input: unknown) => { boundary.variables = input; return mutationFn(input); },
}) }));

type Props = PluginTimelineItemProps<z.infer<typeof approvalRowSchema>>;
type Node = ReactElement<{ children?: unknown; accessibilityLabel?: string; accessibilityState?: { disabled?: boolean; busy?: boolean }; disabled?: boolean; onPress?: () => void; style?: Record<string, unknown> | ((state: { pressed: boolean; hovered?: boolean }) => Record<string, unknown>); accessibilityRole?: string }>;
function nodes(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== "object" || !("props" in value)) return [];
  const node = value as Node;
  return [node, ...nodes(node.props.children)];
}
function text(value: unknown): string {
  if (Array.isArray(value)) return value.map(text).join("");
  if (value && typeof value === "object" && "props" in value) return text((value as Node).props.children);
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}
const props = (compact = false, status = "pending", appScope: string | null = null) => ({
  agentId: "agent-owner", layout: { compact, platform: "web" },
  theme: { colors: { surface0: "black", surface1: "#111", surface2: "#222", border: "gray", foreground: "white", foregroundMuted: "silver", accent: "green", accentForeground: "black", statusDanger: "red" } },
  item: { type: "plugin", kind: "computerise-approval", version: 1, data: { requestId: "request-one", action: "open Google Chrome (com.google.Chrome)", app: "Google Chrome", appScope, status } },
}) as unknown as Props;
function render(input = props()) { boundary.cursor = 0; return ApprovalRow(input); }
function actions(tree: unknown) { return nodes(tree).filter((node) => node.props.accessibilityRole === "button"); }
function style(node: Node, state = { pressed: false, hovered: false }) { return typeof node.props.style === "function" ? node.props.style(state) : node.props.style; }

beforeEach(() => { boundary.answer = vi.fn(async () => undefined); boundary.pending = false; boundary.error = null; boundary.variables = undefined; boundary.refs = []; boundary.cursor = 0; });

describe("computer approval timeline card", () => {
  it("uses neutral outlined host permission actions instead of filled accent buttons", () => {
    const tree = render();
    expect(actions(tree)).toHaveLength(2);
    expect(actions(tree).map((node) => style(node)?.backgroundColor)).toEqual(["#111", "#111"]);
    expect(actions(tree).map((node) => style(node)?.borderWidth)).toEqual([1, 1]);
    expect(actions(tree).map((node) => style(node)?.minHeight)).toEqual([36, 36]);
    expect(style(actions(tree)[0], { pressed: false, hovered: true })?.backgroundColor).toBe("#222");
  });

  it("sizes its text from the user's Paseo font size, and keeps today's sizes without one", () => {
    const sizes = (tree: unknown) => nodes(tree).filter((node) => node.type === "Text").map((node) => [style(node)?.fontSize, style(node)?.lineHeight]);
    expect(sizes(render())).toEqual([[14, 22], [14, 20], [13, 20], [14, 20], [14, 20]]);
    const larger = props();
    (larger.theme as { fontSize?: object }).fontSize = { sm: 15, base: 17, lg: 19, xl: 21, "2xl": 23, "3xl": 25, "4xl": 29, content: 18, code: 14 };
    expect(sizes(render(larger))).toEqual([[17, 27], [17, 24], [16, 24], [17, 24], [17, 24]]);
  });

  it("submits the exact Allow once decision only once on rapid presses", async () => {
    let finish!: () => void;
    boundary.answer = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const buttons = actions(render());
    buttons[0].props.onPress?.();
    buttons[1].props.onPress?.();
    buttons[0].props.onPress?.();
    expect(boundary.answer).toHaveBeenCalledExactlyOnceWith({ requestId: "request-one", agentId: "agent-owner", allow: true, scope: "once" });
    finish();
    await Promise.resolve();
  });

  it("keeps explicit denial and app-turn payloads unchanged", () => {
    const buttons = actions(render(props(false, "pending", "Google Chrome")));
    expect(buttons).toHaveLength(3);
    buttons.find((node) => node.props.accessibilityLabel?.startsWith("Allow Google Chrome this turn"))?.props.onPress?.();
    expect(boundary.answer).toHaveBeenCalledExactlyOnceWith({ requestId: "request-one", agentId: "agent-owner", allow: true, scope: "app-for-turn" });
  });

  it("submits explicit denial without granting a turn-wide scope", () => {
    actions(render()).find((node) => node.props.accessibilityLabel?.startsWith("Deny"))?.props.onPress?.();
    expect(boundary.answer).toHaveBeenCalledExactlyOnceWith({ requestId: "request-one", agentId: "agent-owner", allow: false, scope: "once" });
  });

  it.each(["allowed", "denied", "cancelled", "timed out"])("removes decision controls for terminal status %s", (status) => {
    expect(actions(render(props(false, status)))).toEqual([]);
  });

  it("stacks compact actions with touch-sized targets and disables busy actions", () => {
    boundary.pending = true;
    boundary.variables = { requestId: "request-one", agentId: "agent-owner" };
    const tree = render(props(true));
    expect(actions(tree).every((node) => node.props.disabled && style(node)?.minHeight === 44)).toBe(true);
    expect(text(tree)).toContain("Sending");
    expect(nodes(tree).some((node) => style(node)?.flexDirection === "column")).toBe(true);
  });

  it("shows a scoped inline error without automatically resubmitting", () => {
    boundary.error = new Error("Approval response unavailable");
    boundary.variables = { requestId: "request-one", agentId: "agent-owner" };
    const tree = render();
    expect(nodes(tree).find((node) => node.props.accessibilityRole === "alert")).toBeDefined();
    expect(text(tree)).toContain("Approval response unavailable");
    expect(boundary.answer).not.toHaveBeenCalled();
  });

  it("keeps successful decisions disabled until terminal server status arrives", async () => {
    actions(render())[0].props.onPress?.();
    await Promise.resolve();
    await Promise.resolve();
    const tree = render();
    expect(text(tree)).toContain("Decision sent");
    expect(actions(tree).every((node) => node.props.disabled)).toBe(true);
    actions(tree)[1].props.onPress?.();
    expect(boundary.answer).toHaveBeenCalledTimes(1);
  });

  it("never lets old request callbacks answer a replacement card", () => {
    const old = actions(render())[0];
    const replacement = props();
    replacement.item.data.requestId = "request-two";
    const current = actions(render(replacement))[0];
    old.props.onPress?.();
    expect(boundary.answer).not.toHaveBeenCalled();
    current.props.onPress?.();
    expect(boundary.answer).toHaveBeenCalledExactlyOnceWith({ requestId: "request-two", agentId: "agent-owner", allow: true, scope: "once" });
  });

  it("does not apply an older request's pending or failure state to its replacement", () => {
    boundary.pending = true;
    boundary.error = new Error("Old request failed");
    boundary.variables = { requestId: "request-one", agentId: "agent-owner" };
    render();
    const replacement = props();
    replacement.item.data.requestId = "request-two";
    const tree = render(replacement);
    expect(actions(tree).every((node) => !node.props.disabled)).toBe(true);
    expect(text(tree)).not.toContain("Old request failed");
    actions(tree)[0].props.onPress?.();
    expect(boundary.answer).toHaveBeenCalledExactlyOnceWith({ requestId: "request-two", agentId: "agent-owner", allow: true, scope: "once" });
  });
});
