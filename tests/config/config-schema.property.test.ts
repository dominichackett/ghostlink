// Feature: haul-cubic-yards, Property 7: Config bounds and multiple-of-0.1 validation
// **Validates: Requirements 8.4, 14.1**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig } from "../fixtures/test-config";

/** Hundredths of a yd³, so a value can be a multiple of 0.1 (n % 10 === 0) or not, and can be negative. */
const hundredths = fc.integer({ min: -500, max: 3000 });
const isTenths = (n: number): boolean => n % 10 === 0;

describe("Feature: haul-cubic-yards, Property 7: Config bounds and multiple-of-0.1 validation", () => {
  it("rejects a dump class block iff a value is negative, not a multiple of 0.1, or breaks min <= nominal <= max", () => {
    fc.assert(
      fc.property(hundredths, hundredths, hundredths, hundredths, (min, nominal, max, low) => {
        const cfg = structuredClone(testConfig) as SystemConfig;
        cfg.vehicleClasses.DUMP_TRUCK = { kind: "DUMP", minTons: min / 100, nominalTons: nominal / 100, maxTons: max / 100 };
        cfg.callSigns = { "TD-01": { vehicleClass: "DUMP_TRUCK" }, "TM-01": { vehicleClass: "READY_MIX" } };
        cfg.lowStockTons.BLOCK_PLANT = { QUARTZITE: low / 100, LIMESTONE: 100 };

        const values = [min, nominal, max, low];
        const expectValid = values.every((n) => n >= 0 && isTenths(n)) && min <= nominal && nominal <= max;
        const result = validateConfig(cfg);

        expect(result.valid).toBe(expectValid);
        if (!result.valid) {
          // Every message names its field and the unit yd³ (Req 8.4).
          for (const e of result.errors) {
            expect(e).toContain("yd³");
            expect(e).toMatch(/vehicleClasses\.DUMP_TRUCK|lowStockTons\.BLOCK_PLANT/);
          }
        }
      }),
      { numRuns: 500 },
    );
  });
});

describe("validateConfig yd³ messages (haul-cubic-yards Req 8.4, 8.10)", () => {
  const errorsOf = (mutate: (c: SystemConfig) => void): string => {
    const c = structuredClone(testConfig) as SystemConfig;
    mutate(c);
    const r = validateConfig(c);
    return r.valid ? "" : r.errors.join("\n");
  };

  it("names the field and yd³ for a dump value that is not a multiple of 0.1", () => {
    expect(errorsOf((c) => { c.vehicleClasses.DUMP_TRUCK.nominalTons = 16.05; })).toContain(
      "vehicleClasses.DUMP_TRUCK.nominalTons must be a multiple of 0.1 yd³",
    );
    expect(errorsOf((c) => { c.lowStockTons.BLOCK_PLANT.QUARTZITE = 100.05; })).toContain(
      "lowStockTons.BLOCK_PLANT.QUARTZITE must be a multiple of 0.1 yd³",
    );
  });

  it("names m³ for the ready-mix nominal load", () => {
    expect(errorsOf((c) => { c.vehicleClasses.READY_MIX.nominalTons = 16.05; })).toContain(
      "vehicleClasses.READY_MIX.nominalTons must be a multiple of 0.1 m³",
    );
  });
});
