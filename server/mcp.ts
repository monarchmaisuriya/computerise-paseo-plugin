import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import { CancelledNotificationSchema, type ServerNotification, type ServerRequest } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Mode, ReviewedChat, Settings } from "../shared/contracts";
import { MODE_DESCRIPTIONS } from "../shared/modes";
import { type Approvals, type ApprovalScopes, singleApp } from "./approvals";
import type { AuditLog } from "./audit";
import { center, describeChange, describeElement, type ElementTables, type ExpectedElement, matchLive, pickElement } from "./elements";
import { activeDisplays, type Capture, LIMITS, NoInputError, type MacEngine, type MouseButton, type Point, type Rect, type ScreenStatus, type ScrollDirection, type UiSnapshot, type BackgroundGesture, type AppInfo } from "./engine";
import { layoutKey, selectDisplay } from "./displays";
import { canBeGlobalShortcut, pressesEscape } from "./keys";
import { type AppRef, blockLevel, type ControlStore, type Failsafe, type InputTarget, type Lease, LeaseHeldError, MODE_RANK, type RateLimiter } from "./policy";
import type { Seats } from "./seats";
import { sleep } from "./sleep";
import type { TokenAuthority, TokenScope } from "./tokens";
import { LIVE_TOOLS } from "./live";
import type { PanelState } from "./panel-state";
import { PLUGIN_VERSION } from "./version";
import { backgroundActionSchema, controlChanges, describeBackground, newTexts, windowOperationSchema, type WindowOperation, type BackgroundAction, type BackgroundState, type BackgroundWindow } from "./background";
import { conditionSchema, selectorSchema, type Condition, type Selector } from "../shared/workflows";
import { conditionMatches, findControl, matchingControls, renderRecipe, scopeAllows } from "./workflows";
import { workflowActionSchema } from "../shared/workflows";
import type { WorkflowStore } from "./access";

// Distinctive name: Paseo preapproves this server's tools by name, so a user's own server must not share it.
export const SERVER_NAME = "paseo-computerise";
export const TOOL_NAMES = ["act_control", "act_window", "click", "click_window", "control_queue", "cursor_position", "drag", "drag_window", "find_control", "hover_window", "key", "list_recipes", "list_windows", "manage_window", "move", "open_app", "preview_recipe", "preview_window", "read_text_range", "read_window", "run_recipe", "screenshot", "scroll", "scroll_window", "status", "type", "type_window", "ui_snapshot", "verify_window", "wait", "wait_window", "zoom"] as const;
const PATH = "/mcp";
const MAX_REQUEST_BYTES = 64 * 1024;
const FRONT_WAIT_MS = 1_000;
const FRONT_POLL_MS = 100;
const SHOWN_TEXT_CHARS = 300;
// Time for the screen to redraw before the reads that report an action's result.
const SETTLE_MS = 300;
const SNAPSHOT_ELEMENTS = 200;
// Below the 55 seconds a client with an unraised limit waits for one call.
const MAX_WAIT_SECONDS = 30;
const BYPASS_RATE_FACTOR = 5;
// Foreground input waits until the user has left the mouse and keyboard alone this long.
const USER_PAUSE_SECONDS = 2;
// macOS dates the plugin's own last event slightly after the action that sent it returns.
const OWN_INPUT_GRACE_MS = 300;
// The user's hand is still on the mouse just after they click Allow.
const ANSWER_GRACE_MS = 2_000;

export const OFF_MESSAGE = "Computer use is off for this agent; the user can turn it on with /computer ask";
const NOT_READY = "Computer use is not ready for this agent yet; try again in a moment";
const STOPPED = "Computer use is stopped by the user; they can resume it from the Computer panel";
const ELEMENT_OR_POINT = "Give either element, or both x and y";
const CLIENT_GONE = "The client stopped waiting for this action; nothing was done";
// An agent's MCP client gives up on a call after 60 seconds unless the plugin raised that limit when
// it created the agent (the token's waitSeconds); approval cards stop a little before.
const UNRAISED_CLIENT_WAIT_SECONDS = 55;

// Claude ends a call that sends nothing for 5 minutes, and the screen lease lapses after 120 seconds
// idle, so a waiting approval reports progress and keeps the lease more often than either.
const WAIT_HEARTBEAT_MS = 30_000;

// What one MCP request tells the pipeline: a signal that aborts when its client stops waiting, how
// long that client waits, and how to tell it the call is still alive.
type CallContext = { signal?: AbortSignal; maxWaitMs: number; progress?: () => void; epoch?: number; outcome?: Outcome };

// What an action tool did, for code that reads results: whether input reached the Mac, and whether an
// expected condition was then observed (null when none was checked). Set by the pipeline as it goes,
// never parsed from message text. A call owns its own object, so nested calls never share one.
export type Outcome = { input: "not_sent" | "sent" | "unknown"; verified: boolean | null };

// Background and window-lifecycle actions are bound to the exact observed window, not to the front app.
function inputTarget(spec: { background?: true; lifecycle?: true }): InputTarget {
  return spec.background || spec.lifecycle ? "exact-window" : "app";
}

function rateFactor(mode: Mode): number {
  return mode === "bypass" ? BYPASS_RATE_FACTOR : 1;
}

function auditFailed(error: unknown): void {
  console.error(`[computerise] audit write failed: ${String(error)}`);
}

export type Engine = Pick<
  MacEngine,
  "status" | "windowAt" | "activate" | "backgroundKeys" | "backgroundClick" | "backgroundGesture" | "resolveApp" | "openApp" | "click" | "move" | "drag" | "scroll" | "type" | "key" | "screenshot" | "zoom" | "onScreenWindows" | "uiSnapshot" | "screenRecording" | "interrupt" | "openPrivacySettings" | "promptAccessibility" | "checkScreenRecording" | "backgroundWindows" | "offscreenApps" | "backgroundRead" | "backgroundAct" | "backgroundCapture" | "humanActivity" | "backgroundText" | "recognizeCapture" | "manageWindow"
>;

export interface ComputerMcpOptions {
  engine: Engine;
  tokens: TokenAuthority;
  seats: Seats;
  control: ControlStore;
  lease: Lease;
  calls: RateLimiter;
  rates: RateLimiter;
  failsafe: Failsafe;
  approvals: Approvals;
  scopes: ApprovalScopes;
  elements: ElementTables;
  audit: AuditLog;
  panel?: PanelState;
  settings(): Promise<Settings>;
  agentTitle(agentId: string): Promise<string>;
  // Wraps an action that presses Escape, so its presses are not taken for the user's Stop.
  whileSendingEscape?<T>(run: () => Promise<T>): Promise<T>;
  // How often a waiting approval keeps the screen and the client's call alive; tests shorten it.
  waitHeartbeatMs?: number;
  workflows?: WorkflowStore;
}

export function mcpServerEntry(port: number, token: string) {
  return { [SERVER_NAME]: { type: "http" as const, url: `http://127.0.0.1:${port}${PATH}`, headers: { Authorization: `Bearer ${token}` } } };
}

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: "image/jpeg" };

type ToolResult = { content: Content[]; isError?: true; structuredContent?: Record<string, unknown> };

function outcomeLine(outcome: Outcome): Content {
  return { type: "text", text: `outcome: ${JSON.stringify(outcome)}` };
}

// An expected "no" reported to the agent, audited as refused rather than as an error.
class Refusal extends Error {}

type ReadSpec<A> = {
  kind: "read";
  observesCoordinates?: true;
  background?: true;
  run(agentId: string, args: A, status: ScreenStatus, settings: Settings): Promise<{ content: Content[]; accepted?(): void }>;
};

// The process whose windows a capture may show, or null for the whole display.
function capturedPid(status: ScreenStatus, settings: Settings): number | null {
  if (settings.screenshotScope === "display") return null;
  if (!status.front) throw new Refusal("No app is in front to capture");
  return status.front.pid;
}

// What an action acts on: the receivers (the apps that get the input) and, for pointer actions,
// the point, plus the control it names when given by element number. live is the window read just
// before acting, for an element action.
type Target = { apps: AppRef[]; point: Point | null; element: ExpectedElement | null; allowSecureField?: true; live?: UiSnapshot; background?: BackgroundState; window?: BackgroundWindow; lifecycleResult?: { accepted: true; verified: boolean }; opens?: AppInfo };

// The front window's controls just before an action, compared with a read after it; before is null
// when nothing was read (no app in front, or one blocked from view).
type Observed = { before: { pid: number; elements: UiSnapshot["elements"] } | null; max: number };

// The target is resolved before approval (planned is null) and again after the working app is back
// in front, given the planned target; both must name the same apps and pass the blocklist.
type ActionSpec<A> = {
  kind: "action";
  background?: true;
  // The tool name the panel shows for a background action; act_window when unset.
  backgroundTool?: "type_window" | "click_window" | "scroll_window" | "hover_window" | "drag_window";
  lifecycle?: true;
  needsWorkingApp: boolean;
  // Pointer actions the user may allow for one app for the rest of the turn. Typing, keys, and
  // opening apps always ask.
  scopable?: true;
  // Actions that ask even in auto mode, because no check on the front app can tell where they land.
  alwaysAsks?(args: A): boolean;
  pressesEscape?(args: A): boolean;
  // open_app: foreground, but it posts no mouse or keyboard events of its own.
  postsNoEvents?: boolean;
  target(agentId: string, args: A, working: AppRef | null, planned: Target | null): Promise<Target>;
  describe(args: A, target: Target): string;
  act(args: A, target: Target): Promise<void>;
  after?(agentId: string, args: A, target: Target): void;
  chars?(args: A): number;
  expected?(args: A): Condition | undefined;
  // The control a background action targets, as observed before it, for reporting what changed.
  acted?(args: A, observed: BackgroundState): BackgroundState["elements"][number] | undefined;
};

type PointerArgs = { x?: number; y?: number; element?: number };

// Touches nothing on the Mac; still subject to identity, stop, mode, and rate checks.
type PauseSpec<A> = {
  kind: "pause";
  // Pause tools that send input themselves (through other tools) report an outcome on context.
  sendsInput?: true;
  run(args: A, agentId: string, context: CallContext): Promise<Content[]>;
};

// Reports the plugin's own state and reads only the status script. The one kind that answers while
// computer use is off or stopped, so the agent can tell the user what to do; it still needs a bound
// seat and counts toward the call limit.
type InfoSpec = {
  kind: "info";
  run(agentId: string): Promise<Content[]>;
};

type ToolSpec<A> = ReadSpec<A> | ActionSpec<A> | PauseSpec<A> | InfoSpec;

function textContent(text: string): Content[] {
  return [{ type: "text", text }];
}

function at(point: Point): string {
  return `(${point.x}, ${point.y})`;
}

function appLabel(app: AppRef): string {
  return `${app.name} (${app.bundleId ?? "unknown app"})`;
}

// The blocklist already refuses an app without a bundle id, so this only fails if that check moved.
function receiverId(app: AppRef | undefined): string {
  if (!app?.bundleId) throw new Refusal("No identifiable app is in front to receive the keys");
  return app.bundleId;
}

// Pointer targets always carry a point; only keyboard and open_app targets have none.
function pointOf(target: Target): Point {
  if (!target.point) throw new Error("A pointer action reached the Mac without a resolved point");
  return target.point;
}

// "(400, 220)", or "element 2 (AXButton "Save") at (140, 215)" when the agent named a control.
function where(target: Target): string {
  const point = at(pointOf(target));
  return target.element ? `element ${target.element.number} (${describeElement(target.element.element)}) at ${point}` : point;
}

function sameApps(a: AppRef[], b: AppRef[]): boolean {
  return a.length === b.length && a.every((app, i) => app.bundleId === b[i].bundleId && app.pid === b[i].pid);
}

function shownText(text: string): string {
  return text.length <= SHOWN_TEXT_CHARS ? JSON.stringify(text) : `${JSON.stringify(text.slice(0, SHOWN_TEXT_CHARS))}... (${text.length} characters)`;
}

const coordinate = z.number().describe("Main-display points, as read off the screenshot");
// Fixed-length arrays, not tuples: tuples become draft-07 array "items", which JSON Schema draft
// 2020-12 rejects, and with it Anthropic's API and every client that forwards to it.
const pair = z.array(coordinate).length(2).describe("[x, y] in main-display points");
const screenshotAfter = z.boolean().optional().describe("Also return a screenshot taken just after the action");
const elementNumber = z.number().int().min(1).max(LIMITS.snapshotElements).optional().describe("A control's number from your last ui_snapshot, instead of x and y");

