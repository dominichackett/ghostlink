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
    expect(low.message).toContain("30.0");
    expect(validateEntry(301, bounds).ok).toBe(false);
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
