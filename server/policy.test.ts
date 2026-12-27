import { SYSTEM_PROMPT_OWNERS } from "../shared/blocks";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as jsonFile from "./json-file";
import { computerSettings, settingsSchema } from "../shared/contracts";
import { blockLevel, ControlStore, Failsafe, Lease, LeaseHeldError, RateLimiter } from "./policy";
import { tempDir } from "./test-temp-dir";

const defaults = settingsSchema.parse({});

describe("Bypass mode persistence and rollback", () => {
  it("persists explicit Bypass and recovers to Ask without the client UI", async () => {
    const path = join(tempDir("computerise-bypass-"), "control.json");
    const control = await ControlStore.open(path);
    await control.setMode("agent-x", "bypass");
    expect((await ControlStore.open(path)).mode("agent-x")).toBe("bypass");
    const saved = JSON.parse(await readFile(path, "utf8"));
    saved.modes["agent-x"] = "ask";
    await writeFile(path, JSON.stringify(saved));
    expect((await ControlStore.open(path)).mode("agent-x")).toBe("ask");
  });
});

// An app identity as the engine reports it; within lists the apps whose bundles contain it.
const app = (bundleId: string | null, within: string[] = []) => ({ bundleId, within });

describe("the blocklist", () => {
  it("ignores built-in and explicit app blocks only in Bypass", () => {
    expect(blockLevel(app("sh.paseo.desktop"), defaults, "bypass")).toBe("none");
    expect(blockLevel(app("sh.paseo.desktop"), defaults, "auto")).toBe("no-input");
    expect(blockLevel(app("sh.paseo.desktop"), defaults, "ask")).toBe("no-input");
    expect(blockLevel(app("sh.paseo.desktop"), settingsSchema.parse({ extraNoInput: ["sh.paseo.desktop"] }), "bypass")).toBe("none");
    expect(blockLevel(app("sh.paseo.desktop"), settingsSchema.parse({ extraNoView: ["sh.paseo.desktop"] }), "bypass")).toBe("none");
    expect(blockLevel(app("com.apple.Terminal"), defaults, "bypass")).toBe("none");
    expect(blockLevel(app("com.apple.Passwords"), defaults, "bypass")).toBe("none");
    expect(blockLevel(app(null), defaults, "bypass")).toBe("no-input");
  });

  it("lets Bypass act on an exact window of an app with no bundle id, but never the foreground tools or other modes", () => {
    expect(blockLevel(app(null), defaults, "bypass", "exact-window")).toBe("none");
    expect(blockLevel(app(null), defaults, "bypass", "app")).toBe("no-input");
    expect(blockLevel(app(null), defaults, "auto", "exact-window")).toBe("no-input");
    expect(blockLevel(app(null), defaults, "ask", "exact-window")).toBe("no-input");
    expect(blockLevel(app(null), defaults, undefined, "exact-window")).toBe("no-input");
  });

  it("matches built-in blocks without case and covers more terminals and password managers", () => {
    expect(blockLevel(app("dev.warp.warp-stable"), defaults, "auto")).toBe("no-input");
    expect(blockLevel(app("NET.KOVIDGOYAL.KITTY"), defaults, "auto")).toBe("no-input");
    expect(blockLevel(app("org.keepassxc.keepassxc"), defaults, "ask")).toBe("no-view");
    expect(blockLevel(app("com.apple.loginwindow"), defaults, "ask")).toBe("no-view");
    expect(blockLevel(app("com.example.Editor"), defaults, "ask")).toBe("none");
    expect(blockLevel(app("org.keepassxc.keepassxc"), defaults, "bypass")).toBe("none");
  });

  it("hides macOS system prompt windows outside Bypass", () => {
    for (const bundleId of SYSTEM_PROMPT_OWNERS) {
      expect(blockLevel(app(bundleId), defaults, "ask")).toBe("no-view");
      expect(blockLevel(app(bundleId), defaults, "auto")).toBe("no-view");
    }
  });

  it("ignores helper and enclosing app blocks only in Bypass", () => {
    expect(blockLevel(app("sh.paseo.helper", ["sh.paseo.desktop"]), defaults, "bypass")).toBe("none");
    expect(blockLevel(app("sh.paseo.helper", ["sh.paseo.desktop"]), defaults, "auto")).toBe("no-input");
    expect(blockLevel(app("sh.paseo.helper", ["sh.paseo.desktop", "com.apple.dt.Xcode"]), defaults, "bypass")).toBe("none");
    expect(blockLevel(app("sh.paseo.helper", ["sh.paseo.desktop"]), settingsSchema.parse({ extraNoInput: ["sh.paseo.helper"] }), "bypass")).toBe("none");
  });
  it("blocks input to Paseo, terminals, code runners, and System Settings, and viewing of password managers", () => {
    expect(blockLevel(app("sh.paseo.desktop"), defaults)).toBe("no-input");
    expect(blockLevel(app("com.apple.Terminal"), defaults)).toBe("no-input");
    expect(blockLevel(app("com.apple.ScriptEditor2"), defaults)).toBe("no-input");
    expect(blockLevel(app("com.anthropic.claudefordesktop"), defaults)).toBe("no-input");
    expect(blockLevel(app("com.apple.systempreferences"), defaults)).toBe("no-input");
    expect(blockLevel(app("com.1password.1password"), defaults)).toBe("no-view");
    expect(blockLevel(app("com.apple.Passwords"), defaults)).toBe("no-view");
    expect(blockLevel(app("com.apple.TextEdit"), defaults)).toBe("none");
  });

  it("treats an app it cannot identify as blocked for input", () => {
    expect(blockLevel(app(null), defaults)).toBe("no-input");
  });

  it("lets the user add apps but never switch built-in safety blocks off", () => {
    const settings = settingsSchema.parse({
      extraNoInput: ["com.apple.Notes"],
      extraNoView: ["com.apple.mail"],
    });
    expect(blockLevel(app("com.apple.Notes"), settings)).toBe("no-input");
    expect(blockLevel(app("com.apple.mail"), settings)).toBe("no-view");
    expect(blockLevel(app("com.apple.Terminal"), settings)).toBe("no-input");
    expect(blockLevel(app("sh.paseo.desktop"), settings)).toBe("no-input");
  });

  it("blocks an app inside a blocked app's bundle at least as strictly as the app that contains it", () => {
    const settings = settingsSchema.parse({ extraNoView: ["com.example.vault"] });
    expect(blockLevel(app("com.apple.Passwords.MenuBarExtra", ["com.apple.Passwords"]), defaults)).toBe("no-view");
    expect(blockLevel(app("com.example.vault.helper", ["com.example.vault"]), settings)).toBe("no-view");
    expect(blockLevel(app("com.apple.dt.Instruments", ["com.apple.dt.Xcode"]), defaults)).toBe("no-input");
    expect(blockLevel(app("com.apple.TextEdit", ["com.example.outer"]), defaults)).toBe("none");
  });

  it("keeps an app's own level when it is stricter than the app that contains it", () => {
    expect(blockLevel(app("com.1password.1password", ["com.apple.dt.Xcode"]), defaults)).toBe("no-view");
    expect(blockLevel(app(null, ["com.example.outer"]), defaults)).toBe("no-input");
  });

  // Apple documents bundle ids as case-insensitive (CFBundleIdentifier), so built-in blocks ignore case.
  it("matches built-in bundle ids whole, not by prefix, and without case", () => {
    expect(blockLevel(app("com.apple.Terminal.helper"), defaults)).toBe("none");
    expect(blockLevel(app("com.apple.terminal"), defaults)).toBe("no-input");
  });
});

