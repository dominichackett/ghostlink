import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { resolveTheme, type ThemeResolverConfig } from "../../src/driver/theme-resolver";

const hhmm = fc
  .tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 }))
  .map(([h, m]) => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);

const cfgArb: fc.Arbitrary<ThemeResolverConfig> = fc
  .tuple(hhmm, hhmm, fc.integer({ min: 0, max: 5000 }), fc.integer({ min: 0, max: 5000 }))
  .map(([a, b, x, y]) => ({
    sunriseLocal: a < b ? a : b,
    sunsetLocal: a < b ? b : a,
    toNightBelow: Math.min(x, y),
    toDayAbove: Math.max(x, y),
  }));

const theme = fc.constantFrom("day" as const, "night" as const);

describe("resolveTheme", () => {
  // Feature: radio-kiro, Property 64: Automatic theme resolution
  // **Validates: Requirements 45.4**
  it("Feature: radio-kiro, Property 64: Automatic theme resolution", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("auto" as const, "day" as const, "night" as const),
        fc.option(fc.double({ min: 0, max: 10000, noNaN: true }), { nil: undefined }),
        theme,
        hhmm,
        cfgArb,
        (mode, lux, previous, nowLocal, cfg) => {
          const r = resolveTheme({ mode, lux, previous, nowLocal, cfg });
          if (mode !== "auto") return r === mode;
          if (lux !== undefined) {
            if (lux < cfg.toNightBelow) return r === "night";
            if (lux > cfg.toDayAbove) return r === "day";
            return r === previous;
          }
          const isDay = nowLocal >= cfg.sunriseLocal && nowLocal < cfg.sunsetLocal;
          return (r === "day") === isDay;
        },
      ),
      { numRuns: 200 },
    );
  });

  it("falls back to sunrise and sunset without a sensor reading", () => {
    const cfg = { sunriseLocal: "06:00", sunsetLocal: "18:00", toNightBelow: 10, toDayAbove: 50 };
    const base = { mode: "auto" as const, previous: "day" as const, cfg };
    expect(resolveTheme({ ...base, nowLocal: "06:00" })).toBe("day");
    expect(resolveTheme({ ...base, nowLocal: "18:00" })).toBe("night");
  });
});
