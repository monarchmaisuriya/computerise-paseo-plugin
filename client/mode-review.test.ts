import type { PluginButtonContentProps } from "@getpaseo/plugin/client";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ModeCoverageReview } from "./mode-review";
import type { ModeReviewController } from "./mode-coverage";

const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, effects: [] as (() => unknown)[], mounted: false }));
// The host supplies React Native primitives. A deterministic hook boundary lets us exercise the
// actual component's controls without loading a native runtime or adding a renderer dependency.
vi.mock("react", async (original) => ({ ...await original<object>(),
  useState(initial: unknown) {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = initial;
    return [hooks.values[index], (value: unknown) => { hooks.values[index] = value; }];
  },
  useRef(initial: unknown) {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = { current: initial };
    return hooks.values[index];
  },
  useEffect(effect: () => unknown) { if (!hooks.mounted) hooks.effects.push(effect); },
}));
vi.mock("react-native", () => ({ View: "View", Text: "Text", Pressable: "Pressable" }));
vi.mock("@getpaseo/plugin/client/ui", () => ({ ScrollView: "ScrollView" }));

type Node = ReactElement<{ children?: unknown; accessibilityLabel?: string; accessibilityState?: { disabled?: boolean; busy?: boolean }; disabled?: boolean; onPress?: () => void; style?: Record<string, unknown> | ((state: { pressed: boolean }) => Record<string, unknown>) }>;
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
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
function style(node: Node | undefined): Record<string, unknown> | undefined {
  return typeof node?.props.style === "function" ? node.props.style({ pressed: false }) : node?.props.style;
}
const props = (compact: boolean) => ({ theme: { colors: { surface0: "black", surface2: "gray", foreground: "white", foregroundMuted: "silver", statusDanger: "red", statusWarning: "orange", border: "gray", accent: "green", accentForeground: "black" } }, layout: { compact }, close: vi.fn() }) as unknown as PluginButtonContentProps;
const snapshot = { workspaceId: "ws-1", revision: 1, mode: "bypass" as const, chats: [{ id: "chat-a", title: "Current task", current: "ask" as const }, { id: "chat-b", title: "Unequipped", current: null }] };
function render(controller: ModeReviewController, compact = false) {
  hooks.cursor = 0;
  const tree = ModeCoverageReview({ ...props(compact), controller });
  hooks.mounted = true;
  for (const effect of hooks.effects.splice(0)) effect();
  return tree;
}
beforeEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.mounted = false; });

