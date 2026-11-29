import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { formatQuantity, parseHaulVolume } from "../../src/copy/format";

// Feature: haul-cubic-yards, Property 1: Haul volume quantity round trip
// **Validates: Requirements 1.3, 14.1**
describe("Feature: haul-cubic-yards, Property 1: Haul volume quantity round trip", () => {
  it("parseHaulVolume(formatQuantity(t, unit)) returns t and unit for every tenths value 0..65535", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 65535 }),
        fc.constantFrom("yd³" as const, "m³" as const),
        (tenths, unit) => {
          const text = formatQuantity(tenths, unit);
          expect(text).toMatch(/^\d+\.\d\u00A0(yd³|m³)$/);
          expect(parseHaulVolume(text)).toEqual({ tenths, unit });
        },
      ),
      { numRuns: 500 },
    );
  });

  it("formats 185 as 18.5 yd³ and rejects text without a known unit", () => {
    expect(formatQuantity(185, "yd³")).toBe("18.5\u00A0yd³");
    expect(parseHaulVolume("18.5\u00A0t")).toBeNull();
  });
});
