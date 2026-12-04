import { describe, expect, it } from "vitest";
import { readiness } from "./panel-state";

describe("computer readiness", () => {
  it("does not claim readiness before permissions are checked", () => {
    expect(readiness(false, undefined)).toEqual({ title: "Checking permissions", detail: "Computer access is not verified yet.", tone: "muted" });
  });

  it("puts Stop before permission health", () => {
    expect(readiness(true, { accessibility: "granted", screenRecording: "granted", engineError: null }).title).toBe("Computer use stopped");
  });

  it("explains missing permissions and engine failures", () => {
    expect(readiness(false, { accessibility: "missing", screenRecording: "unknown", engineError: null }).title).toBe("Accessibility permission needed");
    expect(readiness(false, { accessibility: "granted", screenRecording: "unknown", engineError: null }).title).toBe("Screen Recording not checked");
    expect(readiness(false, { accessibility: "granted", screenRecording: "missing", engineError: null }).title).toBe("Screen Recording permission needed");
    expect(readiness(false, { accessibility: null, screenRecording: "unknown", engineError: "Engine offline" }).detail).toBe("Engine offline");
  });

  it("reports ready only after both permissions are granted", () => {
    expect(readiness(false, { accessibility: "granted", screenRecording: "granted", engineError: null }).title).toBe("Ready for computer use");
  });
});
