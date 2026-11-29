// Types and runtime validation for the System Configuration (Req 13).
// This file must stay free of credentials and runtime side effects.
import { isValidCallSign } from "../src/protocol/call-sign";
import { inBounds, type MapBounds } from "./map-bounds";

export type { MapBounds };

export type QuarrySiteCode = "TAPANA_QTZ" | "MARACAS_LMS";
export type PlantCode =
  | "BLOCK_PLANT"
  | "CONCRETE_PLANT_1"
  | "CONCRETE_PLANT_2"
  | "CONCRETE_PLANT_3"
  | "CONCRETE_PLANT_4"
  | "CONCRETE_PLANT_5";
export type SiteCode = QuarrySiteCode | PlantCode;

export const SITE_CODES: readonly SiteCode[] = [
  "TAPANA_QTZ",
  "MARACAS_LMS",
  "BLOCK_PLANT",
  "CONCRETE_PLANT_1",
  "CONCRETE_PLANT_2",
  "CONCRETE_PLANT_3",
  "CONCRETE_PLANT_4",
  "CONCRETE_PLANT_5",
];
export const PLANT_CODES: readonly PlantCode[] = SITE_CODES.filter(
  (c): c is PlantCode => c !== "TAPANA_QTZ" && c !== "MARACAS_LMS",
);

export type TicketStatusLabelKey =
  | "LOADED"
  | "EN_ROUTE"
  | "DUMPED_AT_HOPPER"
  | "RETURNING"
  | "ARRIVED_ON_SITE"
  | "POUR_STARTED"
  | "POUR_COMPLETE"
  | "RETURNED_TO_PLANT";

export interface ReturnReason {
  code: number;
  name: string;
  label: string;
  /** Retired reasons stay valid for history but are not offered for new use (Req 6.4). */
  retired?: boolean;
}

/** A Saved Pour Site (kind POUR_SITE). The record key is its permanent code (Req 4.9). */
export interface SavedSite {
  name: string;
  lat: number;
  lon: number;
}

export interface SystemConfig {
  callSigns: Record<string, { vehicleClass: string; nominalTons?: number; retired?: boolean }>; // 13.1, 13.21
  vehicleClasses: Record<
    string,
    { kind: "DUMP" | "READY_MIX"; nominalTons: number; minTons?: number; maxTons?: number }
  >;
  sites: Record<SiteCode, { name: string; lat: number; lon: number }>; // 13.7
  savedSites: Record<string, SavedSite>; // Saved Pour Sites
  map: { bounds: MapBounds }; // Req 7.9
  loadingSites: Record<QuarrySiteCode, { freeMinutes: number; ratePerMinuteTTD: number }>; // 13.2
  lowStockTons: Record<PlantCode, { QUARTZITE: number; LIMESTONE: number }>; // 13.3
  hydration: { maxConcreteAgeMin: number; warningThresholdMin: number }; // 13.4
  db: {
    poolSize: number;
    retryMaxAttempts: number;
    retryInitialDelayMs: number;
    retryMaxDelayMs: number;
  }; // 13.8
  transport: {
    reachabilityTimeoutMs: number; // 13.11
    internetSendTimeoutMs: number; // 13.12
    backendBaseUrl: string; // 13.13
    autoResendOutbox: boolean; // 13.14
  };
  beacon: {
    movingIntervalSec: number; // 13.15
    stationaryIntervalSec: number;
    stationarySpeedKmh: number;
    vhfFloorSec: number; // 13.16
    maxJitterSec: number; // 13.17
    cadQuietPeriodMs: number; // 13.17, 13.24
    staleAgeSec: number; // 13.18
    maxGpsFixAgeSec: number;
    noContactTimeoutSec: number; // 13.19
    positionRetentionDays: number; // 13.20
  };
  tickets: {
    retryIntervalSec: number; // 13.22
    maxAttempts: number;
    notesMaxBytes: number;
    fragmentSizeBytes: number;
    maxDownlinkBackoffMs: number; // 13.23
    reassemblyTimeoutSec: number;
    pollIntervalSec: number;
    maxVolumeM3: number;
  };
  pour: {
    volumeToleranceM3: number; // 13.25
    siteFreeMinutes: number; // 13.27
    siteRatePerMinuteTTD: number;
    returnReasons: ReturnReason[]; // 13.26, never lists 0x00
  };
  server: { radioBufferMaxFrames: number; operationalDayOffsetMinutes: number };
  ui: UiConfig; // Req 45.4, 47.3, 48.3
}