describe("the settings document", () => {
  it("defaults the approval timeout to 60 seconds and refuses values outside 5 seconds to 30 minutes", () => {
    expect(defaults.approvalTimeoutSeconds).toBe(60);
    expect(settingsSchema.safeParse({ approvalTimeoutSeconds: 1800 }).success).toBe(true);
    expect(settingsSchema.safeParse({ approvalTimeoutSeconds: 4 }).success).toBe(false);
    expect(settingsSchema.safeParse({ approvalTimeoutSeconds: 1801 }).success).toBe(false);
    expect(settingsSchema.safeParse({ extraNoInput: ["not a bundle id; rm"] }).success).toBe(false);
  });

  it("migrates version 1 settings by dropping the removed built-in-disable escape hatch", async () => {
    const legacy = {
      approvalTimeoutSeconds: 30,
      extraNoInput: ["com.apple.Notes"],
      extraNoView: [],
      disabledBuiltIns: ["com.apple.Terminal"],
      mcpPort: 6797,
    };
    expect(settingsSchema.parse(await computerSettings.migrate?.(legacy, 1))).toEqual({
      approvalTimeoutSeconds: 30,
      extraNoInput: ["com.apple.Notes"],
      extraNoView: [],
      screenshotScope: "display",
      mcpPort: 6797,
      backgroundClicks: false,
      backgroundGestures: false,
    });
    expect(() => computerSettings.migrate?.({}, 0)).toThrow("Cannot migrate computer settings from version 0");
  });

  it("reads version 2 settings saved before the screenshot scope existed as full-display capture", () => {
    expect(settingsSchema.parse({ approvalTimeoutSeconds: 45, extraNoInput: [], extraNoView: [], mcpPort: 6797 }).screenshotScope).toBe("display");
    expect(() => settingsSchema.parse({ screenshotScope: "everything" })).toThrow();
  });
});

