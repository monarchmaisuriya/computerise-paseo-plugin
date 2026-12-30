import { expect, it } from "vitest";
import type { LiveSession } from "../shared/live";
import { liveStateText } from "./live-state";

const session: LiveSession = { agentId: "a", window: { name: "Notes", title: "" }, state: "idle", reply: null, problem: null };

it("says what the live agent is doing and what the user can do next", () => {
  expect(liveStateText(session)).toBe("Ready for the next instruction.");
  expect(liveStateText({ ...session, reply: "Done." })).toBe("Ready. Last reply: Done.");
  expect(liveStateText({ ...session, state: "working", reply: null })).toContain("Send a correction");
  expect(liveStateText({ ...session, state: "held", problem: "Not delivered" })).toBe("Not delivered");
});
