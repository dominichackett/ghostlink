import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { displayToStored, storedToDisplay, toScaledInteger, unitSymbol } from "../../src/dashboard/settings/units";

// Feature: haul-cubic-yards, Property 2: Settings unit round trip
// **Validates: Requirements 8.7, 14.1**
describe("Feature: haul-cubic-yards, Property 2: Settings unit round trip", () => {
  // The SettingsUnit key `t` now displays as `yd³`. A yd³ field holds a whole number of tenths from 0 to 65535.
  const tenths = fc.integer({ min: 0, max: 65535 });

  it("displayToStored(storedToDisplay(v / 10)) equals v / 10 for every yd³ value", () => {
    expect(unitSymbol("t")).toBe("yd³");
    fc.assert(
      fc.property(tenths, (v) => {
        const value = v / 10;
        const text = storedToDisplay(value, "t");
        expect(text).toMatch(/^\d+\.\d$/);
        expect(displayToStored(text, "t")).toBe(value);
        expect(toScaledInteger(displayToStored(text, "t")!, "t")).toBe(v);
      }),
      { numRuns: 500 },
    );
  });

  it("storedToDisplay(displayToStored(x)) equals x for every typed yd³ text", () => {
    fc.assert(
      fc.property(tenths, (v) => {
        const x = `${Math.floor(v / 10)}.${v % 10}`;
        expect(storedToDisplay(displayToStored(x, "t")!, "t")).toBe(x);
      }),
      { numRuns: 500 },
    );
  });

  it("holds the same for the m³ unit of the ready-mix fields, which keeps its own symbol", () => {
    expect(unitSymbol("m³")).toBe("m³");
    fc.assert(
      fc.property(tenths, (v) => {
        const value = v / 10;
        expect(displayToStored(storedToDisplay(value, "m³"), "m³")).toBe(value);
      }),
      { numRuns: 200 },
    );
  });
});
