// Benchmark accounting only. A test-suite pass is not an autonomous desktop scenario result.
export type CoverageRun = { scenario: string; configuration: string; run: number; outcome: "verified" | "failed" | "unsupported" | "blocked" | "human-assisted"; evidence: string };

export function summarizeCoverage(scenarios: readonly string[], configuration: string, runs: readonly CoverageRun[]) {
  if (scenarios.length !== 60 || new Set(scenarios).size !== 60) throw new Error("Expected exactly 60 distinct frozen scenarios");
  const expected = new Set(scenarios);
  const seen = new Set<string>();
  for (const result of runs) {
    if (!expected.has(result.scenario) || result.configuration !== configuration || !Number.isInteger(result.run) || result.run < 1 || result.run > 5 || result.evidence.trim() === "") throw new Error("Invalid benchmark result or missing evidence");
    const key = `${result.scenario}:${result.run}`;
    if (seen.has(key)) throw new Error("Duplicate benchmark run");
    seen.add(key);
  }
  const verified = runs.filter((run) => run.outcome === "verified").length;
  return { expected: 300, recorded: runs.length, missing: 300 - runs.length, verified, meetsTarget: runs.length === 300 && verified >= 285,
    consistentlyUnverified: scenarios.filter((scenario) => runs.filter((run) => run.scenario === scenario).length === 5 && !runs.some((run) => run.scenario === scenario && run.outcome === "verified")) };
}
