// Pure mapping between the System Configuration and its database rows (Req 1.2, 1.9).
// Tonnage and volume are stored as integer tenths and money as integer cents, rounded with Math.round.
// Rows are produced in a stable order (sorted by key, return reasons by code) so equal configs give equal rows.
// No I/O and no imports of the live config file.
import {
  PLANT_CODES,
  SITE_CODES,
  TICKET_STATUS_LABEL_KEYS,
  type PlantCode,
  type QuarrySiteCode,
  type ReturnReason,
  type SavedSite,
  type SiteCode,
  type SystemConfig,
  type TicketStatusLabelKey,
} from "../../../config/config-schema";

export type Aggregate = "QUARTZITE" | "LIMESTONE";
export type SiteKind = "QUARRY" | "PLANT" | "POUR_SITE";

export interface VehicleClassRow {
  name: string;
  kind: "DUMP" | "READY_MIX";
  nominalTenths: number;
  minTenths: number | null;
  maxTenths: number | null;
}
export interface CallSignRow {
  callSign: string;
  vehicleClass: string;
  nominalTenths: number | null;
  retired: boolean;
  /** Not part of SystemConfig. `toRows` writes null and the repo stamps it when a row is retired. */
  retiredAt: Date | null;
}
export interface SiteRow {
  code: string;
  kind: SiteKind;
  name: string;
  lat: number;
  lon: number;
}
export interface LoadingSiteRow {
  siteCode: string;
  freeMinutes: number;
  rateCents: number;
}
export interface LowStockRow {
  plantCode: string;
  aggregate: Aggregate;
  tenths: number;
}
export interface HydrationRow {
  maxAgeMin: number;
  warningThresholdMin: number;
}
export interface TransportRow {
  reachabilityTimeoutMs: number;
  internetSendTimeoutMs: number;
  backendBaseUrl: string;
  autoResendOutbox: boolean;
}
export type BeaconRow = SystemConfig["beacon"];
export interface TicketsRow {
  retryIntervalSec: number;
  maxAttempts: number;
  notesMaxBytes: number;
  fragmentSizeBytes: number;
  maxDownlinkBackoffMs: number;
  reassemblyTimeoutSec: number;
  pollIntervalSec: number;
  maxVolumeTenths: number;
}
export interface PourRow {
  volumeToleranceTenths: number;
  siteFreeMinutes: number;
  siteRateCents: number;
}
export interface ReturnReasonRow {
  code: number;
  name: string;
  label: string;
  retired: boolean;
  /** Not part of SystemConfig. See `CallSignRow.retiredAt`. */
  retiredAt: Date | null;
}
export interface StatusLabelRow {
  statusKey: TicketStatusLabelKey;
  label: string;
}
export interface ThemeRow {
  sunriseLocal: string;
  sunsetLocal: string;
  toNightBelowLux: number;
  toDayAboveLux: number;
  themeHoldSec: number;
  driverVibrationDefault: boolean;
}
export interface ServerRow {
  radioBufferMaxFrames: number;
  operationalDayOffsetMinutes: number;
}
export interface MapRow {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** One entry per `cfg_*` table (except `cfg_meta` and `cfg_audit`). Singleton tables hold one object. */
export interface ConfigRows {
  vehicleClasses: VehicleClassRow[];
  callSigns: CallSignRow[];
  sites: SiteRow[];
  loadingSites: LoadingSiteRow[];
  lowStock: LowStockRow[];
  hydration: HydrationRow;
  transport: TransportRow;
  beacon: BeaconRow;
  tickets: TicketsRow;
  pour: PourRow;
  returnReasons: ReturnReasonRow[];
  statusLabels: StatusLabelRow[];
  theme: ThemeRow;
  server: ServerRow;
  map: MapRow;
}

/** Rows that cannot be mapped to a config (a missing singleton row, an unknown site code). */
export class ConfigRowsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigRowsError";
  }
}

const toTenths = (v: number): number => Math.round(v * 10);
const fromTenths = (n: number): number => n / 10;
const toCents = (v: number): number => Math.round(v * 100);
const fromCents = (n: number): number => n / 100;
const optTenths = (v: number | undefined): number | null => (v === undefined ? null : toTenths(v));

