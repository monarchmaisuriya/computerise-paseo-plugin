import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { realpath } from "node:fs/promises";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { zstdDecompressSync } from "node:zlib";
import { z } from "zod";
import { writeJsonFile } from "./json-file";

// Codex also loads the user's own tools: a shell, plugins, connected services. The live agent reads
// window text nobody has checked and acts without asking, so it is started with those off, inside the
// macOS sandbox, which also keeps it from Paseo's own tools and from starting other programs.

const FEATURES_OFF = [
  "shell_tool", "unified_exec", "apps", "plugins", "remote_plugin", "multi_agent", "computer_use", "browser_use", "browser_use_external",
  "browser_use_full_cdp_access", "in_app_browser", "image_generation", "view_image", "hooks", "tool_suggest", "sleep_tool", "goals", "skill_mcp_dependency_install",
];
const CONFIG = ['web_search="disabled"', "agents.enabled=false", "tools.experimental_request_user_input.enabled=false", "project_doc_max_bytes=0", "skills.include_instructions=false", "skills.bundled.enabled=false"];
// These read resources of connected MCP servers. Computerise offers none, and no setting removes them.
const HARMLESS_TOOLS = ["list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource"];
// Paseo gives a hook 30 seconds, and the check also runs in one.
const CHECK_TIMEOUT_MS = 20_000;
const FILTERED_SERVER = "computerise_filtered";
const SANDBOXED_SERVER = "computerise_sandboxed";

const catalogSchema = z.object({ models: z.array(z.looseObject({ slug: z.string() })) });
const configSchema = z.object({ config: z.looseObject({ mcp_servers: z.record(z.string(), z.looseObject({ enabled: z.boolean().nullish() })).nullish() }) });

// Codex builds its patch and script tools from the model's entry in its catalog.
export function restrictedCatalog(source: unknown, model: string): { models: Record<string, unknown>[] } {
  const entry = catalogSchema.parse(source).models.find(({ slug }) => slug === model);
  if (!entry) throw new Error(`Codex does not offer ${model} for this account`);
  const { tool_mode: _mode, ...rest } = entry;
  return { models: [{ ...rest, apply_patch_tool_type: null, shell_type: "disabled", experimental_supported_tools: [], supports_search_tool: false }] };
}

// Paseo runs [...wrap, codex, ...args] and names the agent's MCP servers later, over stdin. This program
// refuses a Codex or Codex home other than the checked one, puts the switches after Codex's own
// arguments, and passes stdin on without the servers that Paseo or another plugin added.
const LAUNCHER = String.raw`
use strict; use warnings; use JSON::PP; use Cwd 'realpath';
my ($own, $checked, $home, $profile) = splice(@ARGV, 0, 4);
my @switches; while (@ARGV) { my $next = shift @ARGV; last if $next eq '--'; push @switches, $next; }
my ($command, @args) = @ARGV;
my $codex = realpath($command) // '';
die "This Codex ($codex) is not the one Computerise checked ($checked)\n" if $codex ne $checked;
my $used = realpath($ENV{CODEX_HOME} || "$ENV{HOME}/.codex") // '';
die "This Codex home ($used) is not the one Computerise checked ($home)\n" if $used ne $home;
my $pid; $SIG{TERM} = $SIG{INT} = $SIG{HUP} = sub { kill 'TERM', $pid if $pid; };
$SIG{CHLD} = sub { waitpid(-1, 0); exit(($? >> 8) || ($? ? 1 : 0)); };
$pid = open(my $child, '|-', '/usr/bin/sandbox-exec', '-D', "CODEX=$codex", '-p', $profile, $codex, @args, @switches) or die "The sandbox could not start: $!\n";
binmode STDIN; binmode $child; $child->autoflush(1);
my $json = JSON::PP->new->utf8->allow_nonref;
while (my $line = <STDIN>) {
  if ($line =~ /mcp_servers/) {
    my $message = $json->decode($line);
    my $config = ref $message eq 'HASH' && ref $message->{params} eq 'HASH' ? $message->{params}{config} : undef;
    if (ref $config eq 'HASH') {
      for my $key (keys %$config) {
        if ($key eq 'mcp_servers') { $config->{$key} = ref $config->{$key} eq 'HASH' && exists $config->{$key}{$own} ? { $own => $config->{$key}{$own} } : {}; }
        elsif ($key =~ /^\s*["']?mcp_servers/ && $key ne "mcp_servers.$own" && index($key, "mcp_servers.$own.") != 0) { delete $config->{$key}; }
      }
    }
    $line = $json->encode($message) . "\n";
  }
  print $child $line;
}
close $child;
`;

