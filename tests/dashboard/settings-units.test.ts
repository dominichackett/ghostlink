import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  displayToStored, fromScaledInteger, storedToDisplay, toScaledInteger, unitSymbol, UNIT_SPECS, type SettingsUnit,
} from "../../src/dashboard/settings/units";

// Unit conversion of the Settings forms (ghostlink-admin-maps Req 7.7, task 17.1).

const UNITS = Object.keys(UNIT_SPECS) as SettingsUnit[];

describe("displayToStored", () => {
  it("reads typed text into the number the API takes", () => {
    expect(displayToStored("18.5", "t")).toBe(18.5);
    expect(displayToStored("18", "t")).toBe(18);
    expect(displayToStored(" 6.0 ", "m³")).toBe(6);
    expect(displayToStored("12.50", "TTD")).toBe(12.5);
    expect(displayToStored("0.05", "TTD/min")).toBe(0.05);
    expect(displayToStored("90", "min")).toBe(90);
    expect(displayToStored("-240", "min")).toBe(-240);
    expect(displayToStored("-61.95", "deg")).toBe(-61.95);
    expect(displayToStored("10.034567", "deg")).toBe(10.034567);
  });

  it("is exact where floating-point sums are not", () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(displayToStored("0.3", "t")).toBe(0.3);
    expect(storedToDisplay(0.1 + 0.2, "t")).toBe("0.3");
    expect(toScaledInteger(0.1 + 0.2, "t")).toBe(3);
    expect(toScaledInteger(18.5, "t")).toBe(185);
    expect(toScaledInteger(12.5, "TTD")).toBe(1250);
    expect(fromScaledInteger(185, "t")).toBe(18.5);
  });

  it("rejects text that is not a number in that unit", () => {
    const bad: [string, SettingsUnit][] = [
      ["", "t"], ["  ", "t"], ["abc", "t"], ["18.55", "t"], ["12.505", "TTD"], ["1,5", "t"], ["1e3", "min"], ["+5", "min"],
      ["5.", "t"], [".5", "t"], ["-", "min"], ["18 yd³", "t"], ["18 t", "t"], ["0x10", "min"], ["1.5", "min"], ["1 000", "min"],
      ["10.1234567", "deg"],
    ];
    for (const [text, unit] of bad) expect(displayToStored(text, unit), `${text} ${unit}`).toBeNull();
  });

  it("rejects a number too large to be exact", () => {
    expect(displayToStored("9".repeat(20), "min")).toBeNull();
  });

  it("reads minus zero as zero", () => {
    expect(Object.is(displayToStored("-0", "min"), 0)).toBe(true);
    expect(Object.is(displayToStored("-0.0", "t"), 0)).toBe(true);
  });
});

describe("storedToDisplay", () => {
  it("shows the digits of the unit and trims extra trailing zeros of degrees", () => {
    expect(storedToDisplay(18, "t")).toBe("18.0");
    expect(storedToDisplay(18.5, "t")).toBe("18.5");
    expect(storedToDisplay(12.5, "TTD")).toBe("12.50");
    expect(storedToDisplay(0, "TTD")).toBe("0.00");
    expect(storedToDisplay(60, "min")).toBe("60");
    expect(storedToDisplay(-240, "min")).toBe("-240");
    expect(storedToDisplay(10.03, "deg")).toBe("10.03");
    expect(storedToDisplay(10.5, "deg")).toBe("10.50");
    expect(storedToDisplay(-61.95, "deg")).toBe("-61.95");
    expect(storedToDisplay(10.034567, "deg")).toBe("10.034567");
    expect(storedToDisplay(5, "km/h")).toBe("5");
    expect(storedToDisplay(5.5, "km/h")).toBe("5.5");
  });

  it("gives an empty text for a value that is not a number", () => {
    expect(storedToDisplay(Number.NaN, "t")).toBe("");
    expect(storedToDisplay(Number.POSITIVE_INFINITY, "t")).toBe("");
  });

  it("shows no sign on a value that rounds to zero", () => {
    expect(storedToDisplay(-0.04, "t")).toBe("0.0");
    expect(storedToDisplay(-0, "t")).toBe("0.0");
  });
});

describe("round trips", () => {
  // Unit tests with generated values: no numbered property of the design covers the conversion.
  const scaled = fc.integer({ min: -9_000_000_000, max: 9_000_000_000 });

  it("storedToDisplay then displayToStored gives the stored value, for every unit", () => {
    fc.assert(
      fc.property(fc.constantFrom(...UNITS), scaled, (unit, n) => {
        const value = fromScaledInteger(n, unit);
        expect(displayToStored(storedToDisplay(value, unit), unit)).toBe(value);
      }),
      { numRuns: 500 },
    );
  });

  it("displayToStored then storedToDisplay gives the same text, up to trailing zeros", () => {
    const digits = fc.stringMatching(/^[0-9]{1,6}$/);
    fc.assert(
      fc.property(fc.constantFrom(...UNITS), fc.boolean(), digits, digits, (unit, negative, int, frac) => {
        const decimals = UNIT_SPECS[unit].decimals;
        const text = `${negative ? "-" : ""}${String(Number(int))}${decimals > 0 ? `.${frac.padEnd(decimals, "0").slice(0, decimals)}` : ""}`;
        const value = displayToStored(text, unit);
        expect(value, text).not.toBeNull();
        const back = storedToDisplay(value!, unit);
        // The text and its display are the same number, and the display has the digits of the unit.
        expect(displayToStored(back, unit)).toBe(value);
        const shownDecimals = back.includes(".") ? back.split(".")[1]!.length : 0;
        expect(shownDecimals).toBeGreaterThanOrEqual(UNIT_SPECS[unit].minDecimals);
        expect(shownDecimals).toBeLessThanOrEqual(decimals);
      }),
      { numRuns: 500 },
    );
  });

  it("toScaledInteger and fromScaledInteger are inverse", () => {
    fc.assert(
      fc.property(fc.constantFrom(...UNITS), scaled, (unit, n) => {
        expect(toScaledInteger(fromScaledInteger(n, unit), unit)).toBe(n);
      }),
      { numRuns: 500 },
    );
  });
});

describe("unit symbols", () => {
  it("are the units of Req 7.7", () => {
    for (const u of ["min", "m³", "TTD", "s", "ms", "km/h", "days", "deg"] as const) expect(unitSymbol(u)).toBe(u);
    // The key `t` stays, and its symbol is cubic yards (haul-cubic-yards Req 8.7).
    expect(unitSymbol("t")).toBe("yd³");
    expect(UNIT_SPECS.t).toMatchObject({ decimals: 1, minDecimals: 1, integer: false });
    expect(unitSymbol("none")).toBe("");
  });
});