// Sends the client a progress notification each time it is called, when the request asked for them
// (it carried a progress token); a client that did not ask gets nothing.
function progressReporter(extra: RequestHandlerExtra<ServerRequest, ServerNotification>): (() => void) | undefined {
  const progressToken = extra._meta?.progressToken;
  if (progressToken === undefined) return undefined;
  let progress = 0;
  return () => {
    progress += 1;
    extra.sendNotification({ method: "notifications/progress", params: { progressToken, progress, message: "Waiting for the user to approve" } }).catch((error: unknown) => console.error(`[computerise] could not report progress: ${String(error)}`));
  };
}

function runningKey(seat: string, requestId: string | number): string {
  return `${seat}\n${typeof requestId}:${String(requestId)}`;
}

function wantsScreenshot(args: unknown): boolean {
  return Reflect.get(Object(args), "screenshot") === true;
}

export class ComputerMcp {
  private readonly observedLayouts = new Map<string, ReturnType<typeof activeDisplays>>();
  // Each agent's current operation epoch. Epochs come from one counter and are never reused, so an
  // agent forgotten on archive gets a new one that no operation started before matches.
  private readonly operationEpochs = new Map<string, number>();
  private lastEpoch = 0;
  private readonly queueRequests = new Map<string, symbol>();
  private readonly nativeOwner = new Map<string, number>();
  private readonly backgroundStates = new Map<string, BackgroundState>();
  private readonly backgroundReadAt = new Map<string, number>();
  private backgroundGeneration = 0;
  clearBackground(agentId: string): void {
    this.backgroundGeneration += 1;
    this.backgroundStates.delete(agentId);
    this.backgroundReadAt.delete(agentId);
  }
  private epochOf(agentId: string): number {
    let epoch = this.operationEpochs.get(agentId);
    if (epoch === undefined) {
      epoch = ++this.lastEpoch;
      this.operationEpochs.set(agentId, epoch);
    }
    return epoch;
  }
  private requireFreshBackground(agentId: string, state: BackgroundState | undefined, pid: number, windowId: number): BackgroundState {
    if (!state || state.window.pid !== pid || state.window.id !== windowId) throw new Refusal("Call read_window for this exact window before acting or reading text");
    if (Date.now() - (this.backgroundReadAt.get(agentId) ?? 0) > 120_000) {
      this.clearBackground(agentId);
      throw new Refusal("The background observation expired; call read_window again");
    }
    return state;
  }
  // While an agent is held, every call it makes is refused. Revoking alone would only end the calls
  // already here, and its client may still send more that it chose before the user's correction.
  private readonly held = new Set<string>();
  hold(agentId: string): void {
    this.held.add(agentId);
    this.revoke(agentId);
  }
  lift(agentId: string): void {
    this.held.delete(agentId);
  }

  // A reading taken for the agent, so it can act on it without a call of its own.
  adoptReading(agentId: string, state: BackgroundState): void {
    this.backgroundStates.set(agentId, state);
    this.backgroundReadAt.set(agentId, Date.now());
  }

  revoke(agentId: string): void {
    this.observedLayouts.delete(agentId);
    this.operationEpochs.set(agentId, ++this.lastEpoch);
    this.clearBackground(agentId);
    this.options.approvals.cancelFor(agentId);
    this.options.scopes.clear(agentId);
    this.options.lease.cancelWait(agentId);
    this.queueRequests.delete(agentId);
    this.options.panel?.clearImage();
    if (this.nativeOwner.has(agentId)) this.options.engine.interrupt();
  }

  // Drops what the endpoint keeps for an archived agent. Its operations end too: they started under
  // an epoch the agent no longer has.
  forget(agentId: string): void {
    this.revoke(agentId);
    this.held.delete(agentId);
    this.operationEpochs.delete(agentId);
  }

  private requireWindowScope(agentId: string, window: BackgroundWindow): void {
    if (!scopeAllows(this.effectiveScope(agentId), window)) throw new Refusal("This window is outside the agent's allowed scope");
  }
  private effectiveScope(agentId: string) {
    return this.requireRunning(agentId) === "bypass" ? undefined : this.options.workflows?.scope(agentId);
  }
  private appBlock(agentId: string, app: AppRef | { bundleId: string | null; within: readonly string[] }, settings: Settings) {
    return blockLevel(app, settings, this.requireRunning(agentId));
  }
  private requireOperation(agentId: string, context: CallContext, mode?: Mode): void {
    if (context.signal?.aborted || (context.epoch !== undefined && context.epoch !== this.epochOf(agentId)) || (mode !== undefined && this.options.control.mode(agentId) !== mode) || (mode !== undefined && (this.options.control.stopped() || this.options.workflows?.paused(agentId)))) {
      this.options.elements.clear(agentId);
      this.clearBackground(agentId);
      this.options.panel?.clearImage();
      throw new Refusal("This operation was revoked; no captured state was returned. Input may already have occurred; inspect before retrying");
    }
  }
  private executions: Promise<unknown> = Promise.resolve();
  // Tool calls still running, by seat and request id. Each POST gets its own MCP server, so a
  // client's cancellation arrives at a server that never saw the call and must find it here.
  private readonly running = new Map<string, AbortController>();
  private readonly screenshotSpec: ReadSpec<{ ocr?: boolean; display_id?: number }>;

  private async captureText(shot: Capture, enabled: boolean | undefined): Promise<Content[]> {
    if (!enabled) return [];
    const result = await this.options.engine.recognizeCapture(shot);
    return textContent(JSON.stringify({ coordinate_space: "image-top-left", width: shot.width, height: shot.height, ...result }));
  }

  constructor(private readonly options: ComputerMcpOptions) {
    this.screenshotSpec = {
      kind: "read",
      observesCoordinates: true,
      run: async (agentId, args, status, settings) => {
        const pid = capturedPid(status, settings);
        const display = selectDisplay(activeDisplays(status), args.display_id);
        let recognized: Content[] = [];
        const { shot, note } = await this.hidingCapture(agentId, settings, async (hide) => {
          const shot = await options.engine.screenshot(pid, hide, args.display_id);
          recognized = await this.captureText(shot, args.ocr);
          return shot;
        });
        const front = status.front ? appLabel(status.front) : "none";
        const scope = pid === null ? "" : "; only the front app's windows are shown, the rest is black";
        return {
          content: [
            { type: "image", data: shot.jpeg.toString("base64"), mimeType: "image/jpeg" },
            { type: "text", text: `${args.display_id === undefined ? "Main display" : `Display ${display.id}`}, ${shot.width} x ${shot.height} points; front app: ${front}; pointer at ${at(status.cursor)}${scope}${note}` },
            ...(args.display_id === undefined ? [] : textContent(`Display ${display.id}; global origin (${display.x}, ${display.y}); add this origin to image-local point coordinates before pointer input`)),
            ...recognized,
          ],
          accepted: () => options.panel?.screenshot(agentId, shot.jpeg, shot.width, shot.height),
        };
      },
    };
  }

  // A full-display capture shows every app, so the windows of apps blocked from view are blacked
  // out. The front-app scope shows only the front app, which read() refuses when it is blocked.
  private async hiddenWindows(agentId: string, settings: Settings): Promise<Rect[]> {
    if (this.requireRunning(agentId) === "bypass") return [];
    if (settings.screenshotScope !== "display") return [];
    const windows = await this.options.engine.onScreenWindows();
    return windows.filter((window) => this.appBlock(agentId, window, settings) === "no-view").map(({ x, y, width, height }) => ({ x, y, width, height }));
  }

  // The hidden windows are listed again after the capture: one that appeared or moved meanwhile may
  // be in the image unmasked, so the image is refused rather than returned.
  private async hidingCapture(agentId: string, settings: Settings, capture: (hide: Rect[]) => Promise<Capture>): Promise<{ shot: Capture; note: string }> {
    const mode = this.requireRunning(agentId);
    const generation = this.backgroundGeneration;
    const displayLayout = layoutKey(activeDisplays(await this.options.engine.status()));
    const hide = await this.hiddenWindows(agentId, settings);
    const shot = await capture(hide);
    const key = (rects: Rect[]) => JSON.stringify(rects.map(({ x, y, width, height }) => [x, y, width, height]).sort());
    if (key(await this.hiddenWindows(agentId, settings)) !== key(hide)) throw new Refusal("A hidden app's window moved or appeared while capturing; take the screenshot again");
    if (this.requireRunning(agentId) !== mode || generation !== this.backgroundGeneration) throw new Refusal("Capture access changed while reading; take a new screenshot");
    if (layoutKey(activeDisplays(await this.options.engine.status())) !== displayLayout) throw new Refusal("Display layout changed during capture; take a fresh screenshot");
    return { shot, note: hide.length > 0 ? "; windows of apps hidden from view are blacked out" : "" };
  }

  // Reads the front window's controls through the read checks; once the read is accepted they become
  // the agent's element numbers. report turns the read into the text the agent gets.
  private controlsSpec(max: number, report: (front: NonNullable<ScreenStatus["front"]>, snapshot: UiSnapshot) => string): ReadSpec<Record<string, never>> {
    return {
      kind: "read",
      observesCoordinates: true,
      run: async (agentId, _args, status) => {
        const front = status.front;
        if (!front) throw new Refusal("No app is in front");
        const snapshot = await this.options.engine.uiSnapshot(front.pid, max);
        return {
          content: textContent(report(front, snapshot)),
          accepted: () => this.options.elements.set(agentId, { pid: front.pid, app: { bundleId: front.bundleId, name: front.name, within: front.within }, max, elements: snapshot.elements }),
        };
      },
    };
  }

  // Never reads an app blocked from view, the same rule the read path applies.
  private async controlsBefore(agentId: string, status: ScreenStatus, settings: Settings, max: number): Promise<Observed["before"]> {
    const front = status.front;
    if (!front || this.appBlock(agentId, front, settings) === "no-view") return null;
    return { pid: front.pid, elements: (await this.options.engine.uiSnapshot(front.pid, max)).elements };
  }

  async stopAll(): Promise<void> {
    this.queueRequests.clear();
    for (const controller of this.running.values()) controller.abort();
    this.options.panel?.clearImage();
    this.backgroundGeneration += 1;
    this.backgroundStates.clear();
    this.backgroundReadAt.clear();
    let persistenceError: unknown;
    await this.options.control.setStopped(true).catch((error: unknown) => {
      persistenceError = error;
    });
    this.options.approvals.cancelAll();
    this.options.scopes.clearAll();
    this.options.elements.clearAll();
    this.options.lease.releaseAll();
    this.observedLayouts.clear();
    this.options.engine.interrupt();
    if (persistenceError) throw persistenceError;
  }

  // The one way to change an agent's mode. Whatever the old mode let it do (open requests, apps
  // allowed this turn, element numbers) is withdrawn, and a lower mode also interrupts the step the
  // agent is running, so nothing it started under the old mode keeps going. Reaffirming the current
  // mode does not revoke work, but still invalidates a competing reviewed change in the store.
  async setMode(agentId: string, mode: Mode): Promise<void> {
    const { control } = this.options;
    const current = control.mode(agentId);
    if (mode !== current) this.prepareModeChange(agentId, mode, current);
    await control.setMode(agentId, mode);
  }

  setReviewedModes(expected: readonly ReviewedChat[], mode: Mode, membership: () => Promise<ReviewedChat[]>) {
    return this.options.control.setReviewedModes(expected, mode, membership, (agentId, current) => this.prepareModeChange(agentId, mode, current));
  }

  private prepareModeChange(agentId: string, mode: Mode, current: Mode): void {
    const { approvals, scopes, elements, lease, engine } = this.options;
    this.revoke(agentId);
    approvals.cancelFor(agentId);
    scopes.clear(agentId);
    elements.clear(agentId);
    if (MODE_RANK[mode] < MODE_RANK[current] && lease.holderId() === agentId && !this.nativeOwner.has(agentId)) engine.interrupt();
  }

  // Checked before anything touches the Mac and again right before the input is posted: a Stop, Off,
  // a switch to ask for an action nobody approved, the end of the turn, or a client that stopped
  // waiting refuses the action.
  private requireMayAct(agentId: string, approved: boolean, turn: number, signal: AbortSignal | undefined, shortcut = false, epoch?: number): void {
    if (signal?.aborted) throw new Refusal(CLIENT_GONE);
    if (epoch !== undefined && epoch !== this.epochOf(agentId)) throw new Refusal("This operation was revoked; no further input is allowed");
    const mode = this.requireRunning(agentId);
    if (mode === "ask" && !approved) throw new Refusal("The agent was switched to ask mode while this action waited; nothing was done");
    if (mode === "auto" && shortcut && !approved) throw new Refusal("This shortcut needs approval in Automatic mode; nothing was done. Request it again");
    this.requireTurn(agentId, turn);
  }