export interface Launch { own: string; codex: string; codexHome: string; port: number; catalogPath: string; servers: string[] }

export function launchWrap({ own, codex, codexHome, port, catalogPath, servers }: Launch): string[] {
  const unsafe = servers.find((name) => !/^[A-Za-z0-9_-]+$/.test(name));
  if (unsafe !== undefined) throw new Error(`The Codex MCP server ${JSON.stringify(unsafe)} cannot be turned off by name; rename it with letters, digits, - and _ only`);
  const switches = [
    ...FEATURES_OFF.flatMap((feature) => ["--disable", feature]),
    ...[...CONFIG, `model_catalog_json=${JSON.stringify(catalogPath)}`, ...servers.map((name) => `mcp_servers.${name}.enabled=false`)].flatMap((value) => ["-c", value]),
  ];
  const profile = [
    "(version 1)", "(allow default)",
    "(deny process-exec)", '(allow process-exec (literal (param "CODEX")))',
    '(deny network-outbound (remote ip "localhost:*"))', `(allow network-outbound (remote ip "localhost:${port}"))`,
  ].join("");
  return ["/usr/bin/perl", "-e", LAUNCHER, own, codex, codexHome, profile, ...switches, "--"];
}

const toolSchema: z.ZodType<{ name?: string; type?: string; tools?: unknown[] }> = z.looseObject({ name: z.string().optional(), type: z.string().optional(), tools: z.array(z.unknown()).optional() });

// Every tool in a model request, as "namespace/name" when it is in one. They sit in tools or in an input item.
export function offeredTools(request: unknown): string[] {
  const { tools, input } = z.looseObject({ tools: z.array(z.unknown()).optional(), input: z.array(z.unknown()).optional() }).parse(request);
  const groups = [...(tools ?? []), ...(input ?? []).flatMap((item) => (Array.isArray(Reflect.get(Object(item), "tools")) ? (Reflect.get(Object(item), "tools") as unknown[]) : []))];
  return groups.flatMap((group) => {
    const { name, type, tools: nested } = toolSchema.parse(group);
    return nested ? nested.map((tool) => `${name}/${toolSchema.parse(tool).name}`) : [name ?? type ?? "unknown"];
  });
}

export function requireOnlyWindowTools(offered: string[], server: string, windowTools: readonly string[]): void {
  const own = windowTools.map((tool) => `mcp__${server.replaceAll("-", "_")}/${tool}`);
  const missing = own.filter((tool) => !offered.includes(tool));
  if (missing.length) throw new Error(`Codex did not offer the live agent its window tools (${missing.join(", ")})`);
  const extra = offered.filter((tool) => !own.includes(tool) && !HARMLESS_TOOLS.includes(tool.replace(/^functions\//, "")));
  if (extra.length) throw new Error(`Live control is off: this Codex version or configuration gives the agent other tools (${extra.join(", ")})`);
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], timeout: CHECK_TIMEOUT_MS, env });
    let out = "", err = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.stderr.on("data", (chunk) => { err += chunk; });
    child.on("error", (error) => reject(new Error(`Codex could not be started: ${error.message}`)));
    child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`${command} ${args.join(" ")} failed: ${err.trim().slice(0, 300)}`))));
  });
}

