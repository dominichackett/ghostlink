import { describe, expect, it } from "vitest";
import {
  boundsFromTons, parseHaulVolumeTenths, prefillTenths, validateEntry, validateHaulEntry, validateLoadTicket,
} from "../../src/driver/haul-validation";
const bounds = { minTenths: 100, maxTenths: 300 };
describe("validateEntry (Req 3.4, 3.5, 3.10)", () => {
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
      expect(msg(999)).toBe(`Haul volume 99.9${nb}yd³ is above the 30.0${nb}yd³ maximum. Enter 30.0${nb}yd³ or less.`);
    });
    it("OUT_OF_RANGE below min", () => {
      expect(msg(20)).toBe(`Haul volume 2.0${nb}yd³ is below the 5.0${nb}yd³ minimum. Enter 5.0${nb}yd³ or more.`);
    });
    it("NOT_TENTHS", () => {
      expect(msg(18.5)).toBe(`Haul volume 1.85${nb}yd³ has more than one decimal place. Enter it to 0.1${nb}yd³.`);
    });
    it("NOT_POSITIVE", () => {
      expect(msg(0)).toBe(`Haul volume 0.0${nb}yd³ must be more than 0${nb}yd³. Enter a haul volume above 0${nb}yd³.`);
    });
    it("NOT_A_NUMBER", () => {
      expect(msg(Number.NaN)).toBe("Haul volume is not a number. Enter the haul volume in yd³.");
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
  it("converts config yd³ values to tenths and parses keypad text", () => {
    expect(boundsFromTons(10, 30.1)).toEqual({ minTenths: 100, maxTenths: 301 });
    expect(boundsFromTons(null, undefined)).toEqual({ minTenths: null, maxTenths: null });
    expect(parseHaulVolumeTenths("18.5")).toBe(185);
    expect(parseHaulVolumeTenths("18")).toBe(180);
    expect(parseHaulVolumeTenths("18.")).toBe(180);
    expect(parseHaulVolumeTenths("18.55")).toBeNaN();
    expect(parseHaulVolumeTenths("abc")).toBeNaN();
  });
});
describe("validateLoadTicket (Req 3.6)", () => {
  it("accepts 0-16 letters, digits and hyphens", () => {
    for (const v of ["", "AB-12", "a".repeat(16)]) expect(validateLoadTicket(v).ok).toBe(true);
  });
  it("rejects 17 characters and other characters", () => {
    expect(validateLoadTicket("a".repeat(17)).error).toBe("TOO_LONG");
    expect(validateLoadTicket("AB 12").error).toBe("BAD_CHARACTER");
    expect(validateLoadTicket("AB_12").ok).toBe(false);
    expect(validateLoadTicket("AB12\n").ok).toBe(false);
    expect(validateLoadTicket("AB12").message).toBeUndefined();
  });
});
describe("validateHaulEntry and prefill", () => {
  it("fails when either field fails and collects messages", () => {
    const r = validateHaulEntry({ tenths: 0, loadTicket: "!" }, bounds);
    expect(r.ok).toBe(false);
    expect(r.messages).toHaveLength(2);
    expect(validateHaulEntry({ tenths: 185, loadTicket: "T-1" }, bounds).ok).toBe(true);
  });
  it("prefills the last haul volume, else the Nominal Load (Req 3.3)", () => {
    expect(prefillTenths(185, 20)).toBe(185);
    expect(prefillTenths(null, 20)).toBe(200);
    expect(prefillTenths(null, null)).toBeNull();
  });
});
