import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { BACKGROUND_NATIVE, BACKGROUND_PROGRAM } from "./background-scripts";

const window = { id: 7, pid: 42, instance: "launch-1", bundleId: "com.apple.TextEdit", within: [], x: 100, y: 100, width: 500, height: 400 };
const field = { role: "AXTextArea", label: "Document", value: "before", selection: "0:0", frame: [100, 100, 500, 400], secure: false, writable: true, actions: ["AXPress"] };
function boundary() {
  const effects: unknown[] = [];
  const native = { promptOnScreen: (): string | null => null, windows: () => [window], roots: () => ["root"], describe: () => field, children: (): string[] => [], set: (...args: unknown[]) => { effects.push(args); return 0; }, perform: (...args: unknown[]) => { effects.push(args); return 0; }, status: () => ({ pid: 99, x: 20, y: 30 }) };
  const input = { kind: "act", pid: 42, windowId: 7, window, identity: window, element: 1, expected: field, action: "set_value", text: "after", promptOwners: ["com.apple.SecurityAgent"] };
  const run = () => runInNewContext(`${BACKGROUND_PROGRAM}\nrunBackground(native, input)`, { native, input });
  return { native, input, effects, run };
}

describe("background accessibility boundary", () => {
  it("manages only the uniquely matched observed window without traversing controls", () => {
    const b = boundary();
    const input = { ...b.input, kind: "manage", operation: "minimize" };
    const native = { ...b.native, manage: (ref: string, pid: number, operation: string) => { b.effects.push([ref, pid, operation]); return { accepted: true, verified: true }; } };
    expect(runInNewContext(`${BACKGROUND_PROGRAM}\nrunBackground(native, input)`, { native, input })).toEqual({ accepted: true, verified: true });
    expect(b.effects).toEqual([["root", 42, "minimize"]]);
  });

  it("refuses lifecycle actions while the human is active in the target app", () => {
    const b = boundary();
    const input = { ...b.input, kind: "manage", operation: "minimize" };
    const native = { ...b.native, userActive: () => true, manage: () => { b.effects.push("minimize"); return { accepted: true, verified: true }; } };
    expect(() => runInNewContext(`${BACKGROUND_PROGRAM}\nrunBackground(native, input)`, { native, input })).toThrow("user is active");
    expect(b.effects).toEqual([]);
  });

  it("refuses lifecycle changes after observed geometry changes", () => {
    const b = boundary();
    const input = { ...b.input, kind: "manage", operation: "focus", window: { ...window, x: 99 } };
    const native = { ...b.native, manage: () => { b.effects.push("focus"); return { accepted: true, verified: true }; } };
    expect(() => runInNewContext(`${BACKGROUND_PROGRAM}\nrunBackground(native, input)`, { native, input })).toThrow("window changed");
    expect(b.effects).toEqual([]);
  });
  it("edits the exact control without changing foreground or pointer", () => {
    const b = boundary();
    expect(b.run()).toEqual({ accepted: true, foregroundChanged: false, pointerChanged: false });
    expect(b.effects).toEqual([["root", "AXValue", "after"]]);
  });

  it("uses an explicitly retained exact accessibility reference after minimization", () => {
    const b = boundary();
    const input = { ...b.input, kind: "manage", operation: "restore" };
    const native = { ...b.native, roots: () => [], retainedRoot: () => "retained-exact-root", manage: (ref: string) => { b.effects.push(ref); return { accepted: true, verified: true }; } };
    expect(runInNewContext(`${BACKGROUND_PROGRAM}\nrunBackground(native, input)`, { native, input })).toEqual({ accepted: true, verified: true });
    expect(b.effects).toEqual(["retained-exact-root"]);
  });

  it("never reuses a retained reference for a different process launch", () => {
    const b = boundary();
    const input = { ...b.input, kind: "manage", operation: "restore", identity: { ...window, instance: "old-launch" } };
    const native = { ...b.native, retainedRoot: () => "retained-root", manage: () => { b.effects.push("restore"); return { accepted: true, verified: true }; } };
    expect(() => runInNewContext(`${BACKGROUND_PROGRAM}\nrunBackground(native, input)`, { native, input })).toThrow("process changed");
    expect(b.effects).toEqual([]);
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

  it("posts no background input while a macOS system prompt is on screen", () => {
    const b = boundary();
    b.native.promptOnScreen = () => "com.apple.SecurityAgent";
    expect(b.run).toThrow("[no-input] A macOS system prompt (com.apple.SecurityAgent) is on screen; no input was sent");
    expect(b.effects).toEqual([]);
  });

  it("changes no window state while a macOS system prompt is on screen", () => {
    const b = boundary();
    const input = { ...b.input, kind: "manage", operation: "minimize" };
    const native = { ...b.native, promptOnScreen: () => "com.apple.LocalAuthentication.UIAgent", manage: () => { b.effects.push("minimize"); return { accepted: true, verified: true }; } };
    expect(() => runInNewContext(`${BACKGROUND_PROGRAM}\nrunBackground(native, input)`, { native, input })).toThrow("no input was sent");
    expect(b.effects).toEqual([]);
  });

  it("wakes web content only when the read asks for it", () => {
    const b = boundary();
    const woken: number[] = [];
    const native = { ...b.native, wakeWebContent: (pid: number) => { woken.push(pid); return true; } };
    const read = (wake?: boolean) => runInNewContext(`${BACKGROUND_PROGRAM}\nrunBackground(native, input)`, { native, input: { kind: "read", pid: 42, windowId: 7, identity: window, ...(wake === undefined ? {} : { wake }) } });
    expect(read().woke).toBe(false);
    expect(woken).toEqual([]);
    expect(read(true)).toMatchObject({ woke: true, wokeWith: null });
    expect(woken).toEqual([42]);
  });

  it("posts no background input while the physical Escape key is held", () => {
    const b = boundary();
    Object.assign(b.native, { escapeHeld: () => true });
    expect(b.run).toThrow("[no-input] You pressed Escape; no input was sent");
    expect(b.effects).toEqual([]);
  });

  it.each([["scroll_to_visible", "AXScrollToVisible"], ["cancel", "AXCancel"], ["pick", "AXPick"]])("performs %s only when the control lists %s", (action, axAction) => {
    const listed = boundary();
    listed.native.describe = () => ({ ...field, actions: [axAction] });
    Object.assign(listed.input, { action, expected: { ...field, actions: [axAction] } });
    expect(listed.run()).toMatchObject({ accepted: true });
    expect(listed.effects).toEqual([["root", axAction]]);
    const unlisted = boundary();
    Object.assign(unlisted.input, { action });
    expect(unlisted.run).toThrow("does not support that background action");
    expect(unlisted.effects).toEqual([]);
  });

  it("focuses a control only when its focus is settable", () => {
    const focusable = boundary();
    focusable.native.describe = () => ({ ...field, focusable: true });
    Object.assign(focusable.input, { action: "focus", expected: { ...field, focusable: true } });
    expect(focusable.run()).toMatchObject({ accepted: true });
    expect(focusable.effects).toEqual([["root", "AXFocused", true]]);
    const fixed = boundary();
    Object.assign(fixed.input, { action: "focus" });
    expect(fixed.run).toThrow("cannot take keyboard focus");
    expect(fixed.effects).toEqual([]);
  });

  describe("keys for a background window", () => {
    function keys(focus: { window: string | null; element: string | null; secure?: boolean }, after?: (posted: number) => void) {
      const b = boundary();
      const posted: unknown[] = [];
      Object.assign(b.native, {
        focus: () => focus,
        same: (a: string, c: string) => a === c,
        postKey: (pid: number, event: unknown) => { posted.push([pid, event]); after?.(posted.length); },
      });
      const input = { ...b.input, kind: "keys", events: [{ code: 0, flags: 0, unit: 72 }, { code: 0, flags: 0, unit: 105 }] };
      const run = () => runInNewContext(`${BACKGROUND_PROGRAM}\nrunBackground(native, input)`, { native: b.native, input });
      return { run, posted, effects: b.effects };
    }

    it("posts each key to the observed process when the observed control has focus", () => {
      const k = keys({ window: "root", element: "root" });
      expect(k.run()).toEqual({ accepted: true, foregroundChanged: false, pointerChanged: false });
      expect(k.posted).toEqual([[42, { code: 0, flags: 0, unit: 72 }], [42, { code: 0, flags: 0, unit: 105 }]]);
      expect(k.effects).toEqual([]);
    });

    it("posts nothing when another window has focus in the app", () => {
      const k = keys({ window: "other-window", element: "root" });
      expect(k.run).toThrow("[no-input] The window no longer has keyboard focus");
      expect(k.posted).toEqual([]);
    });

    it("posts nothing when focus is on another control", () => {
      const k = keys({ window: "root", element: "other-control" });
      expect(k.run).toThrow("[no-input] Keyboard focus moved off the observed control");
      expect(k.posted).toEqual([]);
    });

    it("posts nothing into a password field", () => {
      const k = keys({ window: "root", element: "root", secure: true });
      expect(k.run).toThrow("[no-input] A password field has keyboard focus");
      expect(k.posted).toEqual([]);
    });

    it("stops before the next key when focus moves mid-text and counts what was sent", () => {
      const focus = { window: "root", element: "root" };
      const k = keys(focus, () => { focus.element = "elsewhere"; });
      expect(k.run).toThrow("Keyboard focus moved off the observed control; read_window again; typing stopped after 1 of 2 keys");
      expect(k.posted).toHaveLength(1);
    });
  });

  describe("clicks in a background window", () => {
    function clicks(options: { hit?: { window: string; secure: boolean } | null; supported?: boolean; keyed?: boolean; button?: string; count?: number; point?: { x: number; y: number }; afterPair?: (pairs: number) => void } = {}) {
      const b = boundary();
      const posted: unknown[] = [];
      const touched: string[] = [];
      const keyed: unknown[] = [];
      Object.assign(b.native, {
        describe: () => { touched.push("describe"); return field; },
        same: (a: string, c: string) => a === c,
        clickCallsSupported: () => options.supported ?? true,
        makeKeyWindow: (pid: number, windowId: number) => { keyed.push([pid, windowId, posted.length]); return options.keyed ?? true; },
        elementAt: (pid: number, x: number, y: number) => { posted.push(["hit", pid, x, y]); return options.hit === undefined ? { window: "root", secure: false } : options.hit; },
        postClick: (pid: number, windowId: number, screen: unknown, local: unknown, button: string, clickState: number) => { posted.push([pid, windowId, screen, local, button, clickState]); options.afterPair?.(clickState); },
      });
      const input = { kind: "click", pid: 42, windowId: 7, window, identity: window, point: options.point ?? { x: 10, y: 20 }, button: options.button ?? "left", count: options.count ?? 1, promptOwners: ["com.apple.SecurityAgent"] };
      const run = () => runInNewContext(`${BACKGROUND_PROGRAM}\nrunBackground(native, input)`, { native: b.native, input });
      return { run, posted, touched, keyed, native: b.native, effects: b.effects };
    }

    it("posts one click at the screen and window-local point without reading controls", () => {
      const c = clicks();
      expect(c.run()).toEqual({ accepted: true, foregroundChanged: false, pointerChanged: false });
      expect(c.posted).toEqual([["hit", 42, 110, 120], [42, 7, { x: 110, y: 120 }, { x: 10, y: 20 }, "left", 1]]);
      expect(c.touched).toEqual(["describe"]);
    });

    it("makes the window its app's key window once, after the hit test and before the first click", () => {
      const c = clicks({ count: 2 });
      c.run();
      expect(c.keyed).toEqual([[42, 7, 1]]);
    });

    it("posts nothing when the app does not take the window as its key window", () => {
      const c = clicks({ keyed: false });
      expect(c.run).toThrow("[no-input] The app did not take the window as its key window");
      expect(c.posted).toEqual([["hit", 42, 110, 120]]);
    });

    it("posts a double click as two clicks with click states 1 then 2", () => {
      const c = clicks({ count: 2 });
      c.run();
      expect(c.posted.slice(1).map((p) => (p as unknown[])[5])).toEqual([1, 2]);
    });

    it("posts a right click with the right button", () => {
      const c = clicks({ button: "right" });
      c.run();
      expect((c.posted[1] as unknown[])[4]).toBe("right");
    });

    it("posts nothing when the point lies in another window", () => {
      const c = clicks({ hit: { window: "other-window", secure: false } });
      expect(c.run).toThrow("[no-input] The point is not inside the observed window");
      expect(c.posted).toHaveLength(1);
    });

    it("posts nothing when no control is found at the point", () => {
      const c = clicks({ hit: null });
      expect(c.run).toThrow("[no-input] The point is not inside the observed window");
    });

    it("posts nothing on a password field", () => {
      const c = clicks({ hit: { window: "root", secure: true } });
      expect(c.run).toThrow("[no-input] The point is on a password field");
      expect(c.posted).toHaveLength(1);
    });

    it("posts nothing when the point is outside the window size", () => {
      const c = clicks({ point: { x: 500, y: 20 } });
      expect(c.run).toThrow("[no-input] The point is outside the window");
      expect(c.posted).toEqual([]);
    });

    it("posts nothing when this macOS lacks the window-location call", () => {
      const c = clicks({ supported: false });
      expect(c.run).toThrow("[no-input] Background clicks are not supported on this macOS version");
      expect(c.posted).toEqual([]);
    });

    it("posts nothing when the window changed since it was read", () => {
      const c = clicks();
      c.native.windows = () => [{ ...window, title: "renamed" }];
      expect(c.run).toThrow("window changed");
      expect(c.posted).toEqual([]);
    });

    it("posts nothing while the user is active in the app", () => {
      const c = clicks();
      Object.assign(c.native, { userActive: () => true });
      expect(c.run).toThrow("user is active");
      expect(c.posted).toEqual([]);
    });

    it("posts nothing while Escape is held or a system prompt is on screen", () => {
      const escape = clicks();
      Object.assign(escape.native, { escapeHeld: () => true });
      expect(escape.run).toThrow("[no-input] You pressed Escape");
      expect(escape.posted).toEqual([]);
      const prompt = clicks();
      prompt.native.promptOnScreen = () => "com.apple.SecurityAgent";
      expect(prompt.run).toThrow("[no-input] A macOS system prompt");
      expect(prompt.posted).toEqual([]);
    });

    it("stops a double click after the first click when Escape is pressed and counts it", () => {
      let held = false;
      const c = clicks({ count: 2, afterPair: () => { held = true; } });
      Object.assign(c.native, { escapeHeld: () => held });
      expect(c.run).toThrow("You pressed Escape; clicking stopped after 1 of 2 clicks");
      expect(c.posted).toHaveLength(2);
    });
  });

  describe("gestures in a background window", () => {
    function gestures(gesture: Record<string, unknown>, options: { hit?: (x: number, y: number) => { window: string; secure: boolean } | null; supported?: boolean; keyed?: boolean; afterPost?: (count: number) => void } = {}) {
      const b = boundary();
      const posted: unknown[][] = [];
      const keyed: number[] = [];
      Object.assign(b.native, {
        same: (a: string, c: string) => a === c,
        clickCallsSupported: () => options.supported ?? true,
        makeKeyWindow: () => { keyed.push(posted.length); return options.keyed ?? true; },
        elementAt: (_pid: number, x: number, y: number) => (options.hit ? options.hit(x, y) : { window: "root", secure: false }),
        postMouse: (pid: number, windowId: number, type: number, screen: unknown, local: unknown, clickState: number) => { posted.push(["mouse", pid, windowId, type, screen, local, clickState]); options.afterPost?.(posted.length); },
        postScroll: (pid: number, windowId: number, screen: unknown, local: unknown, dy: number, dx: number) => { posted.push(["scroll", pid, windowId, screen, local, dy, dx]); options.afterPost?.(posted.length); },
      });
      const input = { kind: "gesture", pid: 42, windowId: 7, window, identity: window, gesture, promptOwners: ["com.apple.SecurityAgent"] };
      const run = () => runInNewContext(`${BACKGROUND_PROGRAM}\nrunBackground(native, input)`, { native: b.native, input });
      return { run, posted, keyed, native: b.native };
    }
    const scroll = { type: "scroll", point: { x: 10, y: 20 }, dy: -1, dx: 0, ticks: 3 };
    const drag = { type: "drag", from: { x: 10, y: 20 }, to: { x: 110, y: 120 } };

    it("posts one wheel step per tick at the screen and window-local point", () => {
      const g = gestures(scroll);
      expect(g.run()).toEqual({ accepted: true, foregroundChanged: false, pointerChanged: false });
      expect(g.posted).toEqual(Array(3).fill(["scroll", 42, 7, { x: 110, y: 120 }, { x: 10, y: 20 }, -1, 0]));
      expect(g.keyed).toEqual([]);
    });

    it("posts one pointer move for a hover", () => {
      const g = gestures({ type: "hover", point: { x: 10, y: 20 } });
      g.run();
      expect(g.posted).toEqual([["mouse", 42, 7, 5, { x: 110, y: 120 }, { x: 10, y: 20 }, 0]]);
    });

    it("drags with a key window, a button down, ten dragged steps and a button up at the end point", () => {
      const g = gestures(drag);
      g.run();
      expect(g.keyed).toEqual([0]);
      expect(g.posted.map((p) => p[3])).toEqual([1, ...Array(10).fill(6), 2]);
      expect(g.posted.at(-1)).toEqual(["mouse", 42, 7, 2, { x: 210, y: 220 }, { x: 110, y: 120 }, 1]);
    });

    it("releases the button and reports the steps when Escape stops a drag midway", () => {
      let held = false;
      const g = gestures(drag, { afterPost: (count) => { if (count === 4) held = true; } });
      Object.assign(g.native, { escapeHeld: () => held });
      expect(g.run).toThrow(/^You pressed Escape; dragging stopped after 3 of 10 steps and the button was released$/);
      expect(g.posted.at(-1)).toEqual(["mouse", 42, 7, 2, { x: 140, y: 150 }, { x: 40, y: 50 }, 1]);
    });

    it("releases the button and reports the steps when computer use is stopped during a drag", () => {
      let stop = false;
      const g = gestures(drag, { afterPost: (count) => { if (count === 3) stop = true; } });
      Object.assign(g.native, { stopRequested: () => stop });
      expect(g.run).toThrow(/^Computer use was stopped; dragging stopped after 2 of 10 steps and the button was released$/);
      expect(g.posted.at(-1)).toEqual(["mouse", 42, 7, 2, { x: 130, y: 140 }, { x: 30, y: 40 }, 1]);
    });

    it("releases the button where the drag stopped when posting a step fails", () => {
      const g = gestures(drag);
      const post = (g.native as unknown as { postMouse: (...args: unknown[]) => void }).postMouse;
      let sent = 0;
      Object.assign(g.native, { postMouse: (...args: unknown[]) => { if (args[2] === 6 && ++sent === 5) throw new Error("event source gone"); post(...args); } });
      expect(g.run).toThrow("event source gone");
      expect(g.posted.map((p) => p[3])).toEqual([1, 6, 6, 6, 6, 2]);
      expect(g.posted.at(-1)).toEqual(["mouse", 42, 7, 2, { x: 150, y: 160 }, { x: 50, y: 60 }, 1]);
    });

    it("stops a scroll midway and counts the steps sent", () => {
      let held = false;
      const g = gestures(scroll, { afterPost: () => { held = true; } });
      Object.assign(g.native, { escapeHeld: () => held });
      expect(g.run).toThrow(/^You pressed Escape; scrolling stopped after 1 of 3 steps$/);
    });

    it("posts nothing when either drag end lies in another window or on a password field", () => {
      const other = gestures(drag, { hit: (x) => (x > 200 ? { window: "other-window", secure: false } : { window: "root", secure: false }) });
      expect(other.run).toThrow("[no-input] The point is not inside the observed window");
      expect(other.posted).toEqual([]);
      const secure = gestures(scroll, { hit: () => ({ window: "root", secure: true }) });
      expect(secure.run).toThrow("[no-input] The point is on a password field");
      expect(secure.posted).toEqual([]);
    });

    it("posts nothing outside the window, without the macOS calls, or without the key window for a drag", () => {
      expect(gestures({ ...drag, to: { x: 500, y: 20 } }).run).toThrow("[no-input] The point is outside the window");
      expect(gestures(scroll, { supported: false }).run).toThrow("[no-input] Background gestures are not supported on this macOS version");
      const unkeyed = gestures(drag, { keyed: false });
      expect(unkeyed.run).toThrow("[no-input] The app did not take the window as its key window");
      expect(unkeyed.posted).toEqual([]);
    });

    it("posts nothing while a system prompt is on screen, the user is active, or the window changed", () => {
      const prompt = gestures(scroll);
      prompt.native.promptOnScreen = () => "com.apple.SecurityAgent";
      expect(prompt.run).toThrow("[no-input] A macOS system prompt");
      const active = gestures(scroll);
      Object.assign(active.native, { userActive: () => true });
      expect(active.run).toThrow("user is active");
      const moved = gestures(scroll);
      moved.native.windows = () => [{ ...window, title: "renamed" }];
      expect(moved.run).toThrow("window changed");
      expect([prompt, active, moved].flatMap((g) => g.posted)).toEqual([]);
    });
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

describe("native lifecycle state verification", () => {
  function adapter() {
    const changes: unknown[] = [];
    let minimized = false;
    let clock = 0;
    const bridge = {
      ObjC: { import() {}, bindFunction() {}, unwrap: (value: unknown) => value },
      Date: { now: () => { clock += 100; return clock; } },
      $: Object.assign((value: unknown) => value, {
        AXUIElementPerformAction: () => 0,
        NSRunningApplication: { runningApplicationWithProcessIdentifier: () => ({ isNil: () => false, activateWithOptions: () => false }) },
        NSRunLoop: { currentRunLoop: { runUntilDate() {} } },
        NSDate: { dateWithTimeIntervalSinceNow() {} },
      }),
      readAttribute: (_ref: unknown, name: string) => name === "AXMinimized" ? minimized : null,
      setAttribute: (_ref: unknown, name: string, value: boolean) => { changes.push([name, value]); minimized = value; return 0; },
    };
    const program = `${BACKGROUND_NATIVE}\naxAttribute=readAttribute; writable=function(){return false;}; backgroundNative.set=setAttribute; backgroundNative.userActive=function(){return false;}; backgroundNative;`;
    const native = runInNewContext(program, bridge);
    return { native, changes, bridge, setMinimized: (value: boolean) => { minimized = value; } };
  }

  it("reports partial effect when restore succeeds before activation fails", () => {
    const a = adapter();
    a.setMinimized(true);
    expect(() => a.native.manage("exact-window", 42, "focus")).toThrow("window may already have changed");
    expect(a.changes).toEqual([["AXMinimized", false]]);
  });

  it("times out read-only verification without repeating the mutation", () => {
    const a = adapter();
    a.native.set = (_ref: unknown, name: string, value: boolean) => { a.changes.push([name, value]); return 0; };
    expect(a.native.manage("exact-window", 42, "minimize")).toEqual({ accepted: true, verified: false });
    expect(a.changes).toEqual([["AXMinimized", true]]);
  });

  it("refuses native mutation when human activity is detected at the final boundary", () => {
    const a = adapter();
    a.native.userActive = () => true;
    expect(() => a.native.manage("exact-window", 42, "minimize")).toThrow("user is active");
    expect(a.changes).toEqual([]);
  });

  it("drops retained references that no longer belong to current accessibility windows", () => {
    const a = adapter();
    a.native.rememberRoot(window, "old-reference");
    a.native.roots = () => [];
    expect(a.native.retainedRoot(window)).toBeNull();
  });
});

describe("waking web content accessibility", () => {
  function bridge(settable: Record<string, boolean>) {
    const set: string[] = [];
    const context = {
      ObjC: { import() {}, bindFunction() {}, unwrap: (value: unknown) => value, castRefToObject: (value: unknown) => value },
      Ref: () => [false],
      $: Object.assign((value: unknown) => value, {
        NSRunningApplication: { runningApplicationWithProcessIdentifier: () => ({ isNil: () => false, launchDate: { isNil: () => false, timeIntervalSince1970: 1 } }) },
        AXUIElementCreateApplication: () => ({}),
        AXUIElementSetMessagingTimeout() {},
        AXUIElementIsAttributeSettable: (_app: unknown, name: string, flag: boolean[]) => { flag[0] = settable[name] === true; return 0; },
        AXUIElementCopyAttributeValue: () => 1,
        AXUIElementSetAttributeValue: (_app: unknown, name: string) => { set.push(name); return 0; },
        NSRunLoop: { currentRunLoop: { runUntilDate() {} } },
        NSDate: { dateWithTimeIntervalSinceNow() {} },
      }),
    };
    const native = runInNewContext(`${BACKGROUND_NATIVE}\nbackgroundNative;`, context);
    return { native, set };
  }

  it("prefers AXManualAccessibility and sets a process at most once", () => {
    const b = bridge({ AXManualAccessibility: true, AXEnhancedUserInterface: true });
    expect(b.native.wakeWebContent(42)).toBe("AXManualAccessibility");
    expect(b.native.wakeWebContent(42)).toBe(false);
    expect(b.set).toEqual(["AXManualAccessibility"]);
  });

  it("falls back to AXEnhancedUserInterface when the app takes only that", () => {
    const b = bridge({ AXEnhancedUserInterface: true });
    expect(b.native.wakeWebContent(43)).toBe("AXEnhancedUserInterface");
    expect(b.set).toEqual(["AXEnhancedUserInterface"]);
  });

  it("sets nothing when the app takes neither", () => {
    const b = bridge({});
    expect(b.native.wakeWebContent(44)).toBe(false);
    expect(b.set).toEqual([]);
  });
});
