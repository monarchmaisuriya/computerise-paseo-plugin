import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { MacEngine, runFile } from "./engine";
import { SCRIPTS } from "./engine-scripts";
import { ScriptHost } from "./script-host";
import { tempDir } from "./test-temp-dir";

describe.runIf(process.env.COMPUTERISE_LIFECYCLE_LIVE === "1")("disposable native window lifecycle", () => {
  it("minimizes and restores one exact fixture window with verified state", async () => {
    const root = tempDir("computerise-lifecycle-");
    const app = join(root, "Lifecycle.app");
    await mkdir(join(app, "Contents", "MacOS"), { recursive: true });
    await writeFile(join(app, "Contents", "Info.plist"), '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>test.computerise.lifecycle</string><key>CFBundleExecutable</key><string>fixture</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>');
    const fixture = await readFile(new URL("./test-background-fixture.swift", import.meta.url), "utf8");
    const secondWindow = '\nlet other = NSWindow(contentRect: NSRect(x: 650, y: 100, width: 400, height: 300), styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)\nother.title = "Other lifecycle fixture"\nother.isReleasedWhenClosed = false\nother.orderBack(nil)\n';
    await writeFile(join(root, "fixture.swift"), fixture.replace("[.titled, .closable]", "[.titled, .closable, .miniaturizable]").replace("app.run()", `${secondWindow}\napp.run()`));
    await promisify(execFile)("xcrun", ["swiftc", join(root, "fixture.swift"), "-o", join(app, "Contents", "MacOS", "fixture")], { timeout: 30_000 });
    const host = new ScriptHost(SCRIPTS);
    const engine = new MacEngine({ run: runFile, scripts: host, scratchDir: root });
    let pid: number | undefined;
    try {
      await promisify(execFile)("open", ["-g", app]);
      let window;
      const deadline = Date.now() + 5000;
      do {
        window = (await engine.backgroundWindows()).find((candidate) => candidate.bundleId === "test.computerise.lifecycle" && candidate.width === 500);
        if (window) {
          try { await engine.backgroundRead(window); break; }
          catch (error) {
            if (!(error instanceof Error) || !error.message.includes("cannot be matched uniquely")) throw error;
            window = undefined;
          }
        }
        if (!window && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
      } while (!window && Date.now() < deadline);
      expect(window).toBeDefined();
      pid = window!.pid;
      const other = (await engine.backgroundWindows()).find((candidate) => candidate.pid === pid && candidate.id !== window!.id && candidate.width === 400);
      expect(other).toBeDefined();
      expect(await engine.manageWindow(window!, "minimize")).toEqual({ accepted: true, verified: true });
      let minimized = (await engine.backgroundWindows(true)).find((candidate) => candidate.id === window!.id && candidate.pid === pid);
      const settleDeadline = Date.now() + 3000;
      while (Date.now() < settleDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        const current = (await engine.backgroundWindows(true)).find((candidate) => candidate.id === window!.id && candidate.pid === pid);
        if (current?.onScreen === false && JSON.stringify(current) === JSON.stringify(minimized)) { minimized = current; break; }
        minimized = current;
      }
      expect(minimized).toBeDefined();
      expect(minimized!.onScreen).toBe(false);
      expect((await engine.backgroundWindows()).some((candidate) => candidate.id === other!.id && candidate.pid === pid)).toBe(true);
      expect(await engine.manageWindow(minimized!, "restore")).toEqual({ accepted: true, verified: true });
    } finally {
      host.close();
      if (pid) process.kill(pid, "SIGTERM");
    }
  }, 30_000);
});