describe("the lease", () => {
  it("grants queued agents FIFO and removes canceled waiters", () => {
    const lease = new Lease(120_000, () => 0);
    lease.take("owner");
    expect(lease.enqueue("first")).toBe(1);
    expect(lease.enqueue("second")).toBe(2);
    lease.release("owner");
    expect(() => lease.take("second")).toThrow(LeaseHeldError);
    lease.cancelWait("first");
    lease.take("second");
    expect(lease.holderId()).toBe("second");
    expect(lease.queue()).toEqual([]);
  });
  it("lets one agent hold the screen and refuses another, naming the holder", () => {
    const lease = new Lease(120_000, () => 0);
    lease.take("agent-x");
    lease.take("agent-x");
    expect(() => lease.take("agent-y")).toThrow(LeaseHeldError);
    try {
      lease.take("agent-y");
    } catch (error) {
      expect((error as LeaseHeldError).holder).toBe("agent-x");
    }
  });

  it("frees the screen after 120 seconds without a call, on release, and on release of all", () => {
    let now = 0;
    const lease = new Lease(120_000, () => now);
    lease.take("agent-x");
    now = 119_999;
    expect(() => lease.take("agent-y")).toThrow(LeaseHeldError);
    now = 119_999 + 120_000;
    lease.take("agent-y");
    lease.release("agent-y");
    lease.take("agent-x");
    lease.releaseAll();
    lease.take("agent-y");
  });

  // An approval can wait up to 30 minutes, longer than the 120-second idle time; the waiting action
  // keeps its turn alive so no other agent takes the screen meanwhile.
  it("keeps a waiting holder's turn alive past the idle time, and never revives a released turn", () => {
    let now = 0;
    const lease = new Lease(120_000, () => now);
    const turn = lease.take("agent-x");
    now = 100_000;
    lease.keepAlive("agent-x", turn);
    now = 200_000;
    expect(lease.holds("agent-x", turn)).toBe(true);
    expect(() => lease.take("agent-y")).toThrow(LeaseHeldError);
    lease.release("agent-x");
    lease.keepAlive("agent-x", turn);
    expect(lease.holds("agent-x", turn)).toBe(false);
    lease.keepAlive("agent-y", turn);
    expect(lease.holderId()).toBeNull();
  });

  it("keeps the working app with the holder and drops it with the lease", () => {
    const lease = new Lease(120_000, () => 0);
    lease.take("agent-x");
    lease.setWorkingApp("agent-x", { bundleId: "com.apple.TextEdit", name: "TextEdit", within: [] });
    expect(lease.workingApp("agent-x")).toEqual({ bundleId: "com.apple.TextEdit", name: "TextEdit", within: [] });
    expect(lease.workingApp("agent-y")).toBeNull();
    lease.release("agent-x");
    lease.take("agent-x");
    expect(lease.workingApp("agent-x")).toBeNull();
  });
});

