import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import type { ScreenRecording } from "../shared/contracts";
import { backgroundResultSchema, backgroundStateSchema, backgroundWindowSchema, offscreenAppSchema, windowOperationSchema, windowOperationResultSchema, type WindowOperation, type BackgroundAction, type BackgroundState, type BackgroundWindow, type OffscreenApp } from "./background";
import type { ScriptName } from "./engine-scripts";
import { NO_INPUT_MARKER } from "./background-scripts";
import { SYSTEM_PROMPT_OWNERS } from "../shared/blocks";
import { modifierFlags, parseCurrentKeyCombo, parseKeyCombo } from "./keys";
import { perCallScripts, type RunOptions, type ScriptRunner } from "./script-host";
import { desktopDisplaySchema, displayAt, layoutKey, requireCoveredSegment, selectDisplay, type DesktopDisplay } from "./displays";

// The only module that touches macOS. Every call runs a fixed program (no shell); model text
// reaches it only as one JSON argument.

export const LIMITS = {
  typeUnits: 2000,
  clickCount: 3,
  keyRepeat: 100,
  scrollAmount: 100,
  snapshotElements: 400,
} as const;

const SNAPSHOT_BUDGET_MS = 5_000;
const SCRIPT_TIMEOUT_MS = 10_000;
const CAPTURE_TIMEOUT_MS = 10_000;
const MS_PER_TYPED_UNIT = 30;
const MS_PER_GESTURE_STEP = 150;
// Time a drag gets, after Stop or its deadline, to release the button before its script is killed.
const DRAG_STOP_GRACE_MS = 500;
const MS_PER_KEY_PRESS = 100;
// The read-back cursor position may differ from the target by rounding.
const POINTER_TOLERANCE = 1;
const BUNDLE_ID = /^[A-Za-z0-9][A-Za-z0-9.-]*$/;

export type RunFile = (file: string, args: readonly string[], timeoutMs: number) => Promise<string>;

export const runFile: RunFile = async (file, args, timeoutMs) => {
  const { stdout } = await promisify(execFile)(file, [...args], { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, encoding: "utf8" });
  return stdout;
};

export type Point = { x: number; y: number };
export type MouseButton = "left" | "right" | "middle";
export type ScrollDirection = "up" | "down" | "left" | "right";
export type BackgroundGesture =
  | { type: "scroll"; point: Point; direction: ScrollDirection; amount: number }
  | { type: "hover"; point: Point }
  | { type: "drag"; from: Point; to: Point };
export type Region = readonly [x0: number, y0: number, x1: number, y1: number];
export type Rect = { x: number; y: number; width: number; height: number };
export type Capture = { jpeg: Buffer; width: number; height: number };
export type CaptureText = { cut: boolean; observations: { text: string; confidence: number; frame: [number, number, number, number] }[] };

const normalizedTextSchema = z.object({
  cut: z.boolean(),
  observations: z.array(z.object({
    text: z.string().max(2000), confidence: z.number().min(0).max(1),
    x: z.number().min(0).max(1), y: z.number().min(0).max(1),
    width: z.number().positive().max(1), height: z.number().positive().max(1),
  }).refine((box) => box.x + box.width <= 1 + 1e-6 && box.y + box.height <= 1 + 1e-6, "Text rectangle lies outside the image")).max(200),
});

const pointSchema = z.object({ x: z.number(), y: z.number() });
const displaySchema = z.object({ width: z.number().positive(), height: z.number().positive(), scale: z.number().positive() });
const statusSchema = z.object({
  trusted: z.boolean(),
  cursor: pointSchema,
  front: z.object({ name: z.string(), bundleId: z.string().nullable(), within: z.array(z.string()), pid: z.number().int() }).nullable(),
  display: displaySchema,
  displays: z.array(desktopDisplaySchema).min(1).max(64).optional(),
});
const windowOwnerSchema = z.object({ pid: z.number().int(), name: z.string(), bundleId: z.string().nullable(), within: z.array(z.string()), layer: z.number() }).nullable();
const postedSchema = z.object({ posted: z.literal(true) });
const activateSchema = z.object({ running: z.boolean(), activated: z.boolean() });
const appSchema = z.object({ bundleId: z.string(), path: z.string(), within: z.array(z.string()) }).nullable();
const windowsSchema = z.array(z.object({ id: z.number().int().positive(), x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive() }));
const screenWindowsSchema = z.array(z.object({ id: z.number().int().positive(), bundleId: z.string().nullable(), within: z.array(z.string()), x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive() }));
const writtenSchema = z.object({ written: z.literal(true) });
const trustedSchema = z.object({ trusted: z.boolean() });

