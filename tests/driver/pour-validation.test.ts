import { describe, it, expect } from "vitest";
import {
  defaultReturned,
  effectiveReasonCode,
  pourConfigFrom,
  validatePourEntry,
  type PourEntryInput,
} from "../../src/driver/pour-validation";

const base: PourEntryInput = {
  ticketTenths: 60,
  pouredTenths: 60,
  returnedTenths: 0,
  reasonCode: 0,
  signee: "",
  toleranceTenths: 2,
  reasonCodes: new Set([1, 2, 3, 4, 5, 6]),
};
const v = (o: Partial<PourEntryInput>) => validatePourEntry({ ...base, ...o });

describe("defaultReturned (Req 35.3, 35.5, 12.29)", () => {
  it("is ticket minus poured in tenths, floored at zero", () => {
    expect(defaultReturned(60, 60)).toBe(0);
    expect(defaultReturned(60, 45)).toBe(15);
    expect(defaultReturned(60, 65)).toBe(0);
  });
});

describe("validatePourEntry (Req 35.10)", () => {
  it("accepts the prefilled entry", () => {
    expect(v({})).toEqual({ ok: true });
  });

  it("accepts a total equal to ticket plus tolerance and blocks one tenth more", () => {
    expect(v({ pouredTenths: 62 })).toEqual({ ok: true });
    const r = v({ pouredTenths: 63 });
    expect(r).toMatchObject({ ok: false, error: "TOTAL", maxTotalTenths: 62 });
    if (!r.ok) {
      // The values (Req 35.10) are in the values line, not the message line.
      const m = r.valuesLine.replace(/\u00A0/g, " ");
      expect(m).toContain("Poured 6.3 m³");
      expect(m).toContain("Ticket 6.0 m³");
      expect(m).toContain("Max total 6.2 m³");
    }
  });

  it("blocks negative and fractional-tenth volumes", () => {
    expect(v({ pouredTenths: -1 })).toMatchObject({ ok: false, error: "VOLUME" });
    expect(v({ returnedTenths: 0.5 })).toMatchObject({ ok: false, error: "VOLUME" });
    expect(v({ pouredTenths: Number.NaN })).toMatchObject({ ok: false, error: "VOLUME" });
  });

  it("requires a configured reason when returned is above zero", () => {
    expect(v({ pouredTenths: 40, returnedTenths: 20, reasonCode: 0 })).toMatchObject({ ok: false, error: "REASON" });
    expect(v({ pouredTenths: 40, returnedTenths: 20, reasonCode: 99 })).toMatchObject({ ok: false, error: "REASON" });
    expect(v({ pouredTenths: 40, returnedTenths: 20, reasonCode: 3 })).toEqual({ ok: true });
  });

  it("limits the signee to 32 UTF-8 bytes", () => {
    expect(v({ signee: "a".repeat(32) })).toEqual({ ok: true });
    expect(v({ signee: "a".repeat(33) })).toMatchObject({ ok: false, error: "SIGNEE" });
    expect(v({ signee: "é".repeat(17) })).toMatchObject({ ok: false, error: "SIGNEE" });
  });

  it("skips validation when no ticket exists (Req 35.15)", () => {
    expect(v({ ticketTenths: null, pouredTenths: 0, returnedTenths: 0 })).toEqual({ ok: true });
  });
});

describe("reason and config helpers (Req 35.7, 35.8, 35.18)", () => {
  it("sends NONE when nothing is returned", () => {
    expect(effectiveReasonCode(0, 3)).toBe(0);
    expect(effectiveReasonCode(10, 3)).toBe(3);
    expect(effectiveReasonCode(10, null)).toBe(0);
  });

  it("derives tolerance tenths and reason codes from the public config", () => {
    const c = pourConfigFrom({ volumeToleranceM3: 0.3, returnReasons: [{ code: 1 }, { code: 6 }] });
    expect(c.toleranceTenths).toBe(3);
    expect([...c.reasonCodes]).toEqual([1, 6]);
  });
});
