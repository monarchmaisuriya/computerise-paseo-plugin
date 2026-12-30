import { randomBytes } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { MacEngine, NoInputError } from "./engine";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import Ajv2020 from "ajv/dist/2020";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ApprovalRow, type Mode, settingsSchema } from "../shared/contracts";
import { Approvals, ApprovalScopes } from "./approvals";
import { AuditLog } from "./audit";
import { ElementTables } from "./elements";
import { ComputerMcp, mcpServerEntry, SERVER_NAME, TOOL_NAMES } from "./mcp";
import { PanelState } from "./panel-state";
import { ControlStore, Failsafe, Lease, RateLimiter } from "./policy";
import { Seats } from "./seats";
import { fakeEngine, NOTES, ONE_PASSWORD, owner, PASEO, PASSWORDS_HELPER, TEXTEDIT } from "./test-engine";
import { tempDir } from "./test-temp-dir";
import { TokenAuthority } from "./tokens";
import { PLUGIN_VERSION } from "./version";
import { WorkflowStore } from "./access";

const TOOL_ARGS: Record<string, Record<string, unknown>> = {
  control_queue: { operation: "status" },
  read_text_range: { pid: 42, window_id: 7, element: 1, range: [0, 5] },
  find_control: { pid: 42, window_id: 7, selector: { role: "AXTextArea" } },
  list_recipes: {},
  preview_recipe: { id: "test", parameters: {}, pid: 42, window_id: 7 },
  preview_window: { pid: 42, window_id: 7 },
  run_recipe: { id: "test", parameters: {}, pid: 42, window_id: 7 },
  verify_window: { pid: 42, window_id: 7, condition: { selector: { role: "AXTextArea" }, state: "exists" } },
  wait_window: { pid: 42, window_id: 7, condition: { selector: { role: "AXTextArea" }, state: "exists" } },
  list_windows: {},
  manage_window: { pid: 42, window_id: 7, action: "restore" },
  read_window: { pid: 42, window_id: 7 },
  act_window: { pid: 42, window_id: 7, element: 1, action: "press" },
  type_window: { pid: 42, window_id: 7, element: 1, text: "hello" },
  click_window: { pid: 42, window_id: 7, x: 10, y: 20 },
  scroll_window: { pid: 42, window_id: 7, x: 10, y: 20, direction: "down" },
  hover_window: { pid: 42, window_id: 7, x: 10, y: 20 },
  drag_window: { pid: 42, window_id: 7, from: [10, 20], to: [50, 60] },
  act_control: { pid: 42, window_id: 7, selector: { role: "AXTextArea" }, action: "press", expected: { selector: { role: "AXTextArea" }, state: "exists" } },
  screenshot: {},
  zoom: { region: [0, 0, 100, 100] },
  ui_snapshot: {},
  click: { x: 400, y: 220 },
  move: { x: 400, y: 220 },
  drag: { from: [10, 10], to: [20, 20] },
  scroll: { x: 400, y: 220, direction: "down" },
  type: { text: "hello" },
  key: { keys: "Return" },
  open_app: { name: "Notes" },
  wait: { seconds: 0.1 },
  cursor_position: {},
  status: {},
};

// status reports plugin state, so it answers while computer use is off or stopped.
const SCREEN_TOOLS = Object.keys(TOOL_ARGS).filter((tool) => tool !== "status");

const READ_ONLY_TOOLS = ["control_queue", "cursor_position", "find_control", "list_recipes", "list_windows", "preview_recipe", "preview_window", "read_text_range", "read_window", "screenshot", "status", "ui_snapshot", "verify_window", "wait", "wait_window", "zoom"];

