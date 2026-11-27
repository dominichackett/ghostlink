import { describe, expect, it } from "vitest";
import { testConfig as systemConfig } from "../fixtures/test-config";
import type { TruckView } from "../../src/dashboard/fleet-state";
import { buildMapViews, hasPosition, truckViews } from "../../src/dashboard/panels/map-model";

// **Validates: Requirements 6.2, 28.8, 47.3, 47.4, 47.5**
const T = Date.parse("2025-03-12T18:32:07Z");
const truck = (over: Partial<TruckView> = {}): TruckView => ({
  callSign: "DUMP-01", vehicleClass: "DUMP_TRUCK", lastStatus: 0xa1, lastStatusMs: T, lastSeenMs: T,
  lastLat: 10.66, lastLon: -61.4, lastPositionMs: T, noContact: false, loadingSite: null, ...over,
});

describe("map model", () => {
  it("draws one marker per truck with a position and a configured class, in call sign order", () => {
    const views = truckViews([
      truck({ callSign: "MIX-01", vehicleClass: "READY_MIX" }),
      truck({ callSign: "DUMP-02", lastLat: null, lastLon: null }),
      truck({ callSign: "DUMP-03", vehicleClass: "UNKNOWN" }),
      truck({ callSign: "DUMP-04", vehicleClass: null }),
      truck(),
    ], systemConfig.vehicleClasses);
    expect(views.map((v) => v.callSign)).toEqual(["DUMP-01", "MIX-01"]);
    expect(views.find((v) => v.callSign === "MIX-01")!.shape).toBe("hexagon");
    expect(views.find((v) => v.callSign === "DUMP-01")!.shape).toBe("square");
  });

  it("a beacon moves the marker and keeps the status fill (Req 47.3)", () => {
    const before = truckViews([truck()], systemConfig.vehicleClasses)[0];
    const after = truckViews([truck({ lastLat: 10.7, lastLon: -61.3, lastPositionMs: T + 60_000 })], systemConfig.vehicleClasses)[0];
    expect(after.lngLat).toEqual([-61.3, 10.7]);
    expect(after.lngLat).not.toEqual(before.lngLat);
    expect(after.fillToken).toBe(before.fillToken);
  });

  it("shows NO CONTACT with the time of the last position (Req 28.8, 47.5)", () => {
    const [v] = truckViews([truck({ noContact: true })], systemConfig.vehicleClasses);
    expect(v.outline).toBe("dashed");
    expect(v.secondLine).toBe("NO CONTACT 14:32");
    expect(v.lngLat).toEqual([-61.4, 10.66]);
  });

  it("adds quarry, plant and open pour site markers (Req 47.4)", () => {
    const views = buildMapViews({
      trucks: [truck()],
      tickets: [
        { ticketId: 10482, jobSite: "Chaguanas Site", siteLat: 10.52, siteLon: -61.41, ticketStatus: "SENT" },
        { ticketId: 10483, jobSite: "Done Site", siteLat: 10.5, siteLon: -61.4, ticketStatus: "COMPLETED" },
        { ticketId: "bad", jobSite: "X" },
      ],
    }, systemConfig);
    const kinds = views.sites.map((s) => s.kind);
    expect(kinds.filter((k) => k === "quarry")).toHaveLength(Object.keys(systemConfig.loadingSites).length);
    expect(kinds).toContain("plant");
    const pour = views.sites.filter((s) => s.kind === "pour");
    expect(pour.map((s) => s.secondLine)).toEqual(["Ticket 10482"]);
  });

  it("hasPosition needs both coordinates", () => {
    expect(hasPosition({ lastLat: 1, lastLon: null })).toBe(false);
    expect(hasPosition({ lastLat: 1, lastLon: 2 })).toBe(true);
  });
});
