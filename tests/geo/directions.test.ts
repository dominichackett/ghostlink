import { describe, expect, it } from "vitest";
import { destinationPoint, etaSeconds, haversine } from "../../src/geo/directions";

describe("directions", () => {
  it("returns zero distance and bearing for identical points", () => {
    expect(haversine({ lat: 10.5, lon: -61.4 }, { lat: 10.5, lon: -61.4 })).toEqual({ distanceM: 0, bearingDeg: 0 });
  });

  it("measures one degree of latitude as about 111.2 km due north", () => {
    const r = haversine({ lat: 10, lon: -61 }, { lat: 11, lon: -61 });
    expect(r.distanceM).toBeGreaterThan(111_000);
    expect(r.distanceM).toBeLessThan(111_400);
    expect(r.bearingDeg).toBeCloseTo(0, 6);
  });

  it("gives bearing 90 due east on the equator", () => {
    expect(haversine({ lat: 0, lon: 0 }, { lat: 0, lon: 1 }).bearingDeg).toBeCloseTo(90, 6);
  });

  it("travelling the returned distance along the bearing arrives at the target", () => {
    const a = { lat: 10.65, lon: -61.5 };
    const b = { lat: 10.3, lon: -61.2 };
    const { distanceM, bearingDeg } = haversine(a, b);
    expect(haversine(destinationPoint(a, bearingDeg, distanceM), b).distanceM).toBeLessThan(1);
  });

  it("ETA is undefined for zero or missing speed", () => {
    expect(etaSeconds(1000, 0)).toBeUndefined();
    expect(etaSeconds(1000)).toBeUndefined();
    expect(etaSeconds(1000, 10)).toBe(100);
  });
});
