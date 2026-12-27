import { SYSTEM_PROMPT_OWNERS } from "../shared/blocks";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { MacEngine, type RunFile } from "./engine";
import { SCRIPTS, type ScriptName } from "./engine-scripts";
import { tempDir } from "./test-temp-dir";

type Call = { file: string; args: readonly string[] };

const DISPLAY = { width: 1512, height: 982, scale: 2 };
// The app a pointer action was checked against, which the pointer script checks again before posting.
const OWNER = { bundleId: "com.apple.TextEdit", within: [] };

function scriptName(args: readonly string[]): ScriptName {
  const entry = Object.entries(SCRIPTS).find(([, source]) => source === args[3]);
  if (!entry) throw new Error("osascript was called with a script that is not in SCRIPTS");
  return entry[0] as ScriptName;
}

function scriptInput(call: Call): Record<string, unknown> {
  return JSON.parse(call.args[4]);
}

// A stand-in for execFile that records every call and answers each script like macOS would.
const TEXTEDIT_WINDOW = { id: 7, x: 316, y: 159, width: 880, height: 448 };

function fakeMac(
  options: {
    trusted?: boolean;
    cursorAfter?: (input: Record<string, unknown>) => { x: number; y: number };
    windows?: (typeof TEXTEDIT_WINDOW)[];
    screenWindows?: unknown;
    front?: unknown;
    under?: unknown;
    app?: unknown;
    windowCaptureDenied?: boolean;
    displays?: unknown;
  } = {},
) {
  const calls: Call[] = [];
  const run: RunFile = async (file, args) => {
    calls.push({ file, args });
    if (file === "screencapture") {
      if (args.includes("-l") && options.windowCaptureDenied) throw Object.assign(new Error("failed"), { stderr: "could not create image from window" });
      await writeFile(args[args.length - 1], "raw-jpeg");
      return "";
    }
    if (file === "sips") {
      await writeFile(args[args.length - 1], "small-jpeg");
      return "";
    }
    if (file !== "osascript") return "";
    const input = JSON.parse(args[4]);
    switch (scriptName(args)) {
      case "status":
        return JSON.stringify({ trusted: options.trusted ?? true, cursor: { x: 5, y: 5 }, front: options.front ?? { name: "TextEdit", bundleId: "com.apple.TextEdit", pid: 42, within: [] }, display: DISPLAY, ...(options.displays ? { displays: options.displays } : {}) });
      case "windowAt":
        return JSON.stringify(options.under ?? null);
      case "resolveApp":
        return JSON.stringify(options.app ?? null);
      case "pointer": {
        const end = input.action === "drag" ? input.to : { x: input.x, y: input.y };
        return JSON.stringify(options.cursorAfter ? options.cursorAfter(input) : end);
      }
      case "keyboard":
        return JSON.stringify({ posted: true });
      case "windowsOf":
        return JSON.stringify(options.windows ?? [TEXTEDIT_WINDOW]);
      case "onScreenWindows":
        return JSON.stringify(options.screenWindows ?? [{ ...TEXTEDIT_WINDOW, bundleId: "com.apple.TextEdit", within: [] }]);
      case "compose":
        await writeFile(input.out, "composed-jpeg");
        return JSON.stringify({ written: true });
      case "promptAccessibility":
        return JSON.stringify({ trusted: options.trusted ?? true });
      case "background":
        if (input.kind === "list") return JSON.stringify({ windows: [BACKGROUND_WINDOW] });
        return JSON.stringify({ accepted: true, foregroundChanged: false, pointerChanged: false });
      default:
        throw new Error(`fakeMac has no answer for ${scriptName(args)}`);
    }
  };
  return { calls, run };
}

const BACKGROUND_WINDOW = { id: 7, pid: 42, instance: "42:1", name: "TextEdit", bundleId: "com.apple.TextEdit", within: [], title: "Notes", x: 316, y: 159, width: 880.5, height: 448 };
const FIELD = { role: "AXTextArea", label: null, identifier: null, enabled: true, expanded: null, value: "", fingerprint: null, truncated: false, selection: null, frame: null, orientation: null, secure: false, writable: true, focusable: true, actions: [] };

function engineOn(mac: ReturnType<typeof fakeMac>) {
  return new MacEngine({ run: mac.run, scratchDir: tempDir("computerise-engine-") });
}

