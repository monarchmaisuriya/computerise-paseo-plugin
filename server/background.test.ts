import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { BACKGROUND_PROGRAM } from "./background-scripts";

const window = { id: 7, pid: 42, instance: "launch-1", bundleId: "com.apple.TextEdit", within: [], x: 100, y: 100, width: 500, height: 400 };
const field = { role: "AXTextArea", label: "Document", value: "before", selection: "0:0", frame: [100, 100, 500, 400], secure: false, writable: true, actions: ["AXPress"] };
function boundary() {
  const effects: unknown[] = [];
  const native = { windows: () => [window], roots: () => ["root"], describe: () => field, children: (): string[] => [], set: (...args: unknown[]) => { effects.push(args); return 0; }, perform: (...args: unknown[]) => { effects.push(args); return 0; }, status: () => ({ pid: 99, x: 20, y: 30 }) };
  const input = { kind: "act", pid: 42, windowId: 7, window, identity: window, element: 1, expected: field, action: "set_value", text: "after" };
  const run = () => runInNewContext(`${BACKGROUND_PROGRAM}\nrunBackground(native, input)`, { native, input });
  return { native, input, effects, run };
}

describe("background accessibility boundary", () => {
  it("edits the exact control without changing foreground or pointer", () => {
    const b = boundary();
    expect(b.run()).toEqual({ accepted: true, foregroundChanged: false, pointerChanged: false });
    expect(b.effects).toEqual([["root", "AXValue", "after"]]);
  });

  it("refuses a changed element without mutation", () => {
    const b = boundary();
    b.input.expected = { ...field, value: "older" };
    expect(b.run).toThrow("control changed");
    expect(b.effects).toEqual([]);
  });

  it("refuses ambiguous windows rather than choosing one", () => {
    const b = boundary();
    b.native.roots = () => ["root", "duplicate"];
    expect(b.run).toThrow("matched uniquely");
    expect(b.effects).toEqual([]);
  });

  it("refuses unsupported actions without a fallback", () => {
    const b = boundary();
    b.input.action = "scroll_down";
    expect(b.run).toThrow("does not support");
    expect(b.effects).toEqual([]);
  });

  it("refuses a closed window", () => {
    const b = boundary();
    b.native.windows = () => [];
    expect(b.run).toThrow("window is gone");
    expect(b.effects).toEqual([]);
  });

  it("refuses secure controls", () => {
    const b = boundary();
    b.native.describe = () => ({ ...field, secure: true });
    b.input.expected = { ...field, secure: true };
    expect(b.run).toThrow("Secure controls");
    expect(b.effects).toEqual([]);
  });

  it("refuses a restarted process with a reused PID", () => {
    const b = boundary();
    b.native.windows = () => [{ ...window, instance: "launch-2" }];
    expect(b.run).toThrow("process changed");
    expect(b.effects).toEqual([]);
  });

  it("inserts by replacing the selected text without a key event", () => {
    const b = boundary();
    b.input.action = "insert_text";
    expect(b.run()).toMatchObject({ accepted: true });
    expect(b.effects).toEqual([["root", "AXSelectedText", "after"]]);
  });

  it("uses the advertised scrollbar action without wheel events", () => {
    const b = boundary();
    const scrollbar = { ...field, role: "AXScrollBar", actions: ["AXIncrement"] };
    b.native.describe = () => scrollbar;
    b.input.expected = scrollbar;
    b.input.action = "scroll_down";
    expect(b.run()).toMatchObject({ accepted: true });
    expect(b.effects).toEqual([["root", "AXIncrement"]]);
  });

  it("does not replace text whose observed value was truncated", () => {
    const b = boundary();
    const longField = { ...field, truncated: true };
    b.native.describe = () => longField;
    b.input.expected = longField;
    expect(b.run).toThrow("too long to compare safely");
    expect(b.effects).toEqual([]);
  });

  it("refuses a moved selection before text insertion", () => {
    const b = boundary();
    const selected = { ...field, selection: "0:3" };
    b.input.expected = selected;
    b.native.describe = () => ({ ...field, selection: "4:0" });
    b.input.action = "insert_text";
    expect(b.run).toThrow("control changed");
    expect(b.effects).toEqual([]);
  });

  it("refuses an unknown selection rather than guessing an insertion point", () => {
    const b = boundary();
    const unknown = { ...field, selection: "" };
    b.native.describe = () => unknown;
    b.input.expected = unknown;
    b.input.action = "insert_text";
    expect(b.run).toThrow("selection is unavailable");
    expect(b.effects).toEqual([]);
  });

  it("rechecks the retained control immediately before mutation", () => {
    const b = boundary();
    let reads = 0;
    b.native.describe = () => { reads += 1; return reads < 3 ? field : { ...field, selection: "2:0" }; };
    b.input.action = "insert_text";
    expect(b.run).toThrow("immediately before input");
    expect(b.effects).toEqual([]);
  });
  it("refuses a disabled control without mutation", () => {
    const b = boundary();
    const disabled = { ...field, enabled: false };
    b.native.describe = () => disabled;
    b.input.expected = disabled;
    expect(b.run).toThrow("disabled");
    expect(b.effects).toEqual([]);
  });
  it("keeps paging bounded and marks incomplete child traversal", () => {
    const b = boundary();
    b.input.kind = "read";
    b.native.children = () => ["child"];
    const result = b.run();
    expect(result.elements).toHaveLength(200);
    expect(result.cut).toBe(true);
  });
  it("supports a typed menu action only when advertised", () => {
    const b = boundary();
    const menu = { ...field, actions: ["AXShowMenu"] };
    b.native.describe = () => menu;
    b.input.expected = menu;
    b.input.action = "show_menu";
    expect(b.run()).toMatchObject({ accepted: true });
    expect(b.effects).toEqual([["root", "AXShowMenu"]]);
  });
});
