import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  validateConfig,
  type PlantCode,
  type QuarrySiteCode,
  type SystemConfig,
  type TicketStatusLabelKey,
} from "../../config/config-schema";
import { DEFAULT_MAP_BOUNDS } from "../../config/map-bounds";
import { systemConfig } from "../../config/system-config";
import { ConfigRowsError, fromRows, toRows } from "../../src/server/config/config-rows";

const base = systemConfig as SystemConfig;
const RUNS = { numRuns: 200 };

const tenths = (min: number, max: number) => fc.integer({ min, max }).map((n) => n / 10);
const cents = fc.integer({ min: 0, max: 100_000 }).map((n) => n / 100);
const nat = (max: number) => fc.integer({ min: 0, max });
const lat = fc.double({ min: DEFAULT_MAP_BOUNDS.south + 0.01, max: DEFAULT_MAP_BOUNDS.north - 0.01, noNaN: true });
const lon = fc.double({ min: DEFAULT_MAP_BOUNDS.west + 0.01, max: DEFAULT_MAP_BOUNDS.east - 0.01, noNaN: true });

const callSign = fc.stringMatching(/^[A-Z0-9-]{1,8}$/);
const SAVED_CODE = fc.stringMatching(/^[A-Z0-9_]{1,12}$/).map((c) => `P_${c}`);

/** Valid configs only. Quantities are whole tenths and money whole cents, as validateConfig requires. */
const classesArb = fc
  .record({
    dumps: fc.array(
      fc
        .tuple(tenths(0, 400), tenths(0, 400), tenths(0, 400))
        .map((t) => t.sort((a, b) => a - b))
        .map(([min, nominal, max]) => ({ kind: "DUMP" as const, nominalTons: nominal, minTons: min, maxTons: max })),
      { minLength: 1, maxLength: 4 },
    ),
    mixes: fc.array(
      tenths(0, 400).map((n) => ({ kind: "READY_MIX" as const, nominalTons: n })),
      { minLength: 1, maxLength: 3 },
    ),
  })
  .map(({ dumps, mixes }) => {
    const out: SystemConfig["vehicleClasses"] = {};
    dumps.forEach((d, i) => (out[`DUMP_${i}`] = d));
    mixes.forEach((m, i) => (out[`MIX_${i}`] = m));
    return out;
  });