describe("the native workspace permission review", () => {
  it.each([
    ["off", "Off"], ["ask", "Ask before actions"], ["auto", "Automatic"], ["bypass", "Bypass approvals"],
  ] as const)("requires explicit confirmation for %s", async (mode, label) => {
    const controller = { preview: async () => ({ ...snapshot, mode }), apply: vi.fn(async () => "Acknowledged") };
    render(controller);
    await flush();
    const tree = render(controller);
    expect(text(tree)).toContain(`Ask before actions → ${label}`);
    expect(nodes(tree).find((node) => node.props.accessibilityLabel === `Apply ${label} to 1 chat`)).toBeDefined();
    expect(controller.apply).not.toHaveBeenCalled();
  });

  it("disables confirmation when every workspace chat is excluded", async () => {
    const controller = { preview: async () => ({ ...snapshot, chats: [{ id: "chat-b", title: "Unequipped", current: null }] }), apply: vi.fn(async () => "Acknowledged") };
    render(controller);
    await flush();
    const tree = render(controller);
    expect(text(tree)).toContain("Changes 0 chats · 1 without computer tools left as is");
    expect(nodes(tree).find((node) => node.props.accessibilityLabel === "Apply Bypass approvals to 0 chats")?.props.disabled).toBe(true);
    expect(controller.apply).not.toHaveBeenCalled();
  });
  it("shows exact coverage and Bypass consequences without writing until Apply", async () => {
    const controller = { preview: vi.fn(async () => snapshot), apply: vi.fn(async () => "Acknowledged") };
    render(controller);
    await flush();
    const tree = render(controller);
    expect(text(tree)).toContain("Changes 1 chat · 1 without computer tools left as is");
    expect(text(tree)).toContain("chat-a");
    expect(text(tree)).toContain("Ask before actions → Bypass approvals");
    expect(text(tree)).toContain("No computer tools");
    expect(text(tree)).toContain("Ignores built-in app blocks");
    expect(controller.apply).not.toHaveBeenCalled();
    nodes(tree).find((node) => node.props.accessibilityLabel === "Apply Bypass approvals to 1 chat")?.props.onPress?.();
    await flush();
    expect(controller.apply).toHaveBeenCalledExactlyOnceWith(snapshot);
    expect(text(render(controller))).toContain("Acknowledged");
  });

  it("uses bounded scrolling and compact padding with a labelled confirmation control", async () => {
    const controller = { preview: async () => snapshot, apply: vi.fn(async () => "Acknowledged") };
    render(controller, true);
    await flush();
    const tree = render(controller, true);
    expect(tree.props.style).toMatchObject({ height: 440, flexShrink: 1, minHeight: 0, width: "100%", maxWidth: "100%" });
    expect(nodes(tree).find((node) => node.type === "ScrollView")?.props.style).toEqual({ flex: 1, minHeight: 0 });
    expect(nodes(tree).find((node) => node.props.accessibilityLabel === "Apply Bypass approvals to 1 chat")?.props.disabled).toBe(false);
    expect(nodes(tree).some((node) => style(node)?.paddingHorizontal === 14)).toBe(true);
  });

  it("bounds the desktop review independently of the host canvas", async () => {
    const controller = { preview: async () => snapshot, apply: vi.fn(async () => "Acknowledged") };
    render(controller);
    await flush();
    const tree = render(controller);
    expect(tree.props.style).toMatchObject({ width: 400, maxWidth: "100%", height: 440, maxHeight: "100%", alignSelf: "center", overflow: "hidden" });
  });

  it("gives confirmation the only accent fill and keeps secondary actions together", async () => {
    const controller = { preview: async () => snapshot, apply: vi.fn(async () => "Acknowledged") };
    render(controller);
    await flush();
    const tree = render(controller);
    expect(style(nodes(tree).find((node) => node.props.accessibilityLabel === "Apply Bypass approvals to 1 chat"))?.backgroundColor).toBe("green");
    expect(nodes(tree).filter((node) => style(node)?.backgroundColor === "green")).toHaveLength(1);
    const footer = nodes(tree).find((node) => style(node)?.justifyContent === "space-between");
    expect(footer?.props.children).toHaveLength(2);
    expect(text(footer)).toBe("CloseRefreshApply to 1 chat");
    expect(footer?.props.style).toMatchObject({ flexDirection: "row", flexWrap: "wrap" });
  });

  it("keeps the displayed confirmation disabled and announces busy while applying", async () => {
    const controller = { preview: async () => snapshot, apply: vi.fn(() => new Promise<string>(() => {})) };
    render(controller);
    await flush();
    nodes(render(controller)).find((node) => node.props.accessibilityLabel === "Apply Bypass approvals to 1 chat")?.props.onPress?.();
    const pending = render(controller);
    expect(nodes(pending).find((node) => node.props.accessibilityLabel === "Apply Bypass approvals to 1 chat")?.props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(nodes(pending).find((node) => node.props.accessibilityLabel === "Refresh")?.props.disabled).toBe(true);
    expect(nodes(pending).find((node) => node.props.accessibilityLabel === "Close")?.props.disabled).toBe(false);
  });

  it("removes stale confirmation after refusal and requires an explicit refreshed review", async () => {
    const controller = { preview: vi.fn(async () => snapshot), apply: vi.fn(async () => { throw new Error("Modes changed; refresh and review again"); }) };
    render(controller);
    await flush();
    nodes(render(controller)).find((node) => node.props.accessibilityLabel === "Apply Bypass approvals to 1 chat")?.props.onPress?.();
    await flush();
    const refused = render(controller);
    expect(text(refused)).toContain("Modes changed; refresh and review again");
    expect(nodes(refused).find((node) => node.props.accessibilityLabel?.startsWith("Apply "))).toBeUndefined();
    expect(controller.preview).toHaveBeenCalledOnce();
    nodes(refused).find((node) => node.props.accessibilityLabel === "Refresh")?.props.onPress?.();
    await flush();
    expect(controller.preview).toHaveBeenCalledTimes(2);
    expect(text(render(controller))).toContain("Ask before actions → Bypass approvals");
  });
});
