// Fixture Configuration (ghostlink-admin-maps Req 14.1, 14.2, 14.6).
// Tests use this instead of the Seed File `config/system-config`, so renaming a call sign or changing a rate in the live
// configuration never breaks a test. It must NOT import the Seed File (tests/design/no-live-config.test.ts, tests/config/fixtures.test.ts).
// Values mirror the Seed File except the call sign names, which are different on purpose (Req 14.2):
//   TD-01, TD-02, TD-03 are dump trucks (DUMP_TRUCK, 8.0-24.0 yd³, nominal 16.0 yd³, low stock 100.0 yd³) and TM-01, TM-02
//   are ready-mix trucks (READY_MIX, nominal 16.0 m³). Dump quantities are cubic yards (haul-cubic-yards Req 14.5, 14.6).
import fc from "fast-check";
import {
  validateConfig,
  type PlantCode,
  type QuarrySiteCode,
  type ResolvedConfig,
  type SystemConfig,
  type TicketStatusLabelKey,
} from "../../config/config-schema";
import { DEFAULT_MAP_BOUNDS } from "../../config/map-bounds";

/** Freezes `value` and every object and array inside it, so a test that mutates the fixture throws. */
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}

const fixture = {
  vehicleClasses: {
    DUMP_TRUCK: { kind: "DUMP", nominalTons: 16, minTons: 8, maxTons: 24 }, // yd³ (haul-cubic-yards Req 14.5)
    READY_MIX: { kind: "READY_MIX", nominalTons: 16 },
  },
  callSigns: {
    "TD-01": { vehicleClass: "DUMP_TRUCK" },
    "TD-02": { vehicleClass: "DUMP_TRUCK" },
    "TD-03": { vehicleClass: "DUMP_TRUCK" },
    "TM-01": { vehicleClass: "READY_MIX" },
    "TM-02": { vehicleClass: "READY_MIX" },
  },
  sites: {
    TAPANA_QTZ: { name: "Tapana Quarry", lat: 10.7117, lon: -61.2419 },
    MARACAS_LMS: { name: "Maracas St. Joseph Quarry", lat: 10.7081, lon: -61.4283 },
    BLOCK_PLANT: { name: "Block Plant", lat: 10.6489, lon: -61.4012 },
    CONCRETE_PLANT_1: { name: "Concrete Plant 1", lat: 10.6602, lon: -61.5115 },
    CONCRETE_PLANT_2: { name: "Concrete Plant 2", lat: 10.5167, lon: -61.4123 },
    CONCRETE_PLANT_3: { name: "Concrete Plant 3", lat: 10.2817, lon: -61.4574 },
    CONCRETE_PLANT_4: { name: "Concrete Plant 4", lat: 10.6407, lon: -61.3951 },
    CONCRETE_PLANT_5: { name: "Concrete Plant 5", lat: 10.5384, lon: -61.3004 },
  },
  savedSites: {
    P_FIXTURE_POUR: { name: "Fixture Pour Site", lat: 10.55, lon: -61.35 },
  },
  map: { bounds: { ...DEFAULT_MAP_BOUNDS } },
  loadingSites: {
    TAPANA_QTZ: { freeMinutes: 60, ratePerMinuteTTD: 5 },
    MARACAS_LMS: { freeMinutes: 60, ratePerMinuteTTD: 5 },
  },
  lowStockTons: {
    BLOCK_PLANT: { QUARTZITE: 100, LIMESTONE: 100 },
    CONCRETE_PLANT_1: { QUARTZITE: 100, LIMESTONE: 100 },
    CONCRETE_PLANT_2: { QUARTZITE: 100, LIMESTONE: 100 },
    CONCRETE_PLANT_3: { QUARTZITE: 100, LIMESTONE: 100 },
    CONCRETE_PLANT_4: { QUARTZITE: 100, LIMESTONE: 100 },
    CONCRETE_PLANT_5: { QUARTZITE: 100, LIMESTONE: 100 },
  },
  hydration: { maxConcreteAgeMin: 90, warningThresholdMin: 30 },
  db: {
    poolSize: 10,
    retryMaxAttempts: 5,
    retryInitialDelayMs: 500,
    retryMaxDelayMs: 10_000,
  },
  transport: {
    reachabilityTimeoutMs: 2000,
    internetSendTimeoutMs: 5000,
    backendBaseUrl: "http://localhost:3000",
    autoResendOutbox: false,
  },
  beacon: {
    movingIntervalSec: 60,
    stationaryIntervalSec: 300,
    stationarySpeedKmh: 5,
    vhfFloorSec: 120,
    maxJitterSec: 15,
    cadQuietPeriodMs: 2000,
    staleAgeSec: 120,
    maxGpsFixAgeSec: 30,
    noContactTimeoutSec: 600,
    positionRetentionDays: 30,
  },
  tickets: {
    retryIntervalSec: 60,
    maxAttempts: 5,
    notesMaxBytes: 120,
    fragmentSizeBytes: 100,
    maxDownlinkBackoffMs: 5000,
    reassemblyTimeoutSec: 600,
    pollIntervalSec: 15,
    maxVolumeM3: 12.0,
  },
  pour: {
    volumeToleranceM3: 0.5,
    siteFreeMinutes: 30,
    siteRatePerMinuteTTD: 5,
    returnReasons: [
      { code: 0x01, name: "CUSTOMER_REFUSED", label: "Customer refused" },
      { code: 0x02, name: "SITE_NOT_READY", label: "Site not ready" },
      { code: 0x03, name: "EXCESS_ORDER", label: "Excess order" },
      { code: 0x04, name: "REJECTED_QUALITY", label: "Rejected, quality" },
      { code: 0x05, name: "HYDRATION_EXPIRED", label: "Hydration expired" },
      { code: 0x06, name: "OTHER", label: "Other" },
    ],
  },
  ui: {
    statusLabels: {
      LOADED: "Loaded",
      EN_ROUTE: "En Route",
      DUMPED_AT_HOPPER: "Dumped at Hopper",
      RETURNING: "Returning",
      ARRIVED_ON_SITE: "Arrived on Site",
      POUR_STARTED: "Pour Started",
      POUR_COMPLETE: "Pour Complete",
      RETURNED_TO_PLANT: "Returned to Plant",
    },
    sunriseLocal: "06:00",
    sunsetLocal: "18:30",
    toNightBelowLux: 10,
    toDayAboveLux: 50,
    themeHoldSec: 5,
    driverVibrationDefault: true,
  },
  server: { radioBufferMaxFrames: 5000, operationalDayOffsetMinutes: -240 },
} satisfies SystemConfig;