const configArb: fc.Arbitrary<SystemConfig> = classesArb.chain((vehicleClasses) => {
  const names = Object.keys(vehicleClasses);
  const signArb = fc
    .tuple(
      fc.constantFrom(...names),
      fc.boolean(),
      fc.double({ min: 0, max: 1, noNaN: true }),
      fc.boolean(),
    )
    .map(([cls, withNominal, frac, retired]) => {
      const vc = vehicleClasses[cls];
      const entry: SystemConfig["callSigns"][string] = { vehicleClass: cls };
      if (withNominal) {
        const lo = Math.round((vc.minTons ?? 0) * 10);
        const hi = Math.round((vc.maxTons ?? 400) * 10);
        entry.nominalTons = (lo + Math.round(frac * (hi - lo))) / 10;
      }
      if (retired) entry.retired = true; // absent means not retired, so false is never generated
      return entry;
    });

  return fc
    .record({
      callSigns: fc.dictionary(callSign, signArb, { maxKeys: 6 }),
      siteCoords: fc.array(fc.tuple(lat, lon), { minLength: 8, maxLength: 8 }),
      saved: fc.dictionary(SAVED_CODE, fc.tuple(lat, lon), { maxKeys: 3 }),
      loading: fc.tuple(nat(500), cents, nat(500), cents),
      low: fc.array(fc.tuple(tenths(0, 5000), tenths(0, 5000)), { minLength: 6, maxLength: 6 }),
      hydration: fc.tuple(nat(600), nat(600)),
      transport: fc.record({
        reachabilityTimeoutMs: nat(60_000),
        internetSendTimeoutMs: nat(60_000),
        backendBaseUrl: fc.constantFrom("http://localhost:3000", "http://10.0.0.5:3000"),
        autoResendOutbox: fc.boolean(),
      }),
      beacon: fc.record({
        movingIntervalSec: nat(3600),
        stationaryIntervalSec: nat(3600),
        stationarySpeedKmh: nat(50),
        vhfFloorSec: nat(3600),
        maxJitterSec: nat(120),
        cadQuietPeriodMs: nat(10_000),
        staleAgeSec: nat(3600),
        maxGpsFixAgeSec: nat(600),
        noContactTimeoutSec: nat(7200),
        positionRetentionDays: nat(365),
      }),
      tickets: fc.record({
        retryIntervalSec: nat(600),
        maxAttempts: nat(20),
        notesMaxBytes: fc.integer({ min: 0, max: 255 }),
        fragmentSizeBytes: fc.integer({ min: 16, max: 248 }),
        maxDownlinkBackoffMs: nat(60_000),
        reassemblyTimeoutSec: nat(3600),
        pollIntervalSec: nat(600),
        maxVolumeM3: tenths(0, 300),
      }),
      pour: fc.record({
        volumeToleranceM3: tenths(0, 50),
        siteFreeMinutes: nat(240),
        siteRatePerMinuteTTD: cents,
      }),
      reasons: fc.uniqueArray(fc.tuple(fc.integer({ min: 1, max: 255 }), fc.stringMatching(/^[A-Za-z0-9 ]{1,32}$/), fc.boolean()), {
        selector: (r) => r[0],
        maxLength: 12,
      }),
      labels: fc.stringMatching(/^[A-Za-z][A-Za-z ]{0,30}$/),
      theme: fc.record({
        sunriseLocal: fc.constantFrom("05:30", "06:00", "06:15"),
        sunsetLocal: fc.constantFrom("18:00", "18:30", "19:00"),
        toNightBelowLux: nat(40),
        toDayAboveLux: fc.integer({ min: 41, max: 500 }),
        themeHoldSec: nat(60),
        driverVibrationDefault: fc.boolean(),
      }),
      server: fc.record({
        radioBufferMaxFrames: nat(100_000),
        operationalDayOffsetMinutes: fc.integer({ min: -720, max: 720 }),
      }),
    })
    .map((g): SystemConfig => {
      const siteCodes = Object.keys(base.sites) as Array<keyof SystemConfig["sites"]>;
      const sites = {} as SystemConfig["sites"];
      siteCodes.forEach((code, i) => {
        sites[code] = { name: `Protocol site ${i}`, lat: g.siteCoords[i][0], lon: g.siteCoords[i][1] };
      });
      const savedSites: SystemConfig["savedSites"] = {};
      Object.entries(g.saved).forEach(([code, [la, lo]], i) => {
        savedSites[code] = { name: `Saved site ${i}`, lat: la, lon: lo };
      });
      const quarries = ["TAPANA_QTZ", "MARACAS_LMS"] as const;
      const plants = Object.keys(base.lowStockTons) as PlantCode[];
      const statusLabels = {} as Record<TicketStatusLabelKey, string>;
      for (const k of Object.keys(base.ui.statusLabels) as TicketStatusLabelKey[]) statusLabels[k] = `${g.labels}`;
      return {
        ...structuredClone(base),
        callSigns: g.callSigns,
        vehicleClasses,
        sites,
        savedSites,
        loadingSites: Object.fromEntries([
          [quarries[0], { freeMinutes: g.loading[0], ratePerMinuteTTD: g.loading[1] }],
          [quarries[1], { freeMinutes: g.loading[2], ratePerMinuteTTD: g.loading[3] }],
        ]) as Record<QuarrySiteCode, { freeMinutes: number; ratePerMinuteTTD: number }>,
        lowStockTons: Object.fromEntries(
          plants.map((p, i) => [p, { QUARTZITE: g.low[i][0], LIMESTONE: g.low[i][1] }]),
        ) as Record<PlantCode, { QUARTZITE: number; LIMESTONE: number }>,
        hydration: { maxConcreteAgeMin: g.hydration[0], warningThresholdMin: g.hydration[1] },
        transport: g.transport,
        beacon: g.beacon,
        tickets: g.tickets,
        pour: {
          ...g.pour,
          returnReasons: g.reasons
            .sort((a, b) => a[0] - b[0])
            .map(([code, label, retired]) => ({
              code,
              name: `REASON_${code}`,
              label,
              ...(retired ? { retired: true } : {}),
            })),
        },
        ui: { statusLabels, ...g.theme },
        server: g.server,
      };
    })
    .filter((c) => validateConfig(c).valid);
});

// Feature: ghostlink-admin-maps, Property 1: Configuration storage round trip
// **Validates: Requirements 1.9**
describe("Feature: ghostlink-admin-maps, Property 1: Configuration storage round trip", () => {
  it("fromRows(toRows(config)) equals the config", () => {
    fc.assert(
      fc.property(configArb, (cfg) => {
        expect(fromRows(toRows(cfg), cfg.db)).toEqual(cfg);
      }),
      RUNS,
    );
  }, 60_000); // property run; parallel load can exceed the 5 s default

  it("toRows(fromRows(rows)) equals the rows, in the same order", () => {
    fc.assert(
      fc.property(configArb, (cfg) => {
        const rows = toRows(cfg);
        expect(toRows(fromRows(rows, cfg.db))).toEqual(rows);
      }),
      RUNS,
    );
  }, 60_000); // property run; parallel load can exceed the 5 s default
});

describe("config-rows", () => {
  it("round-trips the seed config", () => {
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
    expect(toRows(cfg).callSigns.map((r) => r.callSign)).toEqual(["DUMP-01", "DUMP-02", "MIX-01", "MIX-02", "TEF-5690"]);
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
