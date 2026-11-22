import { describe, expect, it } from "vitest";
import { buildDeepLink } from "../../src/geo/deeplink";
import { haversine } from "../../src/geo/haversine";
const o = { lat: 10.5, lon: -61.4 };
const d = { lat: 10.6, lon: -61.3 };
describe("deep links (Req 15.6, 15.7)", () => {
  it("defaults to Google Maps with origin and destination", () => {
    expect(buildDeepLink(d, o)).toBe(
      "https://www.google.com/maps/dir/?api=1&origin=10.5,-61.4&destination=10.6,-61.3&travelmode=driving",
    );
  });
  it("builds Apple Maps and Waze URLs", () => {
    expect(buildDeepLink(d, o, "apple")).toBe("https://maps.apple.com/?saddr=10.5,-61.4&daddr=10.6,-61.3&dirflg=d");
    expect(buildDeepLink(d, o, "waze")).toBe("https://waze.com/ul?ll=10.6,-61.3&navigate=yes");
  });
});
describe("haversine re-export (Req 15.9)", () => {
  it("returns bearing 0 for identical points", () => {
    expect(haversine(o, o)).toEqual({ distanceM: 0, bearingDeg: 0 });
  });
});