/** Code-unit order, independent of locale. */
const byKey = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const sortedEntries = <T>(rec: Record<string, T>): Array<[string, T]> =>
  Object.entries(rec ?? {}).sort(([a], [b]) => byKey(a, b));

const QUARRY_CODES: readonly string[] = ["TAPANA_QTZ", "MARACAS_LMS"];
const AGGREGATES: readonly Aggregate[] = ["QUARTZITE", "LIMESTONE"];

/** Convert a config to rows. The `db` block is Bootstrap Settings and is not stored. */
export function toRows(config: SystemConfig): ConfigRows {
  const sites: SiteRow[] = [
    ...sortedEntries(config.sites).map(([code, s]): SiteRow => ({
      code,
      kind: QUARRY_CODES.includes(code) ? "QUARRY" : "PLANT",
      name: s.name,
      lat: s.lat,
      lon: s.lon,
    })),
    ...sortedEntries(config.savedSites ?? {}).map(([code, s]): SiteRow => ({
      code,
      kind: "POUR_SITE",
      name: s.name,
      lat: s.lat,
      lon: s.lon,
    })),
  ].sort((a, b) => byKey(a.code, b.code));

  const lowStock: LowStockRow[] = [];
  for (const [plantCode, lv] of sortedEntries(config.lowStockTons)) {
    for (const aggregate of AGGREGATES) {
      lowStock.push({ plantCode, aggregate, tenths: toTenths(lv[aggregate]) });
    }
  }

  const labels = config.ui.statusLabels;
  return {
    vehicleClasses: sortedEntries(config.vehicleClasses).map(([name, vc]) => ({
      name,
      kind: vc.kind,
      nominalTenths: toTenths(vc.nominalTons),
      minTenths: optTenths(vc.minTons),
      maxTenths: optTenths(vc.maxTons),
    })),
    callSigns: sortedEntries(config.callSigns).map(([callSign, cs]) => ({
      callSign,
      vehicleClass: cs.vehicleClass,
      nominalTenths: optTenths(cs.nominalTons),
      retired: cs.retired === true,
      retiredAt: null,
    })),
    sites,
    loadingSites: sortedEntries(config.loadingSites).map(([siteCode, ls]) => ({
      siteCode,
      freeMinutes: ls.freeMinutes,
      rateCents: toCents(ls.ratePerMinuteTTD),
    })),
    lowStock,
    hydration: {
      maxAgeMin: config.hydration.maxConcreteAgeMin,
      warningThresholdMin: config.hydration.warningThresholdMin,
    },
    transport: { ...pick(config.transport, TRANSPORT_KEYS) },
    beacon: { ...pick(config.beacon, BEACON_KEYS) },
    tickets: {
      retryIntervalSec: config.tickets.retryIntervalSec,
      maxAttempts: config.tickets.maxAttempts,
      notesMaxBytes: config.tickets.notesMaxBytes,
      fragmentSizeBytes: config.tickets.fragmentSizeBytes,
      maxDownlinkBackoffMs: config.tickets.maxDownlinkBackoffMs,
      reassemblyTimeoutSec: config.tickets.reassemblyTimeoutSec,
      pollIntervalSec: config.tickets.pollIntervalSec,
      maxVolumeTenths: toTenths(config.tickets.maxVolumeM3),
    },
    pour: {
      volumeToleranceTenths: toTenths(config.pour.volumeToleranceM3),
      siteFreeMinutes: config.pour.siteFreeMinutes,
      siteRateCents: toCents(config.pour.siteRatePerMinuteTTD),
    },
    returnReasons: [...config.pour.returnReasons]
      .sort((a, b) => a.code - b.code)
      .map((r) => ({
        code: r.code,
        name: r.name,
        label: r.label,
        retired: r.retired === true,
        retiredAt: null,
      })),
    statusLabels: TICKET_STATUS_LABEL_KEYS.filter((k) => labels[k] !== undefined).map((statusKey) => ({
      statusKey,
      label: labels[statusKey],
    })),
    theme: {
      sunriseLocal: config.ui.sunriseLocal,
      sunsetLocal: config.ui.sunsetLocal,
      toNightBelowLux: config.ui.toNightBelowLux,
      toDayAboveLux: config.ui.toDayAboveLux,
      themeHoldSec: config.ui.themeHoldSec,
      driverVibrationDefault: config.ui.driverVibrationDefault,
    },
    server: {
      radioBufferMaxFrames: config.server.radioBufferMaxFrames,
      operationalDayOffsetMinutes: config.server.operationalDayOffsetMinutes,
    },
    map: {
      west: config.map.bounds.west,
      south: config.map.bounds.south,
      east: config.map.bounds.east,
      north: config.map.bounds.north,
    },
  };
}

