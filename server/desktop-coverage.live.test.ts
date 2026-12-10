import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MacEngine, runFile } from "./engine";
import { SCRIPTS } from "./engine-scripts";
import { ScriptHost } from "./script-host";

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
  const host = new ScriptHost(SCRIPTS);
  let engine: MacEngine;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "computerise-desktop-trial-"));
    image = join(root, "synthetic-text.png");
    engine = new MacEngine({ run: runFile, scripts: host, scratchDir: root });
    await promisify(execFile)("xcrun", ["swift", new URL("./test-desktop-image.swift", import.meta.url).pathname, image], { timeout: 30_000 });
  }, 30_000);

  afterAll(async () => {
    host.close();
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

  it.each([1, 2, 3, 4, 5])("recognizes the capture through the product long-lived engine, run %i", async () => {
    const result = await engine.recognizeCapture({ jpeg: await readFile(image), width: 600, height: 160 });
    expect(result.cut).toBe(false);
    expect(result.observations).toHaveLength(1);
    expect(result.observations[0].text).toBe("Computerise trial 2468");
    expect(result.observations[0].confidence).toBeGreaterThanOrEqual(0.9);
    expect(result.observations[0].frame[0]).toBeGreaterThan(0);
    expect(result.observations[0].frame[1]).toBeGreaterThan(0);
    expect(result.observations[0].frame[0] + result.observations[0].frame[2]).toBeLessThanOrEqual(600);
    expect(result.observations[0].frame[1] + result.observations[0].frame[3]).toBeLessThanOrEqual(160);
  }, 30_000);

  it("returns an empty observation for a blank synthetic image", async () => {
    const blank = join(root, "blank.png");
    await promisify(execFile)("xcrun", ["swift", new URL("./test-desktop-image.swift", import.meta.url).pathname, blank, "blank"], { timeout: 30_000 });
    expect(await engine.recognizeCapture({ jpeg: await readFile(blank), width: 600, height: 160 })).toEqual({ cut: false, observations: [] });
  }, 30_000);

  it("preserves duplicate text lines as separate observations", async () => {
    const duplicate = join(root, "duplicate.png");
    await promisify(execFile)("xcrun", ["swift", new URL("./test-desktop-image.swift", import.meta.url).pathname, duplicate, "duplicate"], { timeout: 30_000 });
    const result = await engine.recognizeCapture({ jpeg: await readFile(duplicate), width: 600, height: 160 });
    expect(result.observations.map((line) => line.text)).toEqual(["Computerise trial 2468", "Computerise trial 2468"]);
    expect(result.observations[0].frame).not.toEqual(result.observations[1].frame);
  }, 30_000);

  it("recognizes a JPEG image using the production capture encoding", async () => {
    const jpeg = join(root, "text.jpg");
    await promisify(execFile)("xcrun", ["swift", new URL("./test-desktop-image.swift", import.meta.url).pathname, jpeg, "jpeg"], { timeout: 30_000 });
    const bytes = await readFile(jpeg);
    expect(bytes.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    const result = await engine.recognizeCapture({ jpeg: bytes, width: 600, height: 160 });
    expect(result.observations.map((line) => line.text)).toEqual(["Computerise trial 2468"]);
  }, 30_000);
});
