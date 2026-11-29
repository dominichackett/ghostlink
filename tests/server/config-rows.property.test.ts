import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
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

/**
 * Configurations whose dump class bounds and low-stock thresholds are at yd³ scale: up to 150.0 yd³ per haul and
 * 1000.0 yd³ per stockpile, in whole tenths. Call sign nominal loads are clamped into their class bounds.
 */
const arbYardConfig: fc.Arbitrary<SystemConfig> = fc
  .tuple(
    arbConfig,
    fc.array(fc.tuple(fc.integer({ min: 0, max: 1500 }), fc.integer({ min: 0, max: 1500 }), fc.integer({ min: 0, max: 1500 })), { minLength: 4, maxLength: 4 }),
    fc.array(fc.tuple(fc.integer({ min: 0, max: 10_000 }), fc.integer({ min: 0, max: 10_000 })), { minLength: 6, maxLength: 6 }),
  )
  .map(([cfg, triples, lows]) => {
    const out = structuredClone(cfg);
    let i = 0;
    for (const vc of Object.values(out.vehicleClasses)) {
      if (vc.kind !== "DUMP") continue;
      const [min, nominal, max] = [...triples[i++ % triples.length]].sort((a, b) => a - b);
      vc.minTons = min / 10;
      vc.nominalTons = nominal / 10;
      vc.maxTons = max / 10;
    }
    for (const cs of Object.values(out.callSigns)) {
      const vc = out.vehicleClasses[cs.vehicleClass];
      if (cs.nominalTons !== undefined && vc.kind === "DUMP") {
        cs.nominalTons = Math.min(vc.maxTons!, Math.max(vc.minTons!, cs.nominalTons));
      }
    }
    Object.keys(out.lowStockTons).forEach((plant, p) => {
      out.lowStockTons[plant as keyof SystemConfig["lowStockTons"]] = { QUARTZITE: lows[p][0] / 10, LIMESTONE: lows[p][1] / 10 };
    });
    return out;
  })
  .filter((c) => validateConfig(c).valid);

// Feature: haul-cubic-yards, Property 19: Settings round trip continues to hold with yd³ values
// **Validates: Requirements 8.11**
describe("Feature: haul-cubic-yards, Property 19: Settings round trip continues to hold with yd³ values", () => {
  it("fromRows(toRows(config)) equals the config for yd³-scale dump bounds, nominal loads and low-stock thresholds", () => {
    fc.assert(
      fc.property(arbYardConfig, (cfg) => {
        const rows = toRows(cfg);
        expect(fromRows(rows, cfg.db)).toEqual(cfg);
        for (const [name, vc] of Object.entries(cfg.vehicleClasses)) {
          if (vc.kind !== "DUMP") continue;
          expect(rows.vehicleClasses.find((r) => r.name === name)).toMatchObject({
            nominalTenths: Math.round(vc.nominalTons * 10),
            minTenths: Math.round(vc.minTons! * 10),
            maxTenths: Math.round(vc.maxTons! * 10),
          });
        }
      }),
      { numRuns: 200 },
    );
  }, 60_000);
});

describe("config-rows", () => {
  it("round-trips the fixture config", () => {
    expect(fromRows(toRows(base), base.db)).toEqual(base);
  });

  it("stores tonnage as tenths and money as cents", () => {
    const rows = toRows(base);
    expect(rows.vehicleClasses.find((v) => v.name === "DUMP_TRUCK")).toMatchObject({
      nominalTenths: 160,
      minTenths: 80,
      maxTenths: 240,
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