  private requireTurn(agentId: string, turn: number): void {
    if (!this.options.lease.holds(agentId, turn)) throw new Refusal("The screen was released while this action waited (for example, the agent's turn ended); take a new screenshot");
  }

  private requireRunning(agentId: string): Mode {
    if (this.options.control.stopped()) throw new Refusal(STOPPED);
    const mode = this.options.control.mode(agentId);
    if (mode === "off") throw new Refusal(OFF_MESSAGE);
    if (this.options.workflows?.paused(agentId)) throw new Refusal("Computer use is paused for this agent by the user");
    return mode;
  }

  // One action at a time reaches the Mac, from bringing the app forward to the last event.
  private exclusive<T>(run: () => Promise<T>): Promise<T> {
    const next = this.executions.then(run);
    this.executions = next.catch(() => undefined);
    return next;
  }

  private requireInputAllowed(agentId: string, apps: AppRef[], settings: Settings, target: InputTarget = "app"): void {
    const mode = this.requireRunning(agentId);
    for (const app of apps) if (blockLevel(app, settings, mode, target) !== "none") throw new Refusal(`${appLabel(app)} is blocked for input`);
  }

  private async appAt(point: Point): Promise<AppRef> {
    const owner = await this.options.engine.windowAt(point);
    if (owner === null) throw new Refusal(`No window is under ${at(point)}; take a new screenshot`);
    return { bundleId: owner.bundleId, name: owner.name, within: owner.within, pid: owner.pid };
  }

  // Approving in Paseo makes Paseo the front app, so the working app is brought back before acting.
  // Activation is not reliable, so the front app is read back rather than assumed.
  private async bringForward(app: AppRef): Promise<void> {
    const { engine } = this.options;
    if ((await engine.status()).front?.bundleId === app.bundleId) return;
    if (app.bundleId === null) throw new Refusal(`${app.name} cannot be brought to the front; use open_app`);
    if (!(await engine.activate(app.bundleId)).running) throw new Refusal(`${app.name} is no longer running; use open_app`);
    const deadline = Date.now() + FRONT_WAIT_MS;
    while (Date.now() < deadline) {
      if ((await engine.status()).front?.bundleId === app.bundleId) return;
      await new Promise((resolve) => setTimeout(resolve, FRONT_POLL_MS));
    }
    throw new Refusal(`${app.name} did not come to the front; take a new screenshot`);
  }

  private async read<A>(agentId: string, spec: ReadSpec<A>, args: A, status: ScreenStatus, settings: Settings, afterAction: boolean, turn = 0, signal?: AbortSignal) {
    const mode = this.requireRunning(agentId);
    const epoch = this.epochOf(agentId);
    if (spec.background) {
      this.clearBackground(agentId);
      const readGeneration = this.backgroundGeneration;
      const result = await spec.run(agentId, args, status, settings);
      this.requireRunning(agentId);
      this.requireTurn(agentId, turn);
      if (signal?.aborted || readGeneration !== this.backgroundGeneration) throw new Refusal("The background read was revoked; call read_window again");
      result.accepted?.();
      return { content: result.content, target: null };
    }
    const front = status.front;
    if (front && this.appBlock(agentId, front, settings) === "no-view") throw new Refusal(`${appLabel(front)} is blocked from view`);
    const result = await spec.run(agentId, args, status, settings);
    const after = await this.options.engine.status();
    const finalSettings = await this.options.settings();
    if (this.requireRunning(agentId) !== mode || epoch !== this.epochOf(agentId) || signal?.aborted) throw new Refusal("Read access changed while reading; request a fresh observation");
    if (this.effectiveScope(agentId)) throw new Refusal("Foreground capture is outside this agent's current window restrictions");
    if (after.front && this.appBlock(agentId, after.front, finalSettings) === "no-view") throw new Refusal(`${appLabel(after.front)} is blocked from view`);
    if (after.front?.pid !== front?.pid || after.front?.bundleId !== front?.bundleId) throw new Refusal("The screen changed while reading; try again");
    if (layoutKey(activeDisplays(after)) !== layoutKey(activeDisplays(status))) throw new Refusal("Display layout changed while reading; take a fresh screenshot");
    // Input goes where the agent chose to look or what it opened; an automatic read after an action
    // (for example while an app opened by open_app is still launching) never redirects it.
    if (front && !afterAction) this.options.lease.setWorkingApp(agentId, { bundleId: front.bundleId, name: front.name, within: front.within, pid: front.pid });
    if (!afterAction && spec.observesCoordinates) this.observedLayouts.set(agentId, activeDisplays(after));
    result.accepted?.();
    return { content: result.content, target: front?.bundleId ?? null };
  }

  private ownInputAt = 0;

  // Foreground input would fight the user for the pointer and keyboard, and the screen the agent chose
  // its action on may have changed under it. Events up to the plugin's own last input are its own, and
  // answering the approval card is itself a click.
  private async requireUserPaused(answeredAt: number): Promise<void> {
    const { anySeconds } = await this.options.engine.humanActivity();
    if (!Number.isFinite(anySeconds)) throw new Refusal("Human activity cannot be checked; no input was sent");
    const expected = Math.max(this.ownInputAt + OWN_INPUT_GRACE_MS, answeredAt + ANSWER_GRACE_MS);
    if (anySeconds < USER_PAUSE_SECONDS && Date.now() - anySeconds * 1_000 > expected) throw new Refusal("The user is using the mouse or keyboard; no input was sent. Wait a few seconds, then take a new screenshot before acting");
  }

  // turn is the lease turn the action was planned in.
  private async act<A>(agentId: string, mode: Mode, spec: ActionSpec<A>, args: A, settings: Settings, turn: number, { signal, maxWaitMs, progress, epoch, outcome }: CallContext) {
    const { approvals, scopes } = this.options;
    const working = this.options.lease.workingApp(agentId);
    if (spec.needsWorkingApp && working === null) throw new Refusal("Take a screenshot first, so the plugin knows which app you are working in");
    const planned = await spec.target(agentId, args, working, null);
    this.requireInputAllowed(agentId, planned.apps, settings, inputTarget(spec));
    const description = spec.describe(args, planned);
    const shortcut = spec.alwaysAsks?.(args) === true;
    const asks = mode === "ask" || (mode === "auto" && shortcut);
    let answeredAt = Number.NEGATIVE_INFINITY;
    if (asks && !(spec.scopable && scopes.covers(agentId, planned.apps))) {
      // Planning awaited, so the turn may have ended; a card shown now would outlive it.
      this.requireTurn(agentId, turn);
      const scopeApp = spec.scopable ? singleApp(planned.apps) : null;
      const alive = setInterval(() => {
        this.options.lease.keepAlive(agentId, turn);
        progress?.();
      }, this.options.waitHeartbeatMs ?? WAIT_HEARTBEAT_MS);
      let decision: Awaited<ReturnType<Approvals["request"]>>;
      try {
        decision = await approvals.request(agentId, description, [...new Set(planned.apps.map((app) => app.name))].join(", "), scopeApp?.name ?? null, { signal, maxWaitMs });
      } finally {
        clearInterval(alive);
      }
      if (decision === "deny") throw new Refusal("The user denied this action");
      if (decision === "timeout") throw new Refusal("The user did not answer in time; nothing was done");
      if (decision === "cancelled") throw new Refusal("The request was withdrawn before it was answered (Stop, a mode change, the end of the agent's turn, or the client stopped waiting); nothing was done");
      this.requireRunning(agentId);
      this.requireTurn(agentId, turn);
      answeredAt = Date.now();
      if (decision === "allow-app" && scopeApp) scopes.allow(agentId, scopeApp.bundleId);
    }
    return this.exclusive(async () => {
      this.requireMayAct(agentId, asks, turn, signal, shortcut, epoch);
      const foreground = !spec.background && !spec.lifecycle;
      // Before an app is brought forward, and again right before the input.
      if (foreground) await this.requireUserPaused(answeredAt);
      if (spec.needsWorkingApp && working !== null) await this.bringForward(working);
      const actual = await spec.target(agentId, args, working, planned);
      if (actual.background) {
        this.requireWindowScope(agentId, actual.background.window);
        const activity = await this.options.engine.humanActivity();
        if (activity.pid === null || !Number.isFinite(activity.idleSeconds)) throw new Refusal("Human activity cannot be checked; no input was sent");
        if (activity.pid === actual.background.window.pid && activity.idleSeconds < 3) { this.clearBackground(agentId); throw new Refusal("The user is active in this app; wait, then read_window again"); }
      }
      if (actual.window) {
        this.requireWindowScope(agentId, actual.window);
        const activity = await this.options.engine.humanActivity();
        if (activity.pid === null || !Number.isFinite(activity.idleSeconds)) throw new Refusal("Human activity cannot be checked; no lifecycle input was sent");
        if (activity.pid === actual.window.pid && activity.idleSeconds < 3) throw new Refusal("The user is active in this app; no lifecycle input was sent");
      }
      if (!sameApps(planned.apps, actual.apps)) throw new Refusal("The screen changed while waiting; take a new screenshot");
      const executionStatus = await this.options.engine.status();
      if (actual.point || (actual.apps.length > 1 && !actual.background)) this.requireObservedLayout(agentId, executionStatus);
      const executionSettings = await this.options.settings();
      if (!spec.background && !spec.lifecycle && this.effectiveScope(agentId)) throw new Refusal("Foreground input is outside this agent's current window restrictions");
      this.requireRunning(agentId);
      if (this.options.failsafe.tripped(executionStatus.cursor)) {
        await this.stopAll();
        throw new Refusal("The pointer is in the top-left corner, so computer use is now stopped; the user can resume it from the Computer panel");
      }
      this.requireInputAllowed(agentId, actual.apps, executionSettings, inputTarget(spec));
      const max = this.options.elements.get(agentId)?.max ?? SNAPSHOT_ELEMENTS;
      const before = spec.background || spec.lifecycle ? null : actual.live && actual.element ? { pid: actual.element.pid, elements: actual.live.elements } : await this.controlsBefore(agentId, executionStatus, executionSettings, max);
      // The read above can take seconds, so everything is checked again right before the input.
      if (foreground) await this.requireUserPaused(answeredAt);
      const finalSettings = await this.options.settings();
      this.requireInputAllowed(agentId, actual.apps, finalSettings, inputTarget(spec));
      this.requireMayAct(agentId, asks, turn, signal, shortcut, epoch);
      // Typing into a password field was allowed because the agent was in Bypass when the target was chosen.
      if (actual.allowSecureField && this.requireRunning(agentId) !== "bypass") throw new Refusal("The agent left Bypass while this action waited; nothing was done");
      if (!spec.background && !spec.lifecycle && this.effectiveScope(agentId)) throw new Refusal("Foreground input is outside this agent's current window restrictions");
      if (actual.background) this.requireWindowScope(agentId, actual.background.window);
      if (actual.window) this.requireWindowScope(agentId, actual.window);
      const interrupt = () => this.options.engine.interrupt();
      signal?.addEventListener("abort", interrupt, { once: true });
      this.nativeOwner.set(agentId, turn);
      if (outcome) outcome.input = "unknown";
      try {
        const act = () => spec.act(args, actual);
        await (spec.pressesEscape?.(args) && this.options.whileSendingEscape ? this.options.whileSendingEscape(act) : act());
        // Only after success: input that stopped part way may have stopped because the user took over.
        if (foreground && !spec.postsNoEvents) this.ownInputAt = Date.now();
        if (outcome) outcome.input = "sent";
      } catch (error) {
        if (outcome && error instanceof NoInputError) outcome.input = "not_sent";
        throw error;
      } finally {
        this.nativeOwner.delete(agentId);
        signal?.removeEventListener("abort", interrupt);
      }
      spec.after?.(agentId, args, actual);
      if (spec.lifecycle) {
        this.clearBackground(agentId);
        this.options.elements.clear(agentId);
        this.observedLayouts.delete(agentId);
        return { content: textContent(JSON.stringify({ operation: description, ...actual.lifecycleResult, note: "Window request sent once; inspect fresh window state before further input" })), target: actual.apps[0].bundleId };
      }
      if (spec.background && actual.background) {
        this.backgroundStates.delete(agentId);
        let stateText = "No state: permission or window unavailable after input";
        try {
          this.requireMayAct(agentId, asks, turn, signal, shortcut, epoch);
          const freshSettings = await this.options.settings();
          if (this.appBlock(agentId, actual.background.window, freshSettings) === "no-view") throw new Refusal("The selected app is blocked from view");
          const generation = this.backgroundGeneration;
          const requireDisclosure = (state: BackgroundState, settings: Settings) => {
            if (this.appBlock(agentId, state.window, settings) === "no-view") throw new Refusal("The selected app is blocked from view");
            this.requireMayAct(agentId, asks, turn, signal, shortcut, epoch);
            if (generation !== this.backgroundGeneration) throw new Refusal("Verification access was revoked");
            this.requireWindowScope(agentId, state.window);
          };
          let state = await this.options.engine.backgroundRead(actual.background.window);
          requireDisclosure(state, await this.options.settings());
          const expected = spec.expected?.(args);
          stateText = "";
          if (expected) {
            const deadline = Date.now() + 5000;
            while (!conditionMatches(state, expected) && Date.now() < deadline) {
              await sleep(250, signal);
              this.requireMayAct(agentId, asks, turn, signal, shortcut, epoch);
              if (generation !== this.backgroundGeneration) throw new Refusal("Verification access was revoked");
              this.requireWindowScope(agentId, state.window);
              state = await this.options.engine.backgroundRead(actual.background.window, { limit: 2000 });
              requireDisclosure(state, await this.options.settings());
            }
            if (state.cut) throw new Refusal("Input accepted; expected outcome cannot be verified in an incomplete tree");
            const met = conditionMatches(state, expected);
            if (outcome) outcome.verified = met;
            stateText = met ? "Expected outcome verified.\n" : "Input accepted; expected outcome timed out.\n";
          }
          this.backgroundStates.set(agentId, state);
          this.backgroundReadAt.set(agentId, Date.now());
          const acted = spec.acted?.(args, actual.background);
          if (acted) stateText += `${controlChanges(acted, state)}\n`;
          const appeared = newTexts(actual.background, state);
          if (appeared) stateText += `${appeared}\n`;
          stateText += describeBackground(state);
        } catch (error) {
          stateText = `No state after the accepted action: ${error instanceof Error ? error.message : String(error)}`;
        }
        this.options.panel?.activity({ agentId, tool: spec.backgroundTool ?? "act_window", target: `${actual.apps[0].bundleId}:window:${actual.background.window.id}`, outcome: `${description}; ${stateText.startsWith("Expected outcome verified") ? "verified" : "accepted"}` });
        return { content: textContent(`Background action accepted${stateText.startsWith("Expected outcome verified") ? "" : "; the intended effect is not verified"}.\n${stateText}`), target: actual.apps[0].bundleId };
      }
      const observed: Observed = { before, max };
      return { content: textContent(`Done: ${description}\nInput was sent; the intended effect is not verified. Check the observed state below before continuing.`), target: actual.apps.map((app) => app.bundleId).join(","), observed };
    });
  }

