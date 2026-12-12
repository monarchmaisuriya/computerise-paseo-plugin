import { describe, expect, it } from "vitest";
import { fontSize } from "./font-size";

const paseoDefault = { sm: 12, base: 14, lg: 16, xl: 18, "2xl": 20, "3xl": 22, "4xl": 26, content: 15, code: 12 };

describe("client font sizes", () => {
  it("keeps today's size on hosts that send no font sizes", () => {
    expect(fontSize({}, "base", 13)).toBe(13);
    expect(fontSize({}, "2xl", 24)).toBe(24);
  });

  it("follows the user's font size, keeping each size's ratio to its Paseo default", () => {
    const larger = { fontSize: { ...paseoDefault, sm: 15, base: 17, "2xl": 25 } };
    expect(fontSize({ fontSize: paseoDefault }, "base", 13)).toBe(13);
    expect(fontSize(larger, "base", 14)).toBe(17);
    expect(fontSize(larger, "base", 20)).toBe(24);
    expect(fontSize(larger, "sm", 12)).toBe(15);
    expect(fontSize(larger, "2xl", 24)).toBe(30);
  });
});