/** The Fixture Configuration: typed and deeply frozen. Clone it with `structuredClone` to change it in a test. */
export const testConfig = deepFreeze(fixture);

export default testConfig;

/**
 * A copy of a resolved configuration with the Haul Unit Cutover Time set, for the pre-cutover tests
 * (haul-cubic-yards Req 2.5). `unixSeconds` is compared with the frame timestamp.
 */
export function withHaulUnitCutoverAt(cfg: ResolvedConfig, unixSeconds: number): ResolvedConfig {
  return { ...cfg, derived: { ...cfg.derived, haulUnitCutoverAt: unixSeconds } };
}

// ---- arbConfig: valid configurations for property tests (Req 14.6) ----

const base: SystemConfig = testConfig;
const tenths = (min: number, max: number) => fc.integer({ min, max }).map((n) => n / 10);
const cents = fc.integer({ min: 0, max: 100_000 }).map((n) => n / 100);
const nat = (max: number) => fc.integer({ min: 0, max });
const lat = fc.double({ min: DEFAULT_MAP_BOUNDS.south + 0.01, max: DEFAULT_MAP_BOUNDS.north - 0.01, noNaN: true });
const lon = fc.double({ min: DEFAULT_MAP_BOUNDS.west + 0.01, max: DEFAULT_MAP_BOUNDS.east - 0.01, noNaN: true });

const callSign = fc.stringMatching(/^[A-Z0-9-]{1,8}$/);
const SAVED_CODE = fc.stringMatching(/^[A-Z0-9_]{1,12}$/).map((c) => `P_${c}`);

/** Valid vehicle class sets: 1 to 4 dump classes and 1 to 3 ready-mix classes, in whole tenths of a cubic yard. */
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

/** Valid configs only. Quantities are whole tenths and money whole cents, as validateConfig requires. */
export const arbConfig: fc.Arbitrary<SystemConfig> = classesArb.chain((vehicleClasses) => {
  const names = Object.keys(vehicleClasses);
  const signArb = fc
    .tuple(fc.constantFrom(...names), fc.boolean(), fc.double({ min: 0, max: 1, noNaN: true }), fc.boolean())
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
      reasons: fc.uniqueArray(
        fc.tuple(fc.integer({ min: 1, max: 255 }), fc.stringMatching(/^[A-Za-z0-9 ]{1,32}$/), fc.boolean()),
        { selector: (r) => r[0], maxLength: 12 },
      ),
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