describe("capture text recognition", () => {
  it("converts normalized bottom-left boxes to image-local top-left coordinates", async () => {
    const engine = new MacEngine({ run: async () => JSON.stringify({ cut: false, observations: [{ text: "Visible label", confidence: 0.9, x: 0.25, y: 0.25, width: 0.5, height: 0.5 }] }), scratchDir: tempDir("computerise-recognition-") });
    expect(await engine.recognizeCapture({ jpeg: Buffer.from("synthetic"), width: 200, height: 100 })).toEqual({ cut: false, observations: [{ text: "Visible label", confidence: 0.9, frame: [50, 25, 100, 50] }] });
  });

  it("preserves empty observations and duplicate Unicode labels", async () => {
    const run = async () => JSON.stringify({ cut: true, observations: [{ text: "保存🙂", confidence: 1, x: 0, y: 0, width: 1, height: 0.5 }, { text: "保存🙂", confidence: 1, x: 0, y: 0.5, width: 1, height: 0.5 }] });
    const engine = new MacEngine({ run, scratchDir: tempDir("computerise-recognition-") });
    expect(await engine.recognizeCapture({ jpeg: Buffer.from("synthetic"), width: 100, height: 100 })).toEqual({ cut: true, observations: [{ text: "保存🙂", confidence: 1, frame: [0, 50, 100, 50] }, { text: "保存🙂", confidence: 1, frame: [0, 0, 100, 50] }] });
    const empty = new MacEngine({ run: async () => '{"cut":false,"observations":[]}', scratchDir: tempDir("computerise-recognition-") });
    expect(await empty.recognizeCapture({ jpeg: Buffer.from("synthetic"), width: 100, height: 100 })).toEqual({ cut: false, observations: [] });
  });

  it.each([
    { width: 0, height: 100, jpeg: Buffer.from("x") },
    { width: 100, height: Number.NaN, jpeg: Buffer.from("x") },
    { width: 32769, height: 1, jpeg: Buffer.from("x") },
    { width: 10000, height: 10000, jpeg: Buffer.from("x") },
    { width: 100, height: 100, jpeg: Buffer.alloc(0) },
    { width: 100, height: 100, jpeg: Buffer.alloc(10 * 1024 * 1024 + 1) },
  ])("refuses invalid capture bounds before native recognition", async (capture) => {
    let nativeCalls = 0;
    const engine = new MacEngine({ run: async () => { nativeCalls++; return '{"cut":false,"observations":[]}'; }, scratchDir: tempDir("computerise-recognition-") });
    await expect(engine.recognizeCapture(capture)).rejects.toThrow();
    expect(nativeCalls).toBe(0);
  });

  it.each([
    { text: "label", confidence: 2, x: 0, y: 0, width: 1, height: 1 },
    { text: "label", confidence: 1, x: 0.5, y: 0, width: 1, height: 1 },
    { text: "label", confidence: 1, x: 0, y: 0, width: 0, height: 1 },
  ])("refuses malformed native recognition results", async (box) => {
    const engine = new MacEngine({ run: async () => JSON.stringify({ cut: false, observations: [box] }), scratchDir: tempDir("computerise-recognition-") });
    await expect(engine.recognizeCapture({ jpeg: Buffer.from("x"), width: 100, height: 100 })).rejects.toThrow("invalid result");
  });

  it("passes only capture bytes and propagates native failure", async () => {
    const root = tempDir("computerise-recognition-");
    let recognized: Buffer | undefined;
    const engine = new MacEngine({ run: async (_file, args) => { recognized = await readFile(JSON.parse(args[4]).file); throw new Error("private-screen-marker"); }, scratchDir: root });
    await expect(engine.recognizeCapture({ jpeg: Buffer.from("exact masked bytes"), width: 100, height: 100 })).rejects.toThrow("Capture text recognition failed");
    expect(recognized).toEqual(Buffer.from("exact masked bytes"));
    expect(await readdir(root)).toEqual([]);
  });

  it.each(["not-json private-screen-marker", '{"cut":false,"observations":"private-screen-marker"}'])("keeps malformed OCR content out of error messages", async (response) => {
    const engine = new MacEngine({ run: async () => response, scratchDir: tempDir("computerise-recognition-") });
    await expect(engine.recognizeCapture({ jpeg: Buffer.from("x"), width: 100, height: 100 })).rejects.toThrow(/^Capture text recognition failed or returned an invalid result; no recognized content was returned$/);
  });
});

describe("display-aware desktop operations", () => {
  const displays = [{ id: 1, x: 0, y: 0, ...DISPLAY }, { id: 2, x: -1920, y: -200, width: 1920, height: 1080, scale: 1 }];

  it("captures an explicit secondary display at its global origin", async () => {
    const mac = fakeMac({ displays });
    expect(await engineOn(mac).screenshot(null, [], 2)).toMatchObject({ width: 1920, height: 1080 });
    expect(mac.calls.find((call) => call.file === "screencapture")?.args.slice(0, 3)).toEqual(["-x", "-R", "-1920,-200,1920,1080"]);
  });

  it("uses the selected display scale for zoom and preserves global mask coordinates", async () => {
    const mac = fakeMac({ displays });
    expect(await engineOn(mac).zoom([-200, 0, -100, 100], null, [{ x: -190, y: 10, width: 20, height: 20 }], 2)).toMatchObject({ width: 100, height: 100 });
    const compose = mac.calls.find((call) => call.file === "osascript" && scriptName(call.args) === "compose");
    expect(scriptInput(compose!)).toMatchObject({ region: [-200, 0, -100, 100], scale: 1, hide: [{ x: -190, y: 10, width: 20, height: 20 }] });
  });

  it("allows active negative-origin points and passes layout to the native boundary", async () => {
    const mac = fakeMac({ displays });
    await engineOn(mac).move({ x: -100, y: 20 }, OWNER);
    const pointer = mac.calls.find((call) => call.file === "osascript" && scriptName(call.args) === "pointer");
    expect(scriptInput(pointer!)).toMatchObject({ x: -100, y: 20, layout: displays });
  });

  it("never falls back when an explicit display is absent", async () => {
    const mac = fakeMac({ displays });
    await expect(engineOn(mac).screenshot(null, [], 99)).rejects.toThrow("not active");
    expect(mac.calls.some((call) => call.file === "screencapture")).toBe(false);
  });

  it("refuses a late layout change rather than replacing an observed pointer layout", async () => {
    const mac = fakeMac({ displays: [displays[0]] });
    await expect(engineOn(mac).move({ x: 100, y: 20 }, { ...OWNER, layout: displays })).rejects.toThrow("layout changed since observation");
    expect(mac.calls.some((call) => call.file === "osascript" && scriptName(call.args) === "pointer")).toBe(false);
  });

  it("refuses capture when display layout changes during native capture", async () => {
    const options = { displays };
    const mac = fakeMac(options);
    const run: RunFile = async (...args) => { const result = await mac.run(...args); if (args[0] === "screencapture") options.displays = [displays[0]]; return result; };
    const engine = new MacEngine({ run, scratchDir: tempDir("computerise-displays-") });
    await expect(engine.screenshot(null, [], 2)).rejects.toThrow("layout changed");
  });
});

