import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// The server notifies about each waiting approval (server/plugin.ts), so the client shows none of
// its own: two paths would notify twice for one request.
describe("approval notifications", () => {
  it("come from the server only, never from the client's browser Notification API", () => {
    const client = readdirSync(join(root, "client")).filter((name) => /\.tsx?$/.test(name) && !name.endsWith(".test.ts")).map((name) => join(root, "client", name));
    const sources = [join(root, "index.client.tsx"), ...client];
    expect(sources.filter((path) => readFileSync(path, "utf8").includes("Notification"))).toEqual([]);
  });
});
