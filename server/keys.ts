// macOS virtual key codes for the US ANSI layout. Names follow the xdotool spelling that
// computer-use models are trained on, compared lower-case with "_" removed ("Page_Down" -> "pagedown").
const KEY_CODES = new Map<string, number>([
  ["a", 0], ["s", 1], ["d", 2], ["f", 3], ["h", 4], ["g", 5], ["z", 6], ["x", 7], ["c", 8], ["v", 9],
  ["b", 11], ["q", 12], ["w", 13], ["e", 14], ["r", 15], ["y", 16], ["t", 17], ["1", 18], ["2", 19],
  ["3", 20], ["4", 21], ["6", 22], ["5", 23], ["=", 24], ["9", 25], ["7", 26], ["-", 27], ["8", 28],
  ["0", 29], ["]", 30], ["o", 31], ["u", 32], ["[", 33], ["i", 34], ["p", 35], ["l", 37], ["j", 38],
  ["'", 39], ["k", 40], [";", 41], ["\\", 42], [",", 43], ["/", 44], ["n", 45], ["m", 46], [".", 47],
  ["`", 50],
  ["return", 36], ["enter", 36], ["tab", 48], ["space", 49], ["backspace", 51], ["delete", 51],
  ["escape", 53], ["esc", 53], ["forwarddelete", 117], ["home", 115], ["end", 119], ["pageup", 116],
  ["pagedown", 121], ["left", 123], ["right", 124], ["down", 125], ["up", 126],
  ["f1", 122], ["f2", 120], ["f3", 99], ["f4", 118], ["f5", 96], ["f6", 97], ["f7", 98], ["f8", 100],
  ["f9", 101], ["f10", 109], ["f11", 103], ["f12", 111],
  ["f13", 105], ["f14", 107], ["f15", 113], ["f16", 106], ["f17", 64], ["f18", 79],
  ["f19", 80], ["f20", 90], ["help", 114],
  ["kpdecimal", 65], ["kpmultiply", 67], ["kpadd", 69], ["kpclear", 71],
  ["kpdivide", 75], ["kpenter", 76], ["kpsubtract", 78], ["kpequal", 81],
  ["kp0", 82], ["kp1", 83], ["kp2", 84], ["kp3", 85], ["kp4", 86],
  ["kp5", 87], ["kp6", 88], ["kp7", 89], ["kp8", 91], ["kp9", 92],
]);

// Shifted US ANSI symbols are physical key presses, not Unicode text insertion.
const SHIFTED_KEYS = new Map<string, string>([
  ["!", "1"], ["@", "2"], ["#", "3"], ["$", "4"], ["%", "5"], ["^", "6"],
  ["&", "7"], ["*", "8"], ["(", "9"], [")", "0"], ["_", "-"], ["+", "="],
  ["plus", "="], ["{", "["], ["}", "]"], ["|", "\\"], [":", ";"], ['"', "'"],
  ["<", ","], [">", "."], ["?", "/"], ["~", "`"],
]);

// Names for punctuation keys, as xdotool spells them without "_".
const PUNCTUATION_NAMES = new Map<string, string>([
  ["minus", "-"], ["equal", "="], ["grave", "`"], ["comma", ","], ["period", "."], ["slash", "/"],
  ["semicolon", ";"], ["apostrophe", "'"], ["backslash", "\\"], ["bracketleft", "["], ["bracketright", "]"],
]);

// CGEventFlags masks.
const COMMAND = 0x100000;
const SHIFT = 0x20000;
const CONTROL = 0x40000;
const OPTION = 0x80000;

const MODIFIER_FLAGS = new Map<string, number>([
  ["cmd", COMMAND], ["command", COMMAND], ["super", COMMAND], ["meta", COMMAND],
  ["shift", SHIFT],
  ["ctrl", CONTROL], ["control", CONTROL],
  ["option", OPTION], ["opt", OPTION], ["alt", OPTION],
]);

export type KeyCombo = { code: number; flags: number };

function normalise(name: string): string {
  return name.trim().toLowerCase().replaceAll("_", "");
}

export function modifierFlags(names: readonly string[]): number {
  let flags = 0;
  for (const name of names) {
    const flag = MODIFIER_FLAGS.get(normalise(name));
    if (flag === undefined) throw new Error(`Unknown modifier "${name}"; expected cmd, shift, option, or ctrl`);
    flags |= flag;
  }
  return flags;
}

// "cmd+shift+t": every part before the last is a modifier, the last is the key.
export function parseKeyCombo(combo: string): KeyCombo {
  const trimmed = combo.trim();
  const literalPlus = trimmed === "+" || trimmed.endsWith("++");
  const parts = literalPlus ? [...(trimmed === "+" ? [] : trimmed.slice(0, -2).split("+")), "+"] : trimmed.split("+");
  const keyName = parts.pop() ?? "";
  const normalised = PUNCTUATION_NAMES.get(normalise(keyName)) ?? normalise(keyName);
  // Preserve the literal underscore before normalising xdotool's separators.
  const shifted = SHIFTED_KEYS.get(keyName === "_" ? "_" : normalised);
  const code = KEY_CODES.get(shifted ?? normalised);
  if (code === undefined) throw new Error(`Unknown key "${keyName}" in "${combo}"; use names like a, Return, Tab, Escape, Page_Down, F5`);
  return { code, flags: modifierFlags(parts) | (shifted === undefined ? 0 : SHIFT) };
}

// cmd, ctrl, or option combos can be another app's global shortcut, which macOS hands to that app
// whichever app is in front.
export function canBeGlobalShortcut(combo: string, layout: "physical-us" | "current" = "physical-us"): boolean {
  return ((layout === "current" ? parseCurrentKeyCombo(combo) : parseKeyCombo(combo)).flags & (COMMAND | CONTROL | OPTION)) !== 0;
}

export function parseCurrentKeyCombo(combo: string): { key: string; flags: number; code?: number } {
  const trimmed = combo.trim();
  const plus = trimmed === "+" || trimmed.endsWith("++");
  const parts = plus ? [...(trimmed === "+" ? [] : trimmed.slice(0, -2).split("+")), "+"] : trimmed.split("+");
  const key = (parts.pop() ?? "").trim();
  const flags = modifierFlags(parts);
  if (/^[\u0000-\u001f\u007f]$/.test(key)) throw new Error("A control character is not a key; use its name, such as Escape or Return");
  if ([...key].length === 1) return { key, flags };
  if (normalise(key) === "plus") return { key: "+", flags };
  const punctuation = PUNCTUATION_NAMES.get(normalise(key));
  if (punctuation !== undefined) return { key: punctuation, flags };
  const physical = parseKeyCombo([...parts, key].join("+"));
  if (!/^(?:f(?:[1-9]|1\d|20)|kp[a-z0-9]+|return|enter|tab|space|backspace|delete|escape|esc|forwarddelete|home|end|pageup|pagedown|left|right|down|up|help)$/.test(normalise(key))) throw new Error("Current-layout printable keys require one character");
  return { key, flags, code: physical.code };
}

export function pressesEscape(combo: string, layout: "physical-us" | "current" = "physical-us"): boolean {
  return (layout === "current" ? parseCurrentKeyCombo(combo) : parseKeyCombo(combo)).code === KEY_CODES.get("escape");
}