export interface UiConfig {
  statusLabels: Record<TicketStatusLabelKey, string>;
  /** Local time `HH:mm` (America/Port_of_Spain). */
  sunriseLocal: string;
  sunsetLocal: string;
  /** Switch to the night theme below this ambient light level (lux). */
  toNightBelowLux: number;
  /** Switch to the day theme above this ambient light level (lux). */
  toDayAboveLux: number;
  /** Seconds a new theme condition must hold before the theme switches. */
  themeHoldSec: number;
  driverVibrationDefault: boolean;
}

export const TICKET_STATUS_LABEL_KEYS: readonly TicketStatusLabelKey[] = [
  "LOADED",
  "EN_ROUTE",
  "DUMPED_AT_HOPPER",
  "RETURNING",
  "ARRIVED_ON_SITE",
  "POUR_STARTED",
  "POUR_COMPLETE",
  "RETURNED_TO_PLANT",
];

/** Dump classes beyond this have no distinct map marker shape. */
export const MAX_DUMP_VEHICLE_CLASSES = 4;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Subset of the config served by `GET /api/config` (task 11.3) that includes the `ui` block. */
export function uiPublicConfig(cfg: SystemConfig): { ui: UiConfig } {
  return { ui: structuredClone(cfg.ui) };
}

/** A validated config plus values derived once at load time. */
export type ResolvedConfig = SystemConfig & {
  derived: {
    /** `Math.round(pour.volumeToleranceM3 * 10)`; use for all volume comparisons. */
    volumeToleranceTenths: number;
    /**
     * Unix seconds of `cfg_meta.haul_unit_cutover_at`, the instant migration 0005 ran (haul-cubic-yards Req 2.5, 9.2).
     * Undefined for the Seed File and snapshot sources and for a database that has not run 0005.
     */
    haulUnitCutoverAt: number | undefined;
  };
};

export type ValidationResult =
  | { valid: true; config: ResolvedConfig; errors: [] }
  | { valid: false; errors: string[] };

const CREDENTIAL_KEY =
  /^(password|passwd|pwd|secret|credentials?|api_?key|access_?key|auth_?token|token|user|username|db_?user|db_?password|mysql_?\w*|pin|admin_?pin|setup_?code|salt|password_?hash|session_?token)$/i;

const RECORD_PARTS = new Set(["callSigns", "sites", "savedSites", "vehicleClasses", "loadingSites", "lowStockTons"]);

