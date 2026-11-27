import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { SystemConfig } from "../../config/config-schema";
import { ConfigRowsError, fromRows, toRows } from "../../src/server/config/config-rows";
import { arbConfig, testConfig } from "../fixtures/test-config";

const base: SystemConfig = testConfig;
const RUNS = { numRuns: 200 };

// Feature: ghostlink-admin-maps, Property 1: Configuration storage round trip
// **Validates: Requirements 1.9**
describe("Feature: ghostlink-admin-maps, Property 1: Configuration storage round trip", () => {
  it("fromRows(toRows(config)) equals the config", () => {
    fc.assert(
      fc.property(arbConfig, (cfg) => {
        expect(fromRows(toRows(cfg), cfg.db)).toEqual(cfg);
      }),
      RUNS,
    );
  }, 60_000); // property run; parallel load can exceed the 5 s default

  it("toRows(fromRows(rows)) equals the rows, in the same order", () => {
    fc.assert(
      fc.property(arbConfig, (cfg) => {
        const rows = toRows(cfg);
        expect(toRows(fromRows(rows, cfg.db))).toEqual(rows);
      }),
      RUNS,
    );
  }, 60_000); // property run; parallel load can exceed the 5 s default
});

describe("config-rows", () => {
  it("round-trips the fixture config", () => {
    expect(fromRows(toRows(base), base.db)).toEqual(base);
  });

  it("stores tonnage as tenths and money as cents", () => {
    const rows = toRows(base);
    expect(rows.vehicleClasses.find((v) => v.name === "DUMP_TRUCK")).toMatchObject({
      nominalTenths: 200,
      minTenths: 50,
      maxTenths: 300,
    });
    expect(rows.tickets.maxVolumeTenths).toBe(120);
    expect(rows.pour).toMatchObject({ volumeToleranceTenths: 5, siteRateCents: 500 });
    expect(rows.loadingSites[0].rateCents).toBe(500);
  });

  it("rounds with Math.round, so 0.1 + 0.2 stores as 3 tenths", () => {
    const cfg = structuredClone(base);
    cfg.vehicleClasses.READY_MIX.nominalTons = 0.1 + 0.2;
    expect(toRows(cfg).vehicleClasses.find((v) => v.name === "READY_MIX")?.nominalTenths).toBe(3);
  });

  it("orders rows by key regardless of insertion order", () => {
    const cfg = structuredClone(base);
    cfg.callSigns = Object.fromEntries(Object.entries(cfg.callSigns).reverse());
    expect(toRows(cfg)).toEqual(toRows(base));
    expect(toRows(cfg).callSigns.map((r) => r.callSign)).toEqual(["TD-01", "TD-02", "TD-03", "TM-01", "TM-02"]);
  });

  it("splits protocol sites from Saved Pour Sites by kind", () => {
    const cfg = structuredClone(base);
    cfg.savedSites = { P_ONE: { name: "Pour One", lat: 10.5, lon: -61.4 } };
    const rows = toRows(cfg);
    expect(rows.sites.find((s) => s.code === "P_ONE")?.kind).toBe("POUR_SITE");
    expect(rows.sites.find((s) => s.code === "TAPANA_QTZ")?.kind).toBe("QUARRY");
    expect(rows.sites.find((s) => s.code === "BLOCK_PLANT")?.kind).toBe("PLANT");
    const back = fromRows(rows, cfg.db);
    expect(Object.keys(back.savedSites)).toEqual(["P_ONE"]);
    expect(Object.keys(back.sites)).toHaveLength(8);
  });

  it("throws ConfigRowsError for a missing singleton row and a dangling site code", () => {
    const rows = toRows(base);
    expect(() => fromRows({ ...rows, map: undefined as never }, base.db)).toThrow(ConfigRowsError);
    expect(() =>
      fromRows({ ...rows, loadingSites: [{ siteCode: "NOWHERE", freeMinutes: 1, rateCents: 1 }] }, base.db),
    ).toThrow(/cfg_loading_sites NOWHERE/);
  });
});
