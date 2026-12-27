import { z } from "zod";
import { type Mode, type ModeOutcome, type ReviewedChat, modeSchema, type Settings } from "../shared/contracts";
import { BUILT_IN_BLOCKS, PASEO_BUNDLE_ID } from "../shared/blocks";
import { readJsonFile, writeJsonFile } from "./json-file";
import type { DesktopDisplay } from "./displays";

// The mode of an agent the user has not set one for.
export const DEFAULT_MODE: Mode = "ask";

export type BlockLevel = "none" | "no-input" | "no-view";
// within lists the bundle ids of the app bundles that contain the app, innermost first.
export type AppRef = { bundleId: string | null; name: string; within: readonly string[]; pid?: number; layout?: DesktopDisplay[] };
export type Point = { x: number; y: number };

const STRICTNESS: readonly BlockLevel[] = ["none", "no-input", "no-view"];

// How an action finds its receiver. Foreground tools confirm the front app by bundle id; exact-window
// tools are bound to a process launch, a window id and a fresh read, so they need no bundle id.
export type InputTarget = "app" | "exact-window";

// An app inside a blocked app's bundle, such as its menu-bar helper, is blocked at least as strictly
// as every app that contains it. Bypass ignores every block, but an app with no bundle id (for example
// one launched through sandbox-exec) takes input only through the exact-window tools.
export function blockLevel(app: { bundleId: string | null; within: readonly string[] }, settings: Settings, mode?: Mode, target: InputTarget = "app"): BlockLevel {
  if (mode === "bypass") return app.bundleId === null && target === "app" ? "no-input" : "none";
  const levels = [app.bundleId, ...app.within].map((bundleId) => ownLevel(bundleId, settings, mode));
  return levels.reduce((strictest, level) => (STRICTNESS.indexOf(level) > STRICTNESS.indexOf(strictest) ? level : strictest));
}

const BUILT_IN_BLOCK_BY_ID = new Map(BUILT_IN_BLOCKS.map((block) => [block.bundleId.toLowerCase(), block]));

// An app without a bundle id cannot be matched against the list, so it is not acted on.
function ownLevel(bundleId: string | null, settings: Settings, mode?: Mode): BlockLevel {
  if (bundleId === null) return "no-input";
  if (settings.extraNoView.includes(bundleId)) return "no-view";
  if (bundleId === PASEO_BUNDLE_ID) return "no-input";
  // Built-in ids are matched without case: apps differ in how they case their own ids across releases.
  const builtIn = BUILT_IN_BLOCK_BY_ID.get(bundleId.toLowerCase());
  if (builtIn) return builtIn.level;
  if (settings.extraNoInput.includes(bundleId)) return "no-input";
  return "none";
}

export class LeaseHeldError extends Error {
  constructor(readonly holder: string) {
    super(`Agent ${holder} is using the screen`);
  }
}

// One agent drives the mouse and keyboard at a time. The lease also remembers the app that agent is
// working in, so actions approved later still go to that app.
// Each take by an agent that did not hold the screen starts a new turn number, so an action planned
// before a release (turn end, close, Stop, idle) can tell it no longer holds the screen it planned on.
export class Lease {
  private readonly waiting: string[] = [];
  private holder: { agentId: string; workingApp: AppRef | null; lastCall: number; turn: number } | null = null;
  private turns = 0;

