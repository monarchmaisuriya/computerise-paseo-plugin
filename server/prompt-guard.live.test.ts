import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { MacEngine, NoInputError, runFile } from "./engine";
import { tempDir } from "./test-temp-dir";

const run = promisify(execFile);
const live = process.env.COMPUTERISE_PROMPT_LIVE === "1";

// Needs a person: it opens a real macOS administrator prompt, which they cancel or grant (the command
// it authorizes is `true`, which does nothing). Run with npm run test:prompt-live.
describe.skipIf(!live)("the system prompt guard on a real macOS prompt", () => {
  it("posts no keys or clicks while a SecurityAgent prompt is on screen", async () => {
    const engine = new MacEngine({ run: runFile, scratchDir: tempDir("computerise-prompt-live-") });
    const before = await engine.status();
    const prompt = run("osascript", ["-e", 'do shell script "true" with administrator privileges'], { timeout: 120_000 }).catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    const front = (await engine.status()).front;
    expect(front?.bundleId).toBe("com.apple.SecurityAgent");
    await expect(engine.type("x", "com.apple.SecurityAgent", front!.pid)).rejects.toThrow(NoInputError);
    await expect(engine.type("x", "com.apple.SecurityAgent", front!.pid)).rejects.toThrow("A macOS system prompt (com.apple.SecurityAgent) is on screen; no input was sent");
    await expect(engine.key("Return", 1, "com.apple.SecurityAgent", front!.pid)).rejects.toThrow(NoInputError);
    await expect(engine.move(before.cursor, { bundleId: "com.apple.SecurityAgent", within: [], pid: front!.pid })).rejects.toThrow();
    expect((await engine.status()).cursor).toEqual(before.cursor);
    await prompt;
  }, 180_000);
});
