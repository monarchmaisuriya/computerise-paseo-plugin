import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CodexIsolation, launchWrap, offeredTools, requireOnlyWindowTools, restrictedCatalog } from "./codex-isolation";
import { tempDir } from "./test-temp-dir";

const SERVER = "paseo-computerise";
const TOOLS = ["act_window", "read_window"];
const OWN = ["mcp__paseo_computerise/act_window", "mcp__paseo_computerise/read_window"];

describe("starting Codex for the live agent", () => {
  it("refuses to start when a configured server cannot be turned off by name", () => {
    expect(() => launchWrap({ own: SERVER, codex: "/c", codexHome: "/h", port: 1, catalogPath: "/tmp/c.json", servers: ["my.server"] })).toThrow("my.server");
  });

  describe("the launcher", () => {
    // Stands in for the sandbox: it prints its arguments and then its input.
    function launch(input: string, change: { codex?: string; codexHome?: string } = {}) {
      const folder = realpathSync(tempDir("computerise launch's "));
      const codex = join(folder, "codex"), codexHome = join(folder, "home"), sandbox = join(folder, "sandbox");
      mkdirSync(codexHome);
      writeFileSync(codex, "");
      writeFileSync(sandbox, "#!/bin/sh\nprintf '%s\\n' \"$@\"\necho INPUT\ncat\nexit 7\n");
      chmodSync(sandbox, 0o755);
      const [perl, flag, program, ...rest] = launchWrap({ own: SERVER, codex: change.codex ?? codex, codexHome: change.codexHome ?? codexHome, port: 6797, catalogPath: join(folder, "models.json"), servers: ["one"] });
      const result = spawnSync(perl, [flag, program.replace("'/usr/bin/sandbox-exec'", "$ENV{TEST_SANDBOX}"), ...rest, codex, "app-server", "--enable", "goals"], { input, encoding: "utf8", env: { ...process.env, CODEX_HOME: codexHome, TEST_SANDBOX: sandbox } });
      const [args, passed] = result.stdout.split("INPUT\n");
      return { args: args.split("\n"), passed, folder, codex, status: result.status, stderr: result.stderr };
    }

    it("puts the switches after Codex's own arguments, keeps awkward paths intact, and passes Codex's exit code on", () => {
      const { args, folder, codex, status } = launch("");
      const from = args.lastIndexOf(codex);
      expect(args.slice(from + 1, from + 4)).toEqual(["app-server", "--enable", "goals"]);
      expect(args.lastIndexOf("goals")).toBeGreaterThan(from + 3);
      expect(args).toContain("mcp_servers.one.enabled=false");
      expect(args).toContain(`model_catalog_json=${JSON.stringify(join(folder, "models.json"))}`);
      expect(args.find((line) => line.startsWith("(version 1)"))).toContain('(allow network-outbound (remote ip "localhost:6797"))');
      expect(status).toBe(7);
    });

    it("removes every MCP server but its own from a thread's configuration, and nothing else", () => {
      const own = { url: "http://127.0.0.1:6797/mcp", http_headers: { Authorization: "x" } };
      const messages = [
        { id: 1, method: "thread/start", params: { cwd: "/tmp/é", ephemeral: false, n: 5, config: { [`mcp_servers.${SERVER}`]: own, "mcp_servers.paseo": { url: "a" }, "mcp_servers.other.url": "b", '"mcp_servers".x': {}, web_search: "disabled" } } },
        { id: 2, method: "thread/resume", params: { config: { mcp_servers: { [SERVER]: own, "with.dot": { url: "c" } } } } },
        { id: 3, method: "turn/start", params: { input: [{ type: "text", text: "what is mcp_servers.paseo?" }] } },
      ];
      const { passed } = launch(`${messages.map((message) => JSON.stringify(message)).join("\n")}\n`);
      expect(passed.trim().split("\n").map((line) => JSON.parse(line))).toEqual([
        { ...messages[0], params: { cwd: "/tmp/é", ephemeral: false, n: 5, config: { [`mcp_servers.${SERVER}`]: own, web_search: "disabled" } } },
        { ...messages[1], params: { config: { mcp_servers: { [SERVER]: own } } } },
        messages[2],
      ]);
    });

    it.each([["Codex", { codex: "/other/codex" }], ["Codex home", { codexHome: "/other/home" }]])("does not start a %s that was not checked", (_what, change) => {
      const { args, status, stderr } = launch("", change);
      expect(args).toEqual([""]);
      expect(status).not.toBe(0);
      expect(stderr).toContain("not the one Computerise checked");
    });
  });

  it("removes the patch, shell and script tools from the model's entry, and refuses a model Codex lacks", () => {
    const catalog = restrictedCatalog({ models: [{ slug: "a" }, { slug: "b", tool_mode: "code_mode_only", apply_patch_tool_type: "freeform", shell_type: "unified_exec", context_window: 5 }] }, "b");
    expect(catalog.models).toEqual([{ slug: "b", apply_patch_tool_type: null, shell_type: "disabled", experimental_supported_tools: [], supports_search_tool: false, context_window: 5 }]);
    expect(() => restrictedCatalog({ models: [] }, "b")).toThrow("does not offer b");
  });

  it("reads offered tools from both places Codex puts them", () => {
    expect(offeredTools({ tools: [{ type: "web_search" }, { type: "function", name: "exec" }], input: [{ role: "user" }, { tools: [{ type: "namespace", name: "mcp__x", tools: [{ name: "y" }] }] }] })).toEqual(["web_search", "exec", "mcp__x/y"]);
  });

  it("accepts the window tools and the harmless ones, and nothing else", () => {
    expect(() => requireOnlyWindowTools([...OWN, "functions/list_mcp_resources", "functions/read_mcp_resource"], SERVER, TOOLS)).not.toThrow();
    for (const extra of ["functions/exec", "apply_patch", "web_search", "mcp__other/other_tool", "mcp__other/list_mcp_resources"]) expect(() => requireOnlyWindowTools([...OWN, extra], SERVER, TOOLS), extra).toThrow(extra);
    expect(() => requireOnlyWindowTools(OWN.slice(1), SERVER, TOOLS)).toThrow("act_window");
  });

  // Uses the installed Codex. The model is a local stand-in, so nothing is sent.
  describe.runIf(process.env.COMPUTERISE_CODEX_LIVE === "1")("with the installed Codex", () => {
    const isolationIn = (home?: string) => {
      const root = realpathSync(tempDir("computerise-isolation-live-"));
      return new CodexIsolation({ root, cwd: root, model: "gpt-6.1-terra", server: SERVER, tools: ["act_window", "read_window", "type_window"], ...(home ? { env: { ...process.env, CODEX_HOME: home } } : {}) });
    };

    it("offers only the window tools under the user's own configuration, and checks again only after a change", async () => {
      const isolation = isolationIn();
      const began = Date.now();
      await isolation.check();
      const first = Date.now();
      await isolation.wrap(1);
      console.log(`tool check: ${first - began} ms; repeated: ${Date.now() - first} ms`);
    }, 40_000);

    it.each([
      ["an inline table", '[mcp_servers]\nzed = { url = "https://example.invalid/mcp" }'],
      ["dotted keys", 'mcp_servers.zed.url = "https://example.invalid/mcp"'],
      ["one table", 'mcp_servers = { zed = { url = "https://example.invalid/mcp" } }'],
      ["a quoted table", '["mcp_servers".zed]\nurl = "https://example.invalid/mcp"'],
    ])("turns off a server written as %s, also when it is added after the check", async (_form, config) => {
      const home = realpathSync(tempDir("computerise-codex-home-"));
      const isolation = isolationIn(home);
      expect((await isolation.wrap(1)).join(" ")).not.toContain("zed");
      writeFileSync(join(home, "config.toml"), config);
      expect(await isolation.wrap(1)).toContain("mcp_servers.zed.enabled=false");
    }, 60_000);
  });
});
