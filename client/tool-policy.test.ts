import { describe, expect, it } from "vitest";
import { toolPolicyLines } from "./tool-policy";

describe("tool policy note", () => {
  it("names each provider's blocked computer tools, and shows nothing when none are blocked", () => {
    expect(toolPolicyLines([])).toEqual([]);
    expect(toolPolicyLines([{ provider: "claude", tools: [] }])).toEqual([]);
    expect(toolPolicyLines([{ provider: "claude", tools: ["key"] }, { provider: "codex", tools: ["click", "type"] }])).toEqual(["Blocked by tool policy for claude: key", "Blocked by tool policy for codex: click, type"]);
  });
});
