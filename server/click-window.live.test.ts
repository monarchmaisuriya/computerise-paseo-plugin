import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { MacEngine, runFile } from "./engine";
import { SCRIPTS } from "./engine-scripts";
import { ScriptHost } from "./script-host";
import { tempDir } from "./test-temp-dir";

const run = promisify(execFile);
const live = process.env.COMPUTERISE_CLICK_WINDOW_LIVE === "1";

// Opens a scratch document in TextEdit without bringing it forward, clicks into its text through its
// process, and checks the text selection moved while the front app and the pointer did not. Run with
// npm run test:click-window-live.
describe.skipIf(!live)("clicking a background window by process", () => {
  it("moves the text selection of a background TextEdit window without taking focus", async () => {
    const root = tempDir("computerise-click-window-");
    const host = new ScriptHost(SCRIPTS);
    const engine = new MacEngine({ run: runFile, scripts: host, scratchDir: root });
    const file = join(root, "scratch.txt");
    await writeFile(file, "alpha beta gamma delta\n".repeat(20));
    try {
      await run("open", ["-g", "-a", "TextEdit", file]);
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      const before = await engine.status();
      expect(before.front?.bundleId).not.toBe("com.apple.TextEdit");
      const current = async () => (await engine.backgroundWindows()).find((candidate) => candidate.bundleId === "com.apple.TextEdit" && candidate.title.includes("scratch"))!;
      expect(await current()).toBeTruthy();
      const areaOf = async () => {
        const state = await engine.backgroundRead(await current(), { limit: 2000 });
        const index = state.elements.findIndex((element) => element.role === "AXTextArea");
        expect(index).toBeGreaterThanOrEqual(0);
        return { state, area: state.elements[index], element: index + 1 };
      };
      let { state, area } = await areaOf();
      // The start of the first line, in window-local points; the fifth line is four line heights lower.
      const point = { x: area.frame![0] - state.window.x + 3, y: area.frame![1] - state.window.y + 6 };
      await engine.backgroundClick(state, { x: point.x, y: point.y + 4 * 16 }, "left", 1);
      ({ state, area } = await areaOf());
      expect(Number(area.selection!.split(":")[0])).toBeGreaterThan(0);
      await engine.backgroundClick(state, point, "left", 1);
      ({ state, area } = await areaOf());
      expect(area.selection).toBe("0:0");
      await engine.backgroundClick(state, { x: point.x + 4, y: point.y }, "left", 2);
      ({ area } = await areaOf());
      expect(area.selection).toBe("0:5");
      const after = await engine.status();
      expect(after.front?.bundleId).toBe(before.front?.bundleId);
      expect(after.cursor).toEqual(before.cursor);
    } finally {
      await run("osascript", ["-e", 'tell application "TextEdit" to close (every document whose name is "scratch.txt") saving no']).catch(() => undefined);
      host.close();
    }
  }, 60_000);
});
