import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { haversine, destinationPoint, EARTH_RADIUS_M } from "../../src/geo/directions";

// Feature: radio-kiro, Property 7: Bearing leads to the destination
// **Validates: Requirements 12.7, 15.8, 15.9**
// Exclusions from design.md: latitudes beyond +/-89.9 degrees and points within 10 km of antipodal.
const latLon = fc.record({
  lat: fc.double({ min: -89.9, max: 89.9, noNaN: true }),
  lon: fc.double({ min: -180, max: 180, noNaN: true }),
});
const HALF_CIRCUMFERENCE_M = Math.PI * EARTH_RADIUS_M;
const NEAR_ANTIPODE_M = 10_000;
// Spec tolerance: arrive within 1 m of the second point.
const ARRIVAL_TOLERANCE_M = 1;
const opts = { numRuns: 300 };

const notNearAntipodal = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  haversine(a, b).distanceM <= HALF_CIRCUMFERENCE_M - NEAR_ANTIPODE_M;

describe("Property 7: Bearing leads to the destination", () => {
  it("bearing is in [0, 360) and travelling the distance along it arrives within 1 m of the target", () => {
    fc.assert(
      fc.property(latLon, latLon, (a, b) => {
        fc.pre(notNearAntipodal(a, b));
        const { distanceM, bearingDeg } = haversine(a, b);
        expect(bearingDeg).toBeGreaterThanOrEqual(0);
        expect(bearingDeg).toBeLessThan(360);
        const arrived = destinationPoint(a, bearingDeg, distanceM);
        expect(haversine(arrived, b).distanceM).toBeLessThanOrEqual(ARRIVAL_TOLERANCE_M);
      }),
      opts,
    );
  });

  it("bearing is 0 for identical points", () => {
    fc.assert(
      fc.property(latLon, (a) => {
        const r = haversine(a, { ...a });
        expect(r.distanceM).toBe(0);
        expect(r.bearingDeg).toBe(0);
      }),
      opts,
    );
  });

  it("round trip: destinationPoint then haversine recovers the bearing (modulo 360)", () => {
    fc.assert(
      fc.property(
        latLon,
        fc.double({ min: 0, max: 360, noNaN: true, maxExcluded: true }),
        fc.double({ min: 1_000, max: 1_000_000, noNaN: true }),
        (a, theta, d) => {
          const b = destinationPoint(a, theta, d);
          // Round trip needs a start whose path stays inside the +/-89.9 degree band.
          fc.pre(Math.abs(b.lat) <= 89.9);
          const got = haversine(a, b).bearingDeg;
          const diff = Math.abs(((got - theta + 540) % 360) - 180);
          // 1e-6 deg is about 1e-4 m over 1000 km... tight enough to catch formula errors, above
          // float error (~1e-9 deg) amplified by the 1 km minimum distance.
          expect(diff).toBeLessThan(1e-6);
        },
      ),
      opts,
    );
  });

  it("cardinal directions: north 0, east 90, south 180, west 270", () => {
    fc.assert(
      fc.property(fc.double({ min: -80, max: 80, noNaN: true }), fc.double({ min: -170, max: 170, noNaN: true }), (lat, lon) => {
        const o = { lat, lon };
        const d = 1_000;
        const delta = (d / EARTH_RADIUS_M) * (180 / Math.PI);
        const circ = (x: number, t: number) => Math.abs(((x - t + 540) % 360) - 180);
        expect(circ(haversine(o, { lat: lat + delta, lon }).bearingDeg, 0)).toBeLessThan(1e-6);
        expect(circ(haversine(o, { lat: lat - delta, lon }).bearingDeg, 180)).toBeLessThan(1e-6);
        // Due east/west along a parallel is only exact at the equator (great circle curves poleward elsewhere).
      }),
      opts,
    );
    const eq = { lat: 0, lon: 10 };
    const dl = (1_000 / EARTH_RADIUS_M) * (180 / Math.PI);
    expect(haversine(eq, { lat: 0, lon: 10 + dl }).bearingDeg).toBeCloseTo(90, 6);
    expect(haversine(eq, { lat: 0, lon: 10 - dl }).bearingDeg).toBeCloseTo(270, 6);
  });
});
