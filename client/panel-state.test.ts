import { describe, expect, it } from "vitest";
import type { Activity } from "../shared/contracts";
import { activityRows, capabilityText, limitText, permissionFixes, readiness, windowLabels } from "./panel-state";

const granted = { accessibility: "granted", screenRecording: "granted", engineError: null } as const;

describe("computer readiness", () => {
  it("does not claim readiness before permissions are checked", () => {
    expect(readiness(false, undefined)).toEqual({ title: "Checking permissions", detail: null, tone: "muted" });
  });

  it("puts Stop before permission health", () => {
    expect(readiness(true, granted).title).toBe("Stopped");
  });

  it("explains missing permissions and engine failures", () => {
    expect(readiness(false, { ...granted, accessibility: "missing" }).title).toBe("Accessibility permission needed");
    expect(readiness(false, { ...granted, screenRecording: "missing" }).title).toBe("Screen Recording permission needed");
    expect(readiness(false, { accessibility: null, screenRecording: "unknown", engineError: "Engine offline" }).detail).toBe("Engine offline");
  });

  it("does not warn about a permission that only has not been checked, but says so", () => {
    expect(readiness(false, { ...granted, screenRecording: "unknown" })).toEqual({ title: "Ready", detail: "Screen Recording is checked at the first screenshot.", tone: "muted" });
    expect(readiness(false, granted)).toEqual({ title: "Ready", detail: null, tone: "muted" });
  });

  it("offers the fixes a missing permission needs, and a check when it is unknown", () => {
    expect(permissionFixes(undefined)).toEqual([]);
    expect(permissionFixes(granted)).toEqual([]);
    expect(permissionFixes({ ...granted, accessibility: "missing" })).toEqual(["ask-macos-for-accessibility", "open-accessibility-settings"]);
    expect(permissionFixes({ ...granted, screenRecording: "unknown" })).toEqual(["check-screen-recording", "open-screen-recording-settings"]);
  });
});

describe("window names", () => {
  const window = { pid: 1, id: 10, name: "Notes", title: "Plan" };
  it("adds the window number only when two windows would look the same", () => {
    expect(windowLabels([window, { ...window, id: 11, title: "" }])).toEqual(["Notes: Plan", "Notes: untitled window"]);
    expect(windowLabels([window, { ...window, id: 11 }])).toEqual(["Notes: Plan (window 10)", "Notes: Plan (window 11)"]);
  });
});

describe("an agent's limit in words", () => {
  const windows = [{ pid: 1, id: 10, name: "Notes", title: "Plan", bundleId: "com.apple.Notes", instance: "a" }];
  it.each([
    [undefined, null],
    [{ apps: [] }, "No windows allowed"],
    [{ apps: ["com.apple.Notes"] }, "Only Notes"],
    [{ apps: ["com.apple.Mail"] }, "Only com.apple.Mail"],
    [{ apps: ["com.apple.Notes"], windows: [{ pid: 1, id: 10, instance: "a" }] }, "Only Notes: Plan"],
    [{ apps: ["com.apple.Notes"], windows: [{ pid: 1, id: 10, instance: "old" }] }, "Only a window of Notes that is closed or not on screen"],
  ])("%j", (scope, text) => {
    expect(limitText(scope, windows)).toBe(text);
  });
});

describe("recent activity", () => {
  const entry = (change: Partial<Activity>): Activity => ({ time: "2026-12-30T10:00:00Z", agentId: "a", tool: "act_window", target: "com.apple.Notes", outcome: "ok", ...change });
  it("shows a window action once, by what it did", () => {
    const rows = activityRows([entry({ chars: 5 }), entry({ target: "com.apple.Notes:window:7", outcome: "press element 2 of Notes; accepted" }), entry({ tool: "read_window" })]);
    expect(rows.map(({ text, failed }) => [text, failed])).toEqual([["press element 2 of Notes; accepted", false], ["read window", false]]);
  });

  it("keeps separate actions, other agents' actions and failures apart", () => {
    const rows = activityRows([entry({}), entry({ agentId: "b", target: "com.apple.Notes:window:7", outcome: "press; accepted" }), entry({ outcome: "refused" }), entry({ tool: "type", chars: 4 }), entry({ tool: "click", outcome: "error: gone" })]);
    expect(rows.map(({ text, failed }) => [text, failed])).toEqual([["act window", false], ["press; accepted", false], ["act window: refused", true], ["type (4 characters)", false], ["click: error: gone", true]]);
  });
});

it("names macOS control actions in plain words, once each", () => {
  expect(capabilityText(["AXPress", "AXScrollLeftByPage", "AXShowMenu", "AXPress", "text editing"])).toBe("press, scroll left by page, show menu, text editing");
});

it("does not call a limited window closed before the window list is known", () => {
  expect(limitText({ apps: ["com.apple.Notes"], windows: [{ pid: 1, id: 2, instance: "a" }] }, undefined)).toBe("Only one window of com.apple.Notes");
});

it("shows one line for an action in an app without a bundle ID", () => {
  const base = { time: "2026-12-30T00:00:00.000Z", agentId: "a", tool: "act_window" };
  expect(activityRows([{ ...base, target: null, outcome: "ok" }, { ...base, target: "null:window:7", outcome: "press; accepted" }])).toHaveLength(1);
});
