import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { MacEngine, NoInputError, runFile } from "./engine";
import { SCRIPTS } from "./engine-scripts";
import { ScriptHost } from "./script-host";
import { tempDir } from "./test-temp-dir";

const run = promisify(execFile);
const live = process.env.COMPUTERISE_TYPE_WINDOW_LIVE === "1";

// Opens a scratch document in TextEdit without bringing it forward, types into it through its process,
// and checks the front app and the pointer did not change. Run with npm run test:type-window-live.
describe.skipIf(!live)("typing into a background window by process", () => {
  it("types into the focused text of a background TextEdit window without taking focus", async () => {
    const root = tempDir("computerise-type-window-");
    const host = new ScriptHost(SCRIPTS);
    const engine = new MacEngine({ run: runFile, scripts: host, scratchDir: root });
    const file = join(root, "scratch.txt");
    await writeFile(file, "abc");
    try {
      await run("open", ["-g", "-a", "TextEdit", file]);
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      const before = await engine.status();
      expect(before.front?.bundleId).not.toBe("com.apple.TextEdit");
      // A new window keeps settling for a moment; every step lists it again, as an agent would.
      const current = async () => (await engine.backgroundWindows()).find((candidate) => candidate.bundleId === "com.apple.TextEdit" && candidate.title.includes("scratch"))!;
      expect(await current()).toBeTruthy();
      let state = await engine.backgroundRead(await current(), { limit: 2000 });
      const area = state.elements.findIndex((element) => element.role === "AXTextArea") + 1;
      expect(area).toBeGreaterThan(0);
      if (state.elements[area - 1].focusable) await engine.backgroundAct(state, area, "focus");
      state = await engine.backgroundRead(await current(), { limit: 2000 });
      await engine.backgroundKeys(state, area, { text: "Hi" });
      const window = await current();
      const after = await engine.status();
      expect(after.front?.bundleId).toBe(before.front?.bundleId);
      expect(after.cursor).toEqual(before.cursor);
      const read = await engine.backgroundRead(window!, { limit: 2000 });
      expect(read.elements.find((element) => element.role === "AXTextArea")?.value).toContain("Hi");
      const other = read.elements.findIndex((element, index) => index !== area - 1 && element.role === "AXButton") + 1;
      if (other > 0) await expect(engine.backgroundKeys(read, other, { text: "x" })).rejects.toThrow(NoInputError);
    } finally {
      await run("osascript", ["-e", 'tell application "TextEdit" to close (every document whose name is "scratch.txt") saving no']).catch(() => undefined);
      host.close();
    }
  }, 60_000);
});