describe("passing model text to macOS", () => {
  it("sends typed text as one JSON argv entry to a fixed script, so quotes and $(...) are typed, never run", async () => {
    const mac = fakeMac();
    const text = 'He said "hi" \\ $(touch /tmp/pwned) `id` \' ; rm -rf ~\n 🙂';
    await engineOn(mac).type(text, "com.apple.TextEdit");
    const keyboard = mac.calls.filter((call) => call.file === "osascript" && scriptName(call.args) === "keyboard");
    expect(keyboard).toHaveLength(1);
    expect(keyboard[0].args).toHaveLength(5);
    expect(keyboard[0].args.slice(0, 4)).toEqual(["-l", "JavaScript", "-e", SCRIPTS.keyboard]);
    expect(scriptInput(keyboard[0]).receiver).toBe("com.apple.TextEdit");
    const units = scriptInput(keyboard[0]).units as number[];
    expect(String.fromCharCode(...units)).toBe(text);
    for (const source of Object.values(SCRIPTS)) expect(source).not.toContain("pwned");
  });

  it("refuses empty text and text over 2000 UTF-16 units before touching macOS", async () => {
    const mac = fakeMac();
    const engine = engineOn(mac);
    await expect(engine.type("", "com.apple.TextEdit")).rejects.toThrow("Expected 1 to 2000 characters to type, got 0");
    await expect(engine.type("x".repeat(2001), "com.apple.TextEdit")).rejects.toThrow("Expected 1 to 2000 characters to type, got 2001");
    expect(mac.calls).toHaveLength(0);
  });

  it("opens the resolved app bundle by its absolute path, after validating its bundle id", async () => {
    const mac = fakeMac();
    const engine = engineOn(mac);
    await engine.openApp({ bundleId: "com.apple.TextEdit", path: "/System/Applications/TextEdit.app", within: [] });
    expect(mac.calls).toEqual([{ file: "open", args: ["-a", "/System/Applications/TextEdit.app"] }]);
    await expect(engine.openApp({ bundleId: "x; rm -rf ~", path: "/Applications/X.app", within: [] })).rejects.toThrow('Expected a bundle id like com.apple.TextEdit, got "x; rm -rf ~"');
    await expect(engine.openApp({ bundleId: "dev.test.app", path: "-a", within: [] })).rejects.toThrow('Expected an absolute .app path, got "-a"');
    await expect(engine.openApp({ bundleId: "dev.test.app", path: "relative/X.app", within: [] })).rejects.toThrow("Expected an absolute .app path");
    expect(mac.calls).toHaveLength(1);
  });
});

describe("identifying apps", () => {
  const helper = { name: "PasswordsMenuBarExtra", bundleId: "com.apple.Passwords.MenuBarExtra", pid: 46, within: ["com.apple.Passwords"] };
  const window = { ...TEXTEDIT_WINDOW, bundleId: helper.bundleId, within: helper.within };
  const app = { bundleId: helper.bundleId, path: "/System/Applications/Passwords.app/Contents/Library/LoginItems/PasswordsMenuBarExtra.app", within: helper.within };

  it("reports the apps whose bundles contain the front app, the window under a point, each on-screen window, and an app opened by name", async () => {
    const engine = engineOn(fakeMac({ front: helper, under: { ...helper, layer: 0 }, screenWindows: [window], app }));
    expect((await engine.status()).front).toEqual(helper);
    expect(await engine.windowAt({ x: 10, y: 20 })).toEqual({ ...helper, layer: 0 });
    expect(await engine.onScreenWindows()).toEqual([window]);
    expect(await engine.resolveApp("PasswordsMenuBarExtra")).toEqual(app);
  });

  it("refuses an app's identity that does not say which apps contain it", async () => {
    const { within: _front, ...bareFront } = helper;
    const { within: _window, ...bareWindow } = window;
    const { within: _app, ...bareApp } = app;
    await expect(engineOn(fakeMac({ front: bareFront })).status()).rejects.toThrow("The status script returned an unexpected shape");
    await expect(engineOn(fakeMac({ under: { ...bareFront, layer: 0 } })).windowAt({ x: 10, y: 20 })).rejects.toThrow("The windowAt script returned an unexpected shape");
    await expect(engineOn(fakeMac({ screenWindows: [bareWindow] })).onScreenWindows()).rejects.toThrow("The onScreenWindows script returned an unexpected shape");
    await expect(engineOn(fakeMac({ app: bareApp })).resolveApp("PasswordsMenuBarExtra")).rejects.toThrow("The resolveApp script returned an unexpected shape");
  });
});

