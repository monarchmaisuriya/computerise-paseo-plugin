import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { EscapeTwice, EscapeWatcher } from "./escape-watch";

function watcher(options: { working?: () => boolean } = {}) {
  let now = 10_000;
  const stop = vi.fn();
  const escape = new EscapeTwice({ working: options.working ?? (() => true), stop, now: () => now });
  return { escape, stop, at: (ms: number) => { now = 10_000 + ms; } };
}

describe("pressing Escape twice", () => {
  it("stops once when the second press comes within a second", () => {
    const { escape, stop, at } = watcher();
    escape.pressed();
    expect(stop).not.toHaveBeenCalled();
    at(900);
    escape.pressed();
    at(1_000);
    escape.pressed();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("does nothing for slow presses", () => {
    const { escape, stop, at } = watcher();
    escape.pressed();
    at(1_001);
    escape.pressed();
    expect(stop).not.toHaveBeenCalled();
  });

  it("does nothing while no agent holds the screen", () => {
    let working = false;
    const { escape, stop, at } = watcher({ working: () => working });
    escape.pressed();
    working = true;
    at(500);
    escape.pressed();
    expect(stop).not.toHaveBeenCalled();
  });

  it("ignores Escapes the agent sends, until shortly after they end", async () => {
    const { escape, stop, at } = watcher();
    await escape.whileSending(async () => { escape.pressed(); at(50); escape.pressed(); });
    at(200);
    escape.pressed();
    at(400);
    escape.pressed();
    expect(stop).not.toHaveBeenCalled();
    at(600);
    escape.pressed();
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

describe("the Escape watcher process", () => {
  it("runs only while an agent holds the screen, and waits before restarting after a crash", () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const started: (EventEmitter & { stdout: PassThrough; kill: ReturnType<typeof vi.fn> })[] = [];
    const start = () => {
      const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), kill: vi.fn() });
      started.push(child);
      return child as unknown as ChildProcess;
    };
    let working = false;
    const watching = new EscapeWatcher(() => working, () => undefined, 250, start);
    try {
      vi.advanceTimersByTime(1_000);
      expect(started).toHaveLength(0);
      working = true;
      vi.advanceTimersByTime(1_000);
      expect(started).toHaveLength(1);
      started[0].emit("exit", 1, null);
      vi.advanceTimersByTime(4_000);
      expect(started).toHaveLength(1);
      vi.advanceTimersByTime(1_500);
      expect(started).toHaveLength(2);
      working = false;
      vi.advanceTimersByTime(250);
      expect(started[1].kill).toHaveBeenCalledOnce();
    } finally {
      watching.close();
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });
});