describe("the rate limit", () => {
  it("allows 60 actions per agent per minute and refuses the 61st", () => {
    let now = 0;
    const rates = new RateLimiter(60, 60_000, () => now);
    for (let i = 0; i < 60; i += 1) rates.take("agent-x");
    expect(() => rates.take("agent-x")).toThrow("Refused: 60 actions in the last minute");
    rates.take("agent-y");
    now = 60_000;
    rates.take("agent-x");
  });

  it("forgets an archived agent's rate history", () => {
    const rates = new RateLimiter(1, 60_000, () => 0);
    rates.take("agent-x");
    expect(() => rates.take("agent-x")).toThrow();
    rates.release("agent-x");
    rates.take("agent-x");
  });
});

describe("the corner failsafe", () => {
  it("trips when the pointer is in the top-left corner and the plugin did not put it there", () => {
    const failsafe = new Failsafe();
    expect(failsafe.tripped({ x: 1.5, y: 0 })).toBe(true);
    expect(failsafe.tripped({ x: 3, y: 0 })).toBe(false);
    failsafe.notePlaced({ x: 0, y: 0 });
    expect(failsafe.tripped({ x: 0, y: 0 })).toBe(false);
    expect(failsafe.tripped({ x: 0, y: 0 })).toBe(true);
    failsafe.notePlaced({ x: 400, y: 300 });
    expect(failsafe.tripped({ x: 0, y: 1 })).toBe(true);
  });

  // The reads that report an action's own result run before the agent's next call, which is the one
  // check the agent's own placement excuses; parking the pointer in the corner still stops it.
  it("lets the reads after an action see the agent's own placement without using up its excuse", () => {
    const failsafe = new Failsafe();
    failsafe.notePlaced({ x: 0, y: 0 });
    expect(failsafe.tripped({ x: 0, y: 0 }, { keepPlacement: true })).toBe(false);
    expect(failsafe.tripped({ x: 0, y: 0 }, { keepPlacement: true })).toBe(false);
    expect(failsafe.tripped({ x: 0, y: 0 })).toBe(false);
    expect(failsafe.tripped({ x: 0, y: 0 })).toBe(true);
  });
});

