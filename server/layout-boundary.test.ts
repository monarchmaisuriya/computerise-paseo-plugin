import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { SCRIPTS } from "./engine-scripts";

function resolver(translation: (code: number, flags: number) => string | null, sources = ["test.layout", "test.layout"], sourceType = "TISTypeKeyboardLayout") {
  let sourceReads = 0;
  const bridge = {
    ObjC: { import() {}, unwrap: (x: unknown) => x, castRefToObject: (x: unknown) => x },
    $: {
      TISCopyCurrentKeyboardInputSource: () => ({}), kTISPropertyInputSourceID: "id", kTISPropertyInputSourceType: "type", kTISTypeKeyboardLayout: "layout",
      TISGetInputSourceProperty: (_source: unknown, property: string) => property === "type" ? sourceType : sources[Math.min(sourceReads++, sources.length - 1)],
      NSEvent: { keyEventWithTypeLocationModifierFlagsTimestampWindowNumberContextCharactersCharactersIgnoringModifiersIsARepeatKeyCode: (...args: unknown[]) => ({
        isNil: () => false,
        charactersByApplyingModifiers: (flags: number) => {
          const value = translation(args[9] as number, flags);
          return value === null ? { isNil: () => true } : value;
        },
      }) },
    },
  };
  // ObjC strings expose isNil; model that without changing the production resolver.
  const context = { ...bridge, input: { key: "é", flags: 0x100000 } };
  const prelude = "String.prototype.isNil=function(){return false;};";
  return (input = context.input) => JSON.parse(runInNewContext(`${prelude}\n${SCRIPTS.resolveKey}\nrun([JSON.stringify(input)]);`, { ...context, input }));
}

describe("the actual current-layout native resolver", () => {
  it("resolves an alternative physical position from native layout data", () => {
    const run = resolver((code) => code === 12 ? "é" : "other");
    expect(run()).toEqual({ code: 12, flags: 0x100000, sourceId: "test.layout" });
  });

  it("adds Shift only when a native shifted mapping is needed", () => {
    const run = resolver((code, flags) => code === 3 && flags === 0x20000 ? "é" : "other");
    expect(run()).toEqual({ code: 3, flags: 0x120000, sourceId: "test.layout" });
  });

  it("refuses nil and multi-character translations rather than choosing a US key", () => {
    expect(() => resolver(() => null)()).toThrow("cannot resolve");
    expect(() => resolver(() => "ee")()).toThrow("cannot resolve");
  });

  it("refuses a source change during resolution", () => {
    expect(() => resolver((code) => code === 12 ? "é" : "other", ["old", "new"])()).toThrow("changed during shortcut resolution");
  });

  it("refuses composition input sources without attempting printable fallback", () => {
    expect(() => resolver(() => "é", ["input.method"], "input-mode")()).toThrow("composition input method");
  });
});
