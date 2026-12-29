import { describe, expect, it } from "vitest";
import { canBeGlobalShortcut, modifierFlags, parseCurrentKeyCombo, parseKeyCombo } from "./keys";

describe("reading a key combination", () => {
  it("keeps printable current-layout characters separate from physical US codes", () => {
    expect(parseCurrentKeyCombo("cmd+é")).toEqual({ key: "é", flags: 0x100000 });
    expect(parseCurrentKeyCombo("cmd++")).toEqual({ key: "+", flags: 0x100000 });
    expect(parseCurrentKeyCombo("ctrl+Return")).toEqual({ key: "Return", flags: 0x40000, code: 36 });
    expect(parseCurrentKeyCombo("cmd+ a")).toEqual({ key: "a", flags: 0x100000 });
    expect(parseCurrentKeyCombo("cmd+ !")).toEqual({ key: "!", flags: 0x100000 });
    expect(canBeGlobalShortcut("cmd+é", "current")).toBe(true);
    expect(() => parseCurrentKeyCombo("hyper+é")).toThrow("Unknown modifier");
  });
  it.each([
    ["+", 24, 0x20000], ["cmd++", 24, 0x120000], ["cmd+plus", 24, 0x120000],
    ["_", 27, 0x20000], ["?", 44, 0x20000], ["!", 18, 0x20000],
    ["ctrl+{", 33, 0x60000], ["option+~", 50, 0xa0000],
    ["F13", 105, 0], ["F20", 90, 0], ["KP_Enter", 76, 0],
    ["KP_Add", 69, 0], ["KP_9", 92, 0], ["Help", 114, 0],
  ])("supports the extended desktop key %s", (combo, code, flags) => {
    expect(parseKeyCombo(combo)).toEqual({ code, flags });
  });

  it.each([
    ["cmd+minus", 27, 0x100000], ["cmd+grave", 50, 0x100000], ["cmd+equal", 24, 0x100000],
    ["cmd+comma", 43, 0x100000], ["period", 47, 0], ["slash", 44, 0], ["semicolon", 41, 0],
    ["apostrophe", 39, 0], ["backslash", 42, 0], ["cmd+bracketleft", 33, 0x100000], ["cmd+bracket_right", 30, 0x100000],
  ])("accepts the punctuation name in %s", (combo, code, flags) => {
    expect(parseKeyCombo(combo)).toEqual({ code, flags });
  });

  it("reads a punctuation name as its character on the current layout", () => {
    expect(parseCurrentKeyCombo("cmd+minus")).toEqual({ key: "-", flags: 0x100000 });
  });

  it("keeps extended modifier shortcuts subject to Automatic approval", () => {
    expect(canBeGlobalShortcut("cmd++")).toBe(true);
    expect(canBeGlobalShortcut("ctrl+KP_Enter")).toBe(true);
    expect(canBeGlobalShortcut("+")).toBe(false);
    expect(() => parseKeyCombo("cmd+++ ")).toThrow();
    expect(() => parseKeyCombo("F21")).toThrow("Unknown key");
  });
  it("turns xdotool-style names into a macOS key code and modifier flags", () => {
    expect(parseKeyCombo("cmd+shift+t")).toEqual({ code: 17, flags: 0x100000 | 0x20000 });
    expect(parseKeyCombo("Return")).toEqual({ code: 36, flags: 0 });
    expect(parseKeyCombo("ctrl+Page_Down")).toEqual({ code: 121, flags: 0x40000 });
    expect(parseKeyCombo("alt+BackSpace")).toEqual({ code: 51, flags: 0x80000 });
  });

  it("refuses unknown keys and modifiers, naming them", () => {
    expect(() => parseKeyCombo("hyper+x")).toThrow('Unknown modifier "hyper"');
    expect(() => parseKeyCombo("cmd+launch")).toThrow('Unknown key "launch" in "cmd+launch"');
    expect(() => parseKeyCombo("cmd+")).toThrow('Unknown key "" in "cmd+"');
    expect(() => parseKeyCombo("")).toThrow('Unknown key ""');
    expect(() => parseKeyCombo("a+b")).toThrow('Unknown modifier "a"');
  });

  it("does not treat built-in object property names as keys", () => {
    expect(() => parseKeyCombo("constructor")).toThrow('Unknown key "constructor"');
    expect(() => modifierFlags(["toString"])).toThrow('Unknown modifier "toString"');
  });
});

it("refuses a control character as a current-layout key, because it would press Escape or Return unnoticed", () => {
  expect(() => parseCurrentKeyCombo("\u001b")).toThrow("control character");
});