describe("the computer MCP endpoint", () => {
  let mac: ReturnType<typeof fakeEngine>;
  let tokens: TokenAuthority;
  let seats: Seats;
  let control: ControlStore;
  let approvals: Approvals;
  let scopes: ApprovalScopes;
  let lease: Lease;
  let rows: { agentId: string; row: ApprovalRow }[];
  let auditPath: string;
  let computer: ComputerMcp;
  let panel: PanelState;
  let calls: RateLimiter;
  let rates: RateLimiter;
  let ownEscapes: number;
  let currentSettings: ReturnType<typeof settingsSchema.parse>;
  let http: Server;
  let port: number;
  let clients: Client[];
  let workflows: WorkflowStore;
  let onSettingsRead: (() => Promise<void>) | undefined;
  let audit: AuditLog;

  beforeEach(async () => {
    const root = tempDir("computerise-mcp-");
    mac = fakeEngine();
    tokens = new TokenAuthority(randomBytes(32));
    seats = await Seats.open(join(root, "seats.json"));
    control = await ControlStore.open(join(root, "control.json"));
    rows = [];
    approvals = new Approvals({ show: async (agentId, _rowId, row) => void rows.push({ agentId, row }) }, async () => 2_000);
    scopes = new ApprovalScopes();
    lease = new Lease(120_000);
    auditPath = join(root, "audit.jsonl");
    panel = new PanelState();
    calls = new RateLimiter(120, 60_000);
    rates = new RateLimiter(60, 60_000);
    currentSettings = settingsSchema.parse({});
    onSettingsRead = undefined;
    workflows = await WorkflowStore.open(join(root, "workflows.json"));
    audit = new AuditLog(auditPath);
    ownEscapes = 0;
    computer = new ComputerMcp({
      whileSendingEscape: (run) => { ownEscapes += 1; return run(); },
      engine: mac.engine,
      tokens,
      seats,
      control,
      lease,
      calls,
      rates,
      failsafe: new Failsafe(),
      approvals,
      scopes,
      elements: new ElementTables(),
      audit,
      panel,
      settings: async () => { await onSettingsRead?.(); return currentSettings; },
      agentTitle: async (agentId) => `title of ${agentId}`,
      waitHeartbeatMs: 20,
      workflows,
    });
    http = await computer.listen(0);
    port = (http.address() as AddressInfo).port;
    clients = [];
  });
  afterEach(async () => {
    await Promise.all(clients.map((client) => client.close()));
    await new Promise((resolve) => http.close(resolve));
  });

  // waitSeconds is how long the agent's MCP client waits for a call, as the plugin signed it.
  async function agent(agentId: string, mode: Mode, waitSeconds?: number): Promise<Client> {
    const seat = seats.mint();
    await seats.bind(seat, agentId);
    await control.setMode(agentId, mode);
    return connect(`Bearer ${tokens.mint({ seat, ...(waitSeconds === undefined ? {} : { waitSeconds }) })}`);
  }

  async function connect(authorization: string): Promise<Client> {
    const client = new Client({ name: "test", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(mcpServerEntry(port, "unused")[SERVER_NAME].url), { requestInit: { headers: { Authorization: authorization } } }));
    clients.push(client);
    return client;
  }

  // The outcome line every input tool appends is split off, so text assertions read the message alone.
  async function call(client: Client, name: string, args: Record<string, unknown> = TOOL_ARGS[name]) {
    const result = await client.callTool({ name, arguments: args });
    const all = result.content as { type: string; text?: string; data?: string; mimeType?: string }[];
    const outcomeLine = all.find((part) => part.text?.startsWith("outcome: "));
    const content = all.filter((part) => part !== outcomeLine);
    return { text: content.flatMap((part) => (part.text ? [part.text] : [])).join("\n"), content, isError: result.isError === true, outcome: result.structuredContent, outcomeLine: outcomeLine?.text };
  }

  // The count-th pending row; later status updates of a row are pushed to rows too.
  async function nextRow(count: number): Promise<{ agentId: string; row: ApprovalRow }> {
    const pending = () => rows.filter((shown) => shown.row.status === "pending");
    for (let i = 0; i < 200 && pending().length < count; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(pending().length).toBe(count);
    return pending()[count - 1];
  }

  it("runs modifier shortcuts in Bypass without an approval", async () => {
    const client = await agent("agent-x", "bypass");
    await call(client, "screenshot");
    expect(await call(client, "key", { keys: "cmd+s" })).toMatchObject({ isError: false });
    expect(rows).toEqual([]);
    expect(mac.calls.filter((entry) => entry.method === "key")).toHaveLength(1);
  });

  it("requests foreground app approval without a prior screenshot and opens only after Allow", async () => {
    const client = await agent("agent-x", "ask");
    const pending = call(client, "open_app", { name: "Notes" });
    const { row } = await nextRow(1);
    expect(row.action).toBe("open Notes (com.apple.Notes)");
    expect(mac.calls.filter((entry) => entry.method === "openApp")).toEqual([]);
    approvals.answer(row.requestId, "agent-x", true);
    expect(await pending).toMatchObject({ isError: false });
    expect(mac.calls.filter((entry) => entry.method === "openApp")).toEqual([{ method: "openApp", args: ["com.apple.Notes", "/Applications/Notes.app"] }]);
  });

  it("does not open the foreground app when its approval is denied", async () => {
    const client = await agent("agent-x", "ask");
    const pending = call(client, "open_app", { name: "Notes" });
    const { row } = await nextRow(1);
    approvals.answer(row.requestId, "agent-x", false);
    expect(await pending).toMatchObject({ isError: true, text: expect.stringContaining("denied") });
    expect(mac.calls.filter((entry) => entry.method === "openApp")).toEqual([]);
  });

  describe("the outcome every input tool reports", () => {
    it("reports not_sent when the user denies the approval", async () => {
      const client = await agent("agent-x", "ask");
      const pending = call(client, "open_app", { name: "Notes" });
      const { row } = await nextRow(1);
      approvals.answer(row.requestId, "agent-x", false);
      const result = await pending;
      expect(result.outcome).toEqual({ input: "not_sent", verified: null });
      expect(result.outcomeLine).toBe('outcome: {"input":"not_sent","verified":null}');
    });

    it("reports sent with nothing verified after an accepted click", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "screenshot");
      expect((await call(client, "click", { x: 400, y: 220 })).outcome).toEqual({ input: "sent", verified: null });
    });

    it("reports not_sent when a script refuses before posting", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "screenshot");
      mac.engine.type = async () => { throw new NoInputError("A macOS system prompt (com.apple.SecurityAgent) is on screen; no input was sent. Ask the user to answer it; never type into it"); };
      const result = await call(client, "type", { text: "secret" });
      expect(result).toMatchObject({ isError: true, text: expect.stringContaining("system prompt"), outcome: { input: "not_sent", verified: null } });
    });

    it("reports unknown when input fails part way", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "screenshot");
      mac.engine.type = async () => { throw new Error("Notes is in front instead of com.apple.TextEdit; typing stopped after 3 of 6 characters"); };
      expect((await call(client, "type", { text: "secret" })).outcome).toEqual({ input: "unknown", verified: null });
    });

    it("keeps sent when the operation is revoked after the input", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "screenshot");
      const click = mac.engine.click;
      mac.engine.click = async (...args: Parameters<typeof click>) => { await click(...args); computer.revoke("agent-x"); };
      const result = await call(client, "click", { x: 400, y: 220 });
      expect(result).toMatchObject({ isError: true, outcome: { input: "sent", verified: null } });
    });

    it("reports verified true or false when act_window checked an expected condition", async () => {
      const client = await agent("agent-x", "bypass");
      await call(client, "read_window");
      const met = await call(client, "act_window", { pid: 42, window_id: 7, element: 1, action: "press", expected: { selector: { role: "AXTextArea" }, state: "value", value: "hello" } });
      expect(met.outcome).toEqual({ input: "sent", verified: true });
      await call(client, "read_window");
      const missed = await call(client, "act_window", { pid: 42, window_id: 7, element: 1, action: "press", expected: { selector: { role: "AXTextArea" }, state: "value", value: "never" } });
      expect(missed.outcome).toEqual({ input: "sent", verified: false });
    }, 15_000);

    it("reports sent for an accepted window lifecycle request", async () => {
      const client = await agent("agent-x", "bypass");
      expect((await call(client, "manage_window")).outcome).toEqual({ input: "sent", verified: null });
    });

    it("adds no outcome to read-only tools", async () => {
      const client = await agent("agent-x", "auto");
      const result = await call(client, "screenshot");
      expect(result.outcome).toBeUndefined();
      expect(result.outcomeLine).toBeUndefined();
    });
  });

  it("passes an explicitly selected current keyboard layout without changing default calls", async () => {
    const client = await agent("agent-x", "bypass");
    await call(client, "screenshot");
    expect(await call(client, "key", { keys: "cmd+é", layout: "current" })).toMatchObject({ isError: false });
    expect(mac.calls.find((entry) => entry.method === "key")?.args).toEqual(["cmd+é", 1, "com.apple.TextEdit", 42, "current", true]);
    expect(rows).toEqual([]);
  });

  it("reports selected display origin and forwards its exact identity to capture", async () => {
    const client = await agent("agent-x", "bypass");
    mac.screen.displays = [{ id: 1, x: 0, y: 0, width: 1512, height: 982, scale: 2 }, { id: 2, x: -1920, y: 0, width: 1920, height: 1080, scale: 1 }];
    expect(await call(client, "screenshot", { display_id: 2 })).toMatchObject({ isError: false, text: expect.stringContaining("global origin (-1920, 0)") });
    expect(mac.calls.find((entry) => entry.method === "screenshot")?.args).toEqual([null, [], 2]);
    expect(await call(client, "status")).toMatchObject({ text: expect.stringContaining("id=2 origin=-1920,0") });
  });

  it("refuses coordinate input after observed display topology changes", async () => {
    const client = await agent("agent-x", "bypass");
    mac.screen.displays = [{ id: 1, x: 0, y: 0, width: 1512, height: 982, scale: 2 }];
    await call(client, "screenshot");
    mac.screen.displays = [{ id: 1, x: 0, y: 0, width: 1512, height: 982, scale: 1 }];
    expect(await call(client, "click")).toMatchObject({ isError: true, text: expect.stringContaining("layout changed") });
    expect(mac.calls.filter((entry) => entry.method === "click")).toEqual([]);
  });

  it("does not let a pointer-position read refresh stale screenshot layout", async () => {
    const client = await agent("agent-x", "bypass");
    mac.screen.displays = [{ id: 1, x: 0, y: 0, width: 1512, height: 982, scale: 2 }];
    await call(client, "screenshot");
    mac.screen.displays = [{ id: 1, x: 0, y: 0, width: 1512, height: 982, scale: 1 }];
    expect(await call(client, "cursor_position")).toMatchObject({ isError: false });
    expect(await call(client, "click")).toMatchObject({ isError: true, text: expect.stringContaining("layout changed") });
    expect(mac.calls.filter((entry) => entry.method === "click")).toEqual([]);
  });

  it("does not refresh the action's observed layout during a pre-input control read", async () => {
    const client = await agent("agent-x", "bypass");
    const layout = [{ id: 1, x: 0, y: 0, width: 1512, height: 982, scale: 2 }];
    mac.screen.displays = layout;
    await call(client, "screenshot");
    mac.engine.uiSnapshot = async () => { mac.screen.displays = [{ ...layout[0], scale: 1 }]; return { elements: [], cut: false }; };
    mac.engine.click = async (_point, _options, owner) => {
      expect(owner.layout).toEqual(layout);
      throw new Error("Display layout changed since observation");
    };
    expect(await call(client, "click")).toMatchObject({ isError: true, text: expect.stringContaining("layout changed") });
  });

  it("refuses a display-layout change during capture OCR before disclosing the image", async () => {
    const client = await agent("agent-x", "bypass");
    mac.screen.displays = [{ id: 1, x: 0, y: 0, width: 1512, height: 982, scale: 2 }];
    mac.engine.recognizeCapture = async () => { mac.screen.displays = [{ id: 1, x: 0, y: 0, width: 1512, height: 982, scale: 1 }]; return { cut: false, observations: [{ text: "stale-layout-text", confidence: 1, frame: [0, 0, 10, 10] }] }; };
    const result = await call(client, "screenshot", { ocr: true });
    expect(result).toMatchObject({ isError: true, text: expect.stringContaining("layout changed") });
    expect(result.text).not.toContain("stale-layout-text");
    expect(result.content.some((part) => part.type === "image")).toBe(false);
  });

  it("recognizes exactly the returned screenshot bytes only when requested", async () => {
    const client = await agent("agent-x", "bypass");
    let recognized: Buffer | undefined;
    mac.engine.recognizeCapture = async (shot) => { recognized = shot.jpeg; return { cut: false, observations: [{ text: "Canvas label", confidence: 1, frame: [10, 20, 30, 40] }] }; };
    await call(client, "screenshot");
    expect(recognized).toBeUndefined();
    const result = await call(client, "screenshot", { ocr: true });
    expect(result).toMatchObject({ isError: false, text: expect.stringContaining('"coordinate_space":"image-top-left"') });
    expect(result.text).toContain("Canvas label");
    expect(recognized).toEqual(Buffer.from("jpeg"));
    expect(mac.calls.filter((entry) => entry.method === "screenshot")).toHaveLength(2);
  });

  it("does not disclose recognized text after Stop during recognition", async () => {
    const client = await agent("agent-x", "bypass");
    mac.engine.recognizeCapture = async () => { await computer.stopAll(); return { cut: false, observations: [{ text: "withdrawn text", confidence: 1, frame: [0, 0, 1, 1] }] }; };
    const result = await call(client, "screenshot", { ocr: true });
    expect(result.isError).toBe(true);
    expect(result.text).not.toContain("withdrawn text");
    expect(result.content.some((part) => part.type === "image")).toBe(false);
  });

  it("keeps malformed recognition text out of responses and local history", async () => {
    const client = await agent("agent-x", "bypass");
    const native = new MacEngine({ run: async () => "private-screen-marker malformed", scratchDir: tempDir("computerise-ocr-error-") });
    mac.engine.recognizeCapture = (shot) => native.recognizeCapture(shot);
    const result = await call(client, "screenshot", { ocr: true });
    expect(result.isError).toBe(true);
    expect(result.text).not.toContain("private-screen-marker");
    expect(await readFile(auditPath, "utf8")).not.toContain("private-screen-marker");
    expect(JSON.stringify(panel.snapshot())).not.toContain("private-screen-marker");
    expect(result.content.some((part) => part.type === "image")).toBe(false);
  });

  it("returns zoom OCR in image-local coordinates from the same zoom capture", async () => {
    const client = await agent("agent-x", "bypass");
    let recognized: Buffer | undefined;
    mac.engine.recognizeCapture = async (shot) => { recognized = shot.jpeg; return { cut: false, observations: [{ text: "Zoom label", confidence: 1, frame: [20, 30, 40, 50] }] }; };
    const result = await call(client, "zoom", { region: [100, 100, 200, 200], ocr: true });
    expect(result).toMatchObject({ isError: false, text: expect.stringContaining('"width":200,"height":200') });
    expect(result.text).toContain('"frame":[20,30,40,50]');
    expect(recognized).toEqual(Buffer.from("zoomed"));
    expect(mac.calls.filter((entry) => entry.method === "zoom")).toHaveLength(1);
  });

  it("does not disclose recognized text after a mode downgrade during OCR", async () => {
    const client = await agent("agent-x", "bypass");
    mac.engine.recognizeCapture = async () => { await computer.setMode("agent-x", "auto"); return { cut: false, observations: [{ text: "old-mode-text", confidence: 1, frame: [0, 0, 1, 1] }] }; };
    const result = await call(client, "screenshot", { ocr: true });
    expect(result.isError).toBe(true);
    expect(result.text).not.toContain("old-mode-text");
    expect(result.content.some((part) => part.type === "image")).toBe(false);
  });

  it("does not disclose OCR after its screen lease is released during recognition", async () => {
    const client = await agent("agent-x", "bypass");
    mac.engine.recognizeCapture = async () => { lease.release("agent-x"); return { cut: false, observations: [{ text: "old-lease-text", confidence: 1, frame: [0, 0, 1, 1] }] }; };
    const result = await call(client, "screenshot", { ocr: true });
    expect(result.isError).toBe(true);
    expect(result.text).not.toContain("old-lease-text");
    expect(result.content.some((part) => part.type === "image")).toBe(false);
  });

  it("refuses an outsider OCR request while another agent holds the screen", async () => {
    const ownerClient = await agent("agent-x", "bypass");
    const outsider = await agent("agent-y", "bypass");
    await call(ownerClient, "screenshot");
    let recognitions = 0;
    mac.engine.recognizeCapture = async () => { recognitions++; return { cut: false, observations: [] }; };
    expect(await call(outsider, "screenshot", { ocr: true })).toMatchObject({ isError: true, text: expect.stringContaining("using the screen") });
    expect(recognitions).toBe(0);
  });

  it("refuses OCR when a hidden window appears during recognition", async () => {
    const client = await agent("agent-x", "auto");
    mac.engine.recognizeCapture = async () => { mac.screen.windows = [{ id: 99, bundleId: ONE_PASSWORD.bundleId, within: [], x: 10, y: 20, width: 100, height: 100 }]; return { cut: false, observations: [{ text: "stale-mask-text", confidence: 1, frame: [0, 0, 1, 1] }] }; };
    const result = await call(client, "screenshot", { ocr: true });
    expect(result).toMatchObject({ isError: true, text: expect.stringContaining("hidden app's window") });
    expect(result.text).not.toContain("stale-mask-text");
    expect(result.content.some((part) => part.type === "image")).toBe(false);
  });

  it("does not enable OCR for an action screenshot unless separately requested", async () => {
    const client = await agent("agent-x", "bypass");
    await call(client, "screenshot");
    let recognitions = 0;
    mac.engine.recognizeCapture = async () => { recognitions++; return { cut: false, observations: [] }; };
    expect(await call(client, "click", { x: 400, y: 220, screenshot: true })).toMatchObject({ isError: false });
    expect(recognitions).toBe(0);
  });

  it("runs Command-plus in Bypass without an approval", async () => {
    const client = await agent("agent-x", "bypass");
    await call(client, "screenshot");
    expect(await call(client, "key", { keys: "cmd++" })).toMatchObject({ isError: false });
    expect(rows).toEqual([]);
    expect(mac.calls.filter((entry) => entry.method === "key")).toEqual([{ method: "key", args: ["cmd++", 1, "com.apple.TextEdit", 42, "physical-us", true] }]);
  });

  it("still asks for Command-plus in Automatic mode", async () => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");
    const pending = call(client, "key", { keys: "cmd++" });
    const { row } = await nextRow(1);
    expect(mac.calls.filter((entry) => entry.method === "key")).toEqual([]);
    approvals.answer(row.requestId, "agent-x", true);
    expect(await pending).toMatchObject({ isError: false });
    expect(mac.calls.filter((entry) => entry.method === "key")).toHaveLength(1);
  });

  it.each(["type", "key"])("refuses Bypass %s after the observed process is replaced", async (tool) => {
    const client = await agent("agent-x", "bypass");
    await call(client, "screenshot");
    mac.screen.front = { ...TEXTEDIT, pid: 99 };
    expect(await call(client, tool)).toMatchObject({ isError: true });
    expect(mac.calls.filter((entry) => entry.method === tool)).toEqual([]);
    expect(rows).toEqual([]);
  });

  it.each(["type", "key"])("binds the opened app process before %s", async (tool) => {
    const client = await agent("agent-x", "bypass");
    expect(await call(client, "open_app", { name: "Notes" })).toMatchObject({ isError: false });
    expect(await call(client, tool)).toMatchObject({ isError: false });
    // Bypass lets keys reach a focused password field, so the engine gets that permission as well.
    expect(mac.calls.find((entry) => entry.method === tool)?.args).toEqual(tool === "type" ? ["hello", "com.apple.Notes", 43, true] : ["Return", 1, "com.apple.Notes", 43, "physical-us", true]);
  });

  it.each(["screenshot", "open_app"])("refuses process replacement during keyboard approval after %s", async (source) => {
    const client = await agent("agent-x", "bypass");
    await call(client, source);
    await control.setMode("agent-x", "ask");
    const pending = call(client, "type");
    const { row } = await nextRow(1);
    mac.screen.front = { ...(source === "open_app" ? NOTES : TEXTEDIT), pid: 99 };
    approvals.answer(row.requestId, "agent-x", true);
    expect(await pending).toMatchObject({ isError: true, text: expect.stringContaining("screen changed") });
    expect(mac.calls.filter((entry) => entry.method === "type")).toEqual([]);
  });

  describe("background windows", () => {
    it("performs explicit window lifecycle actions through current Bypass policy", async () => {
      const client = await agent("agent-x", "bypass");
      expect(await call(client, "manage_window")).toMatchObject({ isError: false, text: expect.stringContaining('"verified":true') });
      expect(mac.calls.filter((entry) => entry.method === "manageWindow")).toHaveLength(1);
      expect(mac.calls.filter((entry) => ["click", "key", "type", "activate"].includes(entry.method))).toEqual([]);
    });

    it("requires Ask approval before changing an exact window", async () => {
      const client = await agent("agent-x", "ask");
      const pending = call(client, "manage_window");
      const { row } = await nextRow(1);
      expect(mac.calls.filter((entry) => entry.method === "manageWindow")).toEqual([]);
      approvals.answer(row.requestId, "agent-x", true);
      expect(await pending).toMatchObject({ isError: false });
      expect(mac.calls.filter((entry) => entry.method === "manageWindow")).toHaveLength(1);
    });

    it("refuses lifecycle input when the observed window changes during approval", async () => {
      const client = await agent("agent-x", "ask");
      const pending = call(client, "manage_window");
      const { row } = await nextRow(1);
      mac.screen.backgroundWindows = [{ ...mac.screen.backgroundWindows[0], instance: "new-launch" }];
      approvals.answer(row.requestId, "agent-x", true);
      expect(await pending).toMatchObject({ isError: true, text: expect.stringContaining("changed while waiting") });
      expect(mac.calls.filter((entry) => entry.method === "manageWindow")).toEqual([]);
    });

    it("enforces saved window scope for explicit lifecycle input", async () => {
      const client = await agent("agent-x", "auto");
      await workflows.setScope("agent-x", { apps: [] });
      expect(await call(client, "manage_window")).toMatchObject({ isError: true, text: expect.stringContaining("allowed scope") });
      expect(mac.calls.filter((entry) => entry.method === "manageWindow")).toEqual([]);
    });

    it("refuses lifecycle input when human activity arrives while approval waits", async () => {
      const client = await agent("agent-x", "ask");
      const pending = call(client, "manage_window");
      const { row } = await nextRow(1);
      mac.engine.humanActivity = async () => ({ pid: 42, idleSeconds: 0.1, anySeconds: 0.1 });
      approvals.answer(row.requestId, "agent-x", true);
      expect(await pending).toMatchObject({ isError: true, text: expect.stringContaining("user is active") });
      expect(mac.calls.filter((entry) => entry.method === "manageWindow")).toEqual([]);
    });
    it("refuses expired text observations before reading field contents", async () => {
      const client = await agent("agent-x", "bypass");
      await call(client, "read_window");
      const now = Date.now();
      const clock = vi.spyOn(Date, "now").mockReturnValue(now + 120_001);
      let reads = 0;
      mac.engine.backgroundText = async () => { reads++; return { text: "stale-field", fingerprint: null }; };
      try {
        const result = await call(client, "read_text_range");
        expect(result).toMatchObject({ isError: true, text: expect.stringContaining("observation expired") });
        expect(result.text).not.toContain("stale-field");
        expect(reads).toBe(0);
      } finally { clock.mockRestore(); }
    });

    it("refuses text reads while another agent owns the screen", async () => {
      const client = await agent("agent-x", "bypass");
      await agent("agent-y", "bypass");
      await call(client, "read_window");
      lease.release("agent-x");
      lease.take("agent-y");
      let reads = 0;
      mac.engine.backgroundText = async () => { reads++; return { text: "owner-field", fingerprint: null }; };
      const result = await call(client, "read_text_range");
      expect(result).toMatchObject({ isError: true, text: expect.stringContaining("using the screen") });
      expect(result.text).not.toContain("owner-field");
      expect(reads).toBe(0);
    });

    it("does not return text after its screen lease turn changes", async () => {
      const client = await agent("agent-x", "bypass");
      await call(client, "read_window");
      mac.engine.backgroundText = async () => { lease.release("agent-x"); lease.take("agent-x"); return { text: "revoked-field", fingerprint: null }; };
      const result = await call(client, "read_text_range");
      expect(result).toMatchObject({ isError: true, text: expect.stringContaining("screen was released") });
      expect(result.text).not.toContain("revoked-field");
    });

    it("reads a fresh text range under the current screen lease", async () => {
      const client = await agent("agent-x", "bypass");
      await call(client, "read_window");
      expect(await call(client, "read_text_range")).toMatchObject({ isError: false, text: expect.stringContaining('"text":"hello"') });
      expect(lease.holderId()).toBe("agent-x");
    });

    it("finds unique controls and verifies observed values", async () => {
      const client = await agent("agent-x", "bypass");
      expect(await call(client, "find_control")).toMatchObject({ isError: false, text: expect.stringContaining('"element":1') });
      expect(await call(client, "verify_window", { pid: 42, window_id: 7, condition: { selector: { role: "AXTextArea" }, state: "value", value: "hello" }, timeout_ms: 100 })).toMatchObject({ isError: false, text: expect.stringContaining('"outcome":"verified"') });
    });

    it("verifies only after stable_samples matching reads in a row", async () => {
      const client = await agent("agent-x", "bypass");
      const values = ["hello", "other", "hello", "hello", "hello"];
      const read = mac.engine.backgroundRead;
      let reads = 0;
      mac.engine.backgroundRead = async (...args) => { const state = await read(...args); state.elements[0].value = values[Math.min(reads++, values.length - 1)]; return state; };
      const condition = { selector: { role: "AXTextArea" }, state: "value", value: "hello" };
      const stable = JSON.parse((await call(client, "verify_window", { pid: 42, window_id: 7, condition, timeout_ms: 5000, stable_samples: 3 })).text);
      expect(stable).toMatchObject({ outcome: "verified", samples: 3 });
      expect(reads).toBe(5);
      reads = 0;
      expect(JSON.parse((await call(client, "verify_window", { pid: 42, window_id: 7, condition, timeout_ms: 5000 })).text)).toMatchObject({ outcome: "verified", samples: 1 });
      expect(reads).toBe(1);
    }, 15_000);

    it("passes wake_web_content to the read only when asked", async () => {
      const client = await agent("agent-x", "bypass");
      const options: unknown[] = [];
      const read = mac.engine.backgroundRead;
      mac.engine.backgroundRead = async (window, opts) => { options.push(opts); const state = await read(window, opts); return { ...state, woke: opts?.wake === true }; };
      expect((await call(client, "read_window")).text).not.toContain("Web content accessibility");
      expect((await call(client, "read_window", { pid: 42, window_id: 7, wake_web_content: true })).text).toContain("Web content accessibility was turned on for TextEdit");
      expect(options.map((opts) => (opts as { wake?: boolean }).wake)).toEqual([undefined, true]);
    });

    it("names what changed on the control act_window acted on", async () => {
      const client = await agent("agent-x", "bypass");
      await call(client, "read_window");
      const act = mac.engine.backgroundAct;
      mac.engine.backgroundAct = async (...args) => { const result = await act(...args); mac.screen.elements[0].value = "pressed"; return result; };
      expect((await call(client, "act_window")).text).toContain('Changed on the acted control: value "hello" -> "pressed".');
      await call(client, "read_window");
      mac.engine.backgroundAct = act;
      expect((await call(client, "act_window")).text).toContain("No change on the acted control");
    });

    it("names text that appeared in the window after act_window", async () => {
      const client = await agent("agent-x", "bypass");
      mac.screen.elements.push({ role: "AXStaticText", label: null, value: "Draft", frame: [0, 0, 10, 10] } as never);
      await call(client, "read_window");
      const act = mac.engine.backgroundAct;
      mac.engine.backgroundAct = async (...args) => { const result = await act(...args); mac.screen.elements.push({ role: "AXStaticText", label: null, value: "Saved", frame: [0, 0, 10, 10] } as never); return result; };
      expect((await call(client, "act_window")).text).toContain('New text in the window: "Saved".');
      await call(client, "read_window");
      mac.engine.backgroundAct = act;
      expect((await call(client, "act_window")).text).toContain("No new text appeared in the window.");
    });

    it("says a control missing from a partial read after the action was not found, not gone", async () => {
      const client = await agent("agent-x", "bypass");
      await call(client, "read_window");
      const read = mac.engine.backgroundRead;
      mac.engine.backgroundRead = async (...args) => ({ ...(await read(...args)), elements: [], cut: true });
      const text = (await call(client, "act_window")).text;
      expect(text).toContain("not found again in the partial read");
      expect(text).not.toContain("New text in the window");
    });

    it("tells the agent how to see a window that exposes few controls", async () => {
      const client = await agent("agent-x", "bypass");
      expect((await call(client, "read_window")).text).toContain("1 controls take an action or input; 0 text lines. Few controls are exposed");
      mac.screen.elements.push(...[1, 2].map(() => ({ role: "AXButton", label: "OK", value: null, frame: [0, 0, 10, 10] }) as never));
      expect((await call(client, "read_window")).text).not.toContain("Few controls");
    });

    it("adds window-local text boxes to preview_window only when ocr is asked for", async () => {
      const client = await agent("agent-x", "bypass");
      mac.engine.recognizeCapture = async () => ({ cut: false, observations: [{ text: "Canvas", confidence: 0.9, frame: [1, 2, 3, 4] }] });
      expect((await call(client, "preview_window")).text).not.toContain("Canvas");
      expect((await call(client, "preview_window", { pid: 42, window_id: 7, ocr: true })).text).toContain('"text":"Canvas"');
    });

    describe("type_window", () => {
      it("sends text to the observed control of a background window and reports it sent", async () => {
        const client = await agent("agent-x", "bypass");
        await call(client, "read_window");
        const result = await call(client, "type_window", { pid: 42, window_id: 7, element: 1, text: "hello" });
        expect(result).toMatchObject({ isError: false, outcome: { input: "sent", verified: null } });
        const sent = mac.calls.filter((entry) => entry.method === "backgroundKeys");
        expect(sent).toHaveLength(1);
        expect(sent[0].args.slice(1)).toEqual([1, { text: "hello" }]);
      });

      it("asks in Automatic mode for a Command shortcut", async () => {
        const client = await agent("agent-x", "auto");
        await call(client, "read_window");
        const pending = call(client, "type_window", { pid: 42, window_id: 7, element: 1, keys: "cmd+a" });
        const { row } = await nextRow(1);
        expect(row.action).toContain("press cmd+a");
        approvals.answer(row.requestId, "agent-x", false);
        expect(await pending).toMatchObject({ isError: true, outcome: { input: "not_sent" } });
        expect(mac.calls.filter((entry) => entry.method === "backgroundKeys")).toEqual([]);
      });

      it("refuses without a fresh read, with both text and keys, and for password fields", async () => {
        const client = await agent("agent-x", "bypass");
        expect(await call(client, "type_window")).toMatchObject({ isError: true, text: expect.stringContaining("Call read_window") });
        await call(client, "read_window");
        expect(await call(client, "type_window", { pid: 42, window_id: 7, element: 1, text: "a", keys: "Return" })).toMatchObject({ isError: true, text: "Give either text or keys" });
        const read = mac.engine.backgroundRead;
        mac.engine.backgroundRead = async (...args) => { const state = await read(...args); state.elements[0] = { ...state.elements[0], secure: true, value: null }; return state; };
        await call(client, "read_window");
        expect(await call(client, "type_window")).toMatchObject({ isError: true, text: expect.stringContaining("Password fields") });
        expect(mac.calls.filter((entry) => entry.method === "backgroundKeys")).toEqual([]);
      });

      it("shows type_window as itself in the panel", async () => {
        const client = await agent("agent-x", "bypass");
        await call(client, "read_window");
        await call(client, "type_window", { pid: 42, window_id: 7, element: 1, text: "hi" });
        expect(panel.snapshot().recent.some((entry) => entry.tool === "type_window" && String(entry.outcome).includes("type"))).toBe(true);
      });

      it("reports not_sent when the script refuses before the first key", async () => {
        const client = await agent("agent-x", "bypass");
        await call(client, "read_window");
        mac.engine.backgroundKeys = async () => { throw new NoInputError("Keyboard focus moved off the observed control; read_window again; no input was sent"); };
        expect(await call(client, "type_window")).toMatchObject({ isError: true, text: expect.stringContaining("Keyboard focus moved"), outcome: { input: "not_sent" } });
      });
    });

    describe("apps without a bundle id", () => {
      const unnamed = { name: "Synthetic Check", bundleId: null, within: [], pid: 42 };
      beforeEach(() => {
        mac.screen.backgroundWindows = [{ id: 7, ...unnamed, instance: "test-launch-1", title: "Document", x: 10, y: 20, width: 300, height: 400 }];
      });

      it("acts on their exact windows in Bypass", async () => {
        const client = await agent("agent-x", "bypass");
        expect(await call(client, "manage_window")).toMatchObject({ isError: false });
        await call(client, "read_window");
        expect(await call(client, "act_window")).toMatchObject({ isError: false });
        await call(client, "read_window");
        expect(await call(client, "type_window")).toMatchObject({ isError: false });
      });

      it("refuses them in Automatic, and refuses foreground keys to them even in Bypass", async () => {
        const client = await agent("agent-x", "auto");
        expect(await call(client, "manage_window")).toMatchObject({ isError: true, text: expect.stringContaining("(unknown app) is blocked for input") });
        await control.setMode("agent-x", "bypass");
        mac.screen.front = unnamed;
        await call(client, "screenshot");
        expect(await call(client, "key")).toMatchObject({ isError: true, text: expect.stringContaining("blocked for input") });
        expect(mac.calls.filter((entry) => entry.method === "key" || entry.method === "manageWindow")).toEqual([]);
      });
    });

    describe("click_window", () => {
      const clicksOn = () => { currentSettings = settingsSchema.parse({ backgroundClicks: true }); };

      it("needs no setting in Bypass, and needs it again as soon as Bypass ends", async () => {
        const client = await agent("agent-x", "bypass");
        await call(client, "read_window");
        expect(await call(client, "click_window")).toMatchObject({ isError: false, outcome: { input: "sent" } });
        await control.setMode("agent-x", "auto");
        await call(client, "read_window");
        expect(await call(client, "click_window")).toMatchObject({ isError: true, text: expect.stringContaining("Background clicks are off") });
        expect(mac.calls.filter((entry) => entry.method === "backgroundClick")).toHaveLength(1);
      });

      it("refuses outside Bypass while Background clicks is off, before anything is posted", async () => {
        const client = await agent("agent-x", "auto");
        await call(client, "read_window");
        expect(await call(client, "click_window")).toMatchObject({ isError: true, text: expect.stringContaining("Background clicks are off"), outcome: { input: "not_sent" } });
        expect(mac.calls.filter((entry) => entry.method === "backgroundClick")).toEqual([]);
      });

      it("clicks the window-local point of the observed window and reports it sent", async () => {
        clicksOn();
        const client = await agent("agent-x", "bypass");
        await call(client, "read_window");
        expect(await call(client, "click_window", { pid: 42, window_id: 7, x: 10, y: 20, button: "left", count: 2 })).toMatchObject({ isError: false, outcome: { input: "sent", verified: null } });
        const sent = mac.calls.filter((entry) => entry.method === "backgroundClick");
        expect(sent).toHaveLength(1);
        expect(sent[0].args.slice(1)).toEqual([{ x: 10, y: 20 }, "left", 2]);
      });

      it("refuses without read_window, a preview alone does not count", async () => {
        clicksOn();
        const client = await agent("agent-x", "bypass");
        await call(client, "preview_window");
        expect(await call(client, "click_window")).toMatchObject({ isError: true, text: expect.stringContaining("Call read_window") });
        expect(mac.calls.filter((entry) => entry.method === "backgroundClick")).toEqual([]);
      });

      it("refuses a point outside the window and a double right click", async () => {
        clicksOn();
        const client = await agent("agent-x", "bypass");
        await call(client, "read_window");
        expect(await call(client, "click_window", { pid: 42, window_id: 7, x: 100000, y: 20 })).toMatchObject({ isError: true, text: expect.stringContaining("outside the window") });
        expect(await call(client, "click_window", { pid: 42, window_id: 7, x: 10, y: 20, button: "right", count: 2 })).toMatchObject({ isError: true, text: expect.stringContaining("Double click is left only") });
        expect(mac.calls.filter((entry) => entry.method === "backgroundClick")).toEqual([]);
      });

      it("asks in Ask mode and posts nothing when denied", async () => {
        clicksOn();
        const client = await agent("agent-x", "ask");
        await call(client, "read_window");
        const pending = call(client, "click_window");
        const { row } = await nextRow(1);
        expect(row.action).toContain("click at 10,20 in background window 7");
        approvals.answer(row.requestId, "agent-x", false);
        expect(await pending).toMatchObject({ isError: true, outcome: { input: "not_sent" } });
        expect(mac.calls.filter((entry) => entry.method === "backgroundClick")).toEqual([]);
      });

      it("shows click_window as itself in the panel", async () => {
        clicksOn();
        const client = await agent("agent-x", "bypass");
        await call(client, "read_window");
        await call(client, "click_window");
        expect(panel.snapshot().recent.some((entry) => entry.tool === "click_window" && String(entry.outcome).includes("click"))).toBe(true);
      });
    });

    describe("scroll_window, hover_window and drag_window", () => {
      const gesturesOn = () => { currentSettings = settingsSchema.parse({ backgroundGestures: true }); };
      const sent = () => mac.calls.filter((entry) => entry.method === "backgroundGesture");

      it("need no setting in Bypass", async () => {
        const client = await agent("agent-x", "bypass");
        for (const tool of ["scroll_window", "hover_window", "drag_window"]) {
          await call(client, "read_window");
          expect(await call(client, tool)).toMatchObject({ isError: false, outcome: { input: "sent" } });
        }
        expect(sent()).toHaveLength(3);
      });

      it("refuses all three outside Bypass while Background gestures is off, even with Background clicks on", async () => {
        currentSettings = settingsSchema.parse({ backgroundClicks: true });
        const client = await agent("agent-x", "auto");
        await call(client, "read_window");
        for (const tool of ["scroll_window", "hover_window", "drag_window"]) {
          expect(await call(client, tool)).toMatchObject({ isError: true, text: expect.stringContaining("Background gestures are off"), outcome: { input: "not_sent" } });
        }
        expect(sent()).toEqual([]);
      });

      it("sends each gesture for the observed window and reports it sent", async () => {
        gesturesOn();
        const client = await agent("agent-x", "bypass");
        await call(client, "read_window");
        expect(await call(client, "scroll_window", { pid: 42, window_id: 7, x: 10, y: 20, direction: "up", amount: 5 })).toMatchObject({ isError: false, outcome: { input: "sent" } });
        await call(client, "read_window");
        await call(client, "hover_window");
        await call(client, "read_window");
        await call(client, "drag_window");
        expect(sent().map((entry) => entry.args[1])).toEqual([
          { type: "scroll", point: { x: 10, y: 20 }, direction: "up", amount: 5 },
          { type: "hover", point: { x: 10, y: 20 } },
          { type: "drag", from: { x: 10, y: 20 }, to: { x: 50, y: 60 } },
        ]);
      });

      it("scrolls 3 lines when no amount is given", async () => {
        gesturesOn();
        const client = await agent("agent-x", "bypass");
        await call(client, "read_window");
        await call(client, "scroll_window");
        expect(sent()[0].args[1]).toMatchObject({ direction: "down", amount: 3 });
      });

      it("refuses without read_window and when a point is outside the window", async () => {
        gesturesOn();
        const client = await agent("agent-x", "bypass");
        expect(await call(client, "scroll_window")).toMatchObject({ isError: true, text: expect.stringContaining("Call read_window") });
        await call(client, "read_window");
        expect(await call(client, "drag_window", { pid: 42, window_id: 7, from: [10, 20], to: [10, 100000] })).toMatchObject({ isError: true, text: expect.stringContaining("outside the window") });
        expect(await call(client, "drag_window", { pid: 42, window_id: 7, from: [10], to: [10, 20] })).toMatchObject({ isError: true });
        expect(sent()).toEqual([]);
      });

      it("asks in Ask mode with a description of the drag, and posts nothing when denied", async () => {
        gesturesOn();
        const client = await agent("agent-x", "ask");
        await call(client, "read_window");
        const pending = call(client, "drag_window");
        const { row } = await nextRow(1);
        expect(row.action).toContain("drag from 10,20 to 50,60 in background window 7");
        approvals.answer(row.requestId, "agent-x", false);
        expect(await pending).toMatchObject({ isError: true, outcome: { input: "not_sent" } });
        expect(sent()).toEqual([]);
      });

      it("shows each gesture under its own name in the panel", async () => {
        gesturesOn();
        const client = await agent("agent-x", "bypass");
        await call(client, "read_window");
        await call(client, "scroll_window");
        expect(panel.snapshot().recent.some((entry) => entry.tool === "scroll_window" && String(entry.outcome).includes("scroll down 3"))).toBe(true);
      });
    });

    describe("act_control", () => {
      const expected = { selector: { role: "AXTextArea" }, state: "value", value: "pressed" };
      function pressSets(value: string) {
        const act = mac.engine.backgroundAct;
        mac.engine.backgroundAct = async (...args) => { const result = await act(...args); if (args[2] === "press") mac.screen.elements[0].value = value; return result; };
      }

      it("finds, acts once and verifies in one call", async () => {
        const client = await agent("agent-x", "bypass");
        pressSets("pressed");
        const result = await call(client, "act_control", { pid: 42, window_id: 7, selector: { role: "AXTextArea" }, action: "press", expected });
        expect(result).toMatchObject({ isError: false, outcome: { input: "sent", verified: true } });
        expect(JSON.parse(result.text)).toMatchObject({ outcome: "verified", element: 1, scrolls: 0 });
        expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toHaveLength(1);
      });

      it("reports sent and not verified without repeating the action when the condition never holds", async () => {
        const client = await agent("agent-x", "bypass");
        const result = await call(client, "act_control", { pid: 42, window_id: 7, selector: { role: "AXTextArea" }, action: "press", expected, timeout_ms: 300 });
        expect(result).toMatchObject({ isError: false, outcome: { input: "sent", verified: false } });
        expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toHaveLength(1);
      });

      it("sends nothing when the selector matches several controls", async () => {
        const client = await agent("agent-x", "bypass");
        mac.screen.elements.push({ ...mac.screen.elements[0] });
        const result = await call(client, "act_control", { pid: 42, window_id: 7, selector: { role: "AXTextArea" }, action: "press", expected });
        expect(result).toMatchObject({ isError: true, text: expect.stringContaining("matched 2 controls"), outcome: { input: "not_sent", verified: null } });
        expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toEqual([]);
      });

      it("scrolls the one matching scroll bar until the control appears, then stops scrolling", async () => {
        const client = await agent("agent-x", "bypass");
        const target = mac.screen.elements[0];
        mac.screen.elements.splice(0, 1, { role: "AXScrollBar", label: null, value: null, frame: [300, 20, 10, 400] });
        const read = mac.engine.backgroundRead;
        mac.engine.backgroundRead = async (...args) => { const state = await read(...args); state.elements[0].orientation = "AXVerticalOrientation"; return state; };
        let scrolls = 0;
        const act = mac.engine.backgroundAct;
        mac.engine.backgroundAct = async (...args) => { const result = await act(...args); if (args[2] === "scroll_down" && ++scrolls === 2) mac.screen.elements.push(target); if (args[2] === "press") mac.screen.elements[mac.screen.elements.length - 1].value = "pressed"; return result; };
        const result = await call(client, "act_control", { pid: 42, window_id: 7, selector: { role: "AXTextArea" }, action: "press", expected, reveal: { direction: "down", max_scroll_steps: 3 } });
        expect(result).toMatchObject({ isError: false, outcome: { input: "sent", verified: true } });
        expect(JSON.parse(result.text)).toMatchObject({ scrolls: 2 });
        expect(mac.calls.filter((entry) => entry.method === "backgroundAct").map((entry) => entry.args[2])).toEqual(["scroll_down", "scroll_down", "press"]);
      });

      it("refuses to reveal when no single scroll bar runs in that direction", async () => {
        const client = await agent("agent-x", "bypass");
        mac.screen.elements.splice(0, 1, { role: "AXScrollBar", label: null, value: null, frame: [300, 20, 10, 400] });
        const result = await call(client, "act_control", { pid: 42, window_id: 7, selector: { role: "AXTextArea" }, action: "press", expected, reveal: { direction: "down", max_scroll_steps: 3 } });
        expect(result).toMatchObject({ isError: true, text: expect.stringContaining("Cannot choose a scroll area"), outcome: { input: "not_sent" } });
        expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toEqual([]);
      });

      it("asks for each input separately in Ask mode", async () => {
        const client = await agent("agent-x", "ask");
        pressSets("pressed");
        const pending = call(client, "act_control", { pid: 42, window_id: 7, selector: { role: "AXTextArea" }, action: "press", expected });
        const { row } = await nextRow(1);
        expect(row.action).toContain("press element 1");
        approvals.answer(row.requestId, "agent-x", true);
        expect(await pending).toMatchObject({ isError: false, outcome: { input: "sent", verified: true } });
      });

      it("reports not_sent and sends nothing when the user denies the action", async () => {
        const client = await agent("agent-x", "ask");
        const pending = call(client, "act_control", { pid: 42, window_id: 7, selector: { role: "AXTextArea" }, action: "press", expected });
        const { row } = await nextRow(1);
        approvals.answer(row.requestId, "agent-x", false);
        expect(await pending).toMatchObject({ isError: true, text: expect.stringContaining("denied"), outcome: { input: "not_sent", verified: null } });
        expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toEqual([]);
      });
    });

    it("verifies an action postcondition without repeating the mutation", async () => {
      const client = await agent("agent-x", "bypass");
      await call(client, "read_window");
      const act = mac.engine.backgroundAct;
      mac.engine.backgroundAct = async (...args) => { const result = await act(...args); mac.screen.elements[0].value = "updated"; return result; };
      expect(await call(client, "act_window", { pid: 42, window_id: 7, element: 1, action: "set_value", text: "updated", expected: { selector: { role: "AXTextArea" }, state: "value", value: "updated" } })).toMatchObject({ isError: false, text: expect.stringContaining("Expected outcome verified") });
      expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toHaveLength(1);
    });

    it("does not disclose a postcondition state revoked during final settings", async () => {
      const client = await agent("agent-x", "bypass");
      await call(client, "read_window");
      const read = mac.engine.backgroundRead;
      let reads = 0;
      mac.engine.backgroundRead = async (...args) => {
        const state = await read(...args);
        reads++;
        if (reads >= 2) {
          state.elements[0].value = "protected-final-value";
          onSettingsRead = async () => { onSettingsRead = undefined; computer.revoke("agent-x"); lease.release("agent-x"); };
        }
        return state;
      };
      const result = await call(client, "act_window", { pid: 42, window_id: 7, element: 1, action: "press", expected: { selector: { role: "AXTextArea" }, state: "value", value: "protected-final-value" } });
      expect(result.text).not.toContain("Expected outcome verified");
      expect(result.text).not.toContain("value=\"protected-final-value\"");
      expect(await call(client, "act_window")).toMatchObject({ isError: true, text: expect.stringContaining("Call read_window") });
    });

    it("uses the configured short recipe wait timeout", async () => {
      const client = await agent("agent-x", "bypass");
      await workflows.saveRecipe({ id: "short-wait", title: "Short wait", parameters: [], steps: [{ kind: "wait", selector: { role: "AXTextArea" }, condition: { selector: { label: "Never appears" }, state: "exists" }, timeoutMs: 100 }] });
      const start = Date.now();
      expect(await call(client, "run_recipe", { id: "short-wait", parameters: {}, pid: 42, window_id: 7 })).toMatchObject({ text: expect.stringContaining('"outcome":"stopped"') });
      expect(Date.now() - start).toBeLessThan(1000);
    });

    it("revokes an entire condition wait on lifecycle cleanup", async () => {
      const client = await agent("agent-x", "bypass");
      const read = mac.engine.backgroundRead;
      mac.engine.backgroundRead = async (...args) => { const state = await read(...args); computer.revoke("agent-x"); lease.release("agent-x"); return state; };
      expect(await call(client, "wait_window", { pid: 42, window_id: 7, condition: { selector: { role: "AXTextArea" }, state: "value", value: "later" }, timeout_ms: 500 })).toMatchObject({ isError: true });
      expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toEqual([]);
    });

    it("keeps nothing for a forgotten agent, and still refuses the operation it was running", async () => {
      const client = await agent("agent-x", "bypass");
      const read = mac.engine.backgroundRead;
      mac.engine.backgroundRead = async (...args) => { const state = await read(...args); computer.forget("agent-x"); return state; };
      expect(await call(client, "wait_window", { pid: 42, window_id: 7, condition: { selector: { role: "AXTextArea" }, state: "value", value: "later" }, timeout_ms: 500 })).toMatchObject({ isError: true, text: expect.stringContaining("revoked") });
      mac.engine.backgroundRead = read;
      computer.forget("agent-x");
      expect((computer as unknown as { operationEpochs: Map<string, number> }).operationEpochs.size).toBe(0);
    });

    it("does not return a preview revoked while capture runs", async () => {
      const client = await agent("agent-x", "bypass");
      mac.engine.backgroundCapture = async () => { computer.revoke("agent-x"); lease.release("agent-x"); return { jpeg: Buffer.from("private"), width: 10, height: 10 }; };
      const result = await call(client, "preview_window");
      expect(result.isError).toBe(true);
      expect(result.content.some((part) => part.type === "image")).toBe(false);
    });

    it("does not mutate after revocation during activity preparation", async () => {
      const client = await agent("agent-x", "bypass");
      await call(client, "read_window");
      mac.engine.humanActivity = async () => { computer.revoke("agent-x"); return { pid: 99, idleSeconds: 10, anySeconds: 10 }; };
      expect(await call(client, "act_window")).toMatchObject({ isError: true, text: expect.stringContaining("revoked") });
      expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toEqual([]);
    });

    it("requires explicit replacement text before range mutation", async () => {
      const client = await agent("agent-x", "bypass");
      await call(client, "read_window");
      expect(await call(client, "act_window", { pid: 42, window_id: 7, element: 1, action: "replace_range", range: [0, 1] })).toMatchObject({ isError: true, text: expect.stringContaining("Text is required") });
      expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toEqual([]);
    });

    it("enforces app scope on legacy tools, discovery, preview and background input", async () => {
      const client = await agent("agent-x", "auto");
      await workflows.setScope("agent-x", { apps: [] });
      expect(await call(client, "screenshot")).toMatchObject({ isError: true, text: expect.stringContaining("restrictions") });
      expect(await call(client, "list_windows")).toMatchObject({ isError: false, text: "No readable windows on this desktop" });
      expect(await call(client, "read_window")).toMatchObject({ isError: true, text: expect.stringContaining("allowed scope") });
      expect(await call(client, "preview_window")).toMatchObject({ isError: true });
      expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toEqual([]);
    });

    it("manual pause prevents actions even in Bypass", async () => {
      const client = await agent("agent-x", "bypass");
      await workflows.setPaused("agent-x", true);
      expect(await call(client, "read_window")).toMatchObject({ isError: true, text: expect.stringContaining("paused") });
    });

    it("pauses background input when the human is active in the same app", async () => {
      const client = await agent("agent-x", "bypass");
      await call(client, "read_window");
      mac.engine.humanActivity = async () => ({ pid: 42, idleSeconds: 0.1, anySeconds: 0.1 });
      expect(await call(client, "act_window")).toMatchObject({ isError: true, text: expect.stringContaining("user is active") });
      expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toEqual([]);
    });

    it("previews a saved recipe without mutation and runs it under caller permissions", async () => {
      const client = await agent("agent-x", "bypass");
      await workflows.saveRecipe({ id: "press", title: "Press", parameters: [], steps: [{ kind: "act", selector: { role: "AXTextArea" }, action: "press", timeoutMs: 5000 }] });
      expect(await call(client, "preview_recipe", { id: "press", parameters: {}, pid: 42, window_id: 7 })).toMatchObject({ isError: false, text: expect.stringContaining('"id":"press"') });
      expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toEqual([]);
      expect(await call(client, "run_recipe", { id: "press", parameters: {}, pid: 42, window_id: 7 })).toMatchObject({ isError: false, text: expect.stringContaining('"outcome":"completed"') });
      expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toHaveLength(1);
    });
    it("reads and edits another app without activation or foreground reads", async () => {
      const client = await agent("agent-x", "bypass");
      mac.screen.front = NOTES;
      expect(await call(client, "read_window")).toMatchObject({ isError: false, text: expect.stringContaining("Window 7 of TextEdit") });
      expect(await call(client, "act_window")).toMatchObject({ isError: false, text: expect.stringContaining("Background action accepted") });
      expect(mac.calls.filter((entry) => ["activate", "click", "key", "type", "uiSnapshot", "screenshot"].includes(entry.method))).toEqual([]);
      expect(mac.screen.front).toBe(NOTES);
      expect(mac.screen.cursor).toEqual({ x: 500, y: 500 });
      expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toHaveLength(1);
    });

    it("requires approval in Ask without bringing the window forward", async () => {
      const client = await agent("agent-x", "ask");
      await call(client, "read_window");
      const waiting = call(client, "act_window");
      const { row } = await nextRow(1);
      expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toEqual([]);
      approvals.answer(row.requestId, "agent-x", true);
      expect(await waiting).toMatchObject({ isError: false });
      expect(mac.calls.filter((entry) => entry.method === "activate")).toEqual([]);
    });

    it("does not let another agent reuse the owner's observation", async () => {
      const ownerClient = await agent("agent-x", "bypass");
      const outsider = await agent("agent-y", "bypass");
      await call(ownerClient, "read_window");
      lease.release("agent-x");
      expect(await call(outsider, "act_window")).toMatchObject({ isError: true, text: expect.stringContaining("Call read_window") });
      expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toEqual([]);
    });

    it("refuses explicitly blocked Paseo before background input in Automatic", async () => {
      const client = await agent("agent-x", "auto");
      currentSettings.extraNoInput = [PASEO.bundleId];
      mac.screen.backgroundWindows = [{ ...mac.screen.backgroundWindows[0], ...PASEO }];
      await call(client, "read_window", { pid: PASEO.pid, window_id: 7 });
      expect(await call(client, "act_window", { pid: PASEO.pid, window_id: 7, element: 1, action: "press" })).toMatchObject({ isError: true, text: expect.stringContaining("blocked for input") });
      expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toEqual([]);
    });

    it("does not read the foreground even when it is blocked from view", async () => {
      const client = await agent("agent-x", "auto");
      mac.screen.front = ONE_PASSWORD;
      expect(await call(client, "read_window")).toMatchObject({ isError: false });
      expect(mac.calls.filter((entry) => entry.method === "uiSnapshot")).toEqual([]);
    });

    it("refuses a window moved after the observation", async () => {
      const client = await agent("agent-x", "bypass");
      await call(client, "read_window");
      mac.screen.backgroundWindows = [{ ...mac.screen.backgroundWindows[0], x: 100 }];
      expect(await call(client, "act_window")).toMatchObject({ isError: true, text: expect.stringContaining("window changed") });
      expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toEqual([]);
    });

    it("withdraws a pending background action on Stop", async () => {
      const client = await agent("agent-x", "ask");
      await call(client, "read_window");
      const waiting = call(client, "act_window");
      await nextRow(1);
      await computer.stopAll();
      expect(await waiting).toMatchObject({ isError: true });
      expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toEqual([]);
    });

    it("refuses a replaced process after approval", async () => {
      const client = await agent("agent-x", "ask");
      await call(client, "read_window");
      const waiting = call(client, "act_window");
      const { row } = await nextRow(1);
      mac.screen.backgroundWindows = [{ ...mac.screen.backgroundWindows[0], instance: "next-launch" }];
      approvals.answer(row.requestId, "agent-x", true);
      expect(await waiting).toMatchObject({ isError: true });
      expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toEqual([]);
    });

    it("does not restore an observation after a mode change during its read", async () => {
      const client = await agent("agent-x", "bypass");
      const read = mac.engine.backgroundRead;
      mac.engine.backgroundRead = async (window) => {
        const state = await read(window);
        await computer.setMode("agent-x", "auto");
        return state;
      };
      expect(await call(client, "read_window")).toMatchObject({ isError: true, text: expect.stringContaining("revoked") });
      expect(await call(client, "act_window")).toMatchObject({ isError: true, text: expect.stringContaining("Call read_window") });
    });

    it("does not accept a previous turn's in-flight background read", async () => {
      const client = await agent("agent-x", "bypass");
      const read = mac.engine.backgroundRead;
      mac.engine.backgroundRead = async (window) => {
        const state = await read(window);
        lease.release("agent-x");
        lease.take("agent-x");
        return state;
      };
      expect(await call(client, "read_window")).toMatchObject({ isError: true, text: expect.stringContaining("screen was released") });
      expect(await call(client, "act_window")).toMatchObject({ isError: true, text: expect.stringContaining("Call read_window") });
    });

    it("requires a fresh read after an uncertain background action error", async () => {
      const client = await agent("agent-x", "bypass");
      await call(client, "read_window");
      mac.engine.backgroundAct = async () => { throw new Error("Effect unknown"); };
      expect(await call(client, "act_window")).toMatchObject({ isError: true });
      expect(await call(client, "act_window")).toMatchObject({ isError: true, text: expect.stringContaining("Call read_window") });
    });
  });

  it("allows a direct Paseo click in Bypass without approval", async () => {
    const client = await agent("agent-x", "bypass");
    await call(client, "screenshot");
    mac.screen.under = owner(PASEO);
    expect(await call(client, "click")).toMatchObject({ isError: false });
    expect(mac.calls.filter((entry) => entry.method === "click")).toHaveLength(1);
    expect(rows).toEqual([]);
  });

  it("gives Bypass app input despite built-in blocks, explicit blocks and saved deny-all scope", async () => {
    const client = await agent("agent-x", "bypass");
    await workflows.setScope("agent-x", { apps: [] });
    currentSettings.extraNoInput = [PASEO.bundleId];
    await call(client, "screenshot");
    mac.screen.under = owner({ ...TEXTEDIT, bundleId: "com.apple.Terminal", name: "Terminal" });
    expect(await call(client, "click")).toMatchObject({ isError: false });
    mac.screen.under = owner(PASEO);
    expect(await call(client, "click")).toMatchObject({ isError: false });
    expect(rows).toEqual([]);
    expect(workflows.scope("agent-x")).toEqual({ apps: [] });
  });

  it("names running apps with no window on this desktop, and counts blocked ones without naming them", async () => {
    const client = await agent("agent-x", "ask");
    currentSettings.extraNoView = [ONE_PASSWORD.bundleId];
    mac.screen.offscreenApps = [
      { pid: 60, name: "Google Chrome", bundleId: "com.google.Chrome", within: [], hidden: false },
      { ...ONE_PASSWORD, hidden: false },
    ];
    const listed = await call(client, "list_windows");
    expect(listed).toMatchObject({ isError: false, text: expect.stringContaining("open_app brings one forward: Google Chrome (com.google.Chrome)") });
    expect(listed.text).toContain("1 app is blocked from view in Computer settings and not listed");
    expect(listed.text).not.toContain("1Password");
  });

  it("offers no apps elsewhere to an agent limited to scoped windows", async () => {
    const client = await agent("agent-x", "auto");
    await workflows.setScope("agent-x", { apps: [] });
    mac.screen.offscreenApps = [{ pid: 60, name: "Google Chrome", bundleId: "com.google.Chrome", within: [], hidden: false }];
    expect((await call(client, "list_windows")).text).not.toContain("Google Chrome");
  });

  it("shows blocked background apps and reads them in Bypass", async () => {
    const client = await agent("agent-x", "bypass");
    await workflows.setScope("agent-x", { apps: [] });
    currentSettings.extraNoView = [ONE_PASSWORD.bundleId];
    mac.screen.backgroundWindows = [{ ...mac.screen.backgroundWindows[0], ...ONE_PASSWORD }];
    expect(await call(client, "list_windows")).toMatchObject({ isError: false, text: expect.stringContaining("1Password") });
    expect(await call(client, "read_window", { pid: ONE_PASSWORD.pid, window_id: 7 })).toMatchObject({ isError: false });
    expect(await call(client, "preview_window", { pid: ONE_PASSWORD.pid, window_id: 7 })).toMatchObject({ isError: false });
  });

  it("does not mask hidden apps in Bypass display screenshots", async () => {
    const client = await agent("agent-x", "bypass");
    mac.screen.front = ONE_PASSWORD;
    currentSettings.extraNoView = [ONE_PASSWORD.bundleId];
    mac.screen.windows = [{ id: 9, bundleId: ONE_PASSWORD.bundleId, within: [], x: 10, y: 20, width: 300, height: 200 }];
    expect(await call(client, "screenshot")).toMatchObject({ isError: false });
    expect(mac.calls.find((entry) => entry.method === "screenshot")?.args).toEqual([null, []]);
  });

  it("lets Bypass recipes and text-range reads ignore saved scope and app blocks", async () => {
    const client = await agent("agent-x", "bypass");
    await workflows.setScope("agent-x", { apps: [] });
    currentSettings.extraNoView = [ONE_PASSWORD.bundleId];
    mac.screen.backgroundWindows = [{ ...mac.screen.backgroundWindows[0], ...ONE_PASSWORD }];
    await call(client, "read_window", { pid: ONE_PASSWORD.pid, window_id: 7 });
    expect(await call(client, "read_text_range", { pid: ONE_PASSWORD.pid, window_id: 7, element: 1, range: [0, 5] })).toMatchObject({ isError: false });
    await workflows.saveRecipe({ id: "press-any-app", title: "Press", parameters: [], steps: [{ kind: "act", selector: { role: "AXTextArea" }, action: "press", timeoutMs: 5000 }] });
    expect(await call(client, "run_recipe", { id: "press-any-app", parameters: {}, pid: ONE_PASSWORD.pid, window_id: 7 })).toMatchObject({ isError: false, text: expect.stringContaining('"outcome":"completed"') });
    expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toHaveLength(1);
  });

  it("restores saved restrictions immediately after leaving Bypass", async () => {
    const client = await agent("agent-x", "bypass");
    await workflows.setScope("agent-x", { apps: [] });
    expect(await call(client, "screenshot")).toMatchObject({ isError: false });
    await computer.setMode("agent-x", "auto");
    expect(await call(client, "screenshot")).toMatchObject({ isError: true, text: expect.stringContaining("restrictions") });
    expect(workflows.scope("agent-x")).toEqual({ apps: [] });
  });

  it("reports successful control yield while invalidating earlier observations", async () => {
    const client = await agent("agent-x", "bypass");
    await call(client, "read_window");
    expect(await call(client, "control_queue", { operation: "yield" })).toMatchObject({ isError: false, text: expect.stringContaining('"holder":null') });
    expect(await call(client, "act_window")).toMatchObject({ isError: true, text: expect.stringContaining("Call read_window") });
  });

  it("reports successful queue cancellation without restoring revoked work", async () => {
    const client = await agent("agent-x", "bypass");
    lease.enqueue("agent-x");
    expect(await call(client, "control_queue", { operation: "cancel" })).toMatchObject({ isError: false, text: expect.stringContaining('"queue":[]') });
    expect(lease.queue()).toEqual([]);
  });

  it("discards a Bypass screenshot captured before a downgrade", async () => {
    const client = await agent("agent-x", "bypass");
    const capture = mac.engine.screenshot;
    mac.engine.screenshot = async (...args) => { const shot = await capture(...args); await computer.setMode("agent-x", "auto"); return shot; };
    const result = await call(client, "screenshot");
    expect(result.isError).toBe(true);
    expect(result.content.some((part) => part.type === "image")).toBe(false);
    expect(panel.snapshot().screenshot).toBeNull();
  });

  it("does not disclose unrestricted background action state after downgrade during audit", async () => {
    const client = await agent("agent-x", "bypass");
    await call(client, "read_window");
    const record = audit.record.bind(audit);
    vi.spyOn(audit, "record").mockImplementation(async (entry) => { await record(entry); if (entry.tool === "act_window" && entry.outcome === "ok") await computer.setMode("agent-x", "auto"); });
    const result = await call(client, "act_window");
    expect(result.isError).toBe(true);
    expect(result.text).not.toContain("Window 7 of TextEdit");
    expect(result.text).toContain("Input may already have occurred");
  });

  it("does not disclose a foreground action snapshot after downgrade during its audit", async () => {
    const client = await agent("agent-x", "bypass");
    await call(client, "screenshot");
    const record = audit.record.bind(audit);
    vi.spyOn(audit, "record").mockImplementation(async (entry) => { await record(entry); if (entry.tool === "ui_snapshot" && entry.outcome === "ok") await computer.setMode("agent-x", "auto"); });
    const result = await call(client, "click", { x: 400, y: 220, screenshot: true });
    expect(result.isError).toBe(true);
    expect(result.content.some((part) => part.type === "image")).toBe(false);
    expect(panel.snapshot().screenshot).toBeNull();
  });

  it("allows supported background Paseo input in Bypass", async () => {
    const client = await agent("agent-x", "bypass");
    mac.screen.backgroundWindows = [{ ...mac.screen.backgroundWindows[0], ...PASEO }];
    await call(client, "read_window", { pid: PASEO.pid, window_id: 7 });
    expect(await call(client, "act_window", { pid: PASEO.pid, window_id: 7, element: 1, action: "press" })).toMatchObject({ isError: false });
    expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toHaveLength(1);
    expect(rows).toEqual([]);
  });

  it("allows Paseo typing, shortcuts and opening in Bypass without approval", async () => {
    const client = await agent("agent-x", "bypass");
    mac.screen.front = PASEO;
    await call(client, "screenshot");
    expect(await call(client, "type", { text: "sample input" })).toMatchObject({ isError: false });
    expect(await call(client, "key", { keys: "cmd+f" })).toMatchObject({ isError: false });
    expect(await call(client, "open_app", { name: "Paseo" })).toMatchObject({ isError: false });
    expect(mac.calls.filter((entry) => entry.method === "type")).toHaveLength(1);
    expect(mac.calls.filter((entry) => entry.method === "key")).toHaveLength(1);
    expect(mac.calls.filter((entry) => entry.method === "openApp")).toHaveLength(1);
    expect(rows).toEqual([]);
  });

  it("keeps Paseo background actions inside the agent's allowed scope", async () => {
    const client = await agent("agent-x", "auto");
    mac.screen.backgroundWindows = [{ ...mac.screen.backgroundWindows[0], ...PASEO }];
    await workflows.setScope("agent-x", { apps: [TEXTEDIT.bundleId] });
    expect(await call(client, "read_window", { pid: PASEO.pid, window_id: 7 })).toMatchObject({ isError: true, text: expect.stringContaining("allowed scope") });
    expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toEqual([]);
  });

  it("still refuses Paseo input after global Stop in Bypass", async () => {
    const client = await agent("agent-x", "bypass");
    mac.screen.front = PASEO;
    await call(client, "screenshot");
    await computer.stopAll();
    expect(await call(client, "type", { text: "not sent" })).toMatchObject({ isError: true });
    expect(mac.calls.filter((entry) => entry.method === "type")).toEqual([]);
  });

  it("honors explicit Paseo view blocking even in Automatic", async () => {
    const client = await agent("agent-x", "auto");
    mac.screen.front = PASEO;
    currentSettings.extraNoView = [PASEO.bundleId];
    expect(await call(client, "screenshot")).toMatchObject({ isError: true, text: expect.stringContaining("blocked from view") });
    expect(mac.calls.filter((entry) => entry.method === "screenshot")).toEqual([]);
  });

  it.each(["ask", "auto"] as const)("keeps Paseo input blocked in %s mode", async (mode) => {
    const client = await agent("agent-x", mode);
    await call(client, "screenshot");
    mac.screen.under = owner(PASEO);
    expect(await call(client, "click")).toMatchObject({ isError: true, text: expect.stringContaining("blocked for input") });
    expect(mac.calls.filter((entry) => entry.method === "click")).toEqual([]);
    expect(rows).toEqual([]);
  });

  it("keeps explicit Paseo and unrelated built-in input blocks in Automatic", async () => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");
    currentSettings.extraNoInput = [PASEO.bundleId];
    mac.screen.under = owner(PASEO);
    expect(await call(client, "click")).toMatchObject({ isError: true });
    expect(mac.calls.filter((entry) => entry.method === "click")).toEqual([]);
  });

  it("refuses Paseo input after a downgrade during the pre-action read", async () => {
    const client = await agent("agent-x", "bypass");
    await call(client, "screenshot");
    mac.screen.under = owner(PASEO);
    mac.engine.uiSnapshot = async () => { await computer.setMode("agent-x", "auto"); return { elements: [], cut: false }; };
    expect(await call(client, "click")).toMatchObject({ isError: true });
    expect(mac.calls.filter((entry) => entry.method === "click")).toEqual([]);
  });

  it("refuses Paseo input explicitly blocked during the pre-action read", async () => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");
    mac.screen.under = owner(PASEO);
    mac.engine.uiSnapshot = async () => { currentSettings.extraNoInput = [PASEO.bundleId]; return { elements: [], cut: false }; };
    expect(await call(client, "click")).toMatchObject({ isError: true, text: expect.stringContaining("blocked for input") });
    expect(mac.calls.filter((entry) => entry.method === "click")).toEqual([]);
  });

  it("uses replaced settings from the final settings read before Paseo input", async () => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");
    mac.screen.under = owner(PASEO);
    mac.engine.uiSnapshot = async () => {
      onSettingsRead = async () => { currentSettings = settingsSchema.parse({ extraNoInput: [PASEO.bundleId] }); onSettingsRead = undefined; };
      return { elements: [], cut: false };
    };
    expect(await call(client, "click")).toMatchObject({ isError: true, text: expect.stringContaining("blocked for input") });
    expect(mac.calls.filter((entry) => entry.method === "click")).toEqual([]);
  });

  it("checks current mode after the final awaited settings read for Paseo input", async () => {
    const client = await agent("agent-x", "bypass");
    await call(client, "screenshot");
    mac.screen.under = owner(PASEO);
    mac.engine.uiSnapshot = async () => {
      onSettingsRead = async () => { onSettingsRead = undefined; await computer.setMode("agent-x", "auto"); };
      return { elements: [], cut: false };
    };
    expect(await call(client, "click")).toMatchObject({ isError: true });
    expect(mac.calls.filter((entry) => entry.method === "click")).toEqual([]);
  });

  it("still respects Stop in Bypass", async () => {
    const client = await agent("agent-x", "bypass");
    await computer.stopAll();
    expect(await call(client, "key", { keys: "cmd+s" })).toMatchObject({ isError: true });
    expect(mac.calls.filter((entry) => entry.method === "key")).toEqual([]);
  });

  it("refuses a Bypass shortcut downgraded to Automatic during its pre-read", async () => {
    const client = await agent("agent-x", "bypass");
    await call(client, "screenshot");
    mac.engine.uiSnapshot = async () => {
      await computer.setMode("agent-x", "auto");
      return { elements: [], cut: false };
    };
    expect(await call(client, "key", { keys: "cmd+s" })).toMatchObject({ isError: true });
    expect(mac.calls.filter((entry) => entry.method === "key")).toEqual([]);
    expect(mac.calls.filter((entry) => entry.method === "interrupt")).toHaveLength(1);
  });

  it("refuses connections without a valid token", async () => {
    await expect(connect("Bearer nope.nope")).rejects.toThrow(/401|not valid/);
    await expect(connect(`Bearer ${new TokenAuthority(randomBytes(32)).mint({ seat: "s" })}`)).rejects.toThrow(/401|not valid/);
  });

  it("offers exactly the computer tools, marking the ones that change nothing as read-only", async () => {
    const client = await agent("agent-x", "auto");
    const tools = (await client.listTools()).tools;
    const names = tools.map((tool) => tool.name).sort();
    expect(names).toEqual(Object.keys(TOOL_ARGS).sort());
    expect(names).toEqual([...TOOL_NAMES].sort());
    expect(tools.filter((tool) => tool.annotations?.readOnlyHint === true).map((tool) => tool.name).sort()).toEqual(READ_ONLY_TOOLS);
    for (const tool of tools) expect(tool.title).toBeTruthy();
    expect(client.getServerVersion()).toMatchObject({ name: SERVER_NAME, version: PLUGIN_VERSION });
  });

  // Anthropic's API, and so every client that forwards to it, rejects tool schemas that are not
  // valid JSON Schema draft 2020-12, whatever "$schema" they declare.
  it("describes every tool input with a valid JSON Schema draft 2020-12", async () => {
    const client = await agent("agent-x", "auto");
    const validator = new Ajv2020({ strict: false });
    const invalid = (await client.listTools()).tools.flatMap((tool) => {
      const { $schema: _declared, ...schema } = tool.inputSchema as Record<string, unknown>;
      return validator.validateSchema(schema) ? [] : [`${tool.name}: ${validator.errorsText(validator.errors)}`];
    });
    expect(invalid).toEqual([]);
  });

  it("waits without touching the Mac", async () => {
    const client = await agent("agent-x", "auto");
    const started = Date.now();
    expect(await call(client, "wait", { seconds: 0.2 })).toMatchObject({ isError: false, text: "Waited 0.2 seconds" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(190);
    expect(mac.calls).toEqual([]);
  });

  it("reports the pointer position and front app without acting", async () => {
    const client = await agent("agent-x", "auto");
    expect(await call(client, "cursor_position")).toMatchObject({ isError: false, text: "Pointer at (500, 500); front app: TextEdit (com.apple.TextEdit)" });
    expect(mac.effects()).toEqual([]);
  });

  it("returns a screenshot taken after an action when asked", async () => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");
    const result = await call(client, "click", { x: 400, y: 220, screenshot: true });
    expect(result.isError).toBe(false);
    expect(result.text).toContain("Done: click left at (400, 220) on TextEdit");
    expect(result.content.filter((part) => part.type === "image")).toHaveLength(1);
    expect(mac.effects().map((effect) => effect.method)).toEqual(["screenshot", "uiSnapshot", "click", "uiSnapshot", "screenshot"]);
    const audited = (await readFile(auditPath, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
    expect(audited.map((entry) => [entry.tool, entry.outcome])).toEqual([["screenshot", "ok"], ["click", "ok"], ["ui_snapshot", "ok"], ["screenshot", "ok"]]);
    expect(panel.snapshot().recent.map((entry) => entry.tool)).toEqual(["screenshot", "ui_snapshot", "click", "screenshot"]);
  });

  it("reports the action as done but sends no image when a blocked app is in front afterwards", async () => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");
    const click = mac.engine.click;
    mac.engine.click = async (...args) => {
      await click(...args);
      mac.screen.front = ONE_PASSWORD;
    };
    const result = await call(client, "click", { x: 400, y: 220, screenshot: true });
    expect(result.isError).toBe(false);
    expect(result.text).toContain("Done: click left at (400, 220) on TextEdit");
    expect(result.text).toContain("No screenshot: 1Password (com.1password.1password) is blocked from view");
    expect(result.content.filter((part) => part.type === "image")).toHaveLength(0);
  });

  it.each(SCREEN_TOOLS)("%s does nothing on the Mac while the agent's mode is off", async (tool) => {
    const client = await agent("agent-x", "off");
    const result = await call(client, tool);
    expect(result).toMatchObject({ isError: true, text: "Computer use is off for this agent; the user can turn it on with /computer ask" });
    expect(mac.calls).toEqual([]);
  });

  it.each(SCREEN_TOOLS)("%s does nothing on the Mac while computer use is stopped", async (tool) => {
    const client = await agent("agent-x", "auto");
    await control.setStopped(true);
    const result = await call(client, tool);
    expect(result.isError).toBe(true);
    expect(result.text).toContain("Computer use is stopped by the user");
    expect(mac.calls).toEqual([]);
  });

  describe("the status tool", () => {
    it("tells an agent whose mode is off how the user turns it on, reading only the status script", async () => {
      const client = await agent("agent-x", "off");
      const result = await call(client, "status");
      expect(result).toMatchObject({ isError: false });
      expect(result.text).toBe(
        [
          "Mode: off; the user can turn it on with /computer ask or /computer auto",
          "Not stopped",
          "Screen: free",
          "Accessibility: granted",
          "Screen Recording: not checked yet; the user can check it in the Computer panel",
          "Working app: none; take a screenshot or ui_snapshot first",
          "Element numbers: none; call ui_snapshot",
          "Displays (global points): id=1 origin=0,0 size=1512x982 scale=2",
        ].join("\n"),
      );
      expect(mac.calls.map((entry) => entry.method)).toEqual(["status"]);
    });

    it("reports a stop, another agent holding the screen, and missing permissions", async () => {
      const other = await agent("agent-y", "auto");
      await call(other, "screenshot");
      const client = await agent("agent-x", "ask");
      await control.setStopped(true);
      mac.screen.trusted = false;
      mac.screen.screenRecording = "missing";
      const text = (await call(client, "status")).text;
      expect(text).toContain("Mode: ask (Screen reads are allowed. Input actions need your approval.)");
      expect(text).toContain("Stopped by the user; they can resume it from the Computer panel");
      expect(text).toContain("Screen: held by agent title of agent-y");
      expect(text).toContain("Accessibility: missing; the user grants it to Paseo in System Settings > Privacy & Security > Accessibility, or from the Computer panel");
      expect(text).toContain("Screen Recording: missing; the user grants it to Paseo in System Settings > Privacy & Security > Screen Recording, then reopens Paseo");
    });

    it("names the agent's working app and element numbers once it has them", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "ui_snapshot");
      const text = (await call(client, "status")).text;
      expect(text).toContain("Screen: held by you");
      expect(text).toContain("Working app: TextEdit (com.apple.TextEdit)");
      expect(text).toContain("Element numbers: 1 controls from TextEdit");
    });

    it("still needs a bound seat and counts toward the call limit", async () => {
      const unbound = await connect(`Bearer ${tokens.mint({ seat: seats.mint() })}`);
      expect(await call(unbound, "status")).toMatchObject({ isError: true, text: "Computer use is not ready for this agent yet; try again in a moment" });
      const client = await agent("agent-x", "off");
      const take = vi.spyOn(calls, "take");
      await call(client, "status");
      expect(take).toHaveBeenCalledWith("agent-x", 1);
    });
  });

  it("refuses a token whose seat is not bound to an agent yet", async () => {
    const client = await connect(`Bearer ${tokens.mint({ seat: seats.mint() })}`);
    const result = await call(client, "screenshot");
    expect(result).toMatchObject({ isError: true, text: "Computer use is not ready for this agent yet; try again in a moment" });
    expect(mac.calls).toEqual([]);
  });

  it("in auto mode types into the working app without asking, and audits the character count, not the text", async () => {
    const client = await agent("agent-x", "auto");
    const shot = await call(client, "screenshot");
    expect(shot.isError).toBe(false);
    expect(shot.content[0]).toMatchObject({ type: "image", mimeType: "image/jpeg", data: Buffer.from("jpeg").toString("base64") });
    expect(shot.text).toContain("front app: TextEdit (com.apple.TextEdit)");
    const typed = await call(client, "type", { text: "hunter2!" });
    expect(typed.isError).toBe(false);
    expect(mac.effects().map((effect) => effect.method)).toEqual(["screenshot", "uiSnapshot", "type", "uiSnapshot"]);
    expect(mac.calls.find((effect) => effect.method === "type")?.args).toEqual(["hunter2!", "com.apple.TextEdit", 42]);
    expect(rows).toEqual([]);
    const audit = await readFile(auditPath, "utf8");
    expect(audit).toContain('"chars":8');
    expect(audit).not.toContain("hunter2");
  });

  it("never writes typed text to audit or panel history when the engine error echoes it", async () => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");
    mac.engine.type = async (text) => {
      throw new Error(`keyboard command failed with ${text}`);
    };

    const result = await call(client, "type", { text: "super-secret-value" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("super-secret-value");
    expect(await readFile(auditPath, "utf8")).not.toContain("super-secret-value");
    expect(JSON.stringify(panel.snapshot())).not.toContain("super-secret-value");
    expect(panel.snapshot().recent[0]).toMatchObject({ tool: "type", outcome: "error", chars: 18 });
  });

  it("captures only the front app's windows when the user chose that scope", async () => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");
    await call(client, "zoom");
    currentSettings = { ...currentSettings, screenshotScope: "front-app" };
    await call(client, "screenshot");
    await call(client, "zoom");
    expect(mac.effects().map((effect) => [effect.method, ...effect.args.slice(-2)])).toEqual([
      ["screenshot", null, []],
      ["zoom", null, []],
      ["screenshot", 42, []],
      ["zoom", 42, []],
    ]);
  });

  describe("blacking out apps hidden from view", () => {
    const VAULT = { id: 9, bundleId: ONE_PASSWORD.bundleId, within: [], x: 10, y: 20, width: 300, height: 200 };
    const RECT = { x: 10, y: 20, width: 300, height: 200 };

    it("paints a password manager's window black in a full-display screenshot while another app is in front", async () => {
      const client = await agent("agent-x", "auto");
      mac.screen.windows = [{ id: 7, bundleId: TEXTEDIT.bundleId, within: [], x: 0, y: 0, width: 800, height: 600 }, VAULT];
      const result = await call(client, "screenshot");
      expect(result.isError).toBe(false);
      expect(result.text).toContain("windows of apps hidden from view are blacked out");
      expect(mac.effects()).toEqual([{ method: "screenshot", args: [null, [RECT]] }]);
      expect(panel.snapshot().screenshot).not.toBeNull();
    });

    it("paints the user's extra hidden apps black in a zoom", async () => {
      currentSettings = settingsSchema.parse({ extraNoView: [NOTES.bundleId] });
      const client = await agent("agent-x", "auto");
      mac.screen.windows = [{ ...VAULT, bundleId: NOTES.bundleId }];
      const result = await call(client, "zoom");
      expect(result.text).toContain("windows of apps hidden from view are blacked out");
      expect(mac.effects()).toEqual([{ method: "zoom", args: [[0, 0, 100, 100], null, [RECT]] }]);
    });

    it("paints black the window of an app inside a password manager's bundle, such as its menu-bar helper", async () => {
      const client = await agent("agent-x", "auto");
      mac.screen.windows = [{ ...VAULT, bundleId: PASSWORDS_HELPER.bundleId, within: PASSWORDS_HELPER.within }];
      expect((await call(client, "screenshot")).text).toContain("windows of apps hidden from view are blacked out");
      expect(mac.effects()).toEqual([{ method: "screenshot", args: [null, [RECT]] }]);
    });

    it("captures as before when no hidden app has a window on screen", async () => {
      const client = await agent("agent-x", "auto");
      mac.screen.windows = [{ ...VAULT, bundleId: TEXTEDIT.bundleId }, { ...VAULT, id: 10, bundleId: null }];
      const result = await call(client, "screenshot");
      expect(result.text).not.toContain("blacked out");
      expect(mac.effects()).toEqual([{ method: "screenshot", args: [null, []] }]);
    });

    it("reads no window list in the front-app scope, which shows only the front app", async () => {
      currentSettings = { ...currentSettings, screenshotScope: "front-app" };
      const client = await agent("agent-x", "auto");
      mac.screen.windows = [VAULT];
      expect((await call(client, "screenshot")).isError).toBe(false);
      expect(mac.calls.some((effect) => effect.method === "onScreenWindows")).toBe(false);
      expect(mac.effects()).toEqual([{ method: "screenshot", args: [42, []] }]);
    });

    it("drops the image when a hidden window appears or moves while capturing", async () => {
      const client = await agent("agent-x", "auto");
      const capture = mac.engine.screenshot;
      mac.engine.screenshot = async (...args) => {
        const shot = await capture(...args);
        mac.screen.windows = [VAULT];
        return shot;
      };
      const result = await call(client, "screenshot");
      expect(result.isError).toBe(true);
      expect(result.text).toContain("A hidden app's window moved or appeared while capturing");
      expect(result.content.some((part) => part.type === "image")).toBe(false);
      expect(panel.snapshot().screenshot).toBeNull();
    });

    it("captures nothing when the window list cannot be read", async () => {
      const client = await agent("agent-x", "auto");
      mac.engine.onScreenWindows = async () => {
        throw new Error("The onScreenWindows script failed: no window server");
      };
      const result = await call(client, "screenshot");
      expect(result.isError).toBe(true);
      expect(result.text).toContain("no window server");
      expect(mac.effects()).toEqual([]);
    });
  });

  it("rate-limits read tools as well as actions", async () => {
    const client = await agent("agent-x", "auto");
    for (let i = 0; i < 120; i += 1) expect((await call(client, "screenshot")).isError).toBe(false);
    const refused = await call(client, "screenshot");
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("Refused: 120 actions in the last minute");
  });

  it("lets Bypass make five times as many calls and actions a minute, and still stops a runaway loop", async () => {
    const client = await agent("agent-x", "bypass");
    for (let i = 0; i < 298; i += 1) rates.take("agent-x", 5);
    for (let i = 0; i < 596; i += 1) calls.take("agent-x", 5);
    await call(client, "screenshot");
    expect((await call(client, "click")).isError).toBe(false);
    expect((await call(client, "click")).isError).toBe(false);
    expect(await call(client, "click")).toMatchObject({ isError: true, text: expect.stringContaining("Refused: 300 actions in the last minute") });
    expect((await call(client, "screenshot")).text).toContain("Refused: 600 actions in the last minute");
    await control.setMode("agent-x", "auto");
    expect((await call(client, "screenshot")).text).toContain("Refused: 120 actions in the last minute");
  });

  describe("while the user is using the mouse or keyboard", () => {
    // Reports the user's last event at a fixed time, as macOS does.
    const userActedAt = (time: number) => { mac.engine.humanActivity = async () => ({ pid: 99, idleSeconds: 60, anySeconds: (Date.now() - time) / 1_000 }); };
    const refusal = { isError: true, text: expect.stringContaining("The user is using the mouse or keyboard"), outcome: { input: "not_sent" } };
    const sent = (...methods: string[]) => mac.calls.filter((entry) => methods.includes(entry.method));

    it("refuses foreground input, in Bypass too, before bringing an app forward", async () => {
      const client = await agent("agent-x", "bypass");
      await call(client, "screenshot");
      userActedAt(Date.now() - 500);
      mac.screen.front = NOTES;
      expect(await call(client, "click")).toMatchObject(refusal);
      expect(sent("click", "activate")).toEqual([]);
    });

    it("acts again once the user has paused for two seconds", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "screenshot");
      userActedAt(Date.now() - 2_100);
      expect((await call(client, "click")).isError).toBe(false);
    });

    it("refuses when the user starts while the action is being prepared", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "screenshot");
      const read = mac.engine.uiSnapshot;
      mac.engine.uiSnapshot = async (...args) => { userActedAt(Date.now()); return read(...args); };
      expect(await call(client, "click")).toMatchObject(refusal);
      expect(sent("click")).toEqual([]);
    });

    it("does not take the agent's own last input for the user's", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "screenshot");
      const click = mac.engine.click;
      mac.engine.click = async (...args) => { await click(...args); userActedAt(Date.now()); };
      expect((await call(client, "click")).isError).toBe(false);
      expect((await call(client, "click")).isError).toBe(false);
    });

    it("does not count an action that failed as the agent's own input", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "screenshot");
      mac.engine.click = async () => { userActedAt(Date.now()); throw new Error("Notes is in front instead of TextEdit"); };
      expect((await call(client, "click")).isError).toBe(true);
      expect(await call(client, "click")).toMatchObject(refusal);
    });

    it("does not count open_app as the agent's own input, because it posts no events", async () => {
      const client = await agent("agent-x", "bypass");
      const open = mac.engine.openApp;
      mac.engine.openApp = async (...args) => { userActedAt(Date.now()); return open(...args); };
      expect((await call(client, "open_app", { name: "Notes" })).isError).toBe(false);
      expect(await call(client, "click")).toMatchObject(refusal);
    });

    it("runs an action the user just allowed, because answering the card is itself a click", async () => {
      const client = await agent("agent-x", "ask");
      await call(client, "screenshot");
      const pending = call(client, "click");
      const { row } = await nextRow(1);
      userActedAt(Date.now());
      approvals.answer(row.requestId, "agent-x", true);
      expect((await pending).isError).toBe(false);
    });
  });

  it("tells the Escape watcher about foreground Escapes the agent presses, and only those (it cannot see type_window)", async () => {
    const client = await agent("agent-x", "bypass");
    await call(client, "screenshot");
    await call(client, "key", { keys: "Escape" });
    await call(client, "key", { keys: "Return" });
    await call(client, "read_window");
    await call(client, "type_window", { pid: 42, window_id: 7, element: 1, keys: "Escape" });
    expect(ownEscapes).toBe(1);
  });

  describe("for the live agent", () => {
    const connectLive = async () => {
      const seat = seats.mint();
      await seats.bind(seat, "live-1");
      await control.setMode("live-1", "auto");
      return connect(`Bearer ${tokens.mint({ seat, live: true })}`);
    };

    it("offers only the three window tools, and refuses every other one", async () => {
      const client = await connectLive();
      expect((await client.listTools()).tools.map((tool) => tool.name).sort()).toEqual(["act_window", "read_window", "type_window"]);
      for (const name of TOOL_NAMES.filter((tool) => !["act_window", "read_window", "type_window"].includes(tool))) expect((await call(client, name)).isError, name).toBe(true);
      expect(mac.calls).toEqual([]);
    });

    it("acts on a reading taken for it", async () => {
      const client = await connectLive();
      computer.adoptReading("live-1", await mac.engine.backgroundRead(mac.screen.backgroundWindows[0]));
      expect((await call(client, "act_window")).isError).toBe(false);
    });

    it("refuses calls that arrive during a hold, and forgets the reading", async () => {
      const client = await connectLive();
      await call(client, "read_window");
      computer.hold("live-1");
      for (const name of ["read_window", "act_window", "type_window"]) expect((await call(client, name)).text).toContain("changed the instruction");
      computer.lift("live-1");
      expect((await call(client, "act_window")).text).toContain("Call read_window");
      expect(mac.calls.filter((entry) => entry.method.startsWith("background"))).toEqual([]);
    });

    it("refuses an action that was already being prepared when the hold was set", async () => {
      const client = await connectLive();
      await call(client, "read_window");
      const activity = mac.engine.humanActivity;
      mac.engine.humanActivity = async () => { computer.hold("live-1"); return activity(); };
      expect(await call(client, "act_window")).toMatchObject({ isError: true, outcome: { input: "not_sent" } });
      expect(mac.calls.filter((entry) => entry.method === "backgroundAct")).toEqual([]);
    });
  });

  it("refuses input until the agent has a working app", async () => {
    const client = await agent("agent-x", "auto");
    const result = await call(client, "type");
    expect(result).toMatchObject({ isError: true });
    expect(result.text).toContain("Take a screenshot first");
    expect(mac.effects()).toEqual([]);
  });

  it("refuses another agent while one holds the screen, naming the holder", async () => {
    const first = await agent("agent-x", "auto");
    const second = await agent("agent-y", "auto");
    await call(first, "screenshot");
    const result = await call(second, "click");
    expect(result).toMatchObject({ isError: true, text: "Agent title of agent-x is using the screen" });
    expect(mac.effects().map((effect) => effect.method)).toEqual(["screenshot"]);
  });

  it("refuses a click on a blocked app's window and a screenshot of a password manager", async () => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");
    mac.screen.under = owner(PASEO);
    const click = await call(client, "click");
    expect(click.isError).toBe(true);
    expect(click.text).toContain("Paseo (sh.paseo.desktop) is blocked for input");
    mac.screen.under = null;
    expect((await call(client, "click")).text).toContain("No window is under (400, 220)");
    mac.screen.front = ONE_PASSWORD;
    const shot = await call(client, "screenshot");
    expect(shot.isError).toBe(true);
    expect(shot.text).toContain("1Password (com.1password.1password) is blocked from view");
    expect(mac.effects().map((effect) => effect.method)).toEqual(["screenshot"]);
  });

  it("blocks an app inside a blocked app's bundle like the app that contains it", async () => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");
    expect((await call(client, "open_app", { name: PASSWORDS_HELPER.name })).text).toContain("PasswordsMenuBarExtra (com.apple.Passwords.MenuBarExtra) is blocked for input");
    mac.screen.under = owner(PASSWORDS_HELPER);
    expect((await call(client, "click")).text).toContain("PasswordsMenuBarExtra (com.apple.Passwords.MenuBarExtra) is blocked for input");
    mac.screen.front = PASSWORDS_HELPER;
    expect((await call(client, "screenshot")).text).toContain("PasswordsMenuBarExtra (com.apple.Passwords.MenuBarExtra) is blocked from view");
    expect((await call(client, "ui_snapshot")).text).toContain("is blocked from view");
    expect(mac.effects().map((effect) => effect.method)).toEqual(["screenshot"]);
  });

  it("drops a read result when a blocked app comes to the front during capture", async () => {
    const client = await agent("agent-x", "auto");
    mac.engine.screenshot = async () => {
      mac.calls.push({ method: "screenshot", args: [] });
      mac.screen.front = ONE_PASSWORD;
      return { jpeg: Buffer.from("private"), width: 1512, height: 982 };
    };

    const result = await call(client, "screenshot");
    expect(result.isError).toBe(true);
    expect(result.text).toContain("1Password (com.1password.1password) is blocked from view");
    expect(result.content.some((part) => part.type === "image")).toBe(false);
    expect(panel.snapshot().screenshot).toBeNull();
  });

  it("refuses to open a blocked app and opens an allowed one as the new working app", async () => {
    const client = await agent("agent-x", "auto");
    expect((await call(client, "open_app", { name: "Paseo" })).text).toContain("blocked for input");
    expect((await call(client, "open_app", { name: "Nope" })).text).toContain('No app named "Nope"');
    expect((await call(client, "open_app", { name: "Notes" })).isError).toBe(false);
    await call(client, "key");
    expect(mac.effects().map((effect) => [effect.method, effect.args[0]])).toEqual([
      ["uiSnapshot", TEXTEDIT.pid],
      ["openApp", "com.apple.Notes"],
      ["uiSnapshot", TEXTEDIT.pid],
      ["activate", "com.apple.Notes"],
      ["uiSnapshot", NOTES.pid],
      ["key", "Return"],
      ["uiSnapshot", NOTES.pid],
    ]);
  });

  it("in ask mode waits for Allow, then brings the working app back to the front before acting", async () => {
    const client = await agent("agent-x", "ask");
    await call(client, "screenshot");
    expect(rows).toEqual([]);
    const pending = call(client, "type", { text: "hello" });
    const { agentId, row } = await nextRow(1);
    expect(agentId).toBe("agent-x");
    expect(row).toMatchObject({ action: 'type "hello"', app: "TextEdit", status: "pending" });
    expect(mac.effects().map((effect) => effect.method)).toEqual(["screenshot"]);
    mac.screen.front = PASEO;
    approvals.answer(row.requestId, "agent-x", true);
    expect((await pending).isError).toBe(false);
    expect(mac.effects().map((effect) => [effect.method, effect.args[0]])).toEqual([
      ["screenshot", null],
      ["activate", "com.apple.TextEdit"],
      ["uiSnapshot", TEXTEDIT.pid],
      ["type", "hello"],
      ["uiSnapshot", TEXTEDIT.pid],
    ]);
  });

  it("in ask mode, allowing an app for the turn skips the prompt for later pointer actions there only", async () => {
    const client = await agent("agent-x", "ask");
    await call(client, "screenshot");
    const first = call(client, "click", { x: 400, y: 220 });
    const row = await nextRow(1);
    expect(row.row.appScope).toBe("TextEdit");
    approvals.answer(row.row.requestId, "agent-x", true, "app-for-turn");
    expect((await first).isError).toBe(false);

    expect((await call(client, "scroll", { x: 400, y: 220, direction: "down" })).isError).toBe(false);
    expect((await call(client, "move", { x: 410, y: 230 })).isError).toBe(false);
    expect(rows.filter((shown) => shown.row.status === "pending")).toHaveLength(1);

    const typing = call(client, "type", { text: "hi" });
    const typingRow = await nextRow(2);
    expect(typingRow.row.appScope).toBeNull();
    approvals.answer(typingRow.row.requestId, "agent-x", false);
    expect((await typing).text).toContain("The user denied this action");

    mac.screen.under = owner(NOTES);
    const other = call(client, "click", { x: 400, y: 220 });
    const otherRow = await nextRow(3);
    approvals.answer(otherRow.row.requestId, "agent-x", false);
    expect((await other).isError).toBe(true);
    expect(mac.effects().map((effect) => effect.method).filter((method) => method !== "uiSnapshot")).toEqual(["screenshot", "click", "scroll", "move"]);
  });

  it("refuses an approved action when the agent lost the screen while waiting", async () => {
    const client = await agent("agent-x", "ask");
    await call(client, "screenshot");
    const pending = call(client, "click", { x: 400, y: 220 });
    const row = await nextRow(1);
    lease.release("agent-x");
    approvals.answer(row.row.requestId, "agent-x", true);
    expect((await pending).text).toContain("The screen was released while this action waited");
    expect(mac.effects().map((effect) => effect.method)).toEqual(["screenshot"]);
  });

  it("interrupts the running macOS step when the user stops computer use", async () => {
    await computer.stopAll();
    expect(mac.calls.map((entry) => entry.method)).toContain("interrupt");
  });

  it("tells the keyboard which app it checked, so keys stop if another app comes to the front", async () => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");
    await call(client, "type", { text: "hi" });
    await call(client, "key", { keys: "Return" });
    expect(mac.effects().filter((effect) => effect.method === "type" || effect.method === "key").map((effect) => effect.args.slice(-2))).toEqual([["com.apple.TextEdit", 42], ["com.apple.TextEdit", 42]]);
  });

  // The state read after the action comes first: it catches the corner push and stops computer use,
  // so the screenshot is then refused as stopped.
  it.each([
    ["the agent is turned off", async () => control.setMode("agent-x", "off"), true, "Input may already have occurred"],
    ["the user stops computer use", async () => computer.stopAll(), true, "Input may already have occurred"],
    ["the user pushes the pointer into the corner", async () => void (mac.screen.cursor = { x: 0, y: 0 }), true, "Input may already have occurred"],
  ])("sends no state or screenshot after an action when %s during it", async (_case, happen, isError, summary) => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");
    const click = mac.engine.click;
    mac.engine.click = async (...args) => {
      await click(...args);
      await happen();
    };
    const result = await call(client, "click", { x: 400, y: 220, screenshot: true });
    expect(result.isError).toBe(isError);
    expect(result.text).toContain(summary);
    expect(result.content.filter((part) => part.type === "image")).toHaveLength(0);
    expect(mac.effects().filter((effect) => effect.method === "screenshot")).toHaveLength(1);
  });

  it("forgets apps allowed for the turn when the user stops computer use", async () => {
    const client = await agent("agent-x", "ask");
    await call(client, "screenshot");
    const first = call(client, "click", { x: 400, y: 220 });
    approvals.answer((await nextRow(1)).row.requestId, "agent-x", true, "app-for-turn");
    await first;
    await computer.stopAll();
    await control.setStopped(false);
    await call(client, "screenshot");
    const again = call(client, "click", { x: 400, y: 220 });
    approvals.answer((await nextRow(2)).row.requestId, "agent-x", false);
    expect((await again).text).toContain("The user denied this action");
  });

  it("refuses an action queued in auto when the agent is switched to ask before it runs", async () => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const click = mac.engine.click;
    let held = false;
    mac.engine.click = async (...args: Parameters<typeof click>) => {
      if (!held) {
        held = true;
        await gate;
      }
      return click(...args);
    };
    const first = call(client, "click", { x: 400, y: 220 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const second = call(client, "click", { x: 401, y: 221 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    await control.setMode("agent-x", "ask");
    release();
    expect(await first).toMatchObject({ isError: true, text: expect.stringContaining("Input may already have occurred") });
    expect(await second).toMatchObject({ isError: true, text: "The agent was switched to ask mode while this action waited; nothing was done" });
    expect(mac.calls.filter((entry) => entry.method === "click")).toHaveLength(1);
    expect(rows).toHaveLength(0);
  });

  // Holds the next call of one engine method until release() is called; held resolves once it waits.
  function holdNext(method: "uiSnapshot" | "windowAt" | "type") {
    let release!: () => void;
    let reached!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const held = new Promise<void>((resolve) => (reached = resolve));
    const original = mac.engine[method] as (...args: unknown[]) => Promise<unknown>;
    let done = false;
    (mac.engine as Record<string, unknown>)[method] = async (...args: unknown[]) => {
      if (!done) {
        done = true;
        reached();
        await gate;
      }
      return original(...args);
    };
    return { held, release };
  }

  const clicks = () => mac.calls.filter((entry) => entry.method === "click").length;

  // The last check sits right before the input is posted, after the read of the controls, which can
  // take seconds on a large app.
  it.each(["off", "ask"] as const)("posts nothing when an auto agent is set to %s during the read before its click", async (lower) => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");
    const snapshot = holdNext("uiSnapshot");
    const click = call(client, "click", { x: 400, y: 220 });
    await snapshot.held;
    await computer.setMode("agent-x", lower);
    snapshot.release();
    expect((await click).isError).toBe(true);
    expect(clicks()).toBe(0);
    expect(rows).toHaveLength(0);
  });

  it("interrupts the step running for the agent holding the screen when its mode is lowered", async () => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");
    const typing = holdNext("type");
    const type = call(client, "type", { text: "hello" });
    await typing.held;
    await computer.setMode("agent-x", "ask");
    expect(mac.calls.filter((entry) => entry.method === "interrupt")).toHaveLength(1);
    typing.release();
    await type;
  });

  it("leaves a chat's approvals and allowed apps alone when its mode is set to the mode it has", async () => {
    const client = await agent("agent-x", "ask");
    await call(client, "screenshot");
    const click = call(client, "click", { x: 400, y: 220 });
    const { row } = await nextRow(1);
    await computer.setMode("agent-x", "ask");
    expect(mac.calls.filter((entry) => entry.method === "interrupt")).toHaveLength(0);
    approvals.answer(row.requestId, "agent-x", true);
    expect((await click).isError).toBe(false);
  });

  // Paseo ends the turn (for example when the user interrupts the agent) while a click is still
  // being planned; the plugin then withdraws the agent's requests and allowed apps.
  it("asks nothing and allows no app after the turn ended while the action was planned", async () => {
    const client = await agent("agent-x", "ask");
    await call(client, "screenshot");
    const planning = holdNext("windowAt");
    const click = call(client, "click", { x: 400, y: 220 });
    await planning.held;
    approvals.cancelFor("agent-x");
    lease.release("agent-x");
    scopes.clear("agent-x");
    planning.release();
    expect((await click).text).toContain("The screen was released");
    expect(rows).toHaveLength(0);
    await call(client, "screenshot");
    const next = call(client, "click", { x: 400, y: 220 });
    approvals.answer((await nextRow(1)).row.requestId, "agent-x", false);
    expect((await next).text).toContain("The user denied this action");
    expect(clicks()).toBe(0);
  });

  it("refuses an approved action from an earlier turn once the agent holds the screen again", async () => {
    const client = await agent("agent-x", "ask");
    await call(client, "screenshot");
    const planning = holdNext("uiSnapshot");
    const click = call(client, "click", { x: 400, y: 220 });
    approvals.answer((await nextRow(1)).row.requestId, "agent-x", true);
    await planning.held;
    lease.release("agent-x");
    await call(client, "cursor_position");
    lease.take("agent-x");
    planning.release();
    expect((await click).text).toContain("The screen was released");
    expect(clicks()).toBe(0);
  });

  // MCP clients give up on a tool call after 60 seconds by default; the agent then retries, so the
  // first call must not act afterwards.
  it("withdraws the approval card and acts on nothing when the client stops waiting", async () => {
    const client = await agent("agent-x", "ask");
    await call(client, "screenshot");
    const stop = new AbortController();
    const click = client.callTool({ name: "click", arguments: { x: 400, y: 220 } }, undefined, { signal: stop.signal });
    await nextRow(1);
    stop.abort();
    await expect(click).rejects.toThrow();
    for (let i = 0; i < 100 && approvals.listPending().length > 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(approvals.listPending()).toEqual([]);
    expect(clicks()).toBe(0);
  });

  it("posts nothing when the client stops waiting during the read before an auto click", async () => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");
    const snapshot = holdNext("uiSnapshot");
    const stop = new AbortController();
    const click = client.callTool({ name: "click", arguments: { x: 400, y: 220 } }, undefined, { signal: stop.signal });
    await snapshot.held;
    stop.abort();
    await expect(click).rejects.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 50));
    snapshot.release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(clicks()).toBe(0);
  });

  // Claude ends a call that sends nothing for 5 minutes, and the lease frees itself after 120
  // seconds idle; a card that waits longer must keep both alive.
  it("keeps the screen and the client's call alive while a card waits", async () => {
    const client = await agent("agent-x", "ask", 1800);
    await call(client, "screenshot");
    const kept = vi.spyOn(lease, "keepAlive");
    const progress: unknown[] = [];
    const click = client.callTool({ name: "click", arguments: { x: 400, y: 220 } }, undefined, { onprogress: (update) => void progress.push(update) });
    const { row } = await nextRow(1);
    await new Promise((resolve) => setTimeout(resolve, 120));
    approvals.answer(row.requestId, "agent-x", true);
    expect((await click).isError).toBeFalsy();
    expect(kept.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(kept.mock.calls.every(([agentId]) => agentId === "agent-x")).toBe(true);
    expect(progress.length).toBeGreaterThanOrEqual(2);
    const settled = kept.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(kept.mock.calls.length).toBe(settled);
  });

  it("caps a card's wait at what the agent's client waits: 55 seconds unless its token says longer", async () => {
    const waits: (number | undefined)[] = [];
    const request = approvals.request.bind(approvals);
    approvals.request = (agentId, action, app, appScope, options) => {
      waits.push(options?.maxWaitMs);
      return request(agentId, action, app, appScope, options);
    };
    for (const [index, [agentId, waitSeconds]] of ([["agent-old", undefined], ["agent-new", 1800]] as const).entries()) {
      const client = await agent(agentId, "ask", waitSeconds);
      await call(client, "screenshot");
      const click = call(client, "click", { x: 400, y: 220 });
      approvals.answer((await nextRow(index + 1)).row.requestId, agentId, false);
      await click;
      lease.release(agentId);
    }
    expect(waits).toEqual([55_000, 1_800_000]);
  });

  // A combo with cmd, ctrl, or option can be another app's global shortcut (1Password's Quick
  // Access is cmd+shift+space), which no front-app check sees, so it asks even in auto mode.
  it("asks before a key combo with cmd, ctrl, or option even in auto mode, and not before a plain key", async () => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");
    expect((await call(client, "key", { keys: "Return" })).isError).toBe(false);
    expect(rows).toHaveLength(0);
    const combo = call(client, "key", { keys: "cmd+shift+space" });
    const { row } = await nextRow(1);
    expect(row).toMatchObject({ action: "press cmd+shift+space", appScope: null });
    approvals.answer(row.requestId, "agent-x", false);
    expect((await combo).text).toContain("The user denied this action");
    expect(mac.calls.filter((entry) => entry.method === "key")).toHaveLength(1);
  });

  it("reports an action that ran as done even when its audit write fails", async () => {
    await mkdir(auditPath);
    const client = await agent("agent-x", "auto");
    expect((await call(client, "screenshot")).isError).toBe(false);
    const result = await call(client, "click", { x: 400, y: 220 });
    expect(result.isError).toBe(false);
    expect(result.text).toContain("Done: click left at (400, 220) on TextEdit");
    expect(mac.calls.filter((entry) => entry.method === "click")).toHaveLength(1);
  });

  it("in ask mode does nothing when the user denies or does not answer", async () => {
    const client = await agent("agent-x", "ask");
    await call(client, "screenshot");
    const denied = call(client, "click");
    approvals.answer((await nextRow(1)).row.requestId, "agent-x", false);
    expect((await denied).text).toContain("The user denied this action");
    const ignored = await call(client, "click");
    expect(ignored.text).toContain("The user did not answer in time");
    expect(mac.effects().map((effect) => effect.method)).toEqual(["screenshot"]);
  });

  it("refuses an approved click when another app's window moved under the point while waiting", async () => {
    const client = await agent("agent-x", "ask");
    await call(client, "screenshot");
    const pending = call(client, "click");
    const { row } = await nextRow(1);
    expect(row.action).toBe("click left at (400, 220) on TextEdit");
    mac.screen.under = owner(NOTES);
    approvals.answer(row.requestId, "agent-x", true);
    const result = await pending;
    expect(result.isError).toBe(true);
    expect(result.text).toContain("The screen changed");
    expect(mac.effects().some((effect) => effect.method === "click")).toBe(false);
  });

  it("refuses approved typing when the working app does not come back to the front", async () => {
    const client = await agent("agent-x", "ask");
    await call(client, "screenshot");
    const pending = call(client, "type");
    const { row } = await nextRow(1);
    mac.screen.front = PASEO;
    mac.screen.activateBringsForward = false;
    approvals.answer(row.requestId, "agent-x", true);
    const result = await pending;
    expect(result.text).toContain("TextEdit did not come to the front");
    expect(mac.effects().some((effect) => effect.method === "type")).toBe(false);
  });

  it("refuses an approved action when the user turned the agent off or stopped everything while waiting", async () => {
    const client = await agent("agent-x", "ask");
    await call(client, "screenshot");
    const offWhileWaiting = call(client, "click");
    const first = await nextRow(1);
    await control.setMode("agent-x", "off");
    approvals.answer(first.row.requestId, "agent-x", true);
    expect((await offWhileWaiting).text).toContain("Computer use is off for this agent");
    await control.setMode("agent-x", "ask");
    const stoppedWhileWaiting = call(client, "click");
    await nextRow(2);
    await computer.stopAll();
    expect((await stoppedWhileWaiting).text).toContain("The request was withdrawn before it was answered");
    expect(rows.map((shown) => shown.row.status)).toEqual(["pending", "allowed", "pending", "cancelled"]);
    expect(mac.effects().map((effect) => effect.method)).toEqual(["screenshot"]);
  });

  it("rechecks stop, mode, and blocklist immediately before every automatic action", async () => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");

    await control.setStopped(true);
    expect((await call(client, "type", { text: "stopped" })).text).toContain("Computer use is stopped");
    await control.setStopped(false);

    await control.setMode("agent-x", "off");
    expect((await call(client, "type", { text: "off" })).text).toContain("Computer use is off");
    await control.setMode("agent-x", "auto");

    const originalWindowAt = mac.engine.windowAt;
    let reachedPlanning: (() => void) | undefined;
    const planning = new Promise<void>((resolve) => {
      reachedPlanning = resolve;
    });
    let continuePlanning: (() => void) | undefined;
    const continueAfterSettingsChange = new Promise<void>((resolve) => {
      continuePlanning = resolve;
    });
    mac.engine.windowAt = async (point) => {
      reachedPlanning?.();
      await continueAfterSettingsChange;
      return originalWindowAt(point);
    };
    const pending = call(client, "click");
    await planning;
    currentSettings = settingsSchema.parse({ extraNoInput: ["com.apple.TextEdit"] });
    continuePlanning?.();
    expect((await pending).text).toContain("TextEdit (com.apple.TextEdit) is blocked for input");
    expect(mac.effects().some((effect) => effect.method === "click")).toBe(false);
  });

  it("stops an action when the user moves the pointer to the corner during planning", async () => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");
    const originalWindowAt = mac.engine.windowAt;
    mac.engine.windowAt = async (point) => {
      mac.screen.cursor = { x: 0, y: 0 };
      return originalWindowAt(point);
    };

    const result = await call(client, "click");
    expect(result.text).toContain("pointer is in the top-left corner");
    expect(control.stopped()).toBe(true);
    expect(mac.effects().some((effect) => effect.method === "click")).toBe(false);
  });

  it("stops all computer use when the pointer is pushed into the top-left corner", async () => {
    const client = await agent("agent-x", "auto");
    mac.screen.cursor = { x: 0, y: 0 };
    const result = await call(client, "screenshot");
    expect(result.text).toContain("The pointer is in the top-left corner");
    expect(control.stopped()).toBe(true);
    expect(mac.effects()).toEqual([]);
  });

  it("does not count its own move to the corner as the user's", async () => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");
    expect((await call(client, "move", { x: 0, y: 0 })).isError).toBe(false);
    mac.screen.cursor = { x: 0, y: 0 };
    expect((await call(client, "screenshot")).isError).toBe(false);
    expect(control.stopped()).toBe(false);
  });

  it("lists the front window's controls as text for models without images", async () => {
    const client = await agent("agent-x", "auto");
    const result = await call(client, "ui_snapshot", { max_elements: 50 });
    expect(result.text).toContain('AXTextArea value="hello" at 10,20 300x400');
    expect(mac.calls.find((effect) => effect.method === "uiSnapshot")?.args).toEqual([42, 50]);
  });

  describe("acting on a control by its ui_snapshot number", () => {
    const FIELD = { role: "AXTextField", label: "Name", value: "ab", frame: [10, 20, 300, 24] as [number, number, number, number] };
    const SAVE = { role: "AXButton", label: "Save", value: null, frame: [100, 200, 80, 30] as [number, number, number, number] };
    const DELETE = { ...SAVE, label: "Delete" };
    const methods = () => mac.effects().map((effect) => effect.method);

    beforeEach(() => {
      mac.screen.elements = [FIELD, SAVE];
    });

    it("clicks, moves to, and scrolls at the control's middle after re-reading the window", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "ui_snapshot");
      const done = async (args: Record<string, unknown>, tool = "click") => (await call(client, tool, args)).text.split("\n")[0];
      expect(await done({ element: 2 })).toBe('Done: click left on element 2 (AXButton "Save") at (140, 215) on TextEdit');
      expect(await done({ element: 1 }, "move")).toBe('Done: move the pointer to element 1 (AXTextField "Name") at (160, 32) over TextEdit');
      expect(await done({ element: 1, direction: "down" }, "scroll")).toBe('Done: scroll down 3 on element 1 (AXTextField "Name") at (160, 32) on TextEdit');
      expect(mac.effects().filter((effect) => effect.method !== "uiSnapshot").map((effect) => [effect.method, effect.args[0]])).toEqual([
        ["click", { x: 140, y: 215 }],
        ["move", { x: 160, y: 32 }],
        ["scroll", { x: 160, y: 32 }],
      ]);
      // One ui_snapshot, then per action one fresh read (also the before state) and one after it.
      expect(methods().filter((method) => method === "uiSnapshot")).toHaveLength(7);
    });

    it("refuses an element number before any ui_snapshot", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "screenshot");
      expect(await call(client, "click", { element: 1 })).toMatchObject({ isError: true, text: "No element numbers yet: call ui_snapshot first" });
      expect(methods()).toEqual(["screenshot"]);
    });

    it.each([
      ["both an element and a point", { element: 1, x: 5, y: 5 }],
      ["neither an element nor a full point", { x: 5 }],
    ])("refuses %s before asking or acting", async (_case, args) => {
      const client = await agent("agent-x", "ask");
      await call(client, "ui_snapshot");
      expect(await call(client, "click", args)).toMatchObject({ isError: true, text: "Give either element, or both x and y" });
      expect(rows).toEqual([]);
      expect(methods()).toEqual(["uiSnapshot"]);
    });

    it("refuses a control that changed since the ui_snapshot, posting nothing", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "ui_snapshot");
      mac.screen.elements = [FIELD, { ...SAVE, frame: [140, 200, 80, 30] }];
      const result = await call(client, "click", { element: 2 });
      expect(result).toMatchObject({ isError: true, text: 'Element 2 changed since your last ui_snapshot (was AXButton "Save", now AXButton "Save" at 140,200); call ui_snapshot again' });
      expect(methods()).not.toContain("click");
    });

    it("refuses a control another app's window covers", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "ui_snapshot");
      mac.screen.under = owner(NOTES);
      expect(await call(client, "click", { element: 2 })).toMatchObject({ isError: true, text: "Element 2 is not on TextEdit's window at (140, 215): Notes is there" });
      expect(methods()).not.toContain("click");
    });

    it("asks with the control's name, and compares the approved control even if a later ui_snapshot renumbered the window", async () => {
      const client = await agent("agent-x", "ask");
      await call(client, "ui_snapshot");
      const pending = call(client, "click", { element: 2 });
      const { row } = await nextRow(1);
      expect(row).toMatchObject({ action: 'click left on element 2 (AXButton "Save") at (140, 215) on TextEdit', app: "TextEdit" });
      mac.screen.elements = [FIELD, DELETE];
      await call(client, "ui_snapshot");
      approvals.answer(row.requestId, "agent-x", true);
      expect(await pending).toMatchObject({ isError: true, text: expect.stringContaining('Element 2 changed since your last ui_snapshot (was AXButton "Save", now AXButton "Delete"') });
      expect(methods()).not.toContain("click");
    });

    it("forgets element numbers when the user stops computer use", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "ui_snapshot");
      await computer.stopAll();
      await control.setStopped(false);
      await call(client, "screenshot");
      expect(await call(client, "click", { element: 2 })).toMatchObject({ isError: true, text: "No element numbers yet: call ui_snapshot first" });
    });
  });

  describe("reporting what each action changed", () => {
    const FIELD = { role: "AXTextField", label: "Name", value: "ab", frame: [10, 20, 300, 24] as [number, number, number, number] };
    const SAVE = { role: "AXButton", label: "Save", value: null, frame: [100, 200, 80, 30] as [number, number, number, number] };
    const DONE = { role: "AXButton", label: "Done", value: null, frame: [200, 200, 80, 30] as [number, number, number, number] };
    const snapshotPids = () => mac.calls.filter((entry) => entry.method === "uiSnapshot").map((entry) => entry.args[0]);

    beforeEach(() => {
      mac.screen.elements = [FIELD, SAVE];
    });

    it("says when the front window's controls did not change", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "screenshot");
      const result = await call(client, "click", { x: 400, y: 220 });
      expect(result).toMatchObject({ isError: false });
      expect(result.text).toBe(
        "Done: click left at (400, 220) on TextEdit\nInput was sent; the intended effect is not verified. Check the observed state below before continuing.\nNo change detected in TextEdit's controls. The action may have done nothing, or changed something the accessibility tree does not show; take a screenshot to check.",
      );
      expect(snapshotPids()).toEqual([42, 42]);
    });

    it("lists what changed, numbered so the next action can use the new numbers", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "screenshot");
      const click = mac.engine.click;
      mac.engine.click = async (...args) => {
        await click(...args);
        mac.screen.elements = [{ ...FIELD, value: "abc" }, DONE];
      };
      const result = await call(client, "click", { x: 400, y: 220 });
      expect(result.text).toContain('Changed in TextEdit (3 changes; 2 controls now):\n~ 1. AXTextField "Name" value "abc" (was "ab")\n+ 2. AXButton "Done"\n- AXButton "Save"');
      mac.engine.click = click;
      expect((await call(client, "click", { element: 2 })).text).toContain('Done: click left on element 2 (AXButton "Done") at (240, 215) on TextEdit');
    });

    it("names the new front app when the action brought one forward", async () => {
      const client = await agent("agent-x", "auto");
      mac.engine.openApp = async (app) => {
        mac.calls.push({ method: "openApp", args: [app.bundleId] });
        mac.screen.front = NOTES;
        mac.screen.elements = [SAVE];
      };
      expect((await call(client, "open_app", { name: "Notes" })).text).toBe(
        "Done: open Notes (com.apple.Notes)\nInput was sent; the intended effect is not verified. Check the observed state below before continuing.\nFront app is now Notes (1 controls); element numbers now refer to its front window.",
      );
    });

    it("never reads a front app blocked from view before acting", async () => {
      const client = await agent("agent-x", "auto");
      mac.screen.front = ONE_PASSWORD;
      mac.engine.openApp = async (app) => {
        mac.calls.push({ method: "openApp", args: [app.bundleId] });
        mac.screen.front = NOTES;
      };
      const result = await call(client, "open_app", { name: "Notes" });
      expect(result.text).toContain("Front app is now Notes");
      expect(snapshotPids()).toEqual([NOTES.pid]);
    });

    it("reports no state and forgets element numbers when a blocked app is in front after the action", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "ui_snapshot");
      const click = mac.engine.click;
      mac.engine.click = async (...args) => {
        await click(...args);
        mac.screen.front = ONE_PASSWORD;
      };
      const result = await call(client, "click", { x: 400, y: 220 });
      expect(result).toMatchObject({ isError: false, text: "Done: click left at (400, 220) on TextEdit\nInput was sent; the intended effect is not verified. Check the observed state below before continuing.\nNo state: 1Password (com.1password.1password) is blocked from view" });
      mac.engine.click = click;
      mac.screen.front = TEXTEDIT;
      expect((await call(client, "click", { element: 1 })).text).toBe("No element numbers yet: call ui_snapshot first");
    });

    it("keeps the app open_app opened as the working app while it is still launching", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "screenshot");
      mac.screen.activateBringsForward = false;
      expect((await call(client, "open_app", { name: "Notes" })).isError).toBe(false);
      expect(await call(client, "type", { text: "hi" })).toMatchObject({ isError: true, text: "Notes did not come to the front; take a new screenshot" });
      expect(mac.effects().filter((effect) => effect.method === "type")).toEqual([]);
    });

    it("reuses the element action's own fresh read as the before state", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "ui_snapshot");
      await call(client, "click", { element: 2 });
      expect(snapshotPids()).toEqual([42, 42, 42]);
    });

    it("never takes the screen back after an action when the agent let go of it during the action", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "screenshot");
      const click = mac.engine.click;
      mac.engine.click = async (...args) => {
        await click(...args);
        lease.release("agent-x");
      };
      const result = await call(client, "click", { x: 400, y: 220, screenshot: true });
      expect(result.text).toContain("No state: The screen was released after this action (for example, the agent's turn ended)");
      expect(result.text).toContain("No screenshot: The screen was released after this action (for example, the agent's turn ended)");
      expect(lease.holderId()).toBe(null);
      expect(mac.effects().map((effect) => effect.method)).toEqual(["screenshot", "uiSnapshot", "click"]);
    });

    it("audits the read after an action without charging it to the agent's call limit", async () => {
      const client = await agent("agent-x", "auto");
      await call(client, "screenshot");
      const take = vi.spyOn(calls, "take");
      await call(client, "click", { x: 400, y: 220 });
      expect(take).toHaveBeenCalledTimes(1);
      const audited = (await readFile(auditPath, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
      expect(audited.map((entry) => [entry.tool, entry.outcome])).toEqual([["screenshot", "ok"], ["click", "ok"], ["ui_snapshot", "ok"]]);
    });
  });

  it("refuses arguments outside their schema before reaching the Mac", async () => {
    const client = await agent("agent-x", "auto");
    await call(client, "screenshot");
    expect((await call(client, "type", { text: "x".repeat(2001) })).isError).toBe(true);
    expect((await call(client, "click", { x: 1, y: 1, count: 9 })).isError).toBe(true);
    expect((await call(client, "key", { keys: "cmd+s", repeat: 0 })).isError).toBe(true);
    expect(mac.effects().map((effect) => effect.method)).toEqual(["screenshot"]);
  });
});
