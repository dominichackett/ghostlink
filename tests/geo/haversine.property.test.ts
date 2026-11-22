import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { haversine, EARTH_RADIUS_M } from "../../src/geo/haversine";

// Feature: radio-kiro, Property 6: Haversine distance is a metric
// **Validates: Requirements 12.6, 15.9**
// Full valid range, including the poles and the antimeridian: distance is well conditioned
// everywhere (only bearing is not, and that is Property 7).
const latLon = fc.record({
  lat: fc.double({ min: -90, max: 90, noNaN: true }),
  lon: fc.double({ min: -180, max: 180, noNaN: true }),
});
// Spec bound is 20,015 km ("approximately" half the circumference). The exact bound for the
// configured R is pi*R. 1e-6 m absorbs float rounding (clamped asin argument, ~1e-9 relative).
const HALF_CIRCUMFERENCE_M = Math.PI * EARTH_RADIUS_M;
const EPS_M = 1e-6;
const opts = { numRuns: 200 };

describe("Property 6: Haversine distance is a metric", () => {
  it("is non-negative and finite, and at most half the Earth's circumference", () => {
    fc.assert(
      fc.property(latLon, latLon, (a, b) => {
        const d = haversine(a, b).distanceM;
        expect(Number.isFinite(d)).toBe(true);
        expect(d).toBeGreaterThanOrEqual(0);
        expect(d).toBeLessThanOrEqual(HALF_CIRCUMFERENCE_M + EPS_M);
        expect(d / 1000).toBeLessThanOrEqual(20_015.2); // spec figure, ~20,015 km
      }),
      opts,
    );
  });

  it("is zero for identical points", () => {
    fc.assert(
      fc.property(latLon, (a) => {
        expect(haversine(a, { ...a }).distanceM).toBe(0);
      }),
      opts,
    );
  });

  it("is symmetric when the points are swapped", () => {
    fc.assert(
      fc.property(latLon, latLon, (a, b) => {
        const d1 = haversine(a, b).distanceM;
        const d2 = haversine(b, a).distanceM;
        // Swapping negates the terms inside sin(), so results differ only by rounding.
        expect(Math.abs(d1 - d2)).toBeLessThanOrEqual(EPS_M);
      }),
      opts,
    );
  });

  it("matches independent vectors derived from R (1 degree of latitude, pole to pole)", () => {
    const oneDeg = (Math.PI / 180) * EARTH_RADIUS_M; // ~111.19 km
    expect(Math.abs(haversine({ lat: 0, lon: 0 }, { lat: 1, lon: 0 }).distanceM - oneDeg)).toBeLessThan(1e-3);
    expect(Math.abs(haversine({ lat: 90, lon: 0 }, { lat: -90, lon: 0 }).distanceM - HALF_CIRCUMFERENCE_M)).toBeLessThan(1e-3);
    // Antimeridian: lon 180 and -180 are the same point.
    expect(haversine({ lat: 10, lon: 180 }, { lat: 10, lon: -180 }).distanceM).toBeLessThan(1e-3);
  });
});