  // The action already happened, so a refused or failed read after it is reported, not raised. It
  // passes the same stop, mode, corner, lease, and view checks as a read the agent asked for
  // separately, and is audited as one. The state read belongs to every action, so only a screenshot
  // the agent asked for is charged to its call limit.
  private async readAfterAction(agentId: string, tool: "screenshot" | "ui_snapshot", spec: ReadSpec<Record<string, never>>, refusal: string, context: CallContext): Promise<Content[]> {
    const { audit, panel, calls } = this.options;
    let target: string | null = null;
    try {
      const mode = this.requireRunning(agentId);
      this.requireOperation(agentId, context, mode);
      if (tool === "screenshot") calls.take(agentId, rateFactor(mode));
      const result = await this.onScreen(agentId, mode, spec, {}, true, context);
      target = result.target;
      await audit.record({ agentId, tool, target, outcome: "ok" }).catch(auditFailed);
      this.requireOperation(agentId, context, mode);
      panel?.activity({ agentId, tool, target, outcome: "ok" });
      return result.content;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const outcome = error instanceof Refusal ? `refused: ${message}` : `error: ${message}`;
      await audit.record({ agentId, tool, target, outcome }).catch(auditFailed);
      panel?.activity({ agentId, tool, target, outcome });
      return textContent(`${refusal}: ${message}`);
    }
  }

  // What the action changed in the front window. Numbers from before the action may now name other
  // controls, so they are replaced by this read, or dropped if it is refused.
  private async stateAfterAction(agentId: string, { before, max }: Observed, context: CallContext): Promise<Content[]> {
    this.options.elements.clear(agentId);
    const spec = this.controlsSpec(max, (front, after) => describeChange(before, { pid: front.pid, app: { bundleId: front.bundleId, name: front.name, within: front.within }, elements: after.elements, cut: after.cut }));
    return this.readAfterAction(agentId, "ui_snapshot", spec, "No state", context);
  }

  // afterAction marks the reads that report an action's own result: they keep the agent's own
  // pointer placement excused (Failsafe.tripped), never change the working app (read), and never take
  // the screen back for an agent that let go of it during the action (turn end, close).
  private async onScreen<A>(agentId: string, mode: Mode, spec: ReadSpec<A> | ActionSpec<A>, args: A, afterAction = false, context: CallContext = { maxWaitMs: UNRAISED_CLIENT_WAIT_SECONDS * 1_000 }): Promise<{ content: Content[]; target: string | null; observed?: Observed }> {
    const { engine, failsafe, lease } = this.options;
    let turn = 0;
    const status = await engine.status();
    if (failsafe.tripped(status.cursor, { keepPlacement: afterAction })) {
      await this.stopAll();
      throw new Refusal("The pointer is in the top-left corner, so computer use is now stopped; the user can resume it from the Computer panel");
    }
    if (afterAction) {
      if (lease.holderId() !== agentId) throw new Refusal("The screen was released after this action (for example, the agent's turn ended)");
    } else {
      try {
        turn = lease.take(agentId);
      } catch (error) {
        if (error instanceof LeaseHeldError) throw new Refusal(`Agent ${await this.options.agentTitle(error.holder)} is using the screen`);
        throw error;
      }
    }
    const settings = await this.options.settings();
    if (spec.kind === "read") return this.read(agentId, spec, args, status, settings, afterAction, turn, context.signal);
    if (afterAction) throw new Error("An action cannot run as the read after an action");
    return this.act(agentId, mode, spec, args, settings, turn, context);
  }

  private requireObservedLayout(agentId: string, status: ScreenStatus): void {
    const observed = this.observedLayouts.get(agentId);
    if (observed !== undefined && layoutKey(observed) !== layoutKey(activeDisplays(status))) throw new Refusal("Display layout changed since observation; take a fresh screenshot");
  }

  private async statusReport(agentId: string): Promise<string> {
    const { control, lease, engine, elements } = this.options;
    const mode = control.mode(agentId);
    const holder = lease.holderId();
    let accessibility: string;
    let displayReport = "unavailable";
    try {
      const status = await engine.status();
      accessibility = status.trusted ? "granted" : "missing; the user grants it to Paseo in System Settings > Privacy & Security > Accessibility, or from the Computer panel";
      displayReport = activeDisplays(status).map((display) => `id=${display.id} origin=${display.x},${display.y} size=${display.width}x${display.height} scale=${display.scale}`).join("; ");
    } catch (error) {
      accessibility = `unknown (${error instanceof Error ? error.message : String(error)})`;
    }
    const recording = engine.screenRecording();
    const working = lease.workingApp(agentId);
    const table = elements.get(agentId);
    return [
      `Mode: ${mode === "off" ? "off; the user can turn it on with /computer ask or /computer auto" : `${mode} (${MODE_DESCRIPTIONS[mode]})`}`,
      control.stopped() ? "Stopped by the user; they can resume it from the Computer panel" : "Not stopped",
      `Screen: ${holder === null ? "free" : holder === agentId ? "held by you" : `held by agent ${await this.options.agentTitle(holder)}`}`,
      `Accessibility: ${accessibility}`,
      `Screen Recording: ${recording === "granted" ? "granted" : recording === "missing" ? "missing; the user grants it to Paseo in System Settings > Privacy & Security > Screen Recording, then reopens Paseo" : "not checked yet; the user can check it in the Computer panel"}`,
      `Working app: ${working ? appLabel(working) : "none; take a screenshot or ui_snapshot first"}`,
      `Element numbers: ${table ? `${table.elements.length} controls from ${table.app.name}` : "none; call ui_snapshot"}`,
      `Displays (global points): ${displayReport}`,
    ].join("\n");
  }

  // Every tool runs through here, in this order: identity, stop, mode, rate limit, then (for tools
  // that touch the screen) corner failsafe, lease, and the read or action path. status skips only the
  // stop and mode checks (InfoSpec). Argument schemas are checked by the MCP server before.
  private async call<A>(seat: string, tool: string, spec: ToolSpec<A>, args: A, context: CallContext): Promise<ToolResult> {
    const { seats, calls, rates, audit } = this.options;
    let agentId: string | null = null;
    let target: string | null = null;
    const chars = spec.kind === "action" ? spec.chars?.(args) : undefined;
    // Every tool that can send input reports its outcome, on success and on error alike.
    const outcome: Outcome | undefined = spec.kind === "action" || (spec.kind === "pause" && spec.sendsInput) ? { input: "not_sent", verified: null } : undefined;
    context = { ...context, outcome };
    const finish = (result: ToolResult): ToolResult => (outcome ? { ...result, content: [...result.content, outcomeLine(outcome)], structuredContent: { ...outcome } } : result);
    try {
      agentId = seats.agentFor(seat);
      if (agentId === null) throw new Refusal(NOT_READY);
      if (this.held.has(agentId)) throw new Refusal("The user changed the instruction; this action was cancelled");
      const epoch = this.epochOf(agentId);
      if (context.epoch === undefined) context = { ...context, epoch };
      else if (context.epoch !== epoch) throw new Refusal("This operation was revoked; start a new request");
      const mode = spec.kind === "info" ? this.options.control.mode(agentId) : this.requireRunning(agentId);
      if (spec.kind !== "info" && this.effectiveScope(agentId) && ["click", "cursor_position", "drag", "key", "move", "open_app", "screenshot", "scroll", "type", "ui_snapshot", "zoom"].includes(tool)) throw new Refusal("This agent has app/window restrictions; use the scoped window tools instead of foreground desktop tools");
      calls.take(agentId, rateFactor(mode));
      if (spec.kind === "action") rates.take(agentId, rateFactor(mode));
      const result =
        spec.kind === "pause" ? { content: await spec.run(args, agentId, context), target: null } : spec.kind === "info" ? { content: await spec.run(agentId), target: null } : await this.onScreen(agentId, mode, spec, args, false, context);
      target = result.target;
      // The tool already ran, so a failed audit write must not tell the agent it failed (it would retry).
      await audit.record({ agentId, tool, target, outcome: "ok", chars }).catch(auditFailed);
      this.requireOperation(agentId, context, spec.kind === "info" ? undefined : mode);
      this.options.panel?.activity({ agentId, tool, target, outcome: "ok", chars });
      if (!result.observed) return finish({ content: result.content });
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
      this.requireOperation(agentId, context, mode);
      const state = await this.stateAfterAction(agentId, result.observed, context);
      const shot = wantsScreenshot(args) ? await this.readAfterAction(agentId, "screenshot", this.screenshotSpec, "No screenshot", context) : [];
      this.requireOperation(agentId, context, mode);
      return finish({ content: [...result.content, ...state, ...shot] });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const outcome = error instanceof Refusal ? `refused: ${message}` : `error: ${message}`;
      const recordedOutcome = tool === "type" || tool === "act_window" ? (error instanceof Refusal ? "refused" : "error") : outcome;
      await audit.record({ agentId, tool, target, outcome: recordedOutcome, chars }).catch(auditFailed);
      this.options.panel?.activity({ agentId, tool, target, outcome: recordedOutcome, chars });
      return finish({ content: textContent(message), isError: true });
    }
  }

