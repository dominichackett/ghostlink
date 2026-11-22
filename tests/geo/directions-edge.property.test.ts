import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { etaSeconds } from "../../src/geo/directions";
import { appleMapsUrl, buildDeepLink, googleMapsUrl, wazeUrl } from "../../src/geo/deeplink";
import { buildDirectionsView, offlineView, type Destination } from "../../src/driver/directions";

// Feature: radio-kiro, Property 39: Directions edge cases
// **Validates: Requirements 15.6, 15.10**
const opts = { numRuns: 200 };
const latLon = fc.record({
  lat: fc.double({ min: -90, max: 90, noNaN: true }),
  lon: fc.double({ min: -180, max: 180, noNaN: true }),
});
const pair = (s: string) => {
  const [lat, lon] = s.split(",").map(Number);
  return { lat, lon };
};
// String(-0) is "0", so expected values are normalised to +0.
const nz = (p: { lat: number; lon: number }) => ({ lat: p.lat + 0, lon: p.lon + 0 });
const dest = (p: { lat: number; lon: number }): Destination => ({ kind: "ROUTE", name: "Site", ...p });

describe("Property 39: Directions edge cases", () => {
  it("ETA is unavailable for zero, missing, negative or NaN speed", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1e7, noNaN: true }),
        fc.oneof(
          fc.constant(0),
          fc.constant(-0),
          fc.constant(undefined),
          fc.constant(null as unknown as undefined),
          fc.constant(NaN),
          fc.double({ max: -Number.MIN_VALUE, noNaN: true }),
        ),
        (d, v) => etaSeconds(d, v) === undefined,
      ),
      opts,
    );
  });

  it("ETA equals distance / speed for any positive finite speed", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1e7, noNaN: true }),
        fc.double({ min: 1e-3, max: 1e3, noNaN: true }),
        (d, v) => etaSeconds(d, v) === d / v,
      ),
      opts,
    );
  });

  it("offline view applies the same ETA rule", () => {
    fc.assert(
      fc.property(latLon, latLon, fc.option(fc.double({ min: 0, max: 100, noNaN: true }), { nil: undefined }), (a, b, v) => {
        const view = offlineView(a, b, v);
        expect(view.etaSeconds).toBe(v !== undefined && v > 0 ? view.distanceM / v : undefined);
      }),
      opts,
    );
  });

  it("deep links use the specified host and carry the destination, and the origin where the format has one", () => {
    fc.assert(
      fc.property(latLon, latLon, (o, d) => {
        const g = new URL(googleMapsUrl(o, d));
        expect(g.host).toBe("www.google.com");
        expect(pair(g.searchParams.get("destination")!)).toEqual(nz(d));
        expect(pair(g.searchParams.get("origin")!)).toEqual(nz(o));

        const a = new URL(appleMapsUrl(o, d));
        expect(a.host).toBe("maps.apple.com");
        expect(pair(a.searchParams.get("daddr")!)).toEqual(nz(d));
        expect(pair(a.searchParams.get("saddr")!)).toEqual(nz(o));

        const w = new URL(wazeUrl(d));
        expect(w.host).toBe("waze.com");
        expect(pair(w.searchParams.get("ll")!)).toEqual(nz(d));

        expect(buildDeepLink(d, o)).toBe(googleMapsUrl(o, d));
        expect(buildDeepLink(d, o, "apple")).toBe(appleMapsUrl(o, d));
        expect(buildDeepLink(d, o, "waze")).toBe(wazeUrl(d));
      }),
      opts,
    );
  });

  it("directions view: online link carries destination and position; no destination withholds link and offline view", () => {
    fc.assert(
      fc.property(latLon, latLon, fc.constantFrom("google", "apple", "waze" as const), (o, d, app) => {
        const v = buildDirectionsView({ destination: dest(d), position: o, online: true, app });
        expect(v.kind).toBe("READY");
        if (v.kind !== "READY") return;
        const u = new URL(v.deepLink!);
        const dd = u.searchParams.get("destination") ?? u.searchParams.get("daddr") ?? u.searchParams.get("ll");
        expect(pair(dd!)).toEqual(nz(d));
        const oo = u.searchParams.get("origin") ?? u.searchParams.get("saddr");
        if (app !== "waze") expect(pair(oo!)).toEqual(nz(o));
        expect(v.offline).toBeUndefined();

        const none = buildDirectionsView({ destination: null, position: o, online: true, app });
        expect(none.kind).toBe("NO_COORDINATES");
        expect(none).not.toHaveProperty("deepLink");
        expect(none).not.toHaveProperty("offline");
      }),
      opts,
    );
  });
});

