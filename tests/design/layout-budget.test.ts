import { describe, it, expect } from "vitest";
import { TICKET_FORM_VIEWPORTS, driverHeightBudget, ticketFormBudget } from "../../src/design/layout-budget";

describe("ticketFormBudget (ghostlink-admin-maps Req 22.2, 22.3)", () => {
  it("fits 1366x768 and 1920x1080 with the picker at or above its minimum size", () => {
    for (const vp of Object.values(TICKET_FORM_VIEWPORTS)) {
      const b = ticketFormBudget(vp);
      expect(b.fits, `${vp.width}x${vp.height}`).toBe(true);
      expect(b.dialogHeight).toBeLessThanOrEqual(vp.height - 48);
      expect(b.pickerFits).toBe(true);
      expect(b.pickerSize.width).toBeGreaterThanOrEqual(400);
      expect(b.pickerSize.height).toBeGreaterThanOrEqual(300);
    }
  });

  it("is the same dialog at both sizes, because the dialog width is capped by the token", () => {
    expect(ticketFormBudget(TICKET_FORM_VIEWPORTS.compact).dialogHeight).toBe(ticketFormBudget(TICKET_FORM_VIEWPORTS.wide).dialogHeight);
    expect(ticketFormBudget(TICKET_FORM_VIEWPORTS.wide).dialogWidth).toBe(1080);
  });

  it("still fits 1366x768 and 1920x1080 while one field shows a validation message", () => {
    for (const vp of Object.values(TICKET_FORM_VIEWPORTS)) {
      const b = ticketFormBudget(vp);
      expect(b.errorHeight).toBe(40);
      expect(b.dialogHeightWithError, `${vp.width}x${vp.height}`).toBeLessThanOrEqual(vp.height - 48);
      expect(b.fitsWithError).toBe(true);
      expect(b.dialogHeightWithError).toBeGreaterThan(b.dialogHeight);
    }
  });

  it("does not fit a viewport that is too short", () => {
    expect(ticketFormBudget({ width: 1366, height: 520 }).fits).toBe(false);
  });
});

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