describe("modes and the global stop", () => {
  it("defaults every agent to ask and keeps modes and the stop across reopening", async () => {
    const path = join(tempDir("computerise-control-"), "control.json");
    const control = await ControlStore.open(path);
    expect(control.mode("agent-x")).toBe("ask");
    expect(control.stopped()).toBe(false);
    await control.setMode("agent-x", "off");
    await control.setStopped(true);
    const reopened = await ControlStore.open(path);
    expect(reopened.mode("agent-x")).toBe("off");
    expect(reopened.mode("agent-y")).toBe("ask");
    expect(reopened.stopped()).toBe(true);
  });

  it("keeps agents that already have the tools off after an upgrade, once, and starts new agents in ask", async () => {
    const path = join(tempDir("computerise-control-"), "control.json");
    await writeFile(path, JSON.stringify({ modes: { "agent-auto": "auto" }, stopped: false }));
    const control = await ControlStore.open(path);
    await control.keepExistingAgentsOff(["agent-old", "agent-auto"]);
    expect(control.modes()).toEqual({ "agent-old": "off", "agent-auto": "auto" });
    expect(control.mode("agent-new")).toBe("ask");
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({ version: 2, modes: { "agent-old": "off", "agent-auto": "auto" }, stopped: false });

    await control.setMode("agent-old", "ask");
    const reopened = await ControlStore.open(path);
    await reopened.keepExistingAgentsOff(["agent-old", "agent-auto", "agent-later"]);
    expect(reopened.modes()).toEqual({ "agent-old": "ask", "agent-auto": "auto" });
  });

  it("turns every agent that has the tools off when the file cannot be read, and says why", async () => {
    const path = join(tempDir("computerise-control-"), "control.json");
    await writeFile(path, "{ not json");
    const control = await ControlStore.open(path);
    expect(control.problem).toMatch(/control.json could not be read/);
    await control.keepExistingAgentsOff(["agent-x"]);
    expect(control.mode("agent-x")).toBe("off");
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({ version: 2, modes: { "agent-x": "off" }, stopped: false });
  });

  it("applies the upgrade's Off in memory even when it cannot be saved", async () => {
    const path = join(tempDir("computerise-control-upgrade-fail-"), "control.json");
    const control = await ControlStore.open(path);
    await mkdir(path);
    await expect(control.keepExistingAgentsOff(["agent-x"])).rejects.toThrow();
    expect(control.mode("agent-x")).toBe("off");
  });

  it("removes an archived agent's saved mode", async () => {
    const path = join(tempDir("computerise-control-remove-"), "control.json");
    const control = await ControlStore.open(path);
    await control.setMode("agent-x", "auto");
    await control.removeAgent("agent-x");
    expect(control.modes()).toEqual({});
    expect((await ControlStore.open(path)).modes()).toEqual({});
  });

  it("keeps the prior safe state when persisting a mode or stop change fails", async () => {
    const root = tempDir("computerise-control-fail-");
    const path = join(root, "control.json");
    const control = await ControlStore.open(path);
    await control.setStopped(true);
    await rm(path);
    await mkdir(path);

    await expect(control.setMode("agent-x", "auto")).rejects.toThrow();
    expect(control.mode("agent-x")).toBe("ask");
    await expect(control.setStopped(false)).rejects.toThrow();
    expect(control.stopped()).toBe(true);
  });

  // Lowering a mode takes effect before its write, like Off, so a Stop or another agent's Off saved
  // during that write cannot bring the earlier, higher mode back.
  it("applies auto to ask at once and keeps it when a Stop is saved during its write", async () => {
    const root = tempDir("computerise-control-lower-");
    const path = join(root, "control.json");
    const control = await ControlStore.open(path);
    await control.setMode("agent-x", "auto");

    const lowering = control.setMode("agent-x", "ask");
    expect(control.mode("agent-x")).toBe("ask");
    await Promise.all([lowering, control.setStopped(true), control.setMode("agent-y", "off")]);
    expect(control.mode("agent-x")).toBe("ask");
    expect((await ControlStore.open(path)).mode("agent-x")).toBe("ask");
  });

  it("applies safer Off and Stop transitions in memory even when persistence fails", async () => {
    const root = tempDir("computerise-control-safe-fail-");
    const path = join(root, "control.json");
    const control = await ControlStore.open(path);
    await control.setMode("agent-x", "auto");
    await rm(path);
    await mkdir(path);

    await expect(control.setMode("agent-x", "ask")).rejects.toThrow();
    expect(control.mode("agent-x")).toBe("ask");
    await expect(control.setMode("agent-x", "off")).rejects.toThrow();
    expect(control.mode("agent-x")).toBe("off");
    await expect(control.setStopped(true)).rejects.toThrow();
    expect(control.stopped()).toBe(true);
  });

  it("rejects reviewed modes when a safer writer arrives during membership validation", async () => {
    const control = await ControlStore.open(join(tempDir("computerise-review-"), "control.json"));
    await control.setMode("agent-x", "auto");
    const batch = control.setReviewedModes([{ id: "agent-x", current: "auto" }], "bypass", async () => {
      void control.setMode("agent-x", "off");
      return [{ id: "agent-x", current: control.mode("agent-x") }];
    }, () => undefined);
    await expect(batch).rejects.toThrow("changed");
    expect(control.mode("agent-x")).toBe("off");
  });

  it("admits only one of two reviews of the same current modes", async () => {
    const control = await ControlStore.open(join(tempDir("computerise-review-race-"), "control.json"));
    const expected = [{ id: "agent-x", current: "ask" as const }];
    const membership = async () => [{ id: "agent-x", current: control.mode("agent-x") }];
    const first = control.setReviewedModes(expected, "auto", membership, () => undefined);
    const second = control.setReviewedModes(expected, "bypass", membership, () => undefined);
    await expect(first).resolves.toEqual([{ agentId: "agent-x", mode: "auto", outcome: "acknowledged" }]);
    await expect(second).rejects.toThrow("changed");
    expect(control.mode("agent-x")).toBe("auto");
  });

  it("rejects removed members and newly equipped excluded members before any mutation", async () => {
    const control = await ControlStore.open(join(tempDir("computerise-review-member-"), "control.json"));
    const revoke = vi.fn();
    await expect(control.setReviewedModes([{ id: "agent-x", current: "ask" }], "auto", async () => [], revoke)).rejects.toThrow("changed");
    await expect(control.setReviewedModes([{ id: "agent-x", current: null }], "auto", async () => [{ id: "agent-x", current: "ask" }], revoke)).rejects.toThrow("changed");
    expect(control.mode("agent-x")).toBe("ask");
    expect(revoke).not.toHaveBeenCalled();
  });

  it("reports unconfirmed persistence while retaining safer in-memory modes", async () => {
    const path = join(tempDir("computerise-review-fail-"), "control.json");
    const control = await ControlStore.open(path);
    await control.setMode("agent-x", "auto");
    await rm(path);
    await mkdir(path);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expect(control.setReviewedModes([{ id: "agent-x", current: "auto" }, { id: "agent-y", current: "ask" }], "ask", async () => [{ id: "agent-x", current: "auto" }, { id: "agent-y", current: "ask" }], () => undefined)).resolves.toEqual([
        { agentId: "agent-x", mode: "ask", outcome: "unconfirmed" }, { agentId: "agent-y", mode: "ask", outcome: "unconfirmed" },
      ]);
      expect(control.mode("agent-x")).toBe("ask");
      expect(error).toHaveBeenCalledOnce();
    } finally { error.mockRestore(); }
  });

  it("keeps concurrent Off immediate during a reviewed increase and never resurrects it", async () => {
    const path = join(tempDir("computerise-review-preempt-"), "control.json");
    const control = await ControlStore.open(path);
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const writing = new Promise<void>((resolve) => { entered = resolve; });
    const realWrite = jsonFile.writeJsonFile;
    const write = vi.spyOn(jsonFile, "writeJsonFile").mockImplementationOnce(async (target, value) => { entered(); await gate; await realWrite(target, value); });
    try {
      const batch = control.setReviewedModes([{ id: "agent-x", current: "ask" }], "auto", async () => [{ id: "agent-x", current: "ask" }], () => undefined);
      await writing;
      const off = control.setMode("agent-x", "off");
      expect(control.mode("agent-x")).toBe("off");
      release();
      await expect(batch).resolves.toEqual([{ agentId: "agent-x", mode: "off", outcome: "superseded" }]);
      await off;
      expect(control.mode("agent-x")).toBe("off");
      expect((await ControlStore.open(path)).mode("agent-x")).toBe("off");
    } finally { release(); write.mockRestore(); }
  });

  it("keeps Global Stop immediate during a reviewed increase without publishing the increase", async () => {
    const path = join(tempDir("computerise-review-stop-"), "control.json");
    const control = await ControlStore.open(path);
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const writing = new Promise<void>((resolve) => { entered = resolve; });
    const realWrite = jsonFile.writeJsonFile;
    const write = vi.spyOn(jsonFile, "writeJsonFile").mockImplementationOnce(async (target, value) => { entered(); await gate; await realWrite(target, value); });
    try {
      const batch = control.setReviewedModes([{ id: "agent-x", current: "ask" }], "bypass", async () => [{ id: "agent-x", current: "ask" }], () => undefined);
      await writing;
      const stop = control.setStopped(true);
      expect(control.stopped()).toBe(true);
      release();
      await expect(batch).resolves.toEqual([{ agentId: "agent-x", mode: "ask", outcome: "superseded" }]);
      await stop;
      expect((await ControlStore.open(path)).stopped()).toBe(true);
      expect(control.mode("agent-x")).toBe("ask");
    } finally { release(); write.mockRestore(); }
  });

  it("rejects a review when Stop arrives during membership validation and keeps reopened modes equal", async () => {
    const path = join(tempDir("computerise-review-membership-stop-"), "control.json");
    const control = await ControlStore.open(path);
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const reading = new Promise<void>((resolve) => { entered = resolve; });
    const batch = control.setReviewedModes([{ id: "agent-x", current: "ask" }], "auto", async () => {
      entered();
      await gate;
      return [{ id: "agent-x", current: "ask" }];
    }, () => undefined).then(() => "acknowledged", (error: Error) => error.message);
    await reading;
    const stop = control.setStopped(true);
    expect(control.stopped()).toBe(true);
    release();
    const [outcome] = await Promise.all([batch, stop]);
    const reopened = await ControlStore.open(path);
    expect(control.mode("agent-x")).toBe(reopened.mode("agent-x"));
    expect(control.mode("agent-x")).toBe("ask");
    expect(reopened.stopped()).toBe(true);
    expect(outcome).toBe("Workspace chats or modes changed; refresh and review again. No changes were sent");
  });
});