describe("pointer and keyboard actions", () => {
  it("binds current-layout resolution to the posted keyboard request", async () => {
    const calls: { name: string; input: object }[] = [];
    const engine = new MacEngine({ run: async () => "", scratchDir: tempDir("computerise-current-key-"), scripts: {
      run: async (name, input) => {
        calls.push({ name, input });
        if (name === "status") return JSON.stringify({ trusted: true, cursor: { x: 5, y: 5 }, front: null, display: DISPLAY });
        if (name === "resolveKey") return '{"code":12,"flags":1048576,"sourceId":"test.layout"}';
        return '{"posted":true}';
      },
    } });
    await engine.key("cmd+é", 1, "com.apple.TextEdit", 42, "current");
    expect(calls.find((call) => call.name === "resolveKey")?.input).toEqual({ key: "é", flags: 0x100000 });
    expect(calls.find((call) => call.name === "keyboard")?.input).toEqual({ kind: "key", code: 12, flags: 0x100000, repeat: 1, receiver: "com.apple.TextEdit", receiverPid: 42, promptOwners: [...SYSTEM_PROMPT_OWNERS], sourceId: "test.layout" });
  });
  it("carries the checked keyboard process into text and key scripts", async () => {
    const mac = fakeMac();
    const engine = engineOn(mac);
    await engine.type("hello", "com.apple.TextEdit", 42);
    await engine.key("Return", 1, "com.apple.TextEdit", 42);
    expect(mac.calls.filter((call) => call.file === "osascript" && scriptName(call.args) === "keyboard").map((call) => scriptInput(call).receiverPid)).toEqual([42, 42]);
  });

  it("refuses invalid keyboard process ids before touching macOS", async () => {
    const mac = fakeMac();
    const engine = engineOn(mac);
    await expect(engine.type("hello", "com.apple.TextEdit", 0)).rejects.toThrow("Expected receiver process id");
    await expect(engine.key("Return", 1, "com.apple.TextEdit", -1)).rejects.toThrow("Expected receiver process id");
    await expect(engine.type("hello", "com.apple.TextEdit", 1.5)).rejects.toThrow("Expected receiver process id");
    await expect(engine.key("Return", 1, "com.apple.TextEdit", Number.NaN)).rejects.toThrow("Expected receiver process id");
    expect(mac.calls).toEqual([]);
  });
  it("preserves the checked process identity through the pointer request", async () => {
    const mac = fakeMac();
    await engineOn(mac).move({ x: 400, y: 220 }, { ...OWNER, pid: 42 });
    const pointer = mac.calls.find((call) => call.file === "osascript" && scriptName(call.args) === "pointer");
    expect(scriptInput(pointer!).expect).toEqual([{ x: 400, y: 220, bundleId: "com.apple.TextEdit", within: [], pid: 42 }]);
  });
  it("clicks with the button, count, and modifier flags it was given", async () => {
    const mac = fakeMac();
    await engineOn(mac).click({ x: 400, y: 220 }, { button: "right", count: 2, modifiers: ["cmd", "shift"] }, OWNER);
    const pointer = mac.calls.find((call) => call.file === "osascript" && scriptName(call.args) === "pointer");
    expect(scriptInput(pointer!)).toEqual({ action: "click", x: 400, y: 220, button: 1, count: 2, flags: 0x100000 | 0x20000, promptOwners: [...SYSTEM_PROMPT_OWNERS], expect: [{ x: 400, y: 220, ...OWNER }] });
  });

  it("refuses every input action when Paseo lacks Accessibility, before posting anything", async () => {
    const mac = fakeMac({ trusted: false });
    const engine = engineOn(mac);
    const actions = [
      () => engine.click({ x: 10, y: 10 }, { button: "left", count: 1, modifiers: [] }, OWNER),
      () => engine.move({ x: 10, y: 10 }, OWNER),
      () => engine.drag({ x: 10, y: 10 }, { x: 20, y: 20 }, { from: OWNER, to: OWNER }),
      () => engine.scroll({ x: 10, y: 10 }, "down", 3, OWNER),
      () => engine.type("hello", "com.apple.TextEdit"),
      () => engine.key("cmd+s", 1, "com.apple.TextEdit"),
    ];
    for (const action of actions) await expect(action()).rejects.toThrow("Paseo needs Accessibility");
    expect(mac.calls.every((call) => scriptName(call.args) === "status")).toBe(true);
  });

  it("refuses points off the main display instead of clamping them", async () => {
    const mac = fakeMac();
    const engine = engineOn(mac);
    await expect(engine.move({ x: 1512, y: 10 }, OWNER)).rejects.toThrow("The point (1512, 10) is outside the main display (1512 x 982 points)");
    await expect(engine.move({ x: -1, y: 10 }, OWNER)).rejects.toThrow("outside the main display");
    await expect(engine.move({ x: Number.NaN, y: 10 }, OWNER)).rejects.toThrow("Expected finite coordinates for the point, got (NaN, 10)");
    await expect(engine.drag({ x: 10, y: 10 }, { x: 10, y: 982 }, { from: OWNER, to: OWNER })).rejects.toThrow("The drag end (10, 982) is outside the main display");
    expect(mac.calls.some((call) => scriptName(call.args) === "pointer")).toBe(false);
  });

  it("reports failure when the pointer did not end where the action put it", async () => {
    const mac = fakeMac({ cursorAfter: () => ({ x: 0, y: 0 }) });
    await expect(engineOn(mac).click({ x: 400, y: 220 }, { button: "left", count: 1, modifiers: [] }, OWNER)).rejects.toThrow(
      "The pointer is at (0, 0) after the action, not (400, 220); macOS dropped the input",
    );
  });

  it("asks the pointer script to check both ends of a drag before pressing", async () => {
    const mac = fakeMac();
    const elsewhere = { bundleId: "com.apple.Notes", within: [] };
    await engineOn(mac).drag({ x: 10, y: 10 }, { x: 20, y: 20 }, { from: OWNER, to: elsewhere });
    const pointer = mac.calls.find((call) => call.file === "osascript" && scriptName(call.args) === "pointer");
    expect(scriptInput(pointer!).expect).toEqual([{ x: 10, y: 10, ...OWNER }, { x: 20, y: 20, ...elsewhere }]);
  });

  it("scrolls by signed wheel ticks for each direction", async () => {
    const mac = fakeMac();
    const engine = engineOn(mac);
    await engine.scroll({ x: 50, y: 60 }, "down", 4, OWNER);
    await engine.scroll({ x: 50, y: 60 }, "left", 2, OWNER);
    const inputs = mac.calls.filter((call) => scriptName(call.args) === "pointer").map(scriptInput);
    expect(inputs).toEqual([
      { action: "scroll", x: 50, y: 60, dy: -1, dx: 0, ticks: 4, promptOwners: [...SYSTEM_PROMPT_OWNERS], expect: [{ x: 50, y: 60, ...OWNER }] },
      { action: "scroll", x: 50, y: 60, dy: 0, dx: 1, ticks: 2, promptOwners: [...SYSTEM_PROMPT_OWNERS], expect: [{ x: 50, y: 60, ...OWNER }] },
    ]);
  });

  it("refuses counts, repeats, and amounts outside their ranges", async () => {
    const engine = engineOn(fakeMac());
    await expect(engine.click({ x: 1, y: 1 }, { button: "left", count: 4, modifiers: [] }, OWNER)).rejects.toThrow("Expected click count 1 to 3, got 4");
    await expect(engine.key("a", 0, "com.apple.TextEdit")).rejects.toThrow("Expected key repeat 1 to 100, got 0");
    await expect(engine.scroll({ x: 1, y: 1 }, "up", 101, OWNER)).rejects.toThrow("Expected scroll amount 1 to 100, got 101");
    await expect(engine.uiSnapshot(42, 401)).rejects.toThrow("Expected max elements 1 to 400, got 401");
  });

  it("presses a parsed key combination the given number of times", async () => {
    const mac = fakeMac();
    await engineOn(mac).key("cmd+shift+t", 3, "com.apple.TextEdit");
    const keyboard = mac.calls.find((call) => scriptName(call.args) === "keyboard");
    expect(scriptInput(keyboard!)).toEqual({ kind: "key", code: 17, flags: 0x100000 | 0x20000, repeat: 3, receiver: "com.apple.TextEdit", promptOwners: [...SYSTEM_PROMPT_OWNERS] });
  });
});

