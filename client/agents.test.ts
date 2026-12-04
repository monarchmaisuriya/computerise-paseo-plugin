import { describe, expect, it } from "vitest";
import { listComputerAgents } from "./agents";

describe("computer agent membership", () => {
  it("includes background agents and reads every page", async () => {
    const requests: unknown[] = [];
    const entries = await listComputerAgents(async (options) => {
      requests.push(options);
      return options.page.cursor ? { entries: ["background-agent"], pageInfo: { nextCursor: null } } : { entries: ["visible-agent"], pageInfo: { nextCursor: "second-page" } };
    });
    expect(entries).toEqual(["visible-agent", "background-agent"]);
    expect(requests).toEqual([{ includeBackground: true, page: { limit: 200 } }, { includeBackground: true, page: { limit: 200, cursor: "second-page" } }]);
  });

  it("refuses a repeated cursor rather than looping forever", async () => {
    await expect(listComputerAgents(async () => ({ entries: [], pageInfo: { nextCursor: "same-page" } }))).rejects.toThrow("repeated a page");
  });

  it("returns an empty list without inventing agents", async () => {
    expect(await listComputerAgents(async () => ({ entries: [], pageInfo: { nextCursor: null } }))).toEqual([]);
  });
});
