// System Configuration (Req 13). No credentials belong here: the MySQL host,
// port, user and password come from environment variables only (Req 13.9, 13.10).
// Site coordinates are approximate and should be surveyed before production use.
//
// Seed File (ghostlink-admin-maps Req 1.5, 1.8, 2.1). It is copied into the database once, on the first connect to an
// empty database. After that the database is the source of truth: editing this file changes nothing, not even after a
// restart. Change the configuration in Settings (/dashboard/settings) instead. Only the `db` block is still read from
// here, at every start (docs/local-mysql.md).
import type { SystemConfig } from "./config-schema";
import { DEFAULT_MAP_BOUNDS } from "./map-bounds";

export const systemConfig = {
  vehicleClasses: {
    // Placeholder dump truck values in yd³ (haul-cubic-yards Req 8.6). Set the real values in Settings.
    DUMP_TRUCK: { kind: "DUMP", nominalTons: 16, minTons: 8, maxTons: 24 },
    READY_MIX: { kind: "READY_MIX", nominalTons: 16 },
  },
  callSigns: {
    "DUMP-01": { vehicleClass: "DUMP_TRUCK" },
    "DUMP-02": { vehicleClass: "DUMP_TRUCK" },
    "TEF-5690": { vehicleClass: "DUMP_TRUCK" },
    "MIX-01": { vehicleClass: "READY_MIX" },
    "MIX-02": { vehicleClass: "READY_MIX" },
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
  savedSites: {},
  map: { bounds: DEFAULT_MAP_BOUNDS },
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

export default systemConfig;