describe("capturing the screen", () => {
  it("captures the main display without sound and scales it to point size, then deletes the files", async () => {
    const mac = fakeMac();
    const scratchDir = tempDir("computerise-shot-");
    const shot = await new MacEngine({ run: mac.run, scratchDir }).screenshot();
    expect(shot).toEqual({ jpeg: Buffer.from("small-jpeg"), width: 1512, height: 982 });
    const capture = mac.calls.find((call) => call.file === "screencapture")!;
    const sips = mac.calls.find((call) => call.file === "sips")!;
    const raw = capture.args[capture.args.length - 1];
    expect(capture.args).toEqual(["-x", "-m", "-t", "jpg", raw]);
    expect(sips.args).toEqual(["--resampleWidth", "1512", "-s", "formatOptions", "70", raw, "--out", sips.args[7]]);
    expect(existsSync(raw)).toBe(false);
    expect(existsSync(sips.args[7])).toBe(false);
  });

  it("zooms into an integer region on the display at full pixel resolution", async () => {
    const mac = fakeMac();
    const engine = engineOn(mac);
    const shot = await engine.zoom([100, 100, 300, 200]);
    expect(shot).toEqual({ jpeg: Buffer.from("raw-jpeg"), width: 400, height: 200 });
    const capture = mac.calls.find((call) => call.file === "screencapture")!;
    expect(capture.args.slice(0, 4)).toEqual(["-x", "-R", "100,100,200,100", "-t"]);
    expect(mac.calls.some((call) => call.file === "sips")).toBe(false);
    await expect(engine.zoom([300, 100, 100, 200])).rejects.toThrow("Expected a region [x0, y0, x1, y1] with x0 < x1 and y0 < y1");
    await expect(engine.zoom([0, 0, 1513, 10])).rejects.toThrow("outside the main display");
    await expect(engine.zoom([0.5, 0, 10, 10])).rejects.toThrow("Expected whole-point region coordinates");
  });

  it("shows only one app's windows, at their screen positions, when given its process id", async () => {
    const mac = fakeMac();
    const engine = engineOn(mac);
    const shot = await engine.screenshot(42);
    expect(shot).toEqual({ jpeg: Buffer.from("composed-jpeg"), width: 1512, height: 982 });
    const listed = mac.calls.filter((call) => call.file === "osascript" && scriptName(call.args) === "windowsOf").map(scriptInput);
    expect(listed).toEqual([{ pid: 42 }]);
    const captures = mac.calls.filter((call) => call.file === "screencapture");
    expect(captures.map((call) => call.args.slice(0, -1))).toEqual([["-x", "-o", "-l", "7", "-t", "png"]]);
    const windowFile = captures[0].args.at(-1) as string;
    const composed = mac.calls.filter((call) => call.file === "osascript" && scriptName(call.args) === "compose").map(scriptInput);
    expect(composed).toEqual([{ region: [0, 0, 1512, 982], scale: 1, out: expect.any(String), layers: [{ file: windowFile, x: 316, y: 159, width: 880, height: 448 }], hide: [] }]);
    expect(existsSync(composed[0].out as string)).toBe(false);
    expect(existsSync(windowFile)).toBe(false);
    expect(mac.calls.some((call) => call.file === "sips")).toBe(false);

    const zoomed = await engine.zoom([100, 100, 300, 200], 42);
    expect(zoomed).toEqual({ jpeg: Buffer.from("composed-jpeg"), width: 400, height: 200 });
    expect(scriptInput(mac.calls.filter((call) => call.file === "osascript" && scriptName(call.args) === "compose")[1])).toMatchObject({ region: [100, 100, 300, 200], scale: 2 });
  });

  it("lists every on-screen window with its app, and refuses a list of another shape", async () => {
    const window = { id: 9, bundleId: "com.1password.1password", within: [], x: 10, y: 20, width: 300, height: 200 };
    expect(await engineOn(fakeMac({ screenWindows: [window, { ...window, id: 10, bundleId: null }] })).onScreenWindows()).toEqual([window, { ...window, id: 10, bundleId: null }]);
    await expect(engineOn(fakeMac({ screenWindows: [{ id: 9 }] })).onScreenWindows()).rejects.toThrow("The onScreenWindows script returned an unexpected shape");
  });

  it("paints the given rectangles black over a display capture at point size, without sips, then deletes the files", async () => {
    const mac = fakeMac();
    const hide = [{ x: 10, y: 20, width: 300, height: 200 }];
    const shot = await engineOn(mac).screenshot(null, hide);
    expect(shot).toEqual({ jpeg: Buffer.from("composed-jpeg"), width: 1512, height: 982 });
    const capture = mac.calls.find((call) => call.file === "screencapture")!;
    const raw = capture.args.at(-1) as string;
    expect(capture.args).toEqual(["-x", "-m", "-t", "jpg", raw]);
    const composed = mac.calls.filter((call) => call.file === "osascript" && scriptName(call.args) === "compose").map(scriptInput);
    expect(composed).toEqual([{ region: [0, 0, 1512, 982], scale: 1, out: expect.any(String), layers: [{ file: raw, x: 0, y: 0, width: 1512, height: 982 }], hide }]);
    expect(mac.calls.some((call) => call.file === "sips")).toBe(false);
    expect(existsSync(raw)).toBe(false);
    expect(existsSync(composed[0].out as string)).toBe(false);
  });

  it("paints the given rectangles black over a zoomed region at full pixel resolution", async () => {
    const mac = fakeMac();
    const hide = [{ x: 10, y: 20, width: 300, height: 200 }];
    const shot = await engineOn(mac).zoom([100, 100, 300, 200], null, hide);
    expect(shot).toEqual({ jpeg: Buffer.from("composed-jpeg"), width: 400, height: 200 });
    const capture = mac.calls.find((call) => call.file === "screencapture")!;
    expect(capture.args.slice(0, 3)).toEqual(["-x", "-R", "100,100,200,100"]);
    const composed = mac.calls.filter((call) => call.file === "osascript" && scriptName(call.args) === "compose").map(scriptInput);
    expect(composed).toEqual([{ region: [100, 100, 300, 200], scale: 2, out: expect.any(String), layers: [{ file: capture.args.at(-1), x: 100, y: 100, width: 200, height: 100 }], hide }]);
  });

  it("never falls back to the full display when one app's windows cannot be captured", async () => {
    const denied = fakeMac({ windowCaptureDenied: true });
    const blank = engineOn(denied);
    await expect(blank.screenshot(42)).rejects.toThrow("Could not capture window 7 of the front app (could not create image from window): it closed, or Paseo lacks Screen Recording");
    expect(blank.screenRecording()).toBe("unknown");
    expect(denied.calls.some((call) => call.file === "screencapture" && call.args.includes("-m"))).toBe(false);
    const windowless = fakeMac({ windows: [] });
    await expect(engineOn(windowless).screenshot(42)).rejects.toThrow("The front app has no windows on screen to show");
    expect(windowless.calls.some((call) => call.file === "screencapture")).toBe(false);
  });

  it("remembers whether the last capture showed Screen Recording granted or missing", async () => {
    const mac = fakeMac();
    const engine = engineOn(mac);
    expect(engine.screenRecording()).toBe("unknown");
    await engine.screenshot();
    expect(engine.screenRecording()).toBe("granted");
    const denied = new MacEngine({
      run: async (file, args, timeoutMs) => {
        if (file === "screencapture") throw Object.assign(new Error("failed"), { stderr: "could not create image from display" });
        return mac.run(file, args, timeoutMs);
      },
      scratchDir: tempDir("computerise-deny-"),
    });
    await expect(denied.screenshot()).rejects.toThrow("Paseo needs Screen Recording");
    expect(denied.screenRecording()).toBe("missing");
  });

  it("checks Screen Recording with a one-point capture of the menu bar corner, deleting it, and reports missing without throwing", async () => {
    const mac = fakeMac();
    const engine = engineOn(mac);
    expect(await engine.checkScreenRecording()).toBe("granted");
    const capture = mac.calls.find((call) => call.file === "screencapture")!;
    expect(capture.args).toEqual(["-x", "-R", "0,0,1,1", "-t", "jpg", capture.args[5]]);
    expect(existsSync(capture.args[5])).toBe(false);
    const denied = new MacEngine({
      run: async (file, args, timeoutMs) => {
        if (file === "screencapture") throw Object.assign(new Error("failed"), { stderr: "could not create image from display" });
        return mac.run(file, args, timeoutMs);
      },
      scratchDir: tempDir("computerise-deny-"),
    });
    expect(await denied.checkScreenRecording()).toBe("missing");
  });

  it("opens only the fixed System Settings panes and asks macOS for the Accessibility prompt", async () => {
    const mac = fakeMac({ trusted: false });
    const engine = engineOn(mac);
    await engine.openPrivacySettings("accessibility");
    await engine.openPrivacySettings("screen-recording");
    expect(mac.calls.filter((call) => call.file === "open").map((call) => call.args)).toEqual([
      ["x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"],
      ["x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"],
    ]);
    expect(await engine.promptAccessibility()).toBe(false);
  });

  it("names the Screen Recording permission when macOS refuses the capture", async () => {
    const run: RunFile = async (file, args) => {
      if (file === "screencapture") throw Object.assign(new Error("Command failed"), { stderr: "could not create image from display\n" });
      return fakeMac().run(file, args, 0);
    };
    await expect(new MacEngine({ run, scratchDir: tempDir("computerise-deny-") }).screenshot()).rejects.toThrow("Paseo needs Screen Recording");
  });
});

