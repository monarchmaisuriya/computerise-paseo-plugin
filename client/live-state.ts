import type { LiveSession } from "../shared/live";

export function liveStateText({ state, reply, problem }: LiveSession): string {
  if (problem) return problem;
  if (state === "working") return "Working. Send a correction to cancel actions that have not run yet.";
  return reply ? `Ready. Last reply: ${reply}` : "Ready for the next instruction.";
}
