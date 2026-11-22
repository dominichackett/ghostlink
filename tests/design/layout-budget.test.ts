import { describe, it, expect } from "vitest";
import { driverHeightBudget } from "../../src/design/layout-budget";

describe("driverHeightBudget (Req 45.8)", () => {
  it("portrait ready-mix with 7 buttons totals 588 px, 52 px spare", () => {
    const b = driverHeightBudget(7, "portrait");
    expect(b.total).toBe(588);
    expect(b.remaining).toBe(52);
    expect(b.fits).toBe(true);
  });

  it("landscape grid for 7 buttons needs 292 px and the summary column 304 px", () => {
    const b = driverHeightBudget(7, "landscape");
    expect(b.gridHeight).toBe(292);
    expect(b.contentHeight).toBe(304);
    expect(b.total).toBe(328);
    expect(b.fits).toBe(true);
  });

  it("fits for 1 to 7 buttons in both orientations and keeps minimum sizes", () => {
    for (let n = 1; n <= 7; n++) {
      for (const v of ["portrait", "landscape"] as const) {
        const b = driverHeightBudget(n, v);
        expect(b.fits).toBe(true);
        expect(b.minStatusButtonSize).toEqual({ width: 64, height: 64 });
        expect(b.minTargetSize).toBe(48);
        expect(b.minGap).toBe(12);
      }
    }
  });

  it("rejects counts outside 1 to 7", () => {
    expect(() => driverHeightBudget(0, "portrait")).toThrow(RangeError);
    expect(() => driverHeightBudget(8, "landscape")).toThrow(RangeError);
  });
});
