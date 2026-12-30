import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentRow, type AgentRowProps } from "./agents-tab";

const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }));
vi.mock("react", async (original) => ({ ...await original<object>(),
  useState(initial: unknown) {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = initial;
    return [hooks.values[index], (value: unknown) => { hooks.values[index] = value; }];
  },
}));
vi.mock("react-native", () => ({ View: "View", Text: "Text", Pressable: "Pressable", Image: "Image", TextInput: "TextInput", ScrollView: "ScrollView" }));
vi.mock("@getpaseo/plugin/client", () => ({ useRpc: () => vi.fn() }));
vi.mock("@tanstack/react-query", () => ({ useMutation: vi.fn(), useQuery: vi.fn() }));

type Node = ReactElement<Record<string, any>>;
function nodes(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== "object" || !("props" in value)) return [];
  const node = value as Node;
  return [node, ...nodes(node.props.children)];
}
const theme = { colors: { statusWarning: "orange" } } as AgentRowProps["theme"];
const setMode = vi.fn();
const props = (change: Partial<AgentRowProps> = {}): AgentRowProps => ({ theme, agent: { id: "agent-1", title: "Write notes" }, mode: "ask", notes: [], paused: false, windows: [], windowsError: null, previewKey: "0", busy: false, error: null, onMode: setMode, onPause: vi.fn(), onLimit: vi.fn(), ...change });
const render = (change?: Partial<AgentRowProps>) => { hooks.cursor = 0; return nodes(AgentRow(props(change))); };
const press = (tree: Node[], label: string) => tree.find((node) => node.props.label === label)!.props.onPress();

describe("choosing what an agent may do", () => {
  beforeEach(() => { hooks.values = []; setMode.mockClear(); });

  it("applies Off, Ask and Automatic at once", () => {
    press(render(), "Automatic");
    expect(setMode).toHaveBeenCalledWith("auto");
  });

  it("changes nothing for Bypass until its warning is confirmed", () => {
    press(render(), "Bypass");
    expect(setMode).not.toHaveBeenCalled();
    const asking = render();
    expect(JSON.stringify(asking.map((node) => node.props.children))).toContain("including terminals, system and password apps");
    press(asking, "Turn on Bypass");
    expect(setMode).toHaveBeenCalledWith("bypass");
    expect(render().some((node) => node.props.label === "Turn on Bypass")).toBe(false);
  });

  it("leaves the mode alone when Bypass is cancelled or already on", () => {
    press(render(), "Bypass");
    press(render(), "Cancel");
    press(render({ mode: "bypass" }), "Bypass");
    expect(setMode).not.toHaveBeenCalled();
    expect(render({ mode: "bypass" }).some((node) => node.props.label === "Turn on Bypass")).toBe(false);
  });

  it("still sends a lower mode that looks chosen, because the shown mode can be out of date", () => {
    press(render({ mode: "ask" }), "Ask");
    expect(setMode).toHaveBeenCalledWith("ask");
  });

  it("drops an open Bypass question when the mode changes elsewhere", () => {
    press(render(), "Bypass");
    render({ mode: "bypass" });
    expect(render({ mode: "bypass" }).some((node) => node.props.label === "Turn on Bypass")).toBe(false);
    render({ mode: "ask" });
    expect(render({ mode: "ask" }).some((node) => node.props.label === "Turn on Bypass")).toBe(false);
  });
});
