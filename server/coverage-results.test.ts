import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { summarizeCoverage, type CoverageRun } from "./test-coverage-results";

const matrix = readFileSync(new URL("../docs/desktop-coverage-matrix.md", import.meta.url), "utf8");
const scenarios = matrix.split("## Additional safety checks")[0].split("\n").filter((line) => line.startsWith("| ") && !line.startsWith("| Scenario") && !line.startsWith("| ---")).map((line) => line.split("|")[1].trim());

describe("frozen desktop benchmark accounting", () => {
  it("never counts missing or blocked trials as verified completion", () => {
    expect(summarizeCoverage(scenarios, "test-config", [])).toEqual({ expected: 300, recorded: 0, missing: 300, verified: 0, meetsTarget: false, consistentlyUnverified: [] });
    expect(summarizeCoverage(scenarios, "test-config", [{ scenario: scenarios[0], configuration: "test-config", run: 1, outcome: "blocked", evidence: "second display unavailable" }])).toMatchObject({ recorded: 1, missing: 299, verified: 0, meetsTarget: false });
  });

  it("rejects duplicate runs and missing evidence rather than inflating coverage", () => {
    const run: CoverageRun = { scenario: scenarios[0], configuration: "test-config", run: 1, outcome: "verified", evidence: "fixture result" };
    expect(() => summarizeCoverage(scenarios, "test-config", [run, run])).toThrow("Duplicate");
    expect(() => summarizeCoverage(scenarios, "test-config", [{ ...run, evidence: "" }])).toThrow("missing evidence");
    expect(() => summarizeCoverage(scenarios.slice(1), "test-config", [])).toThrow("60 distinct");
  });
});
