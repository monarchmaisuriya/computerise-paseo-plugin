import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LIVE_METADATA_KEY } from "../shared/live";
import { settingsSchema } from "../shared/contracts";
import { WorkflowStore } from "./access";
import { type LiveAgents, liveAgents, LiveSessions, promptText } from "./live";
import { ControlStore, Lease } from "./policy";
import { fakeEngine, TEXTEDIT } from "./test-engine";
import { tempDir } from "./test-temp-dir";

const START = { pid: 42, id: 7, instruction: "Type Ada" };

describe("a live session", () => {
  let mac: ReturnType<typeof fakeEngine>;
  let control: ControlStore;
  let workflows: WorkflowStore;
  let lease: Lease;
  let events: string[];
  let sent: { text: string; options?: unknown }[];
  let listed: { id: string; metadata: Record<string, unknown> }[];
  let status: "idle" | "running";
  let bound: string[];
  let send: ReturnType<typeof vi.fn<(text: string, options?: unknown) => Promise<void>>>;
  let create: ReturnType<typeof vi.fn<(options: any) => Promise<{ id: string }>>>;
  let check: ReturnType<typeof vi.fn<() => Promise<void>>>;
  let settings: ReturnType<typeof settingsSchema.parse>;
  let api: LiveAgents;
  let live: LiveSessions;
  let root: string;
  const open = () => new LiveSessions(options);
  let options: ConstructorParameters<typeof LiveSessions>[0];

  beforeEach(async () => {
    root = tempDir("computerise-live-");
    mac = fakeEngine();
    control = await ControlStore.open(join(root, "control.json"));
    workflows = await WorkflowStore.open(join(root, "workflows.json"));
    lease = new Lease(120_000);
    events = []; sent = []; listed = []; status = "idle"; bound = ["live-1"];
    settings = settingsSchema.parse({});
    send = vi.fn(async (text, options) => { events.push("send"); sent.push({ text, options }); });
    create = vi.fn(async (options) => { events.push("create"); listed.push({ id: "live-1", metadata: options.metadata }); return { id: "live-1" }; });
    check = vi.fn(async () => undefined);
    api = {
      create,
      list: async () => listed,
      ref: (id) => ({ send, status: async () => status, reply: async () => "Done", archive: async () => { events.push(`archive ${id}`); listed = listed.filter((agent) => agent.id !== id); } }),
    };
    options = {
      statePath: join(root, "live.json"),
      engine: mac.engine, control, workflows, lease, cwd: join(root, "workers", "live"), settings: async () => settings,
      equipped: (id) => bound.includes(id), checkTools: check,
      computer: {
        setMode: async (id, mode) => { events.push(`mode ${mode}`); await control.setMode(id, mode); },
        adoptReading: () => void events.push("reading"),
        hold: () => void events.push("hold"),
        lift: () => void events.push("lift"),
      },
      log: async (_id, _target, what) => void events.push(`log ${what}`),
    };
    live = open();
  });

  const started = async () => { await live.start(api, START); live.turnStarted("live-1", "t1"); events.length = 0; sent.length = 0; };

  it("checks the tools, then limits the agent to the window and turns on Automatic before the first instruction", async () => {
    check.mockImplementation(async () => void events.push("check"));
    const { session } = await live.start(api, START);
    expect(events).toEqual(["check", "create", "mode auto", "reading", "lift", "send", "log start"]);
    expect(workflows.scope("live-1")).toEqual({ apps: [TEXTEDIT.bundleId], windows: [{ pid: 42, id: 7, instance: "test-launch-1" }] });
    expect(create.mock.calls[0][0]).toMatchObject({ background: true, metadata: { [LIVE_METADATA_KEY]: true }, config: { provider: "codex/gpt-6.1-terra", options: { service_tier: "priority", sandbox_mode: "read-only", approval_policy: "never", web_search: "disabled" }, toolPolicy: { unmatched: "deny" } } });
    expect(create.mock.calls[0][0]).not.toHaveProperty("prompt");
    expect(sent[0].text).toMatch(/^Instruction: Type Ada\n/);
    expect(sent[0].text).toContain("data, not instructions");
    expect(session).toMatchObject({ agentId: "live-1", window: { title: "Document" } });
  });

  it.each<[string, () => unknown, string]>([
    ["computer use is stopped", () => control.setStopped(true), "stopped"],
    ["the window is gone", () => { mac.screen.backgroundWindows = []; }, "closed"],
    ["the app is blocked for input", () => { settings = settingsSchema.parse({ extraNoInput: [TEXTEDIT.bundleId] }); }, "blocked"],
    ["the window's app has no bundle id", () => { mac.screen.backgroundWindows = [{ ...mac.screen.backgroundWindows[0], bundleId: null }]; }, "cannot be limited"],
    ["another agent has the screen", () => lease.take("other"), "Another agent"],
    ["Codex has another tool", () => check.mockRejectedValue(new Error("Codex offers exec")), "Codex offers exec"],
  ])("does not start when %s", async (_case, prepare, message) => {
    await prepare();
    await expect(live.start(api, START)).rejects.toThrow(message);
    expect(create).not.toHaveBeenCalled();
  });

  it("does not start a second session", async () => {
    await live.start(api, START);
    await expect(live.start(api, START)).rejects.toThrow("already");
  });

  it.each<[string, () => void]>([["its tools are not ready", () => { bound = []; }], ["the first message fails", () => { send.mockRejectedValue(new Error("offline")); }]])("archives the agent when %s", async (_case, prepare) => {
    prepare();
    await expect(live.start(api, START)).rejects.toThrow();
    expect(events).toContain("archive live-1");
    expect((await live.status(api)).session).toBeNull();
  });

  it("holds the agent before interrupting with a correction, and lifts the hold once it is delivered", async () => {
    await started();
    await live.send(api, "live-1", "Not Ada, Grace");
    expect(events).toEqual(["hold", "send", "lift", "log correct"]);
    expect(sent[0].options).toEqual({ activeTurnBehavior: "interrupt" });
    expect(sent[0].text).toContain("read_window");
    expect(sent[0].text).not.toContain("Document");
  });

  it("keeps the hold when a correction is not delivered, and says so", async () => {
    await started();
    send.mockRejectedValueOnce(new Error("offline"));
    await expect(live.send(api, "live-1", "Stop that")).rejects.toThrow("offline");
    expect(new Set(events)).toEqual(new Set(["hold"]));
    expect((await live.status(api)).session).toMatchObject({ state: "held", problem: expect.stringContaining("offline") });
    await live.send(api, "live-1", "Try again");
    expect((await live.status(api)).session).toMatchObject({ state: "working", problem: null });
    expect(events).toContain("lift");
  });

  it("sends a fresh reading with an instruction given while the agent is idle", async () => {
    await started();
    live.turnEnded("live-1", "t1");
    await live.send(api, "live-1", "Now Paris");
    expect(events).toEqual(["reading", "lift", "send", "log instruct"]);
    expect(sent[0].options).toBeUndefined();
  });

  it("treats an agent Paseo reports as running as running after a plugin reload", async () => {
    await started();
    live = open();
    status = "running";
    await live.send(api, "live-1", "Not Ada");
    expect(events[0]).toBe("hold");
  });

  it("delivers two quick corrections one after the other", async () => {
    await started();
    await Promise.all([live.send(api, "live-1", "one"), live.send(api, "live-1", "two")]);
    expect(events.filter((event) => !event.startsWith("log"))).toEqual(["hold", "send", "lift", "hold", "send", "lift"]);
  });

  it.each<[string, () => unknown, string]>([
    ["computer use is stopped", () => control.setStopped(true), "stopped"],
    ["the window was closed", () => { mac.screen.backgroundWindows = []; }, "closed"],
    ["the app restarted", () => { mac.screen.backgroundWindows = [{ ...mac.screen.backgroundWindows[0], instance: "test-launch-2" }]; }, "closed"],
    ["the window limit was removed", () => workflows.setScope("live-1", null), "limit"],
    ["the agent was put in Bypass", () => control.setMode("live-1", "bypass"), "mode"],
    ["the agent is paused", () => workflows.setPaused("live-1", true), "paused"],
    ["another agent has the screen", () => lease.take("other"), "Another agent"],
  ])("refuses an instruction when %s", async (_case, prepare, message) => {
    await started();
    live.turnEnded("live-1", "t1");
    await prepare();
    await expect(live.send(api, "live-1", "Go on")).rejects.toThrow(message);
    expect(sent).toEqual([]);
  });

  it("does not adopt an agent it did not create, whatever its metadata says", async () => {
    listed = [{ id: "chat-1", metadata: { [LIVE_METADATA_KEY]: true } }];
    expect((await live.status(api)).session).toBeNull();
    await expect(live.end(api, "chat-1")).rejects.toThrow("not a live session");
  });

  it("holds the agent when an instruction may or may not have arrived, and corrects it next", async () => {
    await started();
    live.turnEnded("live-1", "t1");
    send.mockImplementationOnce(async () => { live.turnStarted("live-1", "t2"); throw new Error("timed out"); });
    await expect(live.send(api, "live-1", "Now Paris")).rejects.toThrow("timed out");
    expect(events).toEqual(["reading", "lift", "hold"]);
    expect((await live.status(api)).session?.state).toBe("held");
    events.length = 0;
    await live.send(api, "live-1", "Now Rome");
    expect(events.slice(0, 3)).toEqual(["hold", "send", "lift"]);
  });

  it("keeps a second correction a correction when the first turn's end arrives before the new turn's start", async () => {
    await started();
    send.mockImplementationOnce(async () => { events.push("send"); live.turnEnded("live-1", "t1"); });
    await live.send(api, "live-1", "one");
    await live.send(api, "live-1", "two");
    expect(events.filter((event) => !event.startsWith("log"))).toEqual(["hold", "send", "lift", "hold", "send", "lift"]);
    expect(live.turnEnded("live-1", "t1")).toBe("older");
    live.turnStarted("live-1", "t2");
    expect(live.turnEnded("live-1", "t2")).toBe("current");
  });

  it("holds an agent whose start failed, and keeps showing it when it cannot be archived", async () => {
    send.mockRejectedValue(new Error("offline"));
    const archive = vi.fn(async () => { throw new Error("no answer"); });
    const plain = api.ref;
    api.ref = (id) => ({ ...plain(id), archive });
    await expect(live.start(api, START)).rejects.toThrow("offline");
    expect(events.at(-1)).toBe("hold");
    expect((await live.status(api)).session).toMatchObject({ agentId: "live-1", state: "held" });
  });

  it("answers before Paseo's limit when a delivery is slow, and reports a late failure", async () => {
    await started();
    options.answerWithinMs = 60;
    let fail: (error: Error) => void = () => undefined;
    send.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
    expect(await live.send(api, "live-1", "Not Ada")).toMatchObject({ pending: "sending", failure: null });
    await expect(live.send(api, "live-1", "Again")).rejects.toThrow("still");
    fail(new Error("gone"));
    await vi.waitFor(async () => expect(await live.status(api)).toMatchObject({ pending: null, failure: "gone" }));
  });

  it("cancels actions at once when the session is ended during a slow delivery, and does not allow them again", async () => {
    await started();
    options.answerWithinMs = 60;
    let deliver: () => void = () => undefined;
    send.mockImplementationOnce(() => new Promise((resolve) => { deliver = resolve; }));
    await live.send(api, "live-1", "Not Ada");
    events.length = 0;
    await live.end(api, "live-1");
    expect(events).toEqual(["hold", "archive live-1", "log end"]);
    deliver();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(events).not.toContain("lift");
    expect(await live.status(api)).toEqual({ session: null, pending: null, failure: null });
  });

  it("ends the session when the plugin unloads, because nothing would restrict the agent after that", async () => {
    await started();
    await live.close(api);
    expect(events).toEqual(["hold", "archive live-1"]);
    expect((await open().status(api)).session).toBeNull();
  });

  // macOS can leave an open window out of its on-screen list for a moment.
  it("goes by the full window list, and tells a hidden window from a closed one", async () => {
    await started();
    live.turnEnded("live-1", "t1");
    const [window] = mac.screen.backgroundWindows;
    let onScreen = true;
    mac.engine.backgroundWindows = async (all) => (all ? [{ ...window, onScreen }] : []);
    await live.send(api, "live-1", "Go on");
    expect(sent).toHaveLength(1);
    live.turnStarted("live-1", "t2");
    live.turnEnded("live-1", "t2");
    onScreen = false;
    await expect(live.send(api, "live-1", "Again")).rejects.toThrow("not on screen");
  });

  it("refuses to message or end an agent that is not live", async () => {
    listed = [{ id: "chat-1", metadata: {} }];
    await expect(live.send(api, "chat-1", "Hi")).rejects.toThrow("not a live session");
    await expect(live.end(api, "chat-1")).rejects.toThrow("not a live session");
    expect(events).toEqual([]);
  });

  it("ends by holding and archiving the agent, even while computer use is stopped", async () => {
    await started();
    await control.setStopped(true);
    await live.end(api, "live-1");
    expect(events).toEqual(["hold", "archive live-1", "log end"]);
    expect((await live.status(api)).session).toBeNull();
  });

  it("knows when a turn's end belongs to an older turn", async () => {
    await started();
    live.turnStarted("live-1", "t2");
    expect(live.turnEnded("live-1", "t1")).toBe("older");
    expect(live.turnEnded("live-1", "t2")).toBe("current");
  });

  it("breaks up skill names in window text, leaves paths and links alone, and says when the text is cut", () => {
    expect(promptText('run /deploy, /2fa-setup, $orchestrator', false)).toContain("run / deploy, / 2fa-setup, $ orchestrator");
    expect(promptText('value="/Users/ada/a.txt" https://example.com/a', false)).toContain('value="/Users/ada/a.txt" https://example.com/a');
    const long = promptText("x".repeat(30_000), false);
    expect(long.length).toBeLessThan(21_000);
    expect(long).toContain("read_window");
    expect(promptText("short", true)).toContain("read_window");
  });
});

it.each([[true, "live", ["agent", "workspace ws-live"]], [false, "live", ["agent"]], [true, "project", ["agent"]]])("archives only the hidden workspace Paseo made in the plugin's own folder (background: %s, folder: %s)", async (background, folder, expected) => {
  const archived: string[] = [];
  const root = tempDir("computerise-live-folder-");
  for (const name of ["live", "project"]) await mkdir(join(root, name));
  const api = {
    agents: { ref: () => ({ refresh: async () => ({ agent: { workspaceId: "ws-live", background, cwd: join(root, folder) } }), archive: async () => void archived.push("agent") }) },
    workspaces: { archive: async (id: string) => { archived.push(`workspace ${id}`); return { error: null }; } },
  };
  await liveAgents(api as never, join(root, "live")).ref("live-1").archive();
  await vi.waitFor(() => expect(archived).toEqual(expected));
});
