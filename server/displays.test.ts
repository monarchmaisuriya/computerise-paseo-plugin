import { describe, expect, it } from "vitest";
import { displayAt, layoutKey, requireCoveredSegment, selectDisplay } from "./displays";

const primary = { id: 1, x: 0, y: 0, width: 1512, height: 982, scale: 2 };
const left = { id: 2, x: -1920, y: -200, width: 1920, height: 1080, scale: 1 };

describe("global display geometry", () => {
  it("selects an explicit negative-origin display without translating its points", () => {
    expect(selectDisplay([primary, left], 2)).toEqual(left);
    expect(displayAt([primary, left], { x: -100, y: -100 })).toEqual(left);
    expect(selectDisplay([primary, left])).toEqual(primary);
  });

  it("rejects gaps and exclusive right/bottom edges", () => {
    expect(() => displayAt([primary, { ...left, x: -2000 }], { x: -50, y: 0 })).toThrow("outside the active displays");
    expect(() => displayAt([primary], { x: 1512, y: 0 })).toThrow();
    expect(() => displayAt([primary], { x: 0, y: 982 })).toThrow();
    expect(() => displayAt([primary], { x: Number.NaN, y: 10 })).toThrow();
  });

  it("identifies reordered layouts consistently but detects geometry, scale and identity changes", () => {
    const above = { ...left, id: 3, x: 0, y: -1080 };
    expect(layoutKey([primary, left, above])).toBe(layoutKey([primary, above, left]));
    expect(layoutKey([primary, left])).not.toBe(layoutKey([left, primary]));
    expect(layoutKey([primary, left])).not.toBe(layoutKey([primary, { ...left, scale: 2 }]));
    expect(layoutKey([primary, left])).not.toBe(layoutKey([primary, { ...left, x: -1900 }]));
    expect(layoutKey([primary, left])).not.toBe(layoutKey([primary]));
  });

  it("rejects absent, duplicate and malformed display identities", () => {
    expect(() => selectDisplay([], 1)).toThrow();
    expect(() => selectDisplay([primary], 99)).toThrow("not active");
    expect(() => layoutKey([primary, primary])).toThrow("Duplicate display");
    expect(() => layoutKey([{ ...primary, scale: 0 }])).toThrow();
    expect(() => layoutKey([{ ...primary, width: Number.POSITIVE_INFINITY }])).toThrow();
    expect(() => selectDisplay([primary, { ...primary, id: 2 }], 2)).toThrow("mirrored display capture");
  });

  it("rejects a one-point gap that fixed trajectory sampling would miss", () => {
    const screens = [{ id: 1, x: 0, y: 0, width: 496, height: 100, scale: 1 }, { id: 2, x: 497, y: 0, width: 503, height: 100, scale: 1 }];
    expect(() => requireCoveredSegment(screens, { x: 10, y: 10 }, { x: 990, y: 10 })).toThrow("gap");
    expect(() => requireCoveredSegment([{ ...screens[0], width: 497 }, screens[1]], { x: 10, y: 10 }, { x: 990, y: 10 })).not.toThrow();
  });
});
