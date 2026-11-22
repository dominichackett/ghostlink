import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { driverHeightBudget, DRIVER_VIEWPORTS } from "../../src/design/layout-budget";

describe("Driver layout budget properties", () => {
  // Feature: radio-kiro, Property 61: Driver layout budget fits the minimum viewport
  // **Validates: Requirements 45.1, 45.2, 45.8**
  it("Feature: radio-kiro, Property 61: Driver layout budget fits the minimum viewport", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 7 }),
        fc.constantFrom("portrait" as const, "landscape" as const),
        (count, viewport) => {
          const b = driverHeightBudget(count, viewport);
          expect(b.total).toBeLessThanOrEqual(DRIVER_VIEWPORTS[viewport].height);
          expect(b.fits).toBe(true);
          expect(b.minStatusButtonSize.width).toBeGreaterThanOrEqual(64);
          expect(b.minStatusButtonSize.height).toBeGreaterThanOrEqual(64);
          expect(b.minTargetSize).toBeGreaterThanOrEqual(48);
          expect(b.minGap).toBeGreaterThanOrEqual(12);
        },
      ),
      { numRuns: 100 },
    );
  });
});
