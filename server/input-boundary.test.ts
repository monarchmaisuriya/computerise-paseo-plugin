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
    expect(() => runInNewContext(`${SCRIPTS.keyboard}\nrun(['{"kind":"key","repeat":1,"code":0,"flags":0,"receiver":"com.apple.TextEdit","receiverPid":42,"sourceId":"old-layout"}']);`, context)).toThrow("input source changed");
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
    expect(() => runInNewContext(`${SCRIPTS.keyboard}\nrun(['{"kind":"key","repeat":3,"code":0,"flags":0,"receiver":"com.apple.TextEdit","receiverPid":42,"sourceId":"old-layout"}']);`, context)).toThrow("input source changed");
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
    expect(() => runInNewContext(`${SCRIPTS.keyboard}\nrun([JSON.stringify(input)]);`, context)).toThrow("stopped after 1 of 3");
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
    expect(() => runInNewContext(`${SCRIPTS.keyboard}\nrun([JSON.stringify({ kind: 'text', units: [65, 66, 67], receiver: 'com.apple.TextEdit' })]);`, context)).toThrow("typing stopped after 1 of 3 characters");
    expect(posts).toHaveLength(2);
  });
});