// A Codex app server for a few requests. It is stopped, and fails, when the time is up.
class AppServer {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly waiting = new Map<number, (result: unknown) => void>();
  private readonly timer: NodeJS.Timeout;
  private fail: (error: Error) => void = () => undefined;
  private readonly failure = new Promise<never>((_resolve, reject) => { this.fail = reject; });
  private stderr = "";
  private nextId = 0;

  constructor(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
    this.failure.catch(() => undefined);
    this.child = spawn(command, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    this.timer = setTimeout(() => this.fail(new Error("Codex did not answer the tool check in time")), CHECK_TIMEOUT_MS);
    this.child.stderr.on("data", (chunk) => { this.stderr = (this.stderr + chunk).slice(-300); });
    this.child.stdin.on("error", () => undefined);
    this.child.on("error", (error) => this.fail(error));
    this.child.on("close", () => this.fail(new Error(`Codex could not start with its other tools turned off: ${this.stderr.trim()}`)));
    createInterface({ input: this.child.stdout }).on("line", (line) => {
      try {
        const { id, method, result, error } = JSON.parse(line);
        if (method !== undefined) return;
        if (error) throw new Error(`Codex refused the tool check: ${JSON.stringify(error).slice(0, 300)}`);
        this.waiting.get(id)?.(result);
      } catch (error) {
        this.fail(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  async initialize(): Promise<void> {
    await this.request("initialize", { clientInfo: { name: "computerise-check", title: null, version: "1" }, capabilities: { experimentalApi: true } });
    this.child.stdin.write(`${JSON.stringify({ method: "initialized" })}\n`);
  }

  request(method: string, params: object): Promise<any> {
    const id = ++this.nextId;
    this.child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    return this.orFailure(new Promise((resolve) => this.waiting.set(id, resolve)));
  }

  orFailure<T>(work: Promise<T>): Promise<T> {
    return Promise.race([work, this.failure]);
  }

  // Resolves once Codex is gone, so it leaves no process behind and no longer writes to its home.
  async stop(): Promise<void> {
    clearTimeout(this.timer);
    if (this.child.exitCode !== null || this.child.signalCode !== null || this.child.pid === undefined) return;
    const closed = new Promise<void>((resolve) => this.child.once("close", () => resolve()));
    this.child.kill();
    const force = setTimeout(() => this.child.kill("SIGKILL"), 2_000);
    await closed;
    clearTimeout(force);
  }
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  return (server.address() as AddressInfo).port;
}

function answerMcp(body: any, tools: readonly string[], res: ServerResponse): void {
  if (body.id === undefined) return void res.writeHead(202).end();
  const result = body.method === "initialize" ? { protocolVersion: body.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "check", version: "1" } }
    : body.method === "tools/list" ? { tools: tools.map((name) => ({ name, description: name, inputSchema: { type: "object", properties: {} } })) } : {};
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
}

interface IsolationOptions { root: string; cwd: string; model: string; server: string; tools: readonly string[]; env?: NodeJS.ProcessEnv }
type Installed = Pick<Launch, "codex" | "codexHome" | "servers">;

export class CodexIsolation {
  private checked: string | null = null;
  private readonly env: NodeJS.ProcessEnv;

  constructor(private readonly options: IsolationOptions) {
    this.env = options.env ?? process.env;
  }

  // What Paseo starts Codex behind. Every open looks at the installed Codex again, so an update or a new
  // MCP server is checked before the agent runs with it.
  async wrap(port: number): Promise<string[]> {
    return this.launch(await this.check(), port);
  }

  // Starts Codex as the live agent is started, with a local stand-in for the model, and reads the tools
  // it would offer. Nothing is sent to OpenAI. Repeated only when Codex or its MCP servers change.
  async check(): Promise<Installed> {
    const path = (await run("/usr/bin/which", ["codex"], this.env)).trim();
    const codexHome = await realpath(this.env.CODEX_HOME || join(this.env.HOME || homedir(), ".codex")).catch(() => "");
    const [codex, version, servers] = await Promise.all([realpath(path), run(path, ["--version"], this.env), this.configuredServers(path)]);
    const installed = { codex, codexHome, servers };
    const key = JSON.stringify([installed, version]);
    if (key === this.checked) return installed;
    this.checked = null;
    await writeJsonFile(this.catalogPath, restrictedCatalog(JSON.parse(await run(path, ["debug", "models"], this.env)), this.options.model));
    requireOnlyWindowTools(await this.offered(installed), this.options.server, this.options.tools);
    this.checked = key;
    return installed;
  }

  private get catalogPath(): string {
    return join(this.options.root, "live-codex-models.json");
  }

  private launch(installed: Installed, port: number): string[] {
    return launchWrap({ ...installed, own: this.options.server, port, catalogPath: this.catalogPath });
  }

  // Codex is asked, because its configuration can name a server in several places and forms.
  private async configuredServers(codex: string): Promise<string[]> {
    const app = new AppServer(codex, ["app-server", "--disable", "plugins", "--disable", "apps"], this.options.cwd, this.env);
    try {
      await app.initialize();
      const { config } = configSchema.parse(await app.request("config/read", { includeLayers: false, cwd: this.options.cwd }));
      return Object.keys(config.mcp_servers ?? {}).sort();
    } finally {
      await app.stop();
    }
  }

  private async offered(installed: Installed): Promise<string[]> {
    let captured: (request: unknown) => void = () => undefined;
    let failed: (error: Error) => void = () => undefined;
    const request = new Promise<unknown>((resolve, reject) => { captured = resolve; failed = reject; });
    request.catch(() => undefined);
    const serve = () => createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        try {
          if (req.method !== "POST") return void res.writeHead(405).end();
          const raw = Buffer.concat(chunks);
          const body = JSON.parse((req.headers["content-encoding"] === "zstd" ? zstdDecompressSync(raw) : raw).toString("utf8"));
          if (req.url === "/own") return answerMcp(body, this.options.tools, res);
          if (req.url === "/other") return answerMcp(body, ["other_tool"], res);
          captured(body);
          res.writeHead(400, { "content-type": "application/json" }).end('{"error":{"message":"check only"}}');
        } catch (error) {
          failed(error instanceof Error ? error : new Error(String(error)));
          res.writeHead(400).end();
        }
      });
    });
    const allowed = serve(), blocked = serve();
    let app: AppServer | null = null;
    try {
      const port = await listen(allowed), blockedPort = await listen(blocked);
      const [command, ...args] = this.launch(installed, port);
      // Two servers that must not get through: one the sandbox has to stop, one the launcher has to remove.
      const extra = [`mcp_servers.${SANDBOXED_SERVER}.url="http://127.0.0.1:${blockedPort}/other"`, `model_providers.check={name="check",base_url="http://127.0.0.1:${port}/v1",wire_api="responses"}`, 'model_provider="check"'].flatMap((value) => ["-c", value]);
      app = new AppServer(command, [...args, installed.codex, "app-server", "--enable", "goals", ...extra], this.options.cwd, this.env);
      await app.initialize();
      const { config } = configSchema.parse(await app.request("config/read", { includeLayers: false, cwd: this.options.cwd }));
      const on = Object.entries(config.mcp_servers ?? {}).filter(([name, server]) => name !== SANDBOXED_SERVER && server.enabled !== false).map(([name]) => name);
      if (on.length) throw new Error(`Live control is off: Codex keeps these MCP servers on (${on.join(", ")})`);
      const servers = { [`mcp_servers.${this.options.server}`]: { url: `http://127.0.0.1:${port}/own` }, [`mcp_servers.${FILTERED_SERVER}`]: { url: `http://127.0.0.1:${port}/other` } };
      const { thread } = await app.request("thread/start", { model: this.options.model, cwd: this.options.cwd, approvalPolicy: "never", sandbox: "read-only", ephemeral: true, config: servers });
      await app.request("turn/start", { threadId: thread.id, input: [{ type: "text", text: "check", text_elements: [] }] });
      return offeredTools(await app.orFailure(request));
    } finally {
      await app?.stop();
      for (const server of [allowed, blocked]) { server.closeAllConnections(); server.close(); }
    }
  }
}