const TRANSPORT_KEYS = ["reachabilityTimeoutMs", "internetSendTimeoutMs", "backendBaseUrl", "autoResendOutbox"] as const;
const BEACON_KEYS = [
  "movingIntervalSec", "stationaryIntervalSec", "stationarySpeedKmh", "vhfFloorSec", "maxJitterSec",
  "cadQuietPeriodMs", "staleAgeSec", "maxGpsFixAgeSec", "noContactTimeoutSec", "positionRetentionDays",
] as const;

function pick<T extends object, K extends keyof T>(src: T, keys: readonly K[]): Pick<T, K> {
  const out = {} as Pick<T, K>;
  for (const k of keys) out[k] = src[k];
  return out;
}

/**
 * Build a config from rows. `db` is the Bootstrap Settings block, which is not stored, so the caller supplies it.
 * Throws `ConfigRowsError` for rows that cannot be placed. Value rules stay with `validateConfig`.
 */
export function fromRows(rows: ConfigRows, db: SystemConfig["db"]): SystemConfig {
  const protocolSites: Record<string, SystemConfig["sites"][SiteCode]> = {};
  const savedSites: Record<string, SavedSite> = {};
  for (const r of [...rows.sites].sort((a, b) => byKey(a.code, b.code))) {
    const site = { name: r.name, lat: r.lat, lon: r.lon };
    const isProtocol = (SITE_CODES as readonly string[]).includes(r.code);
    if (r.kind === "POUR_SITE") {
      if (isProtocol) throw new ConfigRowsError(`cfg_sites ${r.code} is a protocol site but has kind POUR_SITE`);
      savedSites[r.code] = site;
    } else {
      const expected: SiteKind = QUARRY_CODES.includes(r.code) ? "QUARRY" : "PLANT";
      if (!isProtocol || r.kind !== expected) {
        throw new ConfigRowsError(`cfg_sites ${r.code} with kind ${r.kind} is not a protocol ${expected} code`);
      }
      protocolSites[r.code] = site;
    }
  }

  const loadingSites: Record<string, { freeMinutes: number; ratePerMinuteTTD: number }> = {};
  for (const r of [...rows.loadingSites].sort((a, b) => byKey(a.siteCode, b.siteCode))) {
    if (!QUARRY_CODES.includes(r.siteCode)) {
      throw new ConfigRowsError(`cfg_loading_sites ${r.siteCode} does not reference a quarry`);
    }
    loadingSites[r.siteCode] = { freeMinutes: r.freeMinutes, ratePerMinuteTTD: fromCents(r.rateCents) };
  }

  const lowStockTons: Record<string, Record<Aggregate, number>> = {};
  for (const r of [...rows.lowStock].sort((a, b) => byKey(a.plantCode, b.plantCode) || byKey(a.aggregate, b.aggregate))) {
    if (!(PLANT_CODES as readonly string[]).includes(r.plantCode)) {
      throw new ConfigRowsError(`cfg_low_stock ${r.plantCode} does not reference a plant`);
    }
    (lowStockTons[r.plantCode] ??= { QUARTZITE: 0, LIMESTONE: 0 })[r.aggregate] = fromTenths(r.tenths);
  }

  const statusLabels = {} as Record<TicketStatusLabelKey, string>;
  for (const k of TICKET_STATUS_LABEL_KEYS) {
    const row = rows.statusLabels.find((r) => r.statusKey === k);
    if (row) statusLabels[k] = row.label;
  }

  const returnReasons: Array<ReturnReason & { retired?: boolean }> = [...rows.returnReasons]
    .sort((a, b) => a.code - b.code)
    .map((r) => ({
      code: r.code,
      name: r.name,
      label: r.label,
      ...(r.retired ? { retired: true } : {}),
    }));

  const need = <T>(row: T | undefined | null, table: string): T => {
    if (row === undefined || row === null) throw new ConfigRowsError(`${table} has no row`);
    return row;
  };
  const hydration = need(rows.hydration, "cfg_hydration");
  const transport = need(rows.transport, "cfg_transport");
  const beacon = need(rows.beacon, "cfg_beacon");
  const tickets = need(rows.tickets, "cfg_tickets");
  const pour = need(rows.pour, "cfg_pour");
  const theme = need(rows.theme, "cfg_theme");
  const server = need(rows.server, "cfg_server");
  const map = need(rows.map, "cfg_map");

  const vehicleClasses: SystemConfig["vehicleClasses"] = {};
  for (const r of [...rows.vehicleClasses].sort((a, b) => byKey(a.name, b.name))) {
    vehicleClasses[r.name] = {
      kind: r.kind,
      nominalTons: fromTenths(r.nominalTenths),
      ...(r.minTenths === null ? {} : { minTons: fromTenths(r.minTenths) }),
      ...(r.maxTenths === null ? {} : { maxTons: fromTenths(r.maxTenths) }),
    };
  }

  const callSigns: SystemConfig["callSigns"] = {};
  for (const r of [...rows.callSigns].sort((a, b) => byKey(a.callSign, b.callSign))) {
    callSigns[r.callSign] = {
      vehicleClass: r.vehicleClass,
      ...(r.nominalTenths === null ? {} : { nominalTons: fromTenths(r.nominalTenths) }),
      ...(r.retired ? { retired: true } : {}),
    };
  }

  return {
    callSigns,
    vehicleClasses,
    sites: protocolSites as Record<SiteCode, { name: string; lat: number; lon: number }>,
    savedSites,
    map: { bounds: { west: map.west, south: map.south, east: map.east, north: map.north } },
    loadingSites: loadingSites as Record<QuarrySiteCode, { freeMinutes: number; ratePerMinuteTTD: number }>,
    lowStockTons: lowStockTons as Record<PlantCode, { QUARTZITE: number; LIMESTONE: number }>,
    hydration: { maxConcreteAgeMin: hydration.maxAgeMin, warningThresholdMin: hydration.warningThresholdMin },
    db: { ...db },
    transport: { ...pick(transport, TRANSPORT_KEYS) },
    beacon: { ...pick(beacon, BEACON_KEYS) },
    tickets: {
      retryIntervalSec: tickets.retryIntervalSec,
      maxAttempts: tickets.maxAttempts,
      notesMaxBytes: tickets.notesMaxBytes,
      fragmentSizeBytes: tickets.fragmentSizeBytes,
      maxDownlinkBackoffMs: tickets.maxDownlinkBackoffMs,
      reassemblyTimeoutSec: tickets.reassemblyTimeoutSec,
      pollIntervalSec: tickets.pollIntervalSec,
      maxVolumeM3: fromTenths(tickets.maxVolumeTenths),
    },
    pour: {
      volumeToleranceM3: fromTenths(pour.volumeToleranceTenths),
      siteFreeMinutes: pour.siteFreeMinutes,
      siteRatePerMinuteTTD: fromCents(pour.siteRateCents),
      returnReasons,
    },
    server: {
      radioBufferMaxFrames: server.radioBufferMaxFrames,
      operationalDayOffsetMinutes: server.operationalDayOffsetMinutes,
    },
    ui: {
      statusLabels,
      sunriseLocal: theme.sunriseLocal,
      sunsetLocal: theme.sunsetLocal,
      toNightBelowLux: theme.toNightBelowLux,
      toDayAboveLux: theme.toDayAboveLux,
      themeHoldSec: theme.themeHoldSec,
      driverVibrationDefault: theme.driverVibrationDefault,
    },
  };
}