  private buildServer({ seat, live, waitSeconds = UNRAISED_CLIENT_WAIT_SECONDS }: TokenScope): McpServer {
    const { engine, lease, failsafe } = this.options;
    const mcp = new McpServer({ name: SERVER_NAME, version: PLUGIN_VERSION });
    const definitions = new Map<string, ToolSpec<any>>();
    // Annotations are hints for clients; the pipeline above is what enforces the rules.
    const register = <A>(name: (typeof TOOL_NAMES)[number], title: string, description: string, inputSchema: z.ZodRawShape, spec: ToolSpec<A>) => {
      definitions.set(name, spec);
      if (live && !(LIVE_TOOLS as readonly string[]).includes(name)) return;
      mcp.registerTool(name, { title, description, inputSchema, annotations: { readOnlyHint: spec.kind !== "action" && !(spec.kind === "pause" && spec.sendsInput) && name !== "run_recipe" } }, async (args: unknown, extra: RequestHandlerExtra<ServerRequest, ServerNotification>) => {
        const key = runningKey(seat, extra.requestId);
        const cancel = new AbortController();
        const closed = () => cancel.abort();
        if (extra.signal.aborted) cancel.abort();
        else extra.signal.addEventListener("abort", closed, { once: true });
        this.running.set(key, cancel);
        try {
          return await this.call(seat, name, spec, args as A, { signal: cancel.signal, maxWaitMs: waitSeconds * 1_000, progress: progressReporter(extra) });
        } finally {
          extra.signal.removeEventListener("abort", closed);
          if (this.running.get(key) === cancel) this.running.delete(key);
        }
      });
    };
    const selectedWindow = async (pid: number, id: number, settings: Settings, agentId: string): Promise<BackgroundWindow> => {
      const window = (await engine.backgroundWindows()).find((window) => window.pid === pid && window.id === id);
      if (!window) throw new Refusal("The selected window is gone; call list_windows");
      if (this.appBlock(agentId, window, settings) === "no-view") throw new Refusal("The selected app is blocked from view");
      this.requireWindowScope(agentId, window);
      return window;
    };
    const windowInput = { pid: z.number().int().positive(), window_id: z.number().int().positive() };
    register<{ include_offscreen?: boolean }>("list_windows", "List background windows", "List native app windows on this desktop. include_offscreen also requests public offscreen/minimized candidates, whose availability is app-dependent. No activation or pointer movement. Blocked apps are omitted and counted.", { include_offscreen: z.boolean().optional() }, {
      kind: "read", background: true,
      run: async (agentId, args, _status, settings) => {
        const [listed, elsewhere] = await Promise.all([engine.backgroundWindows(args.include_offscreen), engine.offscreenApps()]);
        const current = await this.options.settings();
        const visible = (app: { bundleId: string | null; within: readonly string[] }) => this.appBlock(agentId, app, settings) !== "no-view" && this.appBlock(agentId, app, current) !== "no-view";
        const windows = listed.filter((window) => visible(window) && scopeAllows(this.effectiveScope(agentId), window));
        // Foreground tools (open_app) are refused under an app scope, so apps elsewhere are only offered without one.
        const reachable = this.effectiveScope(agentId) ? [] : elsewhere.filter(visible);
        const blocked = new Set([...listed, ...elsewhere].filter((app) => !visible(app)).map((app) => app.bundleId ?? app.name)).size;
        const lines = windows.map((window) => `window_id=${window.id} pid=${window.pid} ${window.name} (${window.bundleId ?? "unknown"}) ${JSON.stringify(window.title)}${args.include_offscreen ? ` on_screen=${window.onScreen ?? "unknown"}` : ""}`);
        if (lines.length === 0) lines.push("No readable windows on this desktop");
        if (reachable.length) lines.push(`Running with no window on this desktop (another desktop, minimised or hidden); open_app brings one forward: ${reachable.map((app) => `${app.name} (${app.bundleId ?? "unknown"})`).join(", ")}`);
        if (blocked) lines.push(`${blocked} app${blocked === 1 ? " is" : "s are"} blocked from view in Computer settings and not listed`);
        return { content: textContent(lines.join("\n")) };
      },
    });
    register<{ pid: number; window_id: number; action: WindowOperation }>("manage_window", "Manage exact window", "Explicitly restore, minimize, or request focus for one exact window. May change foreground/window state. No pointer or global-key fallback; acceptance and verified state are separate. Use include_offscreen discovery for eligible minimized windows.", { ...windowInput, action: windowOperationSchema }, {
      kind: "action", lifecycle: true, needsWorkingApp: false,
      target: async (agentId, args, _working, planned) => {
        const window = (await engine.backgroundWindows(true)).find((candidate) => candidate.pid === args.pid && candidate.id === args.window_id);
        if (!window) throw new Refusal("The selected window is unavailable; call list_windows with include_offscreen");
        this.requireWindowScope(agentId, window);
        if (planned?.window && JSON.stringify(planned.window) !== JSON.stringify(window)) throw new Refusal("The selected window changed while waiting; observe it again");
        return { apps: [window], point: null, element: null, window };
      },
      describe: (args, target) => `${args.action} window ${args.window_id} of ${target.apps[0].name}`,
      act: async (args, target) => { target.lifecycleResult = await engine.manageWindow(target.window!, args.action); },
    });
    const observe = async (agentId: string, args: { pid: number; window_id: number; wake_web_content?: boolean }, context: CallContext): Promise<BackgroundState> => {
      if (context.epoch !== this.epochOf(agentId)) throw new Refusal("This operation was revoked; start a new request");
      if (context.signal?.aborted) throw new Refusal(CLIENT_GONE);
      this.requireRunning(agentId);
      const turn = lease.take(agentId);
      const generation = this.backgroundGeneration;
      const window = await selectedWindow(args.pid, args.window_id, await this.options.settings(), agentId);
      const state = await engine.backgroundRead(window, { limit: 2000, includeMenus: !this.effectiveScope(agentId)?.windows, ...(args.wake_web_content ? { wake: true } : {}) });
      const finalSettings = await this.options.settings();
      this.requireRunning(agentId);
      this.requireTurn(agentId, turn);
      this.requireWindowScope(agentId, state.window);
      if (context.signal?.aborted || generation !== this.backgroundGeneration) throw new Refusal("The window observation was revoked");
      if (context.epoch !== this.epochOf(agentId)) throw new Refusal("This operation was revoked; start a new request");
      if (this.appBlock(agentId, state.window, finalSettings) === "no-view") throw new Refusal("The selected app is blocked from view");
      return state;
    };
    register<{ pid: number; window_id: number; element: number; range: number[] }>("read_text_range", "Read a field text range", "Read 1 to 2000 UTF-16 units from an observed field, comparing its full-value fingerprint. No mutation or foreground fallback.", { ...windowInput, element: z.number().int().min(1).max(2000), range: z.array(z.number().int().min(0).max(1000000)).length(2) }, {
      kind: "pause", run: async (args, agentId, context) => {
        const state = this.requireFreshBackground(agentId, this.backgroundStates.get(agentId), args.pid, args.window_id);
        const turn = lease.take(agentId);
        const generation = this.backgroundGeneration;
        this.requireWindowScope(agentId, state.window);
        const result = await engine.backgroundText(state, args.element, args.range);
        const finalSettings = await this.options.settings();
        this.requireRunning(agentId); this.requireWindowScope(agentId, state.window);
        this.requireTurn(agentId, turn);
        if (context.signal?.aborted || generation !== this.backgroundGeneration || context.epoch !== this.epochOf(agentId) || this.appBlock(agentId, state.window, finalSettings) === "no-view") throw new Refusal("Text access was revoked");
        return textContent(JSON.stringify(result));
      },
    });
    // stable_samples reads in a row must match, so a value passing through the expected state on its
    // way elsewhere is not reported as the outcome; a read that does not match starts the count again.
    const waitCondition = async (agentId: string, args: { pid: number; window_id: number; condition: Condition; timeout_ms?: number; stable_samples?: number }, context: CallContext) => {
      const start = Date.now(), deadline = start + (args.timeout_ms ?? 5000), needed = args.stable_samples ?? 1;
      let matched = 0;
      do {
        const state = await observe(agentId, { pid: args.pid, window_id: args.window_id }, context);
        if (state.cut) throw new Refusal("The tree is incomplete; cannot verify a unique condition");
        matched = conditionMatches(state, args.condition) ? matched + 1 : 0;
        if (matched >= needed) return { met: true, waitedMs: Date.now() - start, state, samples: matched };
        if (Date.now() >= deadline) break;
        await sleep(250, context.signal);
      } while (Date.now() <= deadline);
      return { met: false, waitedMs: Date.now() - start, samples: matched };
    };
    const stableSamples = z.number().int().min(1).max(5).optional().describe("Reads in a row that must match, 250 ms apart (default 1)");
    const wakeWebContent = z.boolean().optional().describe("Chromium/Electron apps only: turn on their web accessibility tree first (sets AXManualAccessibility on the app until it quits)");
    register<{ pid: number; window_id: number; selector: Selector; wake_web_content?: boolean }>("find_control", "Find control by meaning", "Find exactly one control by role, label, identifier, value or enabled state. Ambiguous or incomplete trees refuse. Establishes a fresh observation for act_window.", { ...windowInput, selector: selectorSchema, wake_web_content: wakeWebContent }, {
      kind: "pause", run: async (args, agentId, context) => {
        const state = await observe(agentId, args, context);
        if (state.cut) throw new Refusal("The tree is incomplete; narrow the window before selecting uniquely");
        const element = findControl(state, args.selector);
        this.backgroundStates.set(agentId, state); this.backgroundReadAt.set(agentId, Date.now());
        return textContent(JSON.stringify({ element, control: state.elements[element - 1] }));
      },
    });
    for (const name of ["wait_window", "verify_window"] as const) register<{ pid: number; window_id: number; condition: Condition; timeout_ms?: number; stable_samples?: number }>(name, name === "wait_window" ? "Wait for window condition" : "Verify window outcome", "Read-only bounded condition checking. Never retries an input action. stable_samples requires that many matching reads in a row. Returns verified or timed_out and elapsed milliseconds.", { ...windowInput, condition: conditionSchema, timeout_ms: z.number().int().min(100).max(30000).optional(), stable_samples: stableSamples }, {
      kind: "pause", run: async (args, agentId, context) => { const result = await waitCondition(agentId, args, context); return textContent(JSON.stringify({ outcome: result.met ? "verified" : "timed_out", waitedMs: result.waitedMs, samples: result.samples })); },
    });
    register<{ pid: number; window_id: number; ocr?: boolean }>("preview_window", "Preview selected window", "Capture exactly the selected allowed window without activation, at point size. Never captures the whole display as fallback. Optional ocr returns window-local text boxes, for apps that draw their own interface.", { ...windowInput, ocr: z.boolean().optional() }, {
      kind: "pause", run: async (args, agentId, context) => {
        const state = await observe(agentId, args, context);
        const generation = this.backgroundGeneration;
        const turn = lease.take(agentId);
        const shot = await engine.backgroundCapture(state.window);
        const finalSettings = await this.options.settings();
        this.requireRunning(agentId); this.requireWindowScope(agentId, state.window);
        this.requireTurn(agentId, turn);
        if (generation !== this.backgroundGeneration || context.epoch !== this.epochOf(agentId)) throw new Refusal("Preview access was revoked");
        if (context.signal?.aborted || this.appBlock(agentId, state.window, finalSettings) === "no-view") throw new Refusal("Preview access was revoked");
        if (shot.jpeg.length > 10 * 1024 * 1024) throw new Refusal("The window preview exceeds 10 MB");
        const recognized = await this.captureText(shot, args.ocr);
        this.requireRunning(agentId); this.requireTurn(agentId, turn);
        if (generation !== this.backgroundGeneration || context.epoch !== this.epochOf(agentId) || context.signal?.aborted) throw new Refusal("Preview access was revoked");
        return [{ type: "image", data: shot.jpeg.toString("base64"), mimeType: "image/jpeg" }, { type: "text", text: `Selected window ${state.window.id}, ${shot.width} x ${shot.height}; historical capture` }, ...recognized];
      },
    });
    register<{ operation: "acquire" | "yield" | "cancel" | "status"; timeout_ms?: number }>("control_queue", "Control queue", "Join the FIFO control queue, yield ownership, cancel waiting, or read status. Acquiring control never approves an input action.", { operation: z.enum(["acquire", "yield", "cancel", "status"]), timeout_ms: z.number().int().min(100).max(30000).optional() }, {
      kind: "pause", run: async (args, agentId, context) => {
        if (args.operation === "yield") { this.revoke(agentId); lease.release(agentId); context.epoch = this.epochOf(agentId); }
        if (args.operation === "cancel") { this.revoke(agentId); lease.cancelWait(agentId); context.epoch = this.epochOf(agentId); }
        if (args.operation === "acquire") {
          const ticket = Symbol("control-request");
          if (this.queueRequests.has(agentId)) throw new Refusal("This agent already has a control request waiting");
          this.queueRequests.set(agentId, ticket);
          const deadline = Date.now() + (args.timeout_ms ?? 5000);
          try {
            lease.enqueue(agentId);
            while (lease.holderId() !== agentId) {
              this.requireRunning(agentId);
              if (this.queueRequests.get(agentId) !== ticket) throw new Refusal("The queue request was canceled");
              if (context.epoch !== this.epochOf(agentId)) throw new Refusal("The queue request was revoked");
              if (context.signal?.aborted) throw new Refusal(CLIENT_GONE);
              if (!lease.holderId() && lease.queue()[0] === agentId) { lease.take(agentId); break; }
              if (Date.now() >= deadline) throw new Refusal("Control queue wait timed out");
              await sleep(100, context.signal);
            }
          } finally { if (this.queueRequests.get(agentId) === ticket) { this.queueRequests.delete(agentId); lease.cancelWait(agentId); } }
        }
        return textContent(JSON.stringify({ holder: lease.holderId(), queue: lease.queue() }));
      },
    });
    register<Record<string, never>>("list_recipes", "List saved recipes", "List human-managed recipe IDs and titles. Does not execute steps.", {}, { kind: "pause", run: async () => textContent(JSON.stringify(this.options.workflows?.snapshot().recipes.map(({ id, title, parameters }) => ({ id, title, parameters })) ?? [])) });
    const recipeInput = { id: z.string().min(1).max(64), parameters: z.record(z.string(), z.string().max(2000)), ...windowInput };
    for (const name of ["preview_recipe", "run_recipe"] as const) register<{ id: string; parameters: Record<string, string>; pid: number; window_id: number }>(name, name === "preview_recipe" ? "Preview recipe" : "Run reviewed recipe", "Use an immutable saved recipe with validated parameters. Preview performs no desktop action. Runs use the authenticated caller and normal policy/approval on every action, stopping on first failure.", recipeInput, {
      kind: "pause", run: async (args, agentId, context) => {
        if (!this.options.workflows) throw new Refusal("Recipe storage is unavailable");
        const recipe = renderRecipe(this.options.workflows.recipe(args.id), args.parameters);
        if (name === "preview_recipe") return textContent(JSON.stringify(recipe));
        let completed = 0;
        for (const step of recipe.steps) {
          try {
            if (step.kind === "act") {
              const state = await observe(agentId, args, context);
              if (state.cut) throw new Refusal("The tree is incomplete; recipe selection is ambiguous");
              const element = findControl(state, step.selector);
              this.backgroundStates.set(agentId, state); this.backgroundReadAt.set(agentId, Date.now());
              const spec = definitions.get("act_window")!;
              const result = await this.call(seat, "act_window", spec, { pid: args.pid, window_id: args.window_id, element, action: step.action, text: step.text }, context);
              if ("isError" in result && result.isError) throw new Error(result.content.filter((part) => part.type === "text").map((part) => part.text).join("\n"));
              if (step.condition) { const verified = await waitCondition(agentId, { ...args, condition: step.condition, timeout_ms: step.timeoutMs }, context); if (!verified.met) throw new Error("Action accepted but recipe postcondition timed out"); }
            } else {
              const result = await waitCondition(agentId, { ...args, condition: step.condition!, timeout_ms: step.timeoutMs }, context);
              if (!result.met) throw new Error("Recipe condition timed out");
            }
            completed++;
          } catch (error) { return textContent(JSON.stringify({ outcome: "stopped", completed, total: recipe.steps.length, reason: error instanceof Error ? error.message : String(error) })); }
        }
        return textContent(JSON.stringify({ outcome: "completed", completed }));
      },
    });
    register<{ pid: number; window_id: number; offset?: number; limit?: number; include_menus?: boolean; wake_web_content?: boolean }>("read_window", "Read background window", "Read one exact background window without bringing it forward. Page through up to 2000 visited controls with offset/limit; include_menus adds app menus; wake_web_content turns on a Chromium/Electron app's web accessibility tree first. Use returned element numbers with act_window.", { ...windowInput, offset: z.number().int().min(0).max(1999).optional(), limit: z.number().int().min(1).max(2000).optional(), include_menus: z.boolean().optional(), wake_web_content: wakeWebContent }, {
      kind: "read", background: true,
      run: async (agentId, args, _status, settings) => {
        const window = await selectedWindow(args.pid, args.window_id, settings, agentId);
        if (args.include_menus && this.effectiveScope(agentId)?.windows) throw new Refusal("App-wide menus require an app-level grant, not an exact-window grant");
        const state = await engine.backgroundRead(window, { offset: args.offset, limit: args.limit, includeMenus: args.include_menus, ...(args.wake_web_content ? { wake: true } : {}) });
        if (this.appBlock(agentId, state.window, await this.options.settings()) === "no-view") throw new Refusal("The selected app is blocked from view");
        return { content: textContent(`${state.woke ? `Web content accessibility was turned on for ${state.window.name}${state.wokeWith ? ` (${state.wokeWith})` : ""}; it stays on until the app quits.\n` : ""}${describeBackground(state)}`), accepted: () => { this.backgroundStates.set(agentId, state); this.backgroundReadAt.set(agentId, Date.now()); } };
      },
    });
    register<{ pid: number; window_id: number; element: number; action: BackgroundAction; text?: string; range?: number[]; expected?: Condition }>("act_window", "Act in background window", "Act on a control from the latest window read. Supports typed text/widget/menu actions only where advertised. No activation, global keys, real pointer or clipboard fallback. Optional expected checks a postcondition without repeating input.", { ...windowInput, element: z.number().int().min(1).max(2000), action: backgroundActionSchema, text: z.string().max(LIMITS.typeUnits).optional(), range: z.array(z.number().int().min(0).max(1000000)).length(2).optional(), expected: conditionSchema.optional() }, {
      kind: "action", background: true, needsWorkingApp: false,
      expected: (args) => args.expected,
      acted: (args, observed) => observed.elements[args.element - 1],
      target: async (agentId, args, _working, planned) => {
        const state = this.requireFreshBackground(agentId, planned?.background ?? this.backgroundStates.get(agentId), args.pid, args.window_id);
        if (!state.elements[args.element - 1]) throw new Refusal("The element is not in your latest read_window");
        if (["set_value", "insert_text", "replace_range"].includes(args.action) && (args.text === undefined || (args.action === "insert_text" && args.text.length === 0))) throw new Refusal("Text is required for this background edit");
        if (["select_text", "replace_range"].includes(args.action) && !args.range) throw new Refusal("A text range is required for this action");
        const window = await selectedWindow(args.pid, args.window_id, await this.options.settings(), agentId);
        if (JSON.stringify(window) !== JSON.stringify(state.window)) throw new Refusal("The selected window changed; call read_window again");
        return { apps: [window], point: null, element: null, background: state };
      },
      describe: (args, target) => `${args.action} element ${args.element} in background window ${args.window_id} of ${target.apps[0].name}${args.range ? ` range ${args.range[0]}:${args.range[1]}` : ""}${args.text === undefined ? "" : ` (${args.text.length} characters)`}`,
      chars: (args) => args.text?.length ?? 0,
      act: async (args, target) => {
        for (const [agentId, state] of this.backgroundStates) if (state === target.background) this.clearBackground(agentId);
        const result = await engine.backgroundAct(target.background!, args.element, args.action, args.text, args.range);
        if (result.foregroundChanged || result.pointerChanged) throw new Error("The app accepted the action but changed foreground focus or pointer position. Stop and inspect before retrying");
      },
    });
    // Keys for a background window's focused control, posted to that process only. The control must be
    // the app's focused control in its focused window, checked again before every key.
    register<{ pid: number; window_id: number; element: number; text?: string; keys?: string; repeat?: number }>("type_window", "Type in background window", "Type text, or press one key combination, into the focused control of a background window from your latest read_window, without bringing it forward or using global keys. The element must be the app's focused control (use act_window focus first). Keys use physical US key positions. Refused for password fields, during system prompts, and when focus moves. Command, Control and Option shortcuts always ask.", { ...windowInput, element: z.number().int().min(1).max(2000), text: z.string().min(1).max(LIMITS.typeUnits).optional(), keys: z.string().min(1).max(50).optional(), repeat: z.number().int().min(1).max(LIMITS.keyRepeat).optional() }, {
      kind: "action", background: true, backgroundTool: "type_window", needsWorkingApp: false,
      alwaysAsks: ({ keys }) => keys !== undefined && canBeGlobalShortcut(keys),
      target: async (agentId, args, _working, planned) => {
        if ((args.text === undefined) === (args.keys === undefined)) throw new Refusal("Give either text or keys");
        if (args.repeat !== undefined && args.keys === undefined) throw new Refusal("repeat applies to keys only");
        const state = this.requireFreshBackground(agentId, planned?.background ?? this.backgroundStates.get(agentId), args.pid, args.window_id);
        const control = state.elements[args.element - 1];
        if (!control) throw new Refusal("The element is not in your latest read_window");
        if (control.secure) throw new Refusal("Password fields cannot be typed into from the background");
        const window = await selectedWindow(args.pid, args.window_id, await this.options.settings(), agentId);
        if (JSON.stringify(window) !== JSON.stringify(state.window)) throw new Refusal("The selected window changed; call read_window again");
        return { apps: [window], point: null, element: null, background: state };
      },
      describe: (args, target) => args.text !== undefined ? `type ${shownText(args.text)} into element ${args.element} of background window ${args.window_id} of ${target.apps[0].name}` : `press ${args.keys}${(args.repeat ?? 1) > 1 ? ` x${args.repeat}` : ""} in element ${args.element} of background window ${args.window_id} of ${target.apps[0].name}`,
      chars: (args) => args.text?.length ?? 0,
      act: async (args, target) => {
        for (const [agentId, state] of this.backgroundStates) if (state === target.background) this.clearBackground(agentId);
        const result = await engine.backgroundKeys(target.background!, args.element, args.text !== undefined ? { text: args.text } : { keys: args.keys!, repeat: args.repeat ?? 1 });
        if (result.foregroundChanged || result.pointerChanged) throw new Error("The app accepted the keys but changed foreground focus or pointer position. Stop and inspect before retrying");
      },
    });
    // A click at a window-local point of a background window, posted to its process only. Off unless the
    // backgroundClicks setting is on or the agent is in Bypass, because it relies on an undocumented macOS call.
    register<{ pid: number; window_id: number; x: number; y: number; button?: "left" | "right"; count?: number }>("click_window", "Click in background window", "Click a point of a background window you read with read_window or find_control in the last 120 seconds, without bringing it forward or moving the pointer. x and y are window-local points, the pixels of preview_window. count 2 double clicks (left only). Outside Bypass, off unless 'Background clicks' is on in Computerise settings. Refused during system prompts, on password fields, when the point is not on the window, and when the window moved.", { ...windowInput, x: z.number().min(0), y: z.number().min(0), button: z.enum(["left", "right"]).optional(), count: z.number().int().min(1).max(2).optional() }, {
      kind: "action", background: true, backgroundTool: "click_window", needsWorkingApp: false,
      target: async (agentId, args, _working, planned) => {
        const settings = await this.options.settings();
        if (!settings.backgroundClicks && this.requireRunning(agentId) !== "bypass") throw new Refusal("Background clicks are off. Turn on 'Background clicks' in Computerise settings");
        if ((args.count ?? 1) === 2 && (args.button ?? "left") !== "left") throw new Refusal("Double click is left only");
        const state = this.requireFreshBackground(agentId, planned?.background ?? this.backgroundStates.get(agentId), args.pid, args.window_id);
        if (args.x >= state.window.width || args.y >= state.window.height) throw new Refusal(`The point is outside the window (${state.window.width} x ${state.window.height} points)`);
        const window = await selectedWindow(args.pid, args.window_id, settings, agentId);
        if (JSON.stringify(window) !== JSON.stringify(state.window)) throw new Refusal("The selected window changed; call read_window again");
        return { apps: [window], point: null, element: null, background: state };
      },
      describe: (args, target) => `${(args.count ?? 1) === 2 ? "double " : ""}${(args.button ?? "left") === "right" ? "right " : ""}click at ${args.x},${args.y} in background window ${args.window_id} of ${target.apps[0].name}`,
      act: async (args, target) => {
        for (const [agentId, state] of this.backgroundStates) if (state === target.background) this.clearBackground(agentId);
        const result = await engine.backgroundClick(target.background!, { x: args.x, y: args.y }, args.button ?? "left", args.count ?? 1);
        if (result.foregroundChanged || result.pointerChanged) throw new Error("The app accepted the click but changed foreground focus or pointer position. Stop and inspect before retrying");
      },
    });
    // Wheel, hover and drag gestures at window-local points of a background window, posted to its process
    // only. Off unless the backgroundGestures setting is on or the agent is in Bypass: they rely on the same
    // undocumented macOS calls as click_window.
    const localPoint = z.array(z.number().min(0)).length(2);
    const gestureTarget = async (agentId: string, args: { pid: number; window_id: number }, points: number[][], planned: Target | null): Promise<Target> => {
      const settings = await this.options.settings();
      if (!settings.backgroundGestures && this.requireRunning(agentId) !== "bypass") throw new Refusal("Background gestures are off. Turn on 'Background gestures' in Computerise settings");
      const state = this.requireFreshBackground(agentId, planned?.background ?? this.backgroundStates.get(agentId), args.pid, args.window_id);
      for (const [x, y] of points) if (x >= state.window.width || y >= state.window.height) throw new Refusal(`The point is outside the window (${state.window.width} x ${state.window.height} points)`);
      const window = await selectedWindow(args.pid, args.window_id, settings, agentId);
      if (JSON.stringify(window) !== JSON.stringify(state.window)) throw new Refusal("The selected window changed; call read_window again");
      return { apps: [window], point: null, element: null, background: state };
    };
    const gesture = async (target: Target, input: BackgroundGesture) => {
      for (const [agentId, state] of this.backgroundStates) if (state === target.background) this.clearBackground(agentId);
      const result = await engine.backgroundGesture(target.background!, input);
      if (result.foregroundChanged || result.pointerChanged) throw new Error("The app accepted the gesture but changed foreground focus or pointer position. Stop and inspect before retrying");
    };
    const gestureRefusals = "Outside Bypass, off unless 'Background gestures' is on in Computerise settings. Refused during system prompts, on password fields, when a point is not on the window, and when the window moved.";
    register<{ pid: number; window_id: number; x: number; y: number; direction: ScrollDirection; amount?: number }>("scroll_window", "Scroll in background window", `Scroll by lines at a point of a background window you read with read_window or find_control in the last 120 seconds, without bringing it forward or moving the pointer. Use it where act_window has no scroll action. x and y are window-local points, the pixels of preview_window. ${gestureRefusals}`, { ...windowInput, x: z.number().min(0), y: z.number().min(0), direction: z.enum(["up", "down", "left", "right"]), amount: z.number().int().min(1).max(LIMITS.scrollAmount).optional() }, {
      kind: "action", background: true, backgroundTool: "scroll_window", needsWorkingApp: false,
      target: (agentId, args, _working, planned) => gestureTarget(agentId, args, [[args.x, args.y]], planned),
      describe: (args, target) => `scroll ${args.direction} ${args.amount ?? 3} at ${args.x},${args.y} in background window ${args.window_id} of ${target.apps[0].name}`,
      act: (args, target) => gesture(target, { type: "scroll", point: { x: args.x, y: args.y }, direction: args.direction, amount: args.amount ?? 3 }),
    });
    register<{ pid: number; window_id: number; x: number; y: number }>("hover_window", "Hover in background window", `Move a virtual pointer to a point of a background window you read with read_window or find_control in the last 120 seconds, for hover menus and tooltips, without moving your pointer. x and y are window-local points, the pixels of preview_window. ${gestureRefusals}`, { ...windowInput, x: z.number().min(0), y: z.number().min(0) }, {
      kind: "action", background: true, backgroundTool: "hover_window", needsWorkingApp: false,
      target: (agentId, args, _working, planned) => gestureTarget(agentId, args, [[args.x, args.y]], planned),
      describe: (args, target) => `hover at ${args.x},${args.y} in background window ${args.window_id} of ${target.apps[0].name}`,
      act: (args, target) => gesture(target, { type: "hover", point: { x: args.x, y: args.y } }),
    });
    register<{ pid: number; window_id: number; from: number[]; to: number[] }>("drag_window", "Drag in background window", `Drag with the left button from one point to another inside one background window you read with read_window or find_control in the last 120 seconds, without moving your pointer. Points are window-local, the pixels of preview_window. If stopped midway, the button is released. ${gestureRefusals}`, { ...windowInput, from: localPoint, to: localPoint }, {
      kind: "action", background: true, backgroundTool: "drag_window", needsWorkingApp: false,
      target: (agentId, args, _working, planned) => gestureTarget(agentId, args, [args.from, args.to], planned),
      describe: (args, target) => `drag from ${args.from[0]},${args.from[1]} to ${args.to[0]},${args.to[1]} in background window ${args.window_id} of ${target.apps[0].name}`,
      act: (args, target) => gesture(target, { type: "drag", from: { x: args.from[0], y: args.from[1] }, to: { x: args.to[0], y: args.to[1] } }),
    });
    // Find, optionally reveal, act once, then verify, in one call. Every input (each reveal scroll and the
    // final action) goes through act_window's full pipeline, so each asks in Ask mode, is rate limited
    // and audited, and passes every check. The action is never repeated.
    const revealDirection = z.enum(["up", "down", "left", "right"]);
    const actControlAction = workflowActionSchema.exclude(["select_text", "replace_range"]);
    type ActControlArgs = { pid: number; window_id: number; selector: Selector; action: z.infer<typeof actControlAction>; text?: string; expected: Condition; timeout_ms?: number; stable_samples?: number; reveal?: { direction: z.infer<typeof revealDirection>; max_scroll_steps?: number }; wake_web_content?: boolean };
    register<ActControlArgs>("act_control", "Find, act and verify", "Find exactly one control by selector, optionally scroll its window's scroll bar to reveal it (reveal.max_scroll_steps, default 0), act on it once, then verify the required expected condition. Each scroll and the action are separate approved inputs; nothing is retried. Reports input sent/not_sent/unknown and verified.", {
      ...windowInput,
      selector: selectorSchema,
      action: actControlAction,
      text: z.string().max(LIMITS.typeUnits).optional(),
      expected: conditionSchema,
      timeout_ms: z.number().int().min(100).max(30000).optional(),
      stable_samples: stableSamples,
      reveal: z.object({ direction: revealDirection, max_scroll_steps: z.number().int().min(0).max(10).optional() }).optional(),
      wake_web_content: wakeWebContent,
    }, {
      kind: "pause", sendsInput: true,
      run: async (args, agentId, context) => {
        const outcome = context.outcome;
        if (!outcome) throw new Error("act_control ran without an outcome record");
        const actSpec = definitions.get("act_window")!;
        // The worst input state of any step wins: unknown over sent over not_sent.
        const send = async (actArgs: Record<string, unknown>, step: string) => {
          const result = await this.call(seat, "act_window", actSpec, { pid: args.pid, window_id: args.window_id, ...actArgs }, context);
          const input = (result.structuredContent as Outcome | undefined)?.input ?? "unknown";
          if (input === "unknown" || (input === "sent" && outcome.input === "not_sent")) outcome.input = input;
          if (result.isError) throw new Error(`act_control stopped at ${step}: ${result.content.flatMap((part) => (part.type === "text" && !part.text.startsWith("outcome: ") ? [part.text] : [])).join("\n")}`);
        };
        const remember = (state: BackgroundState) => { this.backgroundStates.set(agentId, state); this.backgroundReadAt.set(agentId, Date.now()); };
        const maxScrolls = args.reveal?.max_scroll_steps ?? 0;
        let state = await observe(agentId, args, context);
        let scrolls = 0;
        let element: number;
        for (;;) {
          if (state.cut) throw new Refusal("The tree is incomplete; narrow the window before selecting uniquely");
          const found = matchingControls(state, args.selector);
          if (found.length > 1) throw new Refusal(`The selector matched ${found.length} controls; expected exactly one. Nothing was sent`);
          if (found.length === 1) { element = found[0]; break; }
          if (!args.reveal || scrolls >= maxScrolls) throw new Refusal(`No control matched the selector${scrolls ? ` after ${scrolls} scroll steps` : ""}; the action was not sent`);
          const orientation = args.reveal.direction === "up" || args.reveal.direction === "down" ? "AXVerticalOrientation" : "AXHorizontalOrientation";
          const bars = state.elements.flatMap((control, index) => (control.role === "AXScrollBar" && control.orientation === orientation && control.enabled !== false ? [index + 1] : []));
          if (bars.length !== 1) throw new Refusal(`Cannot choose a scroll area: the window has ${bars.length} ${orientation === "AXVerticalOrientation" ? "vertical" : "horizontal"} scroll bars; the action was not sent`);
          remember(state);
          await send({ element: bars[0], action: `scroll_${args.reveal.direction}` }, `reveal scroll ${scrolls + 1}`);
          scrolls++;
          state = await observe(agentId, { pid: args.pid, window_id: args.window_id }, context);
        }
        remember(state);
        await send({ element, action: args.action, ...(args.text === undefined ? {} : { text: args.text }) }, "the action");
        const verified = await waitCondition(agentId, { pid: args.pid, window_id: args.window_id, condition: args.expected, timeout_ms: args.timeout_ms, stable_samples: args.stable_samples }, context);
        outcome.verified = verified.met;
        return textContent(JSON.stringify({ outcome: verified.met ? "verified" : "timed_out", element, control: state.elements[element - 1], scrolls, waitedMs: verified.waitedMs, samples: verified.samples }));
      },
    });
    // Replaces the SDK's own handler, which only knows this POST's requests.
    mcp.server.setNotificationHandler(CancelledNotificationSchema, ({ params }) => {
      if (params.requestId !== undefined) this.running.get(runningKey(seat, params.requestId))?.abort();
    });
    // A point given directly, or the middle of a control from the agent's last ui_snapshot. Before
    // acting, the control's window is read again and must still list that control under the number
    // the user approved; the point then comes from that fresh read.
    const pointerTarget = async (agentId: string, { x, y, element }: PointerArgs, _working: AppRef | null, planned: Target | null): Promise<Target> => {
      this.requireObservedLayout(agentId, await engine.status());
      const layout = planned?.apps[0]?.layout ?? this.observedLayouts.get(agentId);
      if (element === undefined) {
        if (x === undefined || y === undefined) throw new Refusal(ELEMENT_OR_POINT);
        return { apps: [{ ...await this.appAt({ x, y }), ...(layout ? { layout } : {}) }], point: { x, y }, element: null };
      }
      if (x !== undefined || y !== undefined) throw new Refusal(ELEMENT_OR_POINT);
      let expected: ExpectedElement;
      let frame: ExpectedElement["element"]["frame"];
      let liveRead: UiSnapshot | undefined;
      if (planned?.element) {
        expected = planned.element;
        // The user may have blocked the app while the action waited; a blocked app is never read.
        this.requireInputAllowed(agentId, [expected.app], await this.options.settings());
        if ((await engine.status()).front?.pid !== expected.pid) throw new Refusal(`${expected.app.name} is no longer in front; call ui_snapshot again`);
        liveRead = await engine.uiSnapshot(expected.pid, expected.max);
        const live = matchLive(expected, liveRead);
        if ("refusal" in live) throw new Refusal(live.refusal);
        frame = live.element.frame;
      } else {
        const picked = pickElement(this.options.elements.get(agentId), element);
        if ("refusal" in picked) throw new Refusal(picked.refusal);
        expected = picked.expected;
        frame = expected.element.frame;
      }
      const point = center(frame);
      const app = await this.appAt(point);
      if (app.bundleId !== expected.app.bundleId) throw new Refusal(`Element ${element} is not on ${expected.app.name}'s window at ${at(point)}: ${app.name} is there`);
      return { apps: [{ ...app, ...(layout ? { layout } : {}) }], point, element: expected, live: liveRead };
    };
    // Keyboard input goes to the front app; before approval that is meant to be the working app.
    const keyboardTarget = async (agentId: string, _args: unknown, working: AppRef | null, planned: Target | null): Promise<Target> => {
      if (planned === null && working?.pid !== undefined) return { apps: [working], point: null, element: null };
      if (planned === null && working) await this.bringForward(working);
      const front = (await engine.status()).front;
      const app = front ? { bundleId: front.bundleId, name: front.name, within: front.within, pid: front.pid } : null;
      if (planned === null && working && app?.bundleId !== working.bundleId) throw new Refusal("The working app changed; take a new screenshot");
      if (planned === null && app) lease.setWorkingApp(agentId, app);
      return { apps: app ? [app] : [], point: null, element: null, ...(this.requireRunning(agentId) === "bypass" ? { allowSecureField: true as const } : {}) };
    };

    register<Record<string, never>>(
      "status",
      "Status",
      "Report whether computer use is on for you or stopped, who holds the screen, whether Paseo has the macOS permissions, and which app your input goes to. Answers even when computer use is off.",
      {},
      { kind: "info", run: async (agentId) => textContent(await this.statusReport(agentId)) },
    );

    register("screenshot", "Screenshot", "Capture the primary display or an explicit display_id from status. Image is point-sized; add its reported global origin to image-local points for input. Optional ocr returns image-local text boxes, not element IDs.", { ocr: z.boolean().optional(), display_id: z.number().int().positive().optional() }, this.screenshotSpec);

    register<Record<string, never>>("cursor_position", "Pointer position", "Report where the pointer is and which app is in front.", {}, {
      kind: "read",
      run: async (_agentId, _args, status) => {
        const front = status.front ? appLabel(status.front) : "none";
        return { content: textContent(`Pointer at ${at({ x: Math.round(status.cursor.x), y: Math.round(status.cursor.y) })}; front app: ${front}`) };
      },
    });

    register<{ seconds: number }>(
      "wait",
      "Wait",
      `Wait for an app to finish loading or animating, up to ${MAX_WAIT_SECONDS} seconds. Takes no screenshot.`,
      { seconds: z.number().min(0.1).max(MAX_WAIT_SECONDS) },
      {
        kind: "pause",
        run: async ({ seconds }, _agentId, { signal }) => {
          await sleep(seconds * 1_000, signal);
          return textContent(`Waited ${seconds} seconds`);
        },
      },
    );

    register<{ region: [number, number, number, number]; ocr?: boolean; display_id?: number }>(
      "zoom",
      "Zoom",
      "Capture a region of the main display at full pixel resolution, to read small text.",
      { region: z.array(z.number().int()).length(4).describe("[x0, y0, x1, y1] in global points"), ocr: z.boolean().optional(), display_id: z.number().int().positive().optional() },
      {
        kind: "read",
        observesCoordinates: true,
        run: async (agentId, { region, ocr, display_id }, status, settings) => {
          const pid = capturedPid(status, settings);
          const display = selectDisplay(activeDisplays(status), display_id);
          let recognized: Content[] = [];
          const { shot, note } = await this.hidingCapture(agentId, settings, async (hide) => {
            const shot = await engine.zoom(region, pid, hide, display_id);
            recognized = await this.captureText(shot, ocr);
            return shot;
          });
          return {
            content: [
              { type: "image", data: shot.jpeg.toString("base64"), mimeType: "image/jpeg" },
              { type: "text", text: `Region [${region.join(", ")}], ${shot.width} x ${shot.height} pixels${note}` },
              ...(display_id === undefined ? [] : textContent(`Display ${display.id}; image origin in global points (${region[0]}, ${region[1]}); ${display.scale} image pixels per logical point`)),
              ...recognized,
            ],
          };
        },
      },
    );

    register<{ max_elements?: number }>(
      "ui_snapshot",
      "Accessibility snapshot",
      "List the front window's controls as text (role, label, value, frame in points), for reading the screen without images. Pass a control's number as element to click, move, or scroll to act on it; the action is refused if that control changed.",
      { max_elements: z.number().int().min(1).max(LIMITS.snapshotElements).optional() },
      {
        kind: "read",
        observesCoordinates: true,
        run: (agentId, { max_elements }, status, settings) =>
          this.controlsSpec(max_elements ?? SNAPSHOT_ELEMENTS, (front, snapshot) => {
            const lines = snapshot.elements.map((element, i) => {
              const label = element.label ? ` ${JSON.stringify(element.label)}` : "";
              const value = element.value !== null ? ` value=${JSON.stringify(element.value)}` : "";
              const frame = element.frame ? ` at ${element.frame[0]},${element.frame[1]} ${element.frame[2]}x${element.frame[3]}` : "";
              return `${i + 1}. ${element.role ?? "unknown"}${label}${value}${frame}`;
            });
            const cut = snapshot.cut ? ", cut short" : "";
            return [`Front window of ${appLabel(front)} (${lines.length} elements${cut}):`, ...lines].join("\n");
          }).run(agentId, {}, status, settings),
      },
    );

    register<PointerArgs & { button?: MouseButton; count?: number; modifiers?: string[] }>(
      "click",
      "Click",
      "Click at a point, or on a control by its number from your last ui_snapshot.",
      {
        x: coordinate.optional(),
        y: coordinate.optional(),
        element: elementNumber,
        screenshot: screenshotAfter,
        button: z.enum(["left", "right", "middle"]).optional(),
        count: z.number().int().min(1).max(LIMITS.clickCount).optional().describe("2 for a double click"),
        modifiers: z.array(z.string().max(10)).max(4).optional().describe("cmd, shift, option, ctrl"),
      },
      {
        kind: "action",
        needsWorkingApp: true,
        scopable: true,
        target: pointerTarget,
        describe: ({ button = "left", count = 1, modifiers = [] }, target) =>
          `click ${button}${count > 1 ? ` x${count}` : ""}${modifiers.length ? ` with ${modifiers.join("+")}` : ""} ${target.element ? "on" : "at"} ${where(target)} on ${target.apps[0].name}`,
        act: ({ button = "left", count = 1, modifiers = [] }, target) => engine.click(pointOf(target), { button, count, modifiers }, target.apps[0]),
        after: (_agentId, _args, target) => failsafe.notePlaced(pointOf(target)),
      },
    );

    register<PointerArgs>(
      "move",
      "Move",
      "Move the pointer to a point, or to a control by its number from your last ui_snapshot.",
      { x: coordinate.optional(), y: coordinate.optional(), element: elementNumber, screenshot: screenshotAfter },
      {
        kind: "action",
        needsWorkingApp: true,
        scopable: true,
        target: pointerTarget,
        describe: (_args, target) => `move the pointer to ${where(target)} over ${target.apps[0].name}`,
        act: (_args, target) => engine.move(pointOf(target), target.apps[0]),
        after: (_agentId, _args, target) => failsafe.notePlaced(pointOf(target)),
      },
    );

    register<{ from: [number, number]; to: [number, number] }>("drag", "Drag", "Press the left button at one point, move to another, and release.", { from: pair, to: pair, screenshot: screenshotAfter }, {
      kind: "action",
      needsWorkingApp: true,
      scopable: true,
      target: async (agentId, { from, to }, _working, planned) => {
        this.requireObservedLayout(agentId, await engine.status());
        const layout = planned?.apps[0]?.layout ?? this.observedLayouts.get(agentId);
        const start = await this.appAt({ x: from[0], y: from[1] });
        const end = await this.appAt({ x: to[0], y: to[1] });
        return { apps: [{ ...start, ...(layout ? { layout } : {}) }, { ...end, ...(layout ? { layout } : {}) }], point: null, element: null };
      },
      describe: ({ from, to }, { apps: [start, end] }) => `drag from ${at({ x: from[0], y: from[1] })} on ${start.name} to ${at({ x: to[0], y: to[1] })} on ${end.name}`,
      act: ({ from, to }, { apps: [fromApp, toApp] }) => engine.drag({ x: from[0], y: from[1] }, { x: to[0], y: to[1] }, { from: fromApp, to: toApp }),
      after: (_agentId, { to }) => failsafe.notePlaced({ x: to[0], y: to[1] }),
    });

    register<PointerArgs & { direction: ScrollDirection; amount?: number }>(
      "scroll",
      "Scroll",
      "Scroll by lines at a point, or on a control by its number from your last ui_snapshot.",
      {
        x: coordinate.optional(),
        y: coordinate.optional(),
        element: elementNumber,
        direction: z.enum(["up", "down", "left", "right"]),
        amount: z.number().int().min(1).max(LIMITS.scrollAmount).optional(),
        screenshot: screenshotAfter,
      },
      {
        kind: "action",
        needsWorkingApp: true,
        scopable: true,
        target: pointerTarget,
        describe: ({ direction, amount = 3 }, target) => `scroll ${direction} ${amount} ${target.element ? "on" : "at"} ${where(target)} on ${target.apps[0].name}`,
        act: ({ direction, amount = 3 }, target) => engine.scroll(pointOf(target), direction, amount, target.apps[0]),
        after: (_agentId, _args, target) => failsafe.notePlaced(pointOf(target)),
      },
    );

    register<{ text: string }>("type", "Type", "Type text into the app you are working in.", { text: z.string().min(1).max(LIMITS.typeUnits), screenshot: screenshotAfter }, {
      kind: "action",
      needsWorkingApp: true,
      target: keyboardTarget,
      describe: ({ text }) => `type ${shownText(text)}`,
      act: ({ text }, { apps: [app], allowSecureField }) => (allowSecureField ? engine.type(text, receiverId(app), app.pid, true) : engine.type(text, receiverId(app), app.pid)),
      chars: ({ text }) => text.length,
    });

    register<{ keys: string; repeat?: number; layout?: "physical-us" | "current" }>(
      "key",
      "Key press",
      "Press a physical US-layout key combination in the app you are working in: Return, Tab, cmd+s, cmd++ (Command-plus), ctrl+Page_Down, F1-F20, Help or keypad names such as KP_Enter and KP_Add, or punctuation names such as minus, equal, grave, comma and period. Shifted symbols add Shift. Use type for Unicode text.",
      { keys: z.string().min(1).max(50), repeat: z.number().int().min(1).max(LIMITS.keyRepeat).optional(), layout: z.enum(["physical-us", "current"]).optional(), screenshot: screenshotAfter },
      {
        kind: "action",
        needsWorkingApp: true,
        target: keyboardTarget,
        alwaysAsks: ({ keys, layout }) => canBeGlobalShortcut(keys, layout),
        pressesEscape: ({ keys, layout }) => pressesEscape(keys, layout),
        describe: ({ keys, repeat = 1 }) => `press ${keys}${repeat > 1 ? ` x${repeat}` : ""}`,
        act: ({ keys, repeat = 1, layout }, { apps: [app], allowSecureField }) => allowSecureField ? engine.key(keys, repeat, receiverId(app), app.pid, layout ?? "physical-us", true) : layout === undefined ? engine.key(keys, repeat, receiverId(app), app.pid) : engine.key(keys, repeat, receiverId(app), app.pid, layout),
      },
    );

    register<{ name: string }>("open_app", "Open app", "Open or switch to an app by name; it becomes the app you are working in.", { name: z.string().min(1).max(200), screenshot: screenshotAfter }, {
      kind: "action",
      postsNoEvents: true,
      needsWorkingApp: false,
      target: async (_agentId, { name }) => {
        const app = await engine.resolveApp(name);
        if (app === null) throw new Refusal(`No app named ${JSON.stringify(name)}`);
        return { apps: [{ bundleId: app.bundleId, name, within: app.within }], point: null, element: null, opens: app };
      },
      describe: (_args, { apps: [app] }) => `open ${appLabel(app)}`,
      act: async (_args, { opens }) => engine.openApp(opens!),
      after: (agentId, _args, { apps: [app] }) => lease.setWorkingApp(agentId, app),
    });

    return mcp;
  }