describe("script output", () => {
  it("names the script when it prints something that is not the expected JSON", async () => {
    const run: RunFile = async () => "execution error: oops";
    await expect(new MacEngine({ run, scratchDir: tempDir("computerise-bad-") }).status()).rejects.toThrow('The status script printed "execution error: oops", not JSON');
  });
});

describe.runIf(process.platform === "darwin")("the JXA scripts", () => {
  it.each(Object.keys(SCRIPTS) as ScriptName[])("%s compiles", async (name) => {
    const out = join(tempDir("computerise-osa-"), `${name}.scpt`);
    await promisify(execFile)("osacompile", ["-l", "JavaScript", "-e", SCRIPTS[name], "-o", out]);
    expect(existsSync(out)).toBe(true);
  });
});

describe("background windows", () => {
  const state = { window: BACKGROUND_WINDOW, elements: [FIELD], cut: false, offset: 0, includeMenus: false, woke: false, wokeWith: null };

  it("sends typed text to the observed control as one keys request, one event per unit", async () => {
    const mac = fakeMac();
    await engineOn(mac).backgroundKeys(state, 1, { text: "Hé" });
    const input = scriptInput(mac.calls.find((call) => call.file === "osascript" && scriptName(call.args) === "background")!);
    expect(input).toMatchObject({ kind: "keys", pid: 42, windowId: 7, element: 1, expected: FIELD, events: [{ code: 0, flags: 0, unit: 72 }, { code: 0, flags: 0, unit: 233 }], promptOwners: [...SYSTEM_PROMPT_OWNERS] });
  });

  it("sends a click as one click request for the observed window and refuses a third click before touching macOS", async () => {
    const mac = fakeMac();
    const engine = engineOn(mac);
    await engine.backgroundClick(state, { x: 10, y: 20 }, "right", 1);
    const input = scriptInput(mac.calls.find((call) => call.file === "osascript" && scriptName(call.args) === "background")!);
    expect(input).toMatchObject({ kind: "click", pid: 42, windowId: 7, window: BACKGROUND_WINDOW, point: { x: 10, y: 20 }, button: "right", count: 1, promptOwners: [...SYSTEM_PROMPT_OWNERS] });
    mac.calls.length = 0;
    expect(() => engine.backgroundClick(state, { x: 10, y: 20 }, "left", 3)).toThrow("click count");
    expect(mac.calls).toHaveLength(0);
  });

  it("sends a scroll as wheel steps for its direction and refuses an out-of-range amount before touching macOS", async () => {
    const mac = fakeMac();
    const engine = engineOn(mac);
    await engine.backgroundGesture(state, { type: "scroll", point: { x: 10, y: 20 }, direction: "down", amount: 4 });
    const input = scriptInput(mac.calls.find((call) => call.file === "osascript" && scriptName(call.args) === "background")!);
    expect(input).toMatchObject({ kind: "gesture", pid: 42, windowId: 7, window: BACKGROUND_WINDOW, gesture: { type: "scroll", point: { x: 10, y: 20 }, dy: -1, dx: 0, ticks: 4 }, promptOwners: [...SYSTEM_PROMPT_OWNERS] });
    mac.calls.length = 0;
    expect(() => engine.backgroundGesture(state, { type: "scroll", point: { x: 10, y: 20 }, direction: "up", amount: 101 })).toThrow("scroll amount");
    expect(mac.calls).toHaveLength(0);
  });

  it("gives a drag a stop grace, so Stop lets it release the button, and nothing else", async () => {
    const asked: { name: string; options: unknown }[] = [];
    const scripts = { run: async (name: string, _input: object, _timeout: number, options?: unknown) => { asked.push({ name, options }); return JSON.stringify({ accepted: true, foregroundChanged: false, pointerChanged: false }); } };
    const engine = new MacEngine({ run: fakeMac().run, scratchDir: tempDir("computerise-engine-"), scripts });
    await engine.backgroundGesture(state, { type: "drag", from: { x: 1, y: 2 }, to: { x: 3, y: 4 } });
    await engine.backgroundGesture(state, { type: "scroll", point: { x: 1, y: 2 }, direction: "up", amount: 1 });
    expect(asked.map((entry) => entry.options)).toEqual([{ stopGraceMs: 500 }, undefined]);
  });

  it("scrolls 100 lines in one call, with a deadline that grows with the amount", async () => {
    const asked: { name: string; input: object; timeoutMs: number }[] = [];
    const answers = fakeMac();
    const scripts = { run: async (name: keyof typeof SCRIPTS, input: object, timeoutMs: number) => { asked.push({ name, input, timeoutMs }); return answers.run("osascript", ["-l", "JavaScript", "-e", SCRIPTS[name], JSON.stringify(input)], timeoutMs); } };
    const engine = new MacEngine({ run: answers.run, scratchDir: tempDir("computerise-engine-"), scripts });
    await engine.scroll({ x: 10, y: 20 }, "up", 100, { bundleId: "com.apple.TextEdit", within: [] });
    expect(asked.find((entry) => entry.name === "pointer")).toMatchObject({ input: { action: "scroll", ticks: 100 }, timeoutMs: 25_000 });
  });

  it("sends a drag with its two window-local points", async () => {
    const mac = fakeMac();
    await engineOn(mac).backgroundGesture(state, { type: "drag", from: { x: 1, y: 2 }, to: { x: 3, y: 4 } });
    const input = scriptInput(mac.calls.find((call) => call.file === "osascript" && scriptName(call.args) === "background")!);
    expect(input).toMatchObject({ kind: "gesture", gesture: { type: "drag", from: { x: 1, y: 2 }, to: { x: 3, y: 4 } } });
  });

  it("repeats one key combination and refuses out-of-range input before touching macOS", async () => {
    const mac = fakeMac();
    const engine = engineOn(mac);
    await engine.backgroundKeys(state, 1, { keys: "cmd+a", repeat: 2 });
    const input = scriptInput(mac.calls.find((call) => call.file === "osascript" && scriptName(call.args) === "background")!);
    expect(input.events).toEqual([{ code: 0, flags: 0x100000 }, { code: 0, flags: 0x100000 }]);
    mac.calls.length = 0;
    expect(() => engine.backgroundKeys(state, 2, { text: "x" })).toThrow("element");
    expect(() => engine.backgroundKeys(state, 1, { text: "" })).toThrow("characters to type");
    expect(() => engine.backgroundKeys(state, 1, { keys: "a", repeat: 0 })).toThrow("key repeat");
    expect(mac.calls).toHaveLength(0);
  });

  it("captures a background window at point size and deletes both files", async () => {
    const mac = fakeMac();
    const shot = await engineOn(mac).backgroundCapture(BACKGROUND_WINDOW);
    expect(shot).toEqual({ jpeg: Buffer.from("small-jpeg"), width: 881, height: 448 });
    const capture = mac.calls.find((call) => call.file === "screencapture")!;
    const sips = mac.calls.find((call) => call.file === "sips")!;
    expect(capture.args.slice(0, 4)).toEqual(["-x", "-o", "-l", "7"]);
    expect(sips.args.slice(0, 6)).toEqual(["--resampleWidth", "881", "-s", "formatOptions", "70", capture.args[capture.args.length - 1]]);
    expect(existsSync(capture.args[capture.args.length - 1])).toBe(false);
    expect(existsSync(sips.args[7])).toBe(false);
  });
});

describe("password fields", () => {
  it("lets typing and keys reach a focused password field only when asked to", async () => {
    const mac = fakeMac();
    const engine = engineOn(mac);
    await engine.type("a", "com.apple.TextEdit", 42);
    await engine.key("a", 1, "com.apple.TextEdit", 42);
    await engine.type("a", "com.apple.TextEdit", 42, true);
    const inputs = mac.calls.filter((call) => call.file === "osascript" && scriptName(call.args) === "keyboard").map(scriptInput);
    expect(inputs.map((input) => input.allowSecureField)).toEqual([undefined, undefined, true]);
  });
});
