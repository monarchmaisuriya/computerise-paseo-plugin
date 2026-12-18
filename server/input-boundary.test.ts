import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { SCRIPTS } from "./engine-scripts";

describe("the fixed input scripts at the macOS boundary", () => {
  it("refuses a current-layout key before posting when the input source changes", () => {
    const posts: unknown[] = [];
    const context = {
      ObjC: { import() {}, unwrap: (x: unknown) => x, castRefToObject: (x: unknown) => x },
      $: {
        NSRunLoop: { currentRunLoop: { runUntilDate() {} } }, NSDate: { dateWithTimeIntervalSinceNow() {} },
        NSWorkspace: { sharedWorkspace: { frontmostApplication: { isNil: () => false, bundleIdentifier: "com.apple.TextEdit", processIdentifier: 42 } } },
        TISCopyCurrentKeyboardInputSource: () => ({}), TISGetInputSourceProperty: () => "new-layout", kTISPropertyInputSourceID: "id",
        CGEventPost: (...args: unknown[]) => posts.push(args),
      },
    };
    expect(() => runInNewContext(`${SCRIPTS.keyboard}\npromptOnScreen = function () { return null; }; escapeHeld = function () { return false; }; secureFieldFocused = function () { return false; };\nrun(['{"kind":"key","repeat":1,"code":0,"flags":0,"receiver":"com.apple.TextEdit","receiverPid":42,"sourceId":"old-layout"}']);`, context)).toThrow("input source changed");
    expect(posts).toEqual([]);
  });

  it("stops remaining repeated key pairs when the input source changes", () => {
    const posts: unknown[] = [];
    let reads = 0;
    const context = { ObjC: { import() {}, unwrap: (x: unknown) => x, castRefToObject: (x: unknown) => x }, $: {
      NSRunLoop: { currentRunLoop: { runUntilDate() {} } }, NSDate: { dateWithTimeIntervalSinceNow() {} },
      NSWorkspace: { sharedWorkspace: { frontmostApplication: { isNil: () => false, bundleIdentifier: "com.apple.TextEdit", processIdentifier: 42 } } },
      TISCopyCurrentKeyboardInputSource: () => ({}), TISGetInputSourceProperty: () => ++reads === 1 ? "old-layout" : "new-layout", kTISPropertyInputSourceID: "id",
      CGEventCreateKeyboardEvent: () => ({}), CGEventSetFlags() {}, CGEventPost: (...args: unknown[]) => posts.push(args),
    }, delay() {} };
    expect(() => runInNewContext(`${SCRIPTS.keyboard}\npromptOnScreen = function () { return null; }; escapeHeld = function () { return false; }; secureFieldFocused = function () { return false; };\nrun(['{"kind":"key","repeat":3,"code":0,"flags":0,"receiver":"com.apple.TextEdit","receiverPid":42,"sourceId":"old-layout"}']);`, context)).toThrow("input source changed");
    expect(posts).toHaveLength(2);
  });
  it("posts no events when the native display layout differs from the immutable observation", () => {
    const posts: unknown[] = [];
    const script = `${SCRIPTS.pointer}\ndesktopDisplays = function () { return [{id:1,x:0,y:0,width:800,height:600,scale:1}]; };\nrun([JSON.stringify(input)]);`;
    expect(() => runInNewContext(script, {
      ObjC: { import() {} },
      $: { CGEventPost: (...args: unknown[]) => posts.push(args) },
      input: { action: "move", x: 50, y: 50, expect: [], layout: [{ id: 1, x: 0, y: 0, width: 800, height: 600, scale: 2 }] },
    })).toThrow("display layout changed before input");
    expect(posts).toEqual([]);
  });
  it.each(["text", "key"])("stops %s when another process of the same app comes forward", (kind) => {
    const posts: unknown[] = [];
    let reads = 0;
    const context = {
      ObjC: { import() {}, unwrap: (value: unknown) => value },
      Ref: () => ({}),
      delay() {},
      $: {
        NSRunLoop: { currentRunLoop: { runUntilDate() {} } },
        NSDate: { dateWithTimeIntervalSinceNow() {} },
        NSWorkspace: { sharedWorkspace: { get frontmostApplication() { reads += 1; return { isNil: () => false, bundleIdentifier: "com.apple.TextEdit", processIdentifier: reads === 1 ? 42 : 99 }; } } },
        CGEventCreateKeyboardEvent: () => ({}),
        CGEventKeyboardSetUnicodeString() {},
        CGEventSetFlags() {},
        CGEventPost: (...args: unknown[]) => posts.push(args),
      },
      input: { kind, units: [65, 66, 67], code: 0, flags: 0, repeat: 3, receiver: "com.apple.TextEdit", receiverPid: 42 },
    };
    expect(() => runInNewContext(`${SCRIPTS.keyboard}\npromptOnScreen = function () { return null; }; escapeHeld = function () { return false; }; secureFieldFocused = function () { return false; };\nrun([JSON.stringify(input)]);`, context)).toThrow("stopped after 1 of 3");
    expect(posts).toHaveLength(2);
  });

  it("posts no pointer events when the process changes within the same bundle", () => {
    const posts: unknown[] = [];
    const script = `${SCRIPTS.pointer}\nwindowOwnerAt = function () { return { pid: 99, bundleId: 'com.apple.TextEdit', within: [] }; };\nrun([JSON.stringify(input)]);`;
    expect(() => runInNewContext(script, {
      ObjC: { import() {} },
      $: { CGEventCreateMouseEvent: () => ({}), CGEventSetFlags() {}, CGEventPost: (...args: unknown[]) => posts.push(args), CGEventGetLocation: () => ({ x: 50, y: 50 }), CGEventCreate: () => ({}) },
      delay() {},
      input: { action: "move", x: 50, y: 50, expect: [{ x: 50, y: 50, pid: 42, bundleId: "com.apple.TextEdit", within: [] }] },
    })).toThrow("changed before the input");
    expect(posts).toEqual([]);
  });

  it("stops before the next typed character when the foreground app changes", () => {
    const posts: unknown[] = [];
    let reads = 0;
    const context = {
      ObjC: { import() {}, unwrap: (value: unknown) => value },
      Ref: () => ({}),
      delay() {},
      $: {
        NSRunLoop: { currentRunLoop: { runUntilDate() {} } },
        NSDate: { dateWithTimeIntervalSinceNow() {} },
        NSWorkspace: { sharedWorkspace: { get frontmostApplication() { reads += 1; return { isNil: () => false, bundleIdentifier: reads === 1 ? "com.apple.TextEdit" : "com.apple.Notes" }; } } },
        CGEventCreateKeyboardEvent: () => ({}),
        CGEventKeyboardSetUnicodeString() {},
        CGEventSetFlags() {},
        CGEventPost: (...args: unknown[]) => posts.push(args),
      },
    };
    expect(() => runInNewContext(`${SCRIPTS.keyboard}\npromptOnScreen = function () { return null; }; escapeHeld = function () { return false; }; secureFieldFocused = function () { return false; };\nrun([JSON.stringify({ kind: 'text', units: [65, 66, 67], receiver: 'com.apple.TextEdit' })]);`, context)).toThrow("typing stopped after 1 of 3 characters");
    expect(posts).toHaveLength(2);
  });

  function keyboardContext(prompt: () => string | null, posts: unknown[]) {
    return {
      ObjC: { import() {}, unwrap: (value: unknown) => value },
      Ref: () => ({}),
      delay() {},
      $: {
        NSRunLoop: { currentRunLoop: { runUntilDate() {} } },
        NSDate: { dateWithTimeIntervalSinceNow() {} },
        NSWorkspace: { sharedWorkspace: { frontmostApplication: { isNil: () => false, bundleIdentifier: "com.apple.TextEdit", processIdentifier: 42 } } },
        CGEventCreateKeyboardEvent: () => ({}),
        CGEventKeyboardSetUnicodeString() {},
        CGEventSetFlags() {},
        CGEventPost: (...args: unknown[]) => posts.push(args),
      },
      prompt,
    };
  }

  it.each(["text", "key"])("posts no %s while a macOS system prompt is on screen", (kind) => {
    const posts: unknown[] = [];
    const input = JSON.stringify({ kind, units: [65, 66], code: 0, flags: 0, repeat: 2, receiver: "com.apple.TextEdit", receiverPid: 42, promptOwners: ["com.apple.SecurityAgent"] });
    expect(() => runInNewContext(`${SCRIPTS.keyboard}\nescapeHeld = function () { return false; }; secureFieldFocused = function () { return false; };\npromptOnScreen = prompt;\nrun([${JSON.stringify(input)}]);`, keyboardContext(() => "com.apple.SecurityAgent", posts))).toThrow("[no-input] A macOS system prompt (com.apple.SecurityAgent) is on screen; no input was sent");
    expect(posts).toEqual([]);
  });

  it("stops typing at the next prompt check and counts what was typed", () => {
    const posts: unknown[] = [];
    let checks = 0;
    const input = JSON.stringify({ kind: "text", units: Array.from({ length: 25 }, () => 65), receiver: "com.apple.TextEdit", receiverPid: 42, promptOwners: ["com.apple.SecurityAgent"] });
    expect(() => runInNewContext(`${SCRIPTS.keyboard}\nescapeHeld = function () { return false; }; secureFieldFocused = function () { return false; };\npromptOnScreen = prompt;\nrun([${JSON.stringify(input)}]);`, keyboardContext(() => (++checks > 1 ? "com.apple.SecurityAgent" : null), posts))).toThrow("typing stopped after 10 of 25 characters");
    expect(posts).toHaveLength(20);
  });

  it("refuses keyboard input when the prompt list is missing", () => {
    const posts: unknown[] = [];
    const context = { ...keyboardContext(() => null, posts), $: { ...keyboardContext(() => null, posts).$, CGWindowListCopyWindowInfo: () => [] } };
    expect(() => runInNewContext(`${SCRIPTS.keyboard}\nescapeHeld = function () { return false; };\nrun(['{"kind":"text","units":[65],"receiver":"com.apple.TextEdit"}']);`, context)).toThrow("prompt list is missing");
    expect(posts).toEqual([]);
  });

  it("stops a drag at the first pointer event after a prompt opens", () => {
    const posts: unknown[] = [];
    let checks = 0;
    const script = `${SCRIPTS.pointer}\nwindowOwnerAt = function () { return { pid: 42, bundleId: 'com.apple.TextEdit', within: [] }; };\nescapeHeld = function () { return false; };\npromptOnScreen = prompt;\nrun([JSON.stringify(input)]);`;
    expect(() => runInNewContext(script, {
      ObjC: { import() {} },
      $: { CGEventCreateMouseEvent: () => ({}), CGEventSetFlags() {}, CGEventSetIntegerValueField() {}, CGEventPost: (...args: unknown[]) => posts.push(args), CGEventGetLocation: () => ({ x: 20, y: 20 }), CGEventCreate: () => ({}) },
      delay() {},
      prompt: () => (++checks > 3 ? "com.apple.SecurityAgent" : null),
      input: { action: "drag", from: { x: 10, y: 10 }, to: { x: 20, y: 20 }, promptOwners: ["com.apple.SecurityAgent"], expect: [{ x: 10, y: 10, pid: 42, bundleId: "com.apple.TextEdit", within: [] }, { x: 20, y: 20, pid: 42, bundleId: "com.apple.TextEdit", within: [] }] },
    })).toThrow("the gesture stopped after 3 pointer events");
    expect(posts).toHaveLength(3);
  });

  it.each(["text", "key"])("posts no %s while the physical Escape key is held", (kind) => {
    const posts: unknown[] = [];
    const input = JSON.stringify({ kind, units: [65], code: 0, flags: 0, repeat: 1, receiver: "com.apple.TextEdit", receiverPid: 42, promptOwners: ["com.apple.SecurityAgent"] });
    expect(() => runInNewContext(`${SCRIPTS.keyboard}\nescapeHeld = function () { return true; }; secureFieldFocused = function () { return false; };\npromptOnScreen = prompt;\nrun([${JSON.stringify(input)}]);`, keyboardContext(() => null, posts))).toThrow("[no-input] You pressed Escape; no input was sent");
    expect(posts).toEqual([]);
  });

  it("stops typing at the next key once Escape is held", () => {
    const posts: unknown[] = [];
    let reads = 0;
    const input = JSON.stringify({ kind: "text", units: [65, 66, 67], receiver: "com.apple.TextEdit", receiverPid: 42, promptOwners: ["com.apple.SecurityAgent"] });
    const context = { ...keyboardContext(() => null, posts), held: () => ++reads > 2 };
    expect(() => runInNewContext(`${SCRIPTS.keyboard}\nescapeHeld = held; secureFieldFocused = function () { return false; };\npromptOnScreen = prompt;\nrun([${JSON.stringify(input)}]);`, context)).toThrow("You pressed Escape; typing stopped after 2 of 3 characters");
    expect(posts).toHaveLength(4);
  });

  it.each(["text", "key"])("posts no %s into a focused password field outside Bypass", (kind) => {
    const posts: unknown[] = [];
    const input = JSON.stringify({ kind, units: [65], code: 0, flags: 0, repeat: 1, receiver: "com.apple.TextEdit", receiverPid: 42, promptOwners: ["com.apple.SecurityAgent"] });
    expect(() => runInNewContext(`${SCRIPTS.keyboard}\nescapeHeld = function () { return false; }; secureFieldFocused = function () { return true; };\npromptOnScreen = prompt;\nrun([${JSON.stringify(input)}]);`, keyboardContext(() => null, posts))).toThrow("[no-input] A password field has keyboard focus; no input was sent");
    expect(posts).toEqual([]);
  });

  it("types into a focused password field when Bypass allows it", () => {
    const posts: unknown[] = [];
    const input = JSON.stringify({ kind: "text", units: [65], receiver: "com.apple.TextEdit", receiverPid: 42, promptOwners: ["com.apple.SecurityAgent"], allowSecureField: true });
    runInNewContext(`${SCRIPTS.keyboard}\nescapeHeld = function () { return false; }; secureFieldFocused = function () { return true; };\npromptOnScreen = prompt;\nrun([${JSON.stringify(input)}]);`, keyboardContext(() => null, posts));
    expect(posts).toHaveLength(2);
  });

  it("stops a pointer gesture when Escape is held", () => {
    const posts: unknown[] = [];
    const script = `${SCRIPTS.pointer}\nwindowOwnerAt = function () { return { pid: 42, bundleId: 'com.apple.TextEdit', within: [] }; };\nescapeHeld = function () { return true; };\npromptOnScreen = function () { return null; };\nrun([JSON.stringify(input)]);`;
    expect(() => runInNewContext(script, {
      ObjC: { import() {} },
      $: { CGEventCreateMouseEvent: () => ({}), CGEventSetFlags() {}, CGEventPost: (...args: unknown[]) => posts.push(args), CGEventGetLocation: () => ({ x: 50, y: 50 }), CGEventCreate: () => ({}) },
      delay() {},
      input: { action: "move", x: 50, y: 50, promptOwners: ["com.apple.SecurityAgent"], expect: [{ x: 50, y: 50, pid: 42, bundleId: "com.apple.TextEdit", within: [] }] },
    })).toThrow("[no-input] You pressed Escape");
    expect(posts).toEqual([]);
  });
});