  constructor(
    private readonly idleMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  private current(): typeof this.holder {
    if (this.holder && this.now() - this.holder.lastCall >= this.idleMs) this.holder = null;
    return this.holder;
  }

  take(agentId: string): number {
    const holder = this.current();
    if (holder && holder.agentId !== agentId) throw new LeaseHeldError(holder.agentId);
    if (holder) {
      holder.lastCall = this.now();
      return holder.turn;
    }
    if (this.waiting.length && this.waiting[0] !== agentId) throw new LeaseHeldError(this.waiting[0]);
    this.cancelWait(agentId);
    this.turns += 1;
    this.holder = { agentId, workingApp: null, lastCall: this.now(), turn: this.turns };
    return this.turns;
  }

  holderId(): string | null {
    return this.current()?.agentId ?? null;
  }

  // Counts as a call: an action waiting for the user's answer keeps the screen, so no other agent
  // takes it meanwhile. A turn that was released or lapsed stays gone.
  keepAlive(agentId: string, turn: number): void {
    const holder = this.current();
    if (holder?.agentId === agentId && holder.turn === turn) holder.lastCall = this.now();
  }

  holds(agentId: string, turn: number): boolean {
    const holder = this.current();
    return holder?.agentId === agentId && holder.turn === turn;
  }

  release(agentId: string): void {
    if (this.holder?.agentId === agentId) this.holder = null;
  }

  enqueue(agentId: string): number {
    if (this.holderId() === agentId) return 0;
    if (!this.waiting.includes(agentId)) {
      if (this.waiting.length >= 50) throw new Error("The control queue is full (50 agents)");
      this.waiting.push(agentId);
    }
    return this.waiting.indexOf(agentId) + 1;
  }

  cancelWait(agentId: string): void { const index = this.waiting.indexOf(agentId); if (index !== -1) this.waiting.splice(index, 1); }
  queue(): string[] { return [...this.waiting]; }

  releaseAll(): void {
    this.holder = null;
    this.waiting.length = 0;
  }

  workingApp(agentId: string): AppRef | null {
    const holder = this.current();
    return holder?.agentId === agentId ? holder.workingApp : null;
  }

  setWorkingApp(agentId: string, app: AppRef): void {
    const holder = this.current();
    if (holder?.agentId !== agentId) throw new Error(`Agent ${agentId} does not hold the screen`);
    holder.workingApp = app;
  }
}

export class RateLimiter {
  private readonly times = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  // Bypass passes a higher factor: more room for a trusted agent, and still an end to a runaway loop.
  take(agentId: string, factor = 1): void {
    const limit = this.limit * factor;
    const now = this.now();
    const recent = (this.times.get(agentId) ?? []).filter((time) => now - time < this.windowMs);
    if (recent.length >= limit) throw new Error(`Refused: ${limit} actions in the last minute. Slow down.`);
    this.times.set(agentId, [...recent, now]);
  }

  release(agentId: string): void {
    this.times.delete(agentId);
  }
}

const CORNER_POINTS = 2;

function inCorner(point: Point): boolean {
  return point.x <= CORNER_POINTS && point.y <= CORNER_POINTS;
}

// The user stops computer use by pushing the pointer into the top-left corner. A pointer the plugin
// itself put there does not count.
export class Failsafe {
  private lastPlaced: Point | null = null;

  notePlaced(point: Point): void {
    this.lastPlaced = point;
  }

  // The agent's own placement excuses one check, its next call, so it cannot park the pointer in
  // the corner. Reads that report an action's own result pass keepPlacement and leave it for that call.
  tripped(cursor: Point, { keepPlacement = false } = {}): boolean {
    const placedInCorner = this.lastPlaced !== null && inCorner(this.lastPlaced);
    if (!keepPlacement) this.lastPlaced = null;
    return inCorner(cursor) && !placedInCorner;
  }
}

// How much each mode allows; a lower rank never allows anything a higher one does not.
export const MODE_RANK: Record<Mode, number> = { off: 0, ask: 1, auto: 2, bypass: 3 };

// version 2: an agent without a saved mode is in DEFAULT_MODE. Files without it are older, when
// such an agent was off.
const controlSchema = z.object({ version: z.literal(2).optional(), modes: z.record(z.string(), modeSchema), stopped: z.boolean() });
type Control = z.infer<typeof controlSchema>;

// Per-agent modes and the global stop, kept on disk so a restart or crash loop cannot clear a stop.
export class ControlStore {
  private writes: Promise<void> = Promise.resolve();
  private revision = 0;
  private modeRevision = 0;

  private constructor(
    private readonly path: string,
    private state: Control,
    readonly problem: string | null,
  ) {}

  static async open(path: string): Promise<ControlStore> {
    const { value, problem } = await readJsonFile(path, controlSchema, { modes: {}, stopped: false });
    return new ControlStore(path, value, problem);
  }

  mode(agentId: string): Mode {
    return Object.hasOwn(this.state.modes, agentId) ? this.state.modes[agentId] : DEFAULT_MODE;
  }

  stopped(): boolean {
    return this.state.stopped;
  }

  modes(): Record<string, Mode> {
    return { ...this.state.modes };
  }

