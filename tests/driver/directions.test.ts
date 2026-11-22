import { describe, expect, it } from "vitest";
import { buildDirectionsView, offlineView, resolveDestination, siteCodeOfDestination } from "../../src/driver/directions";
import { DestinationCode } from "../../src/protocol/types";
const sites = {
  CONCRETE_PLANT_1: { name: "Plant 1", lat: 10.5, lon: -61.4 },
  BLOCK_PLANT: { name: "Block", lat: Number.NaN, lon: -61 },
};
const route = { source: 1, destination: DestinationCode.CONCRETE_PLANT_1 };
describe("resolveDestination (Req 15.4, 15.5, 15.15)", () => {
  it("uses the Active Ticket coordinates over the route", () => {
    const d = resolveDestination({ siteLat: 10.7, siteLon: -61.2, jobSite: "Arima" }, route, sites);
    expect(d).toMatchObject({ kind: "ACTIVE_TICKET", lat: 10.7, lon: -61.2, name: "Arima" });
  });
  it("falls back to the route destination Site Coordinates", () => {
    expect(resolveDestination(null, route, sites)).toMatchObject({ kind: "ROUTE", lat: 10.5, lon: -61.4 });
  });
  it("returns null with no route, unknown code or invalid coordinates (Req 15.11)", () => {
    expect(resolveDestination(null, null, sites)).toBeNull();
    expect(resolveDestination(null, { source: 1, destination: 0x9999 }, sites)).toBeNull();
    expect(resolveDestination(null, { source: 1, destination: DestinationCode.BLOCK_PLANT }, sites)).toBeNull();
    expect(siteCodeOfDestination(0)).toBeNull();
  });
  it("does not fall back to the route when the Active Ticket has no coordinates", () => {
    expect(resolveDestination({ siteLat: Number.NaN, siteLon: 0 }, route, sites)).toBeNull();
  });
});
describe("offlineView and buildDirectionsView", () => {
  const from = { lat: 10.5, lon: -61.4 };
  const to = { lat: 10.6, lon: -61.4 };
  it("ETA is unavailable for zero or missing speed, else distance over speed (Req 15.10)", () => {
    expect(offlineView(from, to, 0).etaSeconds).toBeUndefined();
    expect(offlineView(from, to).etaSeconds).toBeUndefined();
    const v = offlineView(from, to, 10);
    expect(v.etaSeconds).toBeCloseTo(v.distanceM / 10);
  });
  it("rotates the arrow by bearing minus heading (Req 15.8)", () => {
    expect(offlineView(from, to, 5, 90).arrowDeg).toBeCloseTo(270);
    expect(offlineView(from, to, 5).arrowDeg).toBeCloseTo(0);
  });
  it("online gives a deep link, offline gives distance data, no coordinates withholds both", () => {
    const dest = resolveDestination(null, route, sites)!;
    const on = buildDirectionsView({ destination: dest, position: from, online: true });
    expect(on.kind === "READY" && on.deepLink).toContain("destination=10.5,-61.4");
    expect(on.kind === "READY" && on.offline).toBeUndefined();
    const off = buildDirectionsView({ destination: dest, position: from, online: false, speedMs: 3 });
    expect(off.kind === "READY" && off.deepLink).toBeUndefined();
    expect(off.kind === "READY" && off.offline?.distanceM).toBeGreaterThanOrEqual(0);
    const none = buildDirectionsView({ destination: null, position: from, online: true });
    expect(none).toMatchObject({ kind: "NO_COORDINATES" });
    expect(none.kind === "NO_COORDINATES" && none.message).toContain("no coordinates");
  });
  it("flags a missing GPS position without links", () => {
    const dest = resolveDestination(null, route, sites)!;
    const v = buildDirectionsView({ destination: dest, position: null, online: true });
    expect(v).toMatchObject({ kind: "READY", noPosition: true, deepLink: undefined });
  });
});
