import { describe, expect, it } from "vitest";
import type { SystemConfig } from "../../config/config-schema";
import { LOAD_STATUSES, LOAD_STATUS_VISUALS } from "../../src/design/status";
import { DASHBOARD_THEMES, resolveToken } from "../../src/design/tokens";
import { BLOCKED_URL, isLocalRequest, transformRequest } from "../../src/ui/map/map-controller";
import {
  OPEN_POUR_SITE_STATUSES,
  markerShapeFor,
  siteMarkerViews,
  truckMarkerView,
  formatHm,
  type PourSiteTicket,
  type TruckPosition,
} from "../../src/ui/map/marker-model";

const dump = (n: number) => ({ kind: "DUMP" as const, nominalTons: 20, minTons: 5, maxTons: 30, n });
const classes = {
  MIXER: { kind: "READY_MIX", nominalTons: 16 },
  D1: dump(1), D2: dump(2), D3: dump(3), D4: dump(4),
} as unknown as SystemConfig["vehicleClasses"];

const truck = (over: Partial<TruckPosition> = {}): TruckPosition => ({
  callSign: "T-01", vehicleClass: "D1", status: "LOADED", lat: 10.5, lon: -61.4,
  positionAtMs: Date.UTC(2025, 0, 1, 18, 5), noContact: false, ...over,
});

describe("markerShapeFor (Req 47.3)", () => {
  it("gives distinct shapes to ready-mix and four dump classes in configuration order", () => {
    const shapes = ["MIXER", "D1", "D2", "D3", "D4"].map((c) => markerShapeFor(c, classes));
    expect(shapes).toEqual(["hexagon", "square", "diamond", "pentagon", "triangle"]);
    expect(new Set(shapes).size).toBe(5);
  });

  it("rejects an unknown class", () => {
    expect(() => markerShapeFor("NOPE", classes)).toThrow(RangeError);
  });
});

describe("truck markers (Req 47.3)", () => {
  it("fills with the status colour token, which resolves in each dashboard theme", () => {
    for (const status of LOAD_STATUSES) {
      const v = truckMarkerView(truck({ status }), classes);
      expect(v.fillToken).toBe(LOAD_STATUS_VISUALS[status].colorToken);
      expect(v.outline).toBe("solid");
      expect(v.secondLine).toBeNull();
      for (const theme of DASHBOARD_THEMES) expect(resolveToken(theme, v.fillToken)).toBeDefined();
    }
  });

  it("uses the mixer glyph for ready-mix and the dump glyph otherwise", () => {
    expect(truckMarkerView(truck({ vehicleClass: "MIXER" }), classes).glyphId).toBe("mixer-truck");
    expect(truckMarkerView(truck(), classes).glyphId).toBe("dump-truck");
  });

  it("draws NO CONTACT with a dashed outline and the time of the last position", () => {
    const t = truck({ noContact: true });
    const v = truckMarkerView(t, classes);
    expect(v.outline).toBe("dashed");
    expect(v.outlineToken).toBe("severity-critical");
    expect(v.fillToken).toBe("surface");
    expect(v.glyphId).toBe("signal-off");
    expect(v.secondLine).toBe(`NO CONTACT ${formatHm(t.positionAtMs)}`);
    expect(v.secondLine).toMatch(/^NO CONTACT \d{2}:\d{2}$/);
  });
});

describe("site markers (Req 47.4)", () => {
  const config = {
    sites: { Q1: { name: "Quarry One", lat: 10.6, lon: -61.5 }, P1: { name: "Plant One", lat: 10.5, lon: -61.4 } },
    loadingSites: { Q1: {} },
  } as unknown as Pick<SystemConfig, "sites" | "loadingSites">;
  const ticket = (id: number, ticketStatus: string): PourSiteTicket => ({
    ticketId: id, jobSite: `Site ${id}`, siteLat: 10.4, siteLon: -61.3, ticketStatus,
  });

  it("shows quarry and plant markers", () => {
    const v = siteMarkerViews(config);
    expect(v.map((m) => [m.key, m.kind])).toEqual([["Q1", "quarry"], ["P1", "plant"]]);
  });

  it("adds a pour marker only for open ticket states", () => {
    const states = ["CREATED", "SENT", "ACKNOWLEDGED", "ARRIVED_POURING", "COMPLETED", "CANCELLED", "UNDELIVERED"];
    const tickets = states.map((s, i) => ticket(100 + i, s));
    const pours = siteMarkerViews(config, tickets).filter((m) => m.kind === "pour");
    expect(pours).toHaveLength(OPEN_POUR_SITE_STATUSES.length);
    expect(pours.map((p) => p.secondLine)).toEqual([100, 101, 102, 103].map((id) => `Ticket ${id}`));
  });
});

describe("map controller network use (Req 47.1)", () => {
  const origin = "http://192.168.1.10:3000";

  it("passes same-origin and local scheme requests", () => {
    for (const u of [`${origin}/map/style-dark.json`, "/tiles/trinidad.pmtiles", `pmtiles://${origin}/tiles/trinidad.pmtiles`, "data:,", "blob:abc"]) {
      expect(isLocalRequest(u, origin)).toBe(true);
      expect(transformRequest(u, origin).url).toBe(u);
    }
  });

  it("replaces any other host with an inert data URL", () => {
    for (const u of ["https://tile.openstreetmap.org/1/0/0.png", "http://192.168.1.11:3000/x", "pmtiles://https://cdn.example.com/a.pmtiles", "//evil.example/x"]) {
      expect(isLocalRequest(u, origin)).toBe(false);
      expect(transformRequest(u, origin).url).toBe(BLOCKED_URL);
    }
  });
});