// Fixed System Settings panes; nothing else is ever opened.
const PRIVACY_PANES = {
  accessibility: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
  "screen-recording": "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
} as const;
export type PrivacyPane = keyof typeof PRIVACY_PANES;
const snapshotSchema = z.object({
  elements: z.array(
    z.object({
      role: z.string().nullable(),
      label: z.string().nullable(),
      value: z.string().nullable(),
      frame: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable(),
    }),
  ),
  cut: z.boolean(),
});

export type ScreenStatus = z.infer<typeof statusSchema>;
export type Display = z.infer<typeof displaySchema>;
export type WindowOwner = NonNullable<z.infer<typeof windowOwnerSchema>>;
// What decides an app's block level: its bundle id and the apps whose bundles contain it.
export type WindowIdentity = { bundleId: string | null; within: readonly string[]; pid?: number; layout?: DesktopDisplay[] };
export type AppInfo = NonNullable<z.infer<typeof appSchema>>;
export type ScreenWindow = z.infer<typeof screenWindowsSchema>[number];
export type UiSnapshot = z.infer<typeof snapshotSchema>;

export function activeDisplays(status: ScreenStatus): DesktopDisplay[] {
  const displays = status.displays ?? [{ ...status.display, id: 1, x: 0, y: 0 }];
  layoutKey(displays);
  return displays;
}

const BUTTON_NUMBER: Record<MouseButton, number> = { left: 0, right: 1, middle: 2 };
const SCROLL_TICK: Record<ScrollDirection, { dy: number; dx: number }> = {
  up: { dy: 1, dx: 0 },
  down: { dy: -1, dx: 0 },
  left: { dy: 0, dx: 1 },
  right: { dy: 0, dx: -1 },
};

