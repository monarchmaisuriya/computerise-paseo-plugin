import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { WorkflowStore } from "./access";
import { tempDir } from "./test-temp-dir";

describe("workflow access storage", () => {
  it("starts unrestricted only for an absent file and denies malformed restrictions", async () => {
    const path = join(tempDir("computerise-access-"), "workflows.json");
    expect((await WorkflowStore.open(path)).scope("agent-x")).toBeUndefined();
    await writeFile(path, "not-json");
    expect((await WorkflowStore.open(path)).scope("agent-x")).toEqual({ apps: [] });
  });
  it("persists scopes and manual pause across restart", async () => {
    const path = join(tempDir("computerise-access-"), "workflows.json");
    const store = await WorkflowStore.open(path);
    await store.setScope("agent-x", { apps: ["com.apple.TextEdit"] });
    await store.setPaused("agent-x", true);
    const reopened = await WorkflowStore.open(path);
    expect(reopened.scope("agent-x")).toEqual({ apps: ["com.apple.TextEdit"] });
    expect(reopened.paused("agent-x")).toBe(true);
    expect(reopened.scope("agent-y")).toBeUndefined();
  });
  it("manual pause takes effect while its write is pending and remains after write failure", async () => {
    const path = join(tempDir("computerise-pause-failure-"), "workflows.json");
    let rejectWrite!: (error: Error) => void;
    const store = await WorkflowStore.open(path, () => new Promise<void>((_resolve, reject) => { rejectWrite = reject; }));
    const saving = store.setPaused("agent-x", true);
    const rejected = expect(saving).rejects.toThrow("Disk unavailable");
    expect(store.paused("agent-x")).toBe(true);
    await Promise.resolve();
    rejectWrite(new Error("Disk unavailable"));
    await rejected;
    expect(store.paused("agent-x")).toBe(true);
  });
  it("an earlier successful save cannot clear a later pending restriction", async () => {
    const root = tempDir("computerise-access-race-");
    const path = join(root, "workflows.json");
    const store = await WorkflowStore.open(path);
    const first = store.setScope("agent-x", null);
    const second = store.setScope("agent-x", { apps: [] });
    expect(store.scope("agent-x")).toEqual({ apps: [] });
    await first;
    expect(store.scope("agent-x")).toEqual({ apps: [] });
    await second;
    expect(store.scope("agent-x")).toEqual({ apps: [] });
  });
  it("keeps access denied after the latest concurrent restriction fails to persist", async () => {
    const path = join(tempDir("computerise-access-failure-"), "workflows.json");
    let count = 0;
    const store = await WorkflowStore.open(path, async () => { count++; if (count === 2) throw new Error("Disk unavailable"); });
    const first = store.setScope("agent-x", null);
    const second = store.setScope("agent-x", { apps: [] });
    const rejected = expect(second).rejects.toThrow("Disk unavailable");
    await first;
    expect(store.scope("agent-x")).toEqual({ apps: [] });
    await rejected;
    expect(store.scope("agent-x")).toEqual({ apps: [] });
  });
});