function findCredentialKeys(value: unknown, path: string, out: string[], depth = 0): void {
  if (value === null || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const p = path ? `${path}.${key}` : key;
    // Keys of code-keyed records are user data (call signs, site codes), so only their values are scanned.
    const isRecordEntry = depth === 1 && RECORD_PARTS.has(path);
    if (!isRecordEntry && (CREDENTIAL_KEY.test(key) || /password/i.test(key))) out.push(p);
    findCredentialKeys(child, p, out, depth + 1);
  }
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * True when `v` is a whole number of 1/`scale` units (scale 10 = tenths, 100 = hundredths)
 * within floating-point noise, so 0.30000000000000004 passes as 0.3. The value is scaled to
 * integer units and compared with a tolerance relative to its magnitude; nothing is rounded.
 */
function isMultipleOf(v: number, scale: 10 | 100): boolean {
  const scaled = v * scale;
  return Math.abs(scaled - Math.round(scaled)) <= 1e-9 * Math.max(1, Math.abs(scaled));
}

const SAVED_SITE_CODE = /^[A-Z0-9_]{1,32}$/;
const SITE_NAME_MAX = 64;
const RETURN_REASON_LABEL_MAX = 32;

/**
 * Runtime validation (Req 13.9, 13.21-13.22, 13.25-13.27, design "System Configuration").
 * Never throws for bad content; returns the list of problems.
 */
/** Unit named in validation messages: dump classes hold cubic yards, ready-mix cubic metres (haul-cubic-yards Req 8.4, 8.10). */
function volumeUnit(kind: "DUMP" | "READY_MIX" | undefined): string {
  return kind === "READY_MIX" ? "m³" : "yd³";
}

export function validateConfig(input: SystemConfig): ValidationResult {
  const errors: string[] = [];
  const cfg = input;

  if (cfg === null || typeof cfg !== "object") {
    return { valid: false, errors: ["config is not an object"] };
  }

  const creds: string[] = [];
  findCredentialKeys(cfg, "", creds);
  for (const p of creds) errors.push(`credential key not allowed in config: ${p}`);

  // Vehicle classes and nominal load: dump values are yd³, ready-mix m³ (13.1, 13.21; haul-cubic-yards Req 8.1-8.4)
  const classes = cfg.vehicleClasses ?? {};
  for (const [name, vc] of Object.entries(classes)) {
    if (!isNum(vc.nominalTons) || vc.nominalTons < 0) {
      errors.push(`vehicleClasses.${name}.nominalTons must be a non-negative number in ${volumeUnit(vc.kind)}`);
      continue;
    }
    if (vc.kind === "DUMP") {
      if (!isNum(vc.minTons) || !isNum(vc.maxTons)) {
        errors.push(`vehicleClasses.${name} (DUMP) must define minTons and maxTons in yd³`);
        continue;
      }
      if (vc.minTons > vc.maxTons) errors.push(`vehicleClasses.${name}.minTons exceeds maxTons (both in yd³)`);
    }
    if (isNum(vc.minTons) && vc.nominalTons < vc.minTons) {
      errors.push(`vehicleClasses.${name}.nominalTons is below minTons (both in ${volumeUnit(vc.kind)})`);
    }
    if (isNum(vc.maxTons) && vc.nominalTons > vc.maxTons) {
      errors.push(`vehicleClasses.${name}.nominalTons is above maxTons (both in ${volumeUnit(vc.kind)})`);
    }
  }
  for (const [sign, cs] of Object.entries(cfg.callSigns ?? {})) {
    const vc = classes[cs.vehicleClass];
    if (!vc) {
      errors.push(`callSigns.${sign} references unknown vehicle class ${cs.vehicleClass}`);
      continue;
    }
    if (cs.nominalTons !== undefined) {
      if (!isNum(cs.nominalTons)) {
        errors.push(`callSigns.${sign}.nominalTons must be a number in ${volumeUnit(vc.kind)}`);
      } else {
        if (isNum(vc.minTons) && cs.nominalTons < vc.minTons) {
          errors.push(`callSigns.${sign}.nominalTons is below the class minTons (both in yd³)`);
        }
        if (isNum(vc.maxTons) && cs.nominalTons > vc.maxTons) {
          errors.push(`callSigns.${sign}.nominalTons is above the class maxTons (both in yd³)`);
        }
      }
    }
  }

  // Tickets (13.22)
  const t = cfg.tickets;
  if (!t || !Number.isInteger(t.fragmentSizeBytes) || t.fragmentSizeBytes < 16 || t.fragmentSizeBytes > 248) {
    errors.push("tickets.fragmentSizeBytes must be an integer from 16 to 248");
  }
  if (!t || !Number.isInteger(t.notesMaxBytes) || t.notesMaxBytes < 0 || t.notesMaxBytes > 255) {
    errors.push("tickets.notesMaxBytes must be an integer from 0 to 255");
  }

  // Pour (13.25-13.27)
  const pour = cfg.pour;
  if (!pour) {
    errors.push("pour block is missing");
  } else {
    if (!isNum(pour.volumeToleranceM3) || pour.volumeToleranceM3 < 0) {
      errors.push("pour.volumeToleranceM3 must be a non-negative number");
    }
    if (!isNum(pour.siteFreeMinutes) || pour.siteFreeMinutes < 0) {
      errors.push("pour.siteFreeMinutes must be a non-negative number");
    }
    if (!isNum(pour.siteRatePerMinuteTTD) || pour.siteRatePerMinuteTTD < 0) {
      errors.push("pour.siteRatePerMinuteTTD must be a non-negative number");
    }
    const seen = new Set<number>();
    for (const r of pour.returnReasons ?? []) {
      if (!Number.isInteger(r.code) || r.code <= 0x00 || r.code > 0xff) {
        errors.push(`pour.returnReasons code ${String(r.code)} must be an integer from 0x01 to 0xFF`);
      } else if (seen.has(r.code)) {
        errors.push(`pour.returnReasons has duplicate code ${r.code}`);
      }
      seen.add(r.code);
    }
  }

  // Loading site free time and rate (13.2) must not be negative either.
  for (const [site, ls] of Object.entries(cfg.loadingSites ?? {})) {
    if (!isNum(ls.freeMinutes) || ls.freeMinutes < 0) {
      errors.push(`loadingSites.${site}.freeMinutes must be a non-negative number`);
    }
    if (!isNum(ls.ratePerMinuteTTD) || ls.ratePerMinuteTTD < 0) {
      errors.push(`loadingSites.${site}.ratePerMinuteTTD must be a non-negative number`);
    }
  }

  // Dump classes need a distinct map marker shape each (Req 45.4)
  const dumpCount = Object.values(classes).filter((vc) => vc.kind === "DUMP").length;
  if (dumpCount > MAX_DUMP_VEHICLE_CLASSES) {
    errors.push(
      `vehicleClasses has ${dumpCount} dump classes; at most ${MAX_DUMP_VEHICLE_CLASSES} are allowed (no distinct map marker shape for more)`,
    );
  }

  // Haul volume and ready-mix volume are multiples of 0.1, rates multiples of 0.01 (Req 1.1).
  const tenths = (label: string, v: unknown, unit?: string): void => {
    if (isNum(v) && !isMultipleOf(v, 10)) errors.push(`${label} must be a multiple of 0.1${unit ? ` ${unit}` : ""}`);
  };
  const hundredths = (label: string, v: unknown): void => {
    if (isNum(v) && !isMultipleOf(v, 100)) errors.push(`${label} must be a multiple of 0.01`);
  };
  for (const [name, vc] of Object.entries(classes)) {
    tenths(`vehicleClasses.${name}.nominalTons`, vc.nominalTons, volumeUnit(vc.kind));
    tenths(`vehicleClasses.${name}.minTons`, vc.minTons, "yd³");
    tenths(`vehicleClasses.${name}.maxTons`, vc.maxTons, "yd³");
  }
  for (const [sign, cs] of Object.entries(cfg.callSigns ?? {})) {
    tenths(`callSigns.${sign}.nominalTons`, cs.nominalTons, volumeUnit(classes[cs.vehicleClass]?.kind));
  }
  tenths("tickets.maxVolumeM3", cfg.tickets?.maxVolumeM3);
  tenths("pour.volumeToleranceM3", cfg.pour?.volumeToleranceM3);
  hundredths("pour.siteRatePerMinuteTTD", cfg.pour?.siteRatePerMinuteTTD);
  for (const [site, ls] of Object.entries(cfg.loadingSites ?? {})) {
    hundredths(`loadingSites.${site}.ratePerMinuteTTD`, ls.ratePerMinuteTTD);
  }
  for (const [site, ls] of Object.entries(cfg.lowStockTons ?? {})) {
    tenths(`lowStockTons.${site}.QUARTZITE`, ls.QUARTZITE, "yd³");
    tenths(`lowStockTons.${site}.LIMESTONE`, ls.LIMESTONE, "yd³");
  }

  // Call sign pattern (Req 5.1)
  for (const sign of Object.keys(cfg.callSigns ?? {})) {
    if (!isValidCallSign(sign)) {
      errors.push(`callSigns.${sign} must be 1 to 8 characters of A-Z, 0-9 and hyphen`);
    }
  }

  // Map Bounds (Req 7.9)
  const bounds = cfg.map?.bounds;
  let boundsOk = false;
  if (!bounds || ![bounds.west, bounds.south, bounds.east, bounds.north].every(isNum)) {
    errors.push("map.bounds must define numeric west, south, east and north");
  } else {
    boundsOk = true;
    if (bounds.west >= bounds.east) {
      errors.push("map.bounds.west must be less than map.bounds.east");
      boundsOk = false;
    }
    if (bounds.south >= bounds.north) {
      errors.push("map.bounds.south must be less than map.bounds.north");
      boundsOk = false;
    }
    if (bounds.south < -90 || bounds.north > 90 || bounds.west < -180 || bounds.east > 180) {
      errors.push("map.bounds must lie within latitude -90 to 90 and longitude -180 to 180");
      boundsOk = false;
    }
  }

  // Sites and Saved Pour Sites (Req 4.9, 4.10)
  const siteNames = new Map<string, string>();
  const checkSite = (part: string, code: string, s: { name: string; lat: number; lon: number }): void => {
    const label = `${part}.${code}`;
    if (typeof s?.name !== "string" || s.name.trim().length < 1 || s.name.length > SITE_NAME_MAX) {
      errors.push(`${label}.name must be 1 to ${SITE_NAME_MAX} characters`);
    } else {
      const key = s.name.trim().toLowerCase();
      const other = siteNames.get(key);
      if (other) errors.push(`${label}.name duplicates the name of ${other} (names are compared ignoring case)`);
      else siteNames.set(key, label);
    }
    if (!isNum(s?.lat) || s.lat < -90 || s.lat > 90) {
      errors.push(`${label}.lat must be a number from -90 to 90`);
    }
    if (!isNum(s?.lon) || s.lon < -180 || s.lon > 180) {
      errors.push(`${label}.lon must be a number from -180 to 180`);
    } else if (boundsOk && isNum(s.lat) && !inBounds(s.lat, s.lon, bounds as MapBounds)) {
      errors.push(`${label} is outside map.bounds`);
    }
  };
  for (const [code, s] of Object.entries(cfg.sites ?? {})) checkSite("sites", code, s);
  for (const [code, s] of Object.entries(cfg.savedSites ?? {})) {
    if (!SAVED_SITE_CODE.test(code)) {
      errors.push(`savedSites.${code} code must match ^[A-Z0-9_]{1,32}$`);
    } else if (code in (cfg.sites ?? {})) {
      errors.push(`savedSites.${code} code is already used by a protocol site`);
    }
    checkSite("savedSites", code, s);
  }

  // Return Reason label (Req 6.1)
  for (const r of cfg.pour?.returnReasons ?? []) {
    if (typeof r.label !== "string" || r.label.length < 1 || r.label.length > RETURN_REASON_LABEL_MAX) {
      errors.push(`pour.returnReasons code ${String(r.code)} label must be 1 to ${RETURN_REASON_LABEL_MAX} characters`);
    }
  }

  // UI (Req 45.4, 47.3, 48.3)
  const ui = cfg.ui;
  if (!ui || typeof ui !== "object") {
    errors.push("ui block is missing");
  } else {
    for (const key of TICKET_STATUS_LABEL_KEYS) {
      const label = ui.statusLabels?.[key];
      if (typeof label !== "string" || label.trim() === "") {
        errors.push(`ui.statusLabels.${key} is missing`);
      }
    }
    for (const key of ["sunriseLocal", "sunsetLocal"] as const) {
      if (typeof ui[key] !== "string" || !HHMM.test(ui[key])) {
        errors.push(`ui.${key} must be a time in HH:mm format`);
      }
    }
    if (!isNum(ui.toNightBelowLux) || !isNum(ui.toDayAboveLux) || ui.toNightBelowLux >= ui.toDayAboveLux) {
      errors.push("ui.toNightBelowLux must be below ui.toDayAboveLux");
    }
    if (!isNum(ui.themeHoldSec) || ui.themeHoldSec < 0) {
      errors.push("ui.themeHoldSec must be a non-negative number");
    }
    if (typeof ui.driverVibrationDefault !== "boolean") {
      errors.push("ui.driverVibrationDefault must be a boolean");
    }
  }

  if (errors.length > 0) return { valid: false, errors };

  return {
    valid: true,
    errors: [],
    config: {
      ...cfg,
      derived: { volumeToleranceTenths: Math.round(cfg.pour.volumeToleranceM3 * 10), haulUnitCutoverAt: undefined },
    },
  };
}
