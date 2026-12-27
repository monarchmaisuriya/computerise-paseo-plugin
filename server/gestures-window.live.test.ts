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
const live = process.env.COMPUTERISE_GESTURES_WINDOW_LIVE === "1";

// Opens a long scratch document in TextEdit without bringing it forward, scrolls it and drags across its
// text through its process, and checks the scroll bar and selection moved while the front app and the
// pointer did not. Run with npm run test:gestures-window-live.
describe.skipIf(!live)("scrolling and dragging in a background window by process", () => {
  it("scrolls and selects text in a background TextEdit window without taking focus", async () => {
    const root = tempDir("computerise-gestures-window-");
    const host = new ScriptHost(SCRIPTS);
    const engine = new MacEngine({ run: runFile, scripts: host, scratchDir: root });
    const file = join(root, "gestures.txt");
    await writeFile(file, "alpha beta gamma delta\n".repeat(400));
    try {
      await run("open", ["-g", "-a", "TextEdit", file]);
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      const before = await engine.status();
      expect(before.front?.bundleId).not.toBe("com.apple.TextEdit");
      const current = async () => (await engine.backgroundWindows()).find((candidate) => candidate.bundleId === "com.apple.TextEdit" && candidate.title.includes("gestures"))!;
      expect(await current()).toBeTruthy();
      const read = async () => {
        const state = await engine.backgroundRead(await current(), { limit: 2000 });
        const area = state.elements.find((element) => element.role === "AXTextArea")!;
        const scroller = state.elements.find((element) => element.role === "AXScrollArea")!;
        const bar = state.elements.find((element) => element.role === "AXScrollBar" && element.orientation === "AXVerticalOrientation")!;
        expect(area && scroller && bar).toBeTruthy();
        return { state, area, scroller, bar };
      };
      let { state, scroller, bar } = await read();
      const middle = { x: scroller.frame![0] - state.window.x + scroller.frame![2] / 2, y: scroller.frame![1] - state.window.y + scroller.frame![3] / 2 };
      const top = Number(bar.value);
      const started = Date.now();
      await engine.backgroundGesture(state, { type: "scroll", point: middle, direction: "down", amount: 20 });
      const scrollMs = Date.now() - started;
      ({ state, scroller, bar } = await read());
      expect(Number(bar.value)).toBeGreaterThan(top);
      expect(scrollMs).toBeLessThan(10_000);
      let area;
      ({ state, scroller, area } = await read());
      const start = { x: scroller.frame![0] - state.window.x + 10, y: scroller.frame![1] - state.window.y + 20 };
      await engine.backgroundGesture(state, { type: "drag", from: start, to: { x: start.x + 80, y: start.y + 64 } });
      ({ area } = await read());
      expect(Number(area.selection!.split(":")[1])).toBeGreaterThan(0);
      // Stop arriving during a drag: the drag releases the button before its script ends, so a click
      // afterwards (without a button-up of our own) only places the cursor and selects nothing.
      ({ state, scroller } = await read());
      const pending = engine.backgroundGesture(state, { type: "drag", from: start, to: { x: start.x + 200, y: start.y + 160 } });
      setTimeout(() => engine.interrupt(), 60);
      await expect(pending).rejects.toThrow(/stopped; Computer use was stopped; dragging stopped after \d+ of 10 steps and the button was released/);
      ({ state } = await read());
      await engine.backgroundClick(state, { x: start.x + 40, y: start.y + 40 }, "left", 1);
      ({ area } = await read());
      expect(Number(area.selection!.split(":")[1])).toBe(0);
      const after = await engine.status();
      expect(after.front?.bundleId).toBe(before.front?.bundleId);
      expect(after.cursor).toEqual(before.cursor);
      console.log(`20-step background scroll took ${scrollMs} ms`);
    } finally {
      await run("osascript", ["-e", 'tell application "TextEdit" to close (every document whose name is "gestures.txt") saving no']).catch(() => undefined);
      host.close();
    }
  }, 90_000);
});
