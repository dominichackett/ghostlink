import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateConfig, type ReturnReason, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";

const clone = (): SystemConfig => structuredClone(systemConfig) as SystemConfig;
const RUNS = { numRuns: 200 };

const reason = (code: number): ReturnReason => ({ code, name: `R${code}`, label: `Reason ${code}` });

// Feature: radio-kiro, Property 40: Configuration validation
// **Validates: Requirements 13.9, 13.21, 13.22, 13.25, 13.26, 13.27**
describe("Feature: radio-kiro, Property 40: Configuration validation", () => {
  it("accepts any list of unique codes in 0x01-0xFF", () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.integer({ min: 1, max: 0xff }), { maxLength: 40 }), (codes) => {
        const c = clone();
        c.pour.returnReasons = codes.map(reason);
        expect(validateConfig(c).valid).toBe(true);
      }),
      RUNS,
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("rejects a return reason list containing 0x00", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 1, max: 0xff }), { maxLength: 20 }),
        fc.nat(20),
        (codes, at) => {
          const c = clone();
          const list = codes.map(reason);
          list.splice(Math.min(at, list.length), 0, reason(0));
          c.pour.returnReasons = list;
          expect(validateConfig(c).valid).toBe(false);
        },
      ),
      RUNS,
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("rejects a return reason list with duplicate codes", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 1, max: 0xff }), { minLength: 1, maxLength: 20 }),
        fc.nat(),
        (codes, pick) => {
          const c = clone();
          c.pour.returnReasons = [...codes, codes[pick % codes.length]].map(reason);
          expect(validateConfig(c).valid).toBe(false);
        },
      ),
      RUNS,
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("rejects a negative Volume Tolerance, Site Free Time or Site Demurrage rate", () => {
    const negative = fc.double({ min: -1e6, max: -1e-6, noNaN: true });
    fc.assert(
      fc.property(
        fc.constantFrom("volumeToleranceM3", "siteFreeMinutes", "siteRatePerMinuteTTD" as const),
        negative,
        (field, value) => {
          const c = clone();
          c.pour[field as "volumeToleranceM3"] = value;
          expect(validateConfig(c).valid).toBe(false);
        },
      ),
      RUNS,
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("accepts non-negative Volume Tolerance, Site Free Time and rate", () => {
    const nonNeg = fc.double({ min: 0, max: 1e4, noNaN: true });
    // Tolerance is a multiple of 0.1 and the rate a multiple of 0.01 (Req 1.1); divide integers to get them.
    const tenths = fc.integer({ min: 0, max: 100_000 }).map((n) => n / 10);
    const cents = fc.integer({ min: 0, max: 1_000_000 }).map((n) => n / 100);
    fc.assert(
      fc.property(tenths, nonNeg, cents, (tol, free, rate) => {
        const c = clone();
        Object.assign(c.pour, { volumeToleranceM3: tol, siteFreeMinutes: free, siteRatePerMinuteTTD: rate });
        const r = validateConfig(c);
        expect(r.valid).toBe(true);
        if (r.valid) expect(r.config.derived.volumeToleranceTenths).toBe(Math.round(tol * 10));
      }),
      RUNS,
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});