function requireIntIn(what: string, value: number, min: number, max: number): void {
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Expected ${what} ${min} to ${max}, got ${value}`);
}

function requireOnDisplay(point: Point, display: Display, what = "point"): void {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error(`Expected finite coordinates for the ${what}, got (${point.x}, ${point.y})`);
  if (point.x < 0 || point.y < 0 || point.x >= display.width || point.y >= display.height) {
    throw new Error(`The ${what} (${point.x}, ${point.y}) is outside the main display (${display.width} x ${display.height} points)`);
  }
}

function requireTrusted(status: ScreenStatus): void {
  if (!status.trusted) throw new Error("Paseo needs Accessibility (System Settings > Privacy & Security > Accessibility) before the computer can be controlled");
}

function requireCursorAt(cursor: Point, target: Point): void {
  if (Math.abs(cursor.x - target.x) > POINTER_TOLERANCE || Math.abs(cursor.y - target.y) > POINTER_TOLERANCE) {
    throw new Error(`The pointer is at (${cursor.x}, ${cursor.y}) after the action, not (${target.x}, ${target.y}); macOS dropped the input`);
  }
}

function requireBundleId(bundleId: string): void {
  if (!BUNDLE_ID.test(bundleId)) throw new Error(`Expected a bundle id like com.apple.TextEdit, got ${JSON.stringify(bundleId)}`);
}

function failureText(error: unknown): string {
  const stderr = Reflect.get(Object(error), "stderr");
  if (typeof stderr === "string" && stderr.trim() !== "") return stderr.trim();
  return error instanceof Error ? error.message : String(error);
}

// A refusal raised inside a macOS script before it posted any input.
export class NoInputError extends Error {}

const promptOwners = [...SYSTEM_PROMPT_OWNERS];

export class MacEngine {
  private readonly run: RunFile;
  private readonly scripts: ScriptRunner;
  private readonly scratchDir: string;
  private captureAccess: ScreenRecording = "unknown";

  constructor(options: { run: RunFile; scratchDir: string; scripts?: ScriptRunner }) {
    this.run = options.run;
    this.scripts = options.scripts ?? perCallScripts(options.run);
    this.scratchDir = options.scratchDir;
  }

  private async script<T>(name: ScriptName, input: object, schema: z.ZodType<T>, timeoutMs = SCRIPT_TIMEOUT_MS, options?: RunOptions): Promise<T> {
    let stdout: string;
    try {
      stdout = await this.scripts.run(name, input, timeoutMs, options);
    } catch (error) {
      const text = failureText(error);
      const marked = text.indexOf(NO_INPUT_MARKER);
      if (marked !== -1) throw new NoInputError(text.slice(marked + NO_INPUT_MARKER.length), { cause: error });
      throw new Error(`The ${name} script failed: ${text}`, { cause: error });
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(stdout);
    } catch {
      throw new Error(`The ${name} script printed ${JSON.stringify(stdout.trim().slice(0, 200))}, not JSON`);
    }
    const result = schema.safeParse(parsed);
    if (!result.success) throw new Error(`The ${name} script returned an unexpected shape: ${result.error.message}`);
    return result.data;
  }

  // Stops the macOS step that is running, if the transport can.
  interrupt(): void {
    this.scripts.interrupt?.();
  }

  // What the last capture showed; "unknown" until the first one.
  screenRecording(): ScreenRecording {
    return this.captureAccess;
  }

  status(): Promise<ScreenStatus> {
    return this.script("status", {}, statusSchema);
  }

  async recognizeCapture(capture: Capture): Promise<CaptureText> {
    requireIntIn("capture width", capture.width, 1, 32768);
    requireIntIn("capture height", capture.height, 1, 32768);
    if (capture.width * capture.height > 40_000_000) throw new Error("Text recognition capture exceeds 40000000 image units");
    if (capture.jpeg.length === 0 || capture.jpeg.length > 10 * 1024 * 1024) throw new Error("Text recognition requires 1 to 10485760 capture bytes");
    let result: z.infer<typeof normalizedTextSchema>;
    await mkdir(this.scratchDir, { recursive: true, mode: 0o700 });
    const file = join(this.scratchDir, `${randomUUID()}.jpg`);
    try {
      await writeFile(file, capture.jpeg, { mode: 0o600, flag: "wx" });
      result = await this.script("recognizeText", { file }, normalizedTextSchema);
    } catch {
      // Recognition output can contain screen text, including malformed replies and native errors.
      throw new Error("Capture text recognition failed or returned an invalid result; no recognized content was returned");
    } finally {
      await rm(file, { force: true });
    }
    return { cut: result.cut, observations: result.observations.map((box) => ({
      text: box.text, confidence: box.confidence,
      frame: [box.x * capture.width, Math.max(0, 1 - box.y - box.height) * capture.height,
        Math.min(box.width, 1 - box.x) * capture.width, Math.min(box.height, 1 - box.y) * capture.height],
    })) };
  }

  async backgroundWindows(includeOffscreen = false): Promise<BackgroundWindow[]> {
    return (await this.script("background", { kind: "list", ...(includeOffscreen ? { includeOffscreen } : {}) }, z.object({ windows: z.array(backgroundWindowSchema) }))).windows;
  }

  manageWindow(window: BackgroundWindow, operation: WindowOperation) {
    return this.script("background", { kind: "manage", pid: window.pid, windowId: window.id, identity: window, window, operation: windowOperationSchema.parse(operation), promptOwners }, windowOperationResultSchema);
  }

  async offscreenApps(): Promise<OffscreenApp[]> {
    return (await this.script("offscreenApps", {}, z.object({ apps: z.array(offscreenAppSchema) }))).apps;
  }

  backgroundRead(window: BackgroundWindow, options: { offset?: number; limit?: number; includeMenus?: boolean; wake?: boolean } = {}): Promise<BackgroundState> {
    return this.script("background", { kind: "read", pid: window.pid, windowId: window.id, identity: window, ...options }, backgroundStateSchema);
  }

  backgroundAct(state: BackgroundState, element: number, action: BackgroundAction, text?: string, range?: number[]) {
    requireIntIn("element", element, 1, state.elements.length);
    return this.script("background", { kind: "act", pid: state.window.pid, windowId: state.window.id, identity: state.window, window: state.window, expected: state.elements[element - 1], element, action, text, range, offset: state.offset, limit: state.elements.length, includeMenus: state.includeMenus, promptOwners }, backgroundResultSchema);
  }
  // Text or one key combination for the observed window's focused control, posted to its process only.
  backgroundKeys(state: BackgroundState, element: number, input: { text: string } | { keys: string; repeat: number }) {
    requireIntIn("element", element, 1, state.elements.length);
    let events: { code: number; flags: number; unit?: number }[];
    if ("text" in input) {
      if (input.text.length < 1 || input.text.length > LIMITS.typeUnits) throw new Error(`Expected 1 to ${LIMITS.typeUnits} characters to type, got ${input.text.length}`);
      events = Array.from({ length: input.text.length }, (_, i) => ({ code: 0, flags: 0, unit: input.text.charCodeAt(i) }));
    } else {
      requireIntIn("key repeat", input.repeat, 1, LIMITS.keyRepeat);
      const { code, flags } = parseKeyCombo(input.keys);
      events = Array.from({ length: input.repeat }, () => ({ code, flags }));
    }
    return this.script("background", { kind: "keys", pid: state.window.pid, windowId: state.window.id, identity: state.window, window: state.window, expected: state.elements[element - 1], element, events, offset: state.offset, limit: state.elements.length, includeMenus: state.includeMenus, promptOwners }, backgroundResultSchema, SCRIPT_TIMEOUT_MS + events.length * MS_PER_TYPED_UNIT);
  }
  // A left, right or double click at a window-local point of the observed window, posted to its process only.
  backgroundClick(state: BackgroundState, point: { x: number; y: number }, button: "left" | "right", count: number) {
    requireIntIn("click count", count, 1, 2);
    return this.script("background", { kind: "click", pid: state.window.pid, windowId: state.window.id, identity: state.window, window: state.window, point, button, count, promptOwners }, backgroundResultSchema);
  }
  // A wheel, hover or drag gesture at window-local points of the observed window, posted to its process only.
  backgroundGesture(state: BackgroundState, gesture: BackgroundGesture) {
    let payload: Record<string, unknown>;
    if (gesture.type === "scroll") {
      requireIntIn("scroll amount", gesture.amount, 1, LIMITS.scrollAmount);
      payload = { type: "scroll", point: gesture.point, ...SCROLL_TICK[gesture.direction], ticks: gesture.amount };
    } else payload = gesture;
    return this.script("background", { kind: "gesture", pid: state.window.pid, windowId: state.window.id, identity: state.window, window: state.window, gesture: payload, promptOwners }, backgroundResultSchema, SCRIPT_TIMEOUT_MS + (gesture.type === "scroll" ? gesture.amount : 12) * MS_PER_GESTURE_STEP, gesture.type === "drag" ? { stopGraceMs: DRAG_STOP_GRACE_MS } : undefined);
  }
  backgroundText(state: BackgroundState, element: number, range: number[]): Promise<{ text: string; fingerprint: string | null }> {
    requireIntIn("element", element, 1, state.elements.length);
    return this.script("background", { kind: "text", pid: state.window.pid, windowId: state.window.id, identity: state.window, window: state.window, expected: state.elements[element - 1], element, range, offset: state.offset, limit: state.elements.length, includeMenus: state.includeMenus }, z.object({ text: z.string().max(2000), fingerprint: z.string().nullable() }));
  }

  async backgroundCapture(window: BackgroundWindow): Promise<Capture> {
    const current = (await this.backgroundWindows()).find((candidate) => candidate.pid === window.pid && candidate.id === window.id);
    if (JSON.stringify(current) !== JSON.stringify(window)) throw new Error("The selected window changed before capture");
    await mkdir(this.scratchDir, { recursive: true, mode: 0o700 });
    const file = join(this.scratchDir, `${randomUUID()}.jpg`);
    const scaled = join(this.scratchDir, `${randomUUID()}.jpg`);
    // Point-sized like screenshot: a Retina capture has twice the pixels and four times the image data.
    const width = Math.max(1, Math.round(window.width));
    try {
      await this.run("screencapture", ["-x", "-o", "-l", String(window.id), "-t", "jpg", file], CAPTURE_TIMEOUT_MS);
      const after = (await this.backgroundWindows()).find((candidate) => candidate.pid === window.pid && candidate.id === window.id);
      if (JSON.stringify(after) !== JSON.stringify(window)) throw new Error("The selected window changed during capture");
      await this.run("sips", ["--resampleWidth", String(width), "-s", "formatOptions", "70", file, "--out", scaled], CAPTURE_TIMEOUT_MS);
      return { jpeg: await readFile(scaled), width, height: Math.max(1, Math.round(window.height)) };
    } finally {
      await rm(file, { force: true });
      await rm(scaled, { force: true });
    }
  }

  // idleSeconds: since the last key, left click or scroll. anySeconds: since any mouse or keyboard
  // event, pointer moves included. Foreground input the plugin posts counts in both.
  humanActivity(): Promise<{ pid: number | null; idleSeconds: number; anySeconds: number }> {
    return this.script("humanActivity", {}, z.object({ pid: z.number().nullable(), idleSeconds: z.number(), anySeconds: z.number() }));
  }

  async openPrivacySettings(pane: PrivacyPane): Promise<void> {
    try {
      await this.run("open", [PRIVACY_PANES[pane]], SCRIPT_TIMEOUT_MS);
    } catch (error) {
      throw new Error(`Could not open System Settings: ${failureText(error)}`, { cause: error });
    }
  }

  // Asks macOS to show its Accessibility prompt for Paseo; returns whether Paseo is trusted now.
  async promptAccessibility(): Promise<boolean> {
    return (await this.script("promptAccessibility", {}, trustedSchema)).trusted;
  }

  // Captures one point of the menu bar corner and deletes it, so the panel can learn whether Screen
  // Recording is granted before any agent takes a screenshot.
  async checkScreenRecording(): Promise<ScreenRecording> {
    try {
      await this.capture(["-R", "0,0,1,1"], null);
    } catch (error) {
      if (this.captureAccess !== "missing") throw error;
    }
    return this.captureAccess;
  }

  async windowAt(point: Point): Promise<WindowOwner | null> {
    this.requireDesktopPoint(point, await this.status());
    return this.script("windowAt", point, windowOwnerSchema);
  }

  private requireDesktopPoint(point: Point, status: ScreenStatus, what = "point"): void {
    if (!status.displays) return requireOnDisplay(point, status.display, what);
    displayAt(activeDisplays(status), point);
  }

  private async controllableDisplay(): Promise<Display> {
    const status = await this.status();
    requireTrusted(status);
    return status.display;
  }

  // owners are the apps the caller checked at each point; the script refuses to post if another
  // app's window is there when it runs.
  private async pointer(input: object, owners: readonly (Point & WindowIdentity)[], end: Point, layout?: DesktopDisplay[], timeoutMs = SCRIPT_TIMEOUT_MS): Promise<void> {
    const observed = owners.find((owner) => owner.layout)?.layout;
    if (observed && layoutKey(observed) !== layoutKey(layout ?? [])) throw new Error("Display layout changed since observation; take a fresh screenshot");
    const expect = owners.map(({ x, y, bundleId, within, pid }) => ({ x, y, bundleId, within, ...(pid === undefined ? {} : { pid }) }));
    requireCursorAt(await this.script("pointer", { ...input, promptOwners, expect, ...(observed || layout ? { layout: observed ?? layout } : {}) }, pointSchema, timeoutMs), end);
  }

  async move(point: Point, owner: WindowIdentity): Promise<void> {
    const status = await this.status();
    requireTrusted(status);
    this.requireDesktopPoint(point, status);
    await this.pointer({ action: "move", ...point }, [{ ...point, ...owner }], point, status.displays);
  }

  async click(point: Point, options: { button: MouseButton; count: number; modifiers: readonly string[] }, owner: WindowIdentity): Promise<void> {
    requireIntIn("click count", options.count, 1, LIMITS.clickCount);
    const flags = modifierFlags(options.modifiers);
    const status = await this.status();
    requireTrusted(status);
    this.requireDesktopPoint(point, status);
    await this.pointer({ action: "click", ...point, button: BUTTON_NUMBER[options.button], count: options.count, flags }, [{ ...point, ...owner }], point, status.displays);
  }

  async drag(from: Point, to: Point, owners: { from: WindowIdentity; to: WindowIdentity }): Promise<void> {
    const status = await this.status();
    requireTrusted(status);
    this.requireDesktopPoint(from, status, "drag start");
    this.requireDesktopPoint(to, status, "drag end");
    requireCoveredSegment(activeDisplays(status), from, to);
    await this.pointer({ action: "drag", from, to }, [{ ...from, ...owners.from }, { ...to, ...owners.to }], to, status.displays);
  }

  async scroll(point: Point, direction: ScrollDirection, amount: number, owner: WindowIdentity): Promise<void> {
    requireIntIn("scroll amount", amount, 1, LIMITS.scrollAmount);
    const status = await this.status();
    requireTrusted(status);
    this.requireDesktopPoint(point, status);
    await this.pointer({ action: "scroll", ...point, ...SCROLL_TICK[direction], ticks: amount }, [{ ...point, ...owner }], point, status.displays, SCRIPT_TIMEOUT_MS + amount * MS_PER_GESTURE_STEP);
  }

  // Bind the observed process too when supplied; another instance of the same app is not the receiver.
  // allowSecureField lets keys reach a focused password field; only Bypass passes it.
  async type(text: string, receiver: string, receiverPid?: number, allowSecureField = false): Promise<void> {
    if (text.length < 1 || text.length > LIMITS.typeUnits) throw new Error(`Expected 1 to ${LIMITS.typeUnits} characters to type, got ${text.length}`);
    requireBundleId(receiver);
    if (receiverPid !== undefined) requireIntIn("receiver process id", receiverPid, 1, 2_147_483_647);
    await this.controllableDisplay();
    const units = Array.from({ length: text.length }, (_, i) => text.charCodeAt(i));
    await this.script("keyboard", { kind: "text", units, receiver, receiverPid, promptOwners, ...(allowSecureField ? { allowSecureField } : {}) }, postedSchema, SCRIPT_TIMEOUT_MS + units.length * MS_PER_TYPED_UNIT);
  }

  async resolveKey(combo: string) {
    return this.script("resolveKey", parseCurrentKeyCombo(combo), z.object({ code: z.number().int().min(0).max(127), flags: z.number().int().min(0).max(0x1e0000).refine((flags) => (flags & ~0x1e0000) === 0, "Unexpected keyboard modifier bits"), sourceId: z.string().min(1).max(500) }));
  }

  async key(combo: string, repeat: number, receiver: string, receiverPid?: number, layout: "physical-us" | "current" = "physical-us", allowSecureField = false): Promise<void> {
    requireIntIn("key repeat", repeat, 1, LIMITS.keyRepeat);
    if (layout !== "physical-us" && layout !== "current") throw new Error("Expected physical-us or current keyboard layout mode");
    requireBundleId(receiver);
    if (receiverPid !== undefined) requireIntIn("receiver process id", receiverPid, 1, 2_147_483_647);
    await this.controllableDisplay();
    const resolved = layout === "current" ? await this.resolveKey(combo) : parseKeyCombo(combo);
    const { code, flags } = resolved;
    await this.script("keyboard", { kind: "key", code, flags, repeat, receiver, receiverPid, promptOwners, ...(allowSecureField ? { allowSecureField } : {}), ...("sourceId" in resolved ? { sourceId: resolved.sourceId } : {}) }, postedSchema, SCRIPT_TIMEOUT_MS + repeat * MS_PER_KEY_PRESS);
  }

  // Brings a running app forward. Callers re-read the screen afterwards: activation is not reliable.
  async activate(bundleId: string): Promise<{ running: boolean; activated: boolean }> {
    requireBundleId(bundleId);
    return this.script("activate", { bundleId }, activateSchema);
  }

  async resolveApp(name: string): Promise<AppInfo | null> {
    if (name.trim() === "" || name.length > 200) throw new Error(`Expected an app name of 1 to 200 characters, got ${JSON.stringify(name.slice(0, 50))}`);
    return this.script("resolveApp", { name }, appSchema);
  }

  // Opens the bundle resolveApp found, by its path, so the app the policy checked is the app that opens;
  // opening by bundle id would ask Launch Services again, which cannot find an unregistered bundle.
  async openApp(app: AppInfo): Promise<void> {
    requireBundleId(app.bundleId);
    if (!app.path.startsWith("/") || !/\.app\/?$/.test(app.path)) throw new Error(`Expected an absolute .app path, got ${JSON.stringify(app.path)}`);
    try {
      await this.run("open", ["-a", app.path], SCRIPT_TIMEOUT_MS);
    } catch (error) {
      throw new Error(`Could not open ${app.bundleId}: ${failureText(error)}`, { cause: error });
    }
  }

  async uiSnapshot(pid: number, maxElements: number): Promise<UiSnapshot> {
    requireIntIn("max elements", maxElements, 1, LIMITS.snapshotElements);
    await this.controllableDisplay();
    return this.script("uiSnapshot", { pid, max: maxElements, budgetMs: SNAPSHOT_BUDGET_MS }, snapshotSchema, SCRIPT_TIMEOUT_MS + SNAPSHOT_BUDGET_MS);
  }

  // Every on-screen window with its app, so the caller can choose which to black out of a capture.
  onScreenWindows(): Promise<ScreenWindow[]> {
    return this.script("onScreenWindows", {}, screenWindowsSchema);
  }

  // Sent at point size, so a coordinate read off the image is the coordinate to click. With a process
  // id, only that process's windows are shown and the rest of the display is black. Each rectangle
  // in hide (points) is painted black.
  async screenshot(onlyPid: number | null = null, hide: readonly Rect[] = [], displayId?: number): Promise<Capture> {
    const before = await this.status();
    const display = selectDisplay(activeDisplays(before), displayId);
    const region: Region = [display.x, display.y, display.x + display.width, display.y + display.height];
    const area = displayId === undefined ? ["-m"] : ["-R", `${display.x},${display.y},${display.width},${display.height}`];
    const jpeg =
      onlyPid !== null ? await this.composeWindows(onlyPid, region, 1, hide) : hide.length > 0 || displayId !== undefined ? await this.captureHiding(area, region, 1, hide) : await this.capture(area, display.width);
    if (layoutKey(activeDisplays(await this.status())) !== layoutKey(activeDisplays(before))) throw new Error("Display layout changed during capture; request a fresh screenshot");
    return { jpeg, width: display.width, height: display.height };
  }

  async zoom(region: Region, onlyPid: number | null = null, hide: readonly Rect[] = [], displayId?: number): Promise<Capture> {
    const [x0, y0, x1, y1] = region;
    if (!region.every(Number.isInteger)) throw new Error(`Expected whole-point region coordinates, got [${region.join(", ")}]`);
    if (x0 >= x1 || y0 >= y1) throw new Error(`Expected a region [x0, y0, x1, y1] with x0 < x1 and y0 < y1, got [${region.join(", ")}]`);
    const before = await this.status();
    const display = selectDisplay(activeDisplays(before), displayId);
    if (displayId === undefined && !before.displays) {
      requireOnDisplay({ x: x0, y: y0 }, display, "region start");
      requireOnDisplay({ x: x1 - 1, y: y1 - 1 }, display, "region end");
    } else {
      displayAt([display], { x: x0, y: y0 });
      displayAt([display], { x: x1 - 1, y: y1 - 1 });
    }
    const area = ["-R", `${x0},${y0},${x1 - x0},${y1 - y0}`];
    const jpeg =
      onlyPid !== null ? await this.composeWindows(onlyPid, region, display.scale, hide) : hide.length > 0 || displayId !== undefined ? await this.captureHiding(area, region, display.scale, hide) : await this.capture(area, null);
    if (layoutKey(activeDisplays(await this.status())) !== layoutKey(activeDisplays(before))) throw new Error("Display layout changed during capture; request a fresh screenshot");
    return { jpeg, width: (x1 - x0) * display.scale, height: (y1 - y0) * display.scale };
  }

  // Never falls back to a full-display capture: that would show what the user chose to hide. Each
  // window is captured on its own with screencapture -l, which never includes other apps' windows;
  // CGWindowListCreateImage was used before and began blocking for every window (2026-10-25).
  private async composeWindows(pid: number, region: Region, scale: number, hide: readonly Rect[]): Promise<Buffer> {
    requireIntIn("process id", pid, 1, 2 ** 31 - 1);
    const windows = await this.script("windowsOf", { pid }, windowsSchema);
    if (windows.length === 0) throw new Error("The front app has no windows on screen to show");
    await mkdir(this.scratchDir, { recursive: true, mode: 0o700 });
    const out = join(this.scratchDir, `${randomUUID()}.jpg`);
    const files: string[] = [];
    try {
      const layers = [];
      for (const window of windows) {
        const file = join(this.scratchDir, `${randomUUID()}.png`);
        files.push(file);
        try {
          await this.run("screencapture", ["-x", "-o", "-l", String(window.id), "-t", "png", file], CAPTURE_TIMEOUT_MS);
        } catch (error) {
          // screencapture says the same when the window closed meanwhile, so the permission stays unknown.
          throw new Error(`Could not capture window ${window.id} of the front app (${failureText(error)}): it closed, or Paseo lacks Screen Recording (System Settings > Privacy & Security > Screen Recording)`, { cause: error });
        }
        layers.push({ file, x: window.x, y: window.y, width: window.width, height: window.height });
      }
      await this.script("compose", { region, scale, out, layers, hide }, writtenSchema, CAPTURE_TIMEOUT_MS);
      this.captureAccess = "granted";
      return await readFile(out);
    } finally {
      await Promise.all([out, ...files].map((file) => rm(file, { force: true })));
    }
  }

  // The full-pixel capture drawn over the whole region with each hide rectangle painted black, so no
  // image without the rectangles is ever returned.
  private async captureHiding(areaArgs: readonly string[], region: Region, scale: number, hide: readonly Rect[]): Promise<Buffer> {
    await mkdir(this.scratchDir, { recursive: true, mode: 0o700 });
    const raw = join(this.scratchDir, `${randomUUID()}.jpg`);
    const out = join(this.scratchDir, `${randomUUID()}.jpg`);
    const [x0, y0, x1, y1] = region;
    try {
      await this.captureFile(areaArgs, raw);
      await this.script("compose", { region, scale, out, layers: [{ file: raw, x: x0, y: y0, width: x1 - x0, height: y1 - y0 }], hide }, writtenSchema, CAPTURE_TIMEOUT_MS);
      return await readFile(out);
    } finally {
      await Promise.all([raw, out].map((file) => rm(file, { force: true })));
    }
  }

  private async captureFile(areaArgs: readonly string[], file: string): Promise<void> {
    try {
      await this.run("screencapture", ["-x", ...areaArgs, "-t", "jpg", file], CAPTURE_TIMEOUT_MS);
      this.captureAccess = "granted";
    } catch (error) {
      const text = failureText(error);
      if (text.includes("could not create image")) {
        this.captureAccess = "missing";
        throw new Error("Paseo needs Screen Recording (System Settings > Privacy & Security > Screen Recording), then a Paseo reopen", { cause: error });
      }
      throw new Error(`screencapture failed: ${text}`, { cause: error });
    }
  }

  private async capture(areaArgs: readonly string[], resampleWidth: number | null): Promise<Buffer> {
    await mkdir(this.scratchDir, { recursive: true, mode: 0o700 });
    const raw = join(this.scratchDir, `${randomUUID()}.jpg`);
    const scaled = join(this.scratchDir, `${randomUUID()}.jpg`);
    try {
      await this.captureFile(areaArgs, raw);
      if (resampleWidth === null) return await readFile(raw);
      await this.run("sips", ["--resampleWidth", String(resampleWidth), "-s", "formatOptions", "70", raw, "--out", scaled], CAPTURE_TIMEOUT_MS);
      return await readFile(scaled);
    } finally {
      await rm(raw, { force: true });
      await rm(scaled, { force: true });
    }
  }
}
