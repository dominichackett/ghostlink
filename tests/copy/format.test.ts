import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { formatCode, formatLocalTime, formatQuantity } from "../../src/copy/format";

// Feature: radio-kiro, Property 63: Operational formatting
// **Validates: Requirements 43.5, 48.4, 48.5**
describe("Feature: radio-kiro, Property 63: Operational formatting", () => {
  it("formatQuantity has one decimal, a non-breaking space and the unit, and round-trips", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -1_000_000, max: 1_000_000 }),
        fc.constantFrom("yd³" as const, "m³" as const),
        (tenths, unit) => {
          const s = formatQuantity(tenths, unit);
          const m = /^(-?)(\d+)\.(\d)\u00A0(yd³|m³)$/.exec(s);
          expect(m).not.toBeNull();
          expect(m![4]).toBe(unit);
          const parsed = Number(`${m![1]}${m![2]}${m![3]}`);
          expect(parsed === 0 ? 0 : parsed).toBe(tenths === 0 ? 0 : tenths);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("formatQuantity matches examples", () => {
    expect(formatQuantity(185, "yd³")).toBe("18.5\u00A0yd³");
    expect(formatQuantity(60, "m³")).toBe("6.0\u00A0m³");
  });

  it("formatLocalTime is 24-hour UTC-04:00 time with no AM or PM", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: Date.UTC(2000, 0, 1), max: Date.UTC(2100, 0, 1) }),
        (utcMs) => {
          const s = formatLocalTime(utcMs);
          expect(s).toMatch(/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/);
          expect(s).not.toMatch(/am|pm/i);
          const d = new Date(utcMs - 4 * 3600_000);
          const pad = (n: number) => String(n).padStart(2, "0");
          expect(s).toBe(`${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("formatLocalTime handles midnight", () => {
    expect(formatLocalTime(Date.UTC(2025, 0, 1, 4, 0, 0))).toBe("00:00:00");
  });

  it("formatCode upper-cases and is idempotent", () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        const once = formatCode(s);
        expect(once).toBe(s.toUpperCase());
        expect(once).not.toMatch(/[a-z]/);
        expect(formatCode(once)).toBe(once);
      }),
      { numRuns: 200 },
    );
  });
});