  listen(port: number): Promise<Server> {
    const http = createServer((req, res) => {
      void this.handle(req, res).catch((error: unknown) => {
        console.error(`[computerise] MCP request failed: ${String(error)}`);
        if (!res.headersSent) res.writeHead(500).end("Internal error");
      });
    });
    return new Promise((resolve, reject) => {
      http.once("error", reject);
      http.listen(port, "127.0.0.1", () => {
        http.off("error", reject);
        resolve(http);
      });
    });
  }

  // Same shape as memorise's handler: POST only, token first, size cap, a fresh server per request.
  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (new URL(req.url ?? "/", "http://127.0.0.1").pathname !== PATH) {
      res.writeHead(404).end(`Expected ${PATH}`);
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405, { Allow: "POST" }).end("Only POST is supported");
      return;
    }
    const scope = this.options.tokens.verify(req.headers.authorization);
    if (!scope) {
      res.writeHead(401).end("Computer token missing or not valid. Recreate the agent to get a new one.");
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > MAX_REQUEST_BYTES) {
        res.writeHead(413).end(`Request larger than ${MAX_REQUEST_BYTES} bytes`);
        return;
      }
      chunks.push(chunk as Buffer);
    }
    let body: unknown;
    try {
      body = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
    } catch {
      res.writeHead(400).end("Expected a JSON-RPC request body");
      return;
    }
    const mcp = this.buildServer(scope);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      void transport.close();
      void mcp.close();
    });
    await mcp.connect(transport);
    await transport.handleRequest(req, res, body);
  }
}
