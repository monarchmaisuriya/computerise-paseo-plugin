import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Feasibility only: reads a generated image, never the user's desktop or arbitrary files.
const recognize = String.raw`
ObjC.import('Foundation');
ObjC.import('Vision');
function run(argv) {
  var request = $.VNRecognizeTextRequest.alloc.init;
  var handler = $.VNImageRequestHandler.alloc.initWithURLOptions($.NSURL.fileURLWithPath(argv[0]), $.NSDictionary.dictionary);
  var requests = $.NSMutableArray.array;
  requests.addObject(request);
  var error = Ref();
  if (!handler.performRequestsError(requests, error)) throw new Error('Synthetic text recognition failed');
  var output = [];
  for (var i = 0; i < request.results.count; i++) {
    var observation = request.results.objectAtIndex(i), candidate = observation.topCandidates(1).firstObject;
    output.push({ text: ObjC.unwrap(candidate.string), confidence: Number(candidate.confidence),
      x: observation.boundingBox.origin.x, y: observation.boundingBox.origin.y,
      width: observation.boundingBox.size.width, height: observation.boundingBox.size.height });
  }
  return JSON.stringify(output);
}`;

describe.runIf(process.env.COMPUTERISE_DESKTOP_LIVE === "1")("synthetic desktop observation feasibility", () => {
  let root: string;
  let image: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "computerise-desktop-trial-"));
    image = join(root, "synthetic-text.png");
    await promisify(execFile)("xcrun", ["swift", new URL("./test-desktop-image.swift", import.meta.url).pathname, image], { timeout: 30_000 });
  }, 30_000);

  afterAll(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });

  it.each([1, 2, 3, 4, 5])("recognizes the synthetic fixture through a fresh native bridge, run %i", async () => {
    const { stdout } = await promisify(execFile)("osascript", ["-l", "JavaScript", "-e", recognize, image], { timeout: 30_000 });
    const observations = JSON.parse(stdout);
    expect(observations).toHaveLength(1);
    expect(observations[0].text).toBe("Computerise trial 2468");
    expect(observations[0].confidence).toBeGreaterThanOrEqual(0.9);
    expect(observations[0].x).toBeGreaterThanOrEqual(0);
    expect(observations[0].y).toBeGreaterThanOrEqual(0);
    expect(observations[0].width).toBeGreaterThan(0);
    expect(observations[0].height).toBeGreaterThan(0);
    expect(observations[0].x + observations[0].width).toBeLessThanOrEqual(1);
    expect(observations[0].y + observations[0].height).toBeLessThanOrEqual(1);
  }, 30_000);
});