  // A mode that allows less (auto to ask, anything to off) is the safer change, so it applies at once
  // and wins over any save in flight; a mode that allows more applies only once it is saved.
  setMode(agentId: string, mode: Mode): Promise<void> {
    const parsed = modeSchema.parse(mode);
    this.modeRevision += 1;
    const lowers = MODE_RANK[parsed] <= MODE_RANK[this.mode(agentId)];
    return this.save((current) => ({ ...current, modes: { ...current.modes, [agentId]: parsed } }), lowers);
  }

  setReviewedModes(expected: readonly ReviewedChat[], mode: Mode, membership: () => Promise<ReviewedChat[]>, revoke: (agentId: string, current: Mode) => void): Promise<ModeOutcome[]> {
    const parsed = modeSchema.parse(mode);
    const run = this.writes.then(async () => {
      const revision = this.modeRevision;
      const latest = await membership();
      const actual = new Map(latest.map((chat) => [chat.id, chat.current]));
      if (revision !== this.modeRevision || actual.size !== latest.length || new Set(expected.map((chat) => chat.id)).size !== expected.length || actual.size !== expected.length
        || expected.some((chat) => !actual.has(chat.id) || actual.get(chat.id) !== chat.current || (chat.current !== null && this.mode(chat.id) !== chat.current))) {
        throw new Error("Workspace chats or modes changed; refresh and review again. No changes were sent");
      }
      const equipped = expected.filter((chat): chat is ReviewedChat & { current: Mode } => chat.current !== null);
      if (!equipped.length) throw new Error("This workspace has no chats with computer tools; refresh the workspace controls");
      for (const chat of equipped) if (chat.current !== parsed) revoke(chat.id, chat.current);
      const modes = { ...this.state.modes };
      for (const chat of equipped) modes[chat.id] = parsed;
      // Lowering access stays immediate and survives a failed save. Higher modes wait for disk.
      for (const chat of equipped) if (MODE_RANK[parsed] <= MODE_RANK[chat.current]) this.state = { ...this.state, modes: { ...this.state.modes, [chat.id]: parsed } };
      this.modeRevision += 1;
      const writeRevision = ++this.revision;
      let saved = false;
      try {
        await writeJsonFile(this.path, { ...this.state, modes });
        saved = true;
        if (writeRevision === this.revision) this.state = { ...this.state, modes };
      } catch (error) {
        console.error("Computerise could not persist reviewed workspace modes", error);
      }
      return equipped.map((chat): ModeOutcome => ({ agentId: chat.id, mode: this.mode(chat.id), outcome: !saved ? "unconfirmed" : this.mode(chat.id) === parsed ? "acknowledged" : "superseded" }));
    });
    this.writes = run.then(() => undefined, () => undefined);
    return run;
  }

  setStopped(stopped: boolean): Promise<void> {
    this.modeRevision += 1;
    return this.save((current) => ({ ...current, stopped }), stopped);
  }

  // Saves Off for every agent that already has the tools and no saved mode, once, so an upgrade or an
  // unreadable file never gives an existing agent more access; only agents created later start in
  // DEFAULT_MODE. Applied in memory even if the write fails, and repeated on the next start.
  keepExistingAgentsOff(agentIds: readonly string[]): Promise<void> {
    if (this.state.version === 2) return Promise.resolve();
    this.modeRevision += 1;
    return this.save((current) => ({ ...current, version: 2, modes: { ...Object.fromEntries(agentIds.map((agentId) => [agentId, "off" as const])), ...current.modes } }), true);
  }

  removeAgent(agentId: string): Promise<void> {
    this.modeRevision += 1;
    return this.save((current) => {
      const modes = { ...current.modes };
      delete modes[agentId];
      return { ...current, modes };
    }, true);
  }

  private save(change: (current: Control) => Control, keepOnFailure = false): Promise<void> {
    let write: Promise<void>;
    if (keepOnFailure) {
      const next = change(this.state);
      this.state = next;
      this.revision += 1;
      write = this.writes.then(() => writeJsonFile(this.path, next));
    } else {
      write = this.writes.then(async () => {
        const revision = this.revision;
        const next = change(this.state);
        await writeJsonFile(this.path, next);
        // A safer change (Stop, a lower mode, a removal) may have happened during this write. Its queued
        // snapshot will repair disk next; never overwrite that safer in-memory state here.
        if (this.revision === revision) this.state = next;
      });
    }
    this.writes = write.catch(() => undefined);
    return write;
  }
}
