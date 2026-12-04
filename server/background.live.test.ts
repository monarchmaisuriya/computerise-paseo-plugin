import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MacEngine, runFile } from "./engine";
import { SCRIPTS } from "./engine-scripts";
import { ScriptHost } from "./script-host";
import { tempDir } from "./test-temp-dir";

describe.runIf(process.env.COMPUTERISE_BACKGROUND_LIVE === "1")("background control on macOS", () => {
  it("reads, replaces, inserts, and presses a native control without taking foreground or pointer", async () => {
    const root = tempDir("computerise-background-live-");
    const app = join(root, "Fixture.app");
    await mkdir(join(app, "Contents", "MacOS"), { recursive: true });
    const source = await readFile(new URL("./test-background-fixture.swift", import.meta.url), "utf8");
    await writeFile(join(root, "fixture.swift"), source);
    await writeFile(join(app, "Contents", "Info.plist"), '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>test.computerise.background.live</string><key>CFBundleName</key><string>Computerise background test</string><key>CFBundleExecutable</key><string>fixture</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>');
    await promisify(execFile)("xcrun", ["swiftc", join(root, "fixture.swift"), "-o", join(app, "Contents", "MacOS", "fixture")]);
    const host = new ScriptHost(SCRIPTS);
    const engine = new MacEngine({ run: runFile, scripts: host, scratchDir: root });
    let pid: number | undefined;
    try {
      await promisify(execFile)("open", ["-g", app]);
      const deadline = Date.now() + 5_000;
      let window = (await engine.backgroundWindows()).find((window) => window.bundleId === "test.computerise.background.live");
      while (!window && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        window = (await engine.backgroundWindows()).find((window) => window.bundleId === "test.computerise.background.live");
      }
      if (!window) throw new Error("The disposable background fixture did not open");
      pid = window.pid;
      const before = await engine.status();
      expect(before.trusted).toBe(true);
      expect(before.front?.pid).not.toBe(pid);
      const idleBefore = await engine.humanActivity();
      const activityStart = Date.now();
      let state = await engine.backgroundRead(window);
      const field = state.elements.findIndex((element) => element.role === "AXTextField") + 1;
      expect(await engine.backgroundAct(state, field, "set_value", "background updated")).toEqual({ accepted: true, foregroundChanged: false, pointerChanged: false });
      state = await engine.backgroundRead(window);
      expect(state.elements[field - 1].value).toBe("background updated");
      const area = state.elements.findIndex((element) => element.role === "AXTextArea") + 1;
      expect(await engine.backgroundAct(state, area, "insert_text", "background")).toEqual({ accepted: true, foregroundChanged: false, pointerChanged: false });
      state = await engine.backgroundRead(window);
      expect(state.elements[area - 1].value).toBe("background insertion");
      const checkbox = state.elements.findIndex((element) => element.role === "AXCheckBox") + 1;
      expect(await engine.backgroundAct(state, checkbox, "press")).toEqual({ accepted: true, foregroundChanged: false, pointerChanged: false });
      state = await engine.backgroundRead(window);
      expect(state.elements[checkbox - 1].value).toBe("1");
      const longField = state.elements.findIndex((element) => element.label === "Long field") + 1;
      expect(state.elements[longField - 1].truncated).toBe(true);
      expect(state.elements[longField - 1].fingerprint).toBeTruthy();
      expect(await engine.backgroundAct(state, longField, "replace_range", "tail", [3000, 3])).toEqual({ accepted: true, foregroundChanged: false, pointerChanged: false });
      state = await engine.backgroundRead(window);
      expect(state.elements[longField - 1].fingerprint).toBe(createHash("sha256").update("x".repeat(3000) + "tail").digest("base64"));
      const stepper = state.elements.findIndex((element) => element.actions.includes("AXIncrement")) + 1;
      expect(stepper).toBeGreaterThan(0);
      expect(await engine.backgroundAct(state, stepper, "increment")).toEqual({ accepted: true, foregroundChanged: false, pointerChanged: false });
      state = await engine.backgroundRead(window);
      expect(state.elements[stepper - 1].value).toBe("1");
      const withMenus = await engine.backgroundRead(window, { includeMenus: true, limit: 2000 });
      expect(withMenus.elements.some((element) => element.role === "AXMenuBar")).toBe(true);
      const shot = await engine.backgroundCapture(window);
      expect(shot.jpeg.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
      expect(shot.width).toBe(window.width);
      const idleAfter = await engine.humanActivity();
      expect(idleAfter.idleSeconds).toBeGreaterThanOrEqual(idleBefore.idleSeconds + (Date.now() - activityStart) / 1000 - 0.5);
      expect(await engine.backgroundText(state, longField, [3000, 4])).toMatchObject({ text: "tail" });
      const after = await engine.status();
      expect(after.front?.pid).toBe(before.front?.pid);
      expect(after.cursor).toEqual(before.cursor);
    } finally {
      host.close();
      if (pid) process.kill(pid, "SIGTERM");
    }
  }, 30_000);
});
