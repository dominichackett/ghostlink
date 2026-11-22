// Types and runtime validation for the System Configuration (Req 13).
// This file must stay free of credentials and runtime side effects.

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
}

export interface SystemConfig {
  callSigns: Record<string, { vehicleClass: string; nominalTons?: number }>; // 13.1, 13.21
  vehicleClasses: Record<
    string,
    { kind: "DUMP" | "READY_MIX"; nominalTons: number; minTons?: number; maxTons?: number }
  >;
  sites: Record<SiteCode, { name: string; lat: number; lon: number }>; // 13.7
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
  };
};

export type ValidationResult =
  | { valid: true; config: ResolvedConfig; errors: [] }
  | { valid: false; errors: string[] };

const CREDENTIAL_KEY =
  /^(password|passwd|pwd|secret|credentials?|api_?key|access_?key|auth_?token|token|user|username|db_?user|db_?password|mysql_?\w*)$/i;

function findCredentialKeys(value: unknown, path: string, out: string[]): void {
  if (value === null || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const p = path ? `${path}.${key}` : key;
    if (CREDENTIAL_KEY.test(key) || /password/i.test(key)) out.push(p);
    findCredentialKeys(child, p, out);
  }
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * Runtime validation (Req 13.9, 13.21-13.22, 13.25-13.27, design "System Configuration").
 * Never throws for bad content; returns the list of problems.
 */
export function validateConfig(input: SystemConfig): ValidationResult {
  const errors: string[] = [];
  const cfg = input;

  if (cfg === null || typeof cfg !== "object") {
    return { valid: false, errors: ["config is not an object"] };
  }

  const creds: string[] = [];
  findCredentialKeys(cfg, "", creds);
  for (const p of creds) errors.push(`credential key not allowed in config: ${p}`);

  // Vehicle classes and nominal tonnage (13.1, 13.21)
  const classes = cfg.vehicleClasses ?? {};
  for (const [name, vc] of Object.entries(classes)) {
    if (!isNum(vc.nominalTons) || vc.nominalTons < 0) {
      errors.push(`vehicleClasses.${name}.nominalTons must be a non-negative number`);
      continue;
    }
    if (vc.kind === "DUMP") {
      if (!isNum(vc.minTons) || !isNum(vc.maxTons)) {
        errors.push(`vehicleClasses.${name} (DUMP) must define minTons and maxTons`);
        continue;
      }
      if (vc.minTons > vc.maxTons) errors.push(`vehicleClasses.${name}: minTons exceeds maxTons`);
    }
    if (isNum(vc.minTons) && vc.nominalTons < vc.minTons) {
      errors.push(`vehicleClasses.${name}.nominalTons is below minTons`);
    }
    if (isNum(vc.maxTons) && vc.nominalTons > vc.maxTons) {
      errors.push(`vehicleClasses.${name}.nominalTons is above maxTons`);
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
        errors.push(`callSigns.${sign}.nominalTons must be a number`);
      } else {
        if (isNum(vc.minTons) && cs.nominalTons < vc.minTons) {
          errors.push(`callSigns.${sign}.nominalTons is below the class minTons`);
        }
        if (isNum(vc.maxTons) && cs.nominalTons > vc.maxTons) {
          errors.push(`callSigns.${sign}.nominalTons is above the class maxTons`);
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
      derived: { volumeToleranceTenths: Math.round(cfg.pour.volumeToleranceM3 * 10) },
    },
  };
}
