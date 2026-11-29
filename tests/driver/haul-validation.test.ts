import { describe, expect, it } from "vitest";
import {
  boundsFromTons, parseTonnageTenths, prefillTenths, validateEntry, validateHaulEntry, validateScaleTicket,
} from "../../src/driver/haul-validation";
const bounds = { minTenths: 100, maxTenths: 300 };
describe("validateEntry (Req 29.5, 29.10)", () => {
  it("accepts bounds inclusively", () => {
    expect(validateEntry(100, bounds).ok).toBe(true);
    expect(validateEntry(300, bounds).ok).toBe(true);
    expect(validateEntry(185, bounds).ok).toBe(true);
  });
  it("rejects zero, negative, fractional tenths and out-of-range values with a message naming value and range", () => {
    expect(validateEntry(0, bounds).error).toBe("NOT_POSITIVE");
    expect(validateEntry(-5, bounds).error).toBe("NOT_POSITIVE");
    expect(validateEntry(18.5, bounds).error).toBe("NOT_TENTHS");
    expect(validateEntry(Number.NaN, bounds).error).toBe("NOT_A_NUMBER");
    const low = validateEntry(99, bounds);
    expect(low.error).toBe("OUT_OF_RANGE");
    expect(low.message).toContain("9.9");
    expect(low.message).toContain("10.0");
    expect(validateEntry(301, bounds).ok).toBe(false);
  });
  describe("message names only the rule that failed (Req 29.10)", () => {
    const b = { minTenths: 50, maxTenths: 300 };
    const nb = "\u00A0";
    const msg = (t: number) => validateEntry(t, b).message;
    it("OUT_OF_RANGE above max", () => {
      expect(msg(999)).toBe(`Net tonnage 99.9${nb}yd³ is above the 30.0${nb}yd³ maximum. Enter 30.0${nb}yd³ or less.`);
    });
    it("OUT_OF_RANGE below min", () => {
      expect(msg(20)).toBe(`Net tonnage 2.0${nb}yd³ is below the 5.0${nb}yd³ minimum. Enter 5.0${nb}yd³ or more.`);
    });
    it("NOT_TENTHS", () => {
      expect(msg(18.5)).toBe(`Net tonnage 1.85${nb}yd³ has more than one decimal place. Enter it to 0.1${nb}t.`);
    });
    it("NOT_POSITIVE", () => {
      expect(msg(0)).toBe(`Net tonnage 0.0${nb}yd³ must be more than 0${nb}t. Enter a net tonnage above 0${nb}t.`);
    });
    it("NOT_A_NUMBER", () => {
      expect(msg(Number.NaN)).toBe("Net tonnage is not a number. Enter the net tonnage from the scale ticket.");
    });
    it("never mentions a rule that did not fail", () => {
      expect(msg(999)).not.toMatch(/decimal|not a number|more than 0|minimum/);
      expect(msg(20)).not.toMatch(/decimal|not a number|more than 0|maximum/);
      expect(msg(18.5)).not.toMatch(/minimum|maximum|not a number|more than 0/);
      expect(msg(0)).not.toMatch(/minimum|maximum|decimal|not a number/);
      expect(msg(Number.NaN)).not.toMatch(/minimum|maximum|decimal|more than 0/);
    });
  });
  it("without bounds still requires a positive uint16 value", () => {
    expect(validateEntry(1, {}).ok).toBe(true);
    expect(validateEntry(65535, {}).ok).toBe(true);
    expect(validateEntry(65536, {}).ok).toBe(false);
  });
  it("converts config tonnes to tenths and parses keypad text", () => {
    expect(boundsFromTons(10, 30.1)).toEqual({ minTenths: 100, maxTenths: 301 });
    expect(boundsFromTons(null, undefined)).toEqual({ minTenths: null, maxTenths: null });
    expect(parseTonnageTenths("18.5")).toBe(185);
    expect(parseTonnageTenths("18")).toBe(180);
    expect(parseTonnageTenths("18.")).toBe(180);
    expect(parseTonnageTenths("18.55")).toBeNaN();
    expect(parseTonnageTenths("abc")).toBeNaN();
  });
});
describe("validateScaleTicket (Req 29.11)", () => {
  it("accepts 0-16 letters, digits and hyphens", () => {
    for (const v of ["", "AB-12", "a".repeat(16)]) expect(validateScaleTicket(v).ok).toBe(true);
  });
  it("rejects 17 characters and other characters", () => {
    expect(validateScaleTicket("a".repeat(17)).error).toBe("TOO_LONG");
    expect(validateScaleTicket("AB 12").error).toBe("BAD_CHARACTER");
    expect(validateScaleTicket("AB_12").ok).toBe(false);
    expect(validateScaleTicket("AB12\n").ok).toBe(false);
    expect(validateScaleTicket("AB12").message).toBeUndefined();
  });
});
describe("validateHaulEntry and prefill", () => {
  it("fails when either field fails and collects messages", () => {
    const r = validateHaulEntry({ tenths: 0, scaleTicket: "!" }, bounds);
    expect(r.ok).toBe(false);
    expect(r.messages).toHaveLength(2);
    expect(validateHaulEntry({ tenths: 185, scaleTicket: "T-1" }, bounds).ok).toBe(true);
  });
  it("prefills last tonnage, else nominal (Req 29.3)", () => {
    expect(prefillTenths(185, 20)).toBe(185);
    expect(prefillTenths(null, 20)).toBe(200);
    expect(prefillTenths(null, null)).toBeNull();
  });
});
