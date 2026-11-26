// Pure change builder for the System Configuration (ghostlink-admin-maps, Req 4.1, 4.3, 4.8, 11.1).
// `applyChange(current, op)` builds the candidate configuration and the audit entries (old and new value per entity).
// It does no validation (that is `validateConfig`), no reference counting (reference-rules.ts) and no I/O.
// It throws `ChangeError` only for ops that cannot be built at all (unknown entity, wrong action for the part).
import {
  SITE_CODES,
  TICKET_STATUS_LABEL_KEYS,
  type SystemConfig,
  type TicketStatusLabelKey,
} from "../../../config/config-schema";
import {
  diffRows, isEmptyDiff, parseLowStockKey, parseReasonCode, SINGLETON_PARTS,
  type ConfigAuditAction, type SingletonPart,
} from "./config-repo";
import { toRows } from "./config-rows";

export const TABLE_PARTS = [
  "vehicleClasses", "callSigns", "sites", "loadingSites", "lowStock", "returnReasons", "statusLabels",
] as const;
export type TablePart = (typeof TABLE_PARTS)[number];
/** The 15 Configuration Parts. The names match `ConfigRowsDiff`. */
export type ConfigPart = TablePart | SingletonPart;
export const CONFIG_PARTS: readonly ConfigPart[] = [...TABLE_PARTS, ...SINGLETON_PARTS];

/** Audit entity key of a singleton part (its table row has `id = 1`). */
export const SINGLETON_KEY = "1";

export type ChangeAction = Extract<ConfigAuditAction, "CREATE" | "UPDATE" | "DELETE" | "RETIRE" | "RESTORE">;

/**
 * One change to one entity. `value` is the whole new entity in the units of `SystemConfig` (tons, TTD), as the Admin API
 * received it. It is untrusted. Singleton parts take `update` only, and their `key` is ignored.
 * Entity shapes: see `entityValue`. `retired` is never taken from `value`; only retire and restore set it.
 */
export type ChangeOp =
  | { part: ConfigPart; action: "create" | "update"; key: string; value: unknown }
  | { part: ConfigPart; action: "delete" | "retire" | "restore"; key: string; value?: undefined };

/** The audit content of a change, before the service adds version, actor and time (Req 11.1). */
export interface ChangeAudit {
  part: ConfigPart;
  entityKey: string;
  action: ChangeAction;
  /** The entity before the change, or null when it did not exist. JSON-safe, known fields only. */
  oldValue: unknown;
  /** The entity after the change, or null when it no longer exists. JSON-safe, known fields only. */
  newValue: unknown;
}

export interface ChangeResult {
  /** A new config. When `changed` is false it is `current` itself. */
  candidate: SystemConfig;
  /** One entry for a change, none for a no-op (Req 4.8). */
  audit: ChangeAudit[];
  changed: boolean;
}

export type ChangeErrorCode = "UNKNOWN_PART" | "NOT_FOUND" | "ALREADY_EXISTS" | "UNSUPPORTED" | "BAD_VALUE";

export class ChangeError extends Error {
  constructor(readonly code: ChangeErrorCode, message: string) {
    super(message);
    this.name = "ChangeError";
  }
}

type Rec = Record<string, unknown>;

const isObj = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/** Known fields only, `undefined` left out. Keeps secrets that ride along in a submitted value out of the audit. */
function pick(src: unknown, keys: readonly string[]): Rec {
  const out: Rec = {};
  if (!isObj(src)) return out;
  for (const k of keys) if (src[k] !== undefined) out[k] = structuredClone(src[k]);
  return out;
}

const VEHICLE_CLASS_KEYS = ["kind", "nominalTons", "minTons", "maxTons"] as const;
const CALL_SIGN_KEYS = ["vehicleClass", "nominalTons", "retired"] as const;
const SITE_KEYS = ["name", "lat", "lon"] as const;
const LOADING_SITE_KEYS = ["freeMinutes", "ratePerMinuteTTD"] as const;
const RETURN_REASON_KEYS = ["code", "name", "label", "retired"] as const;
const HYDRATION_KEYS = ["maxConcreteAgeMin", "warningThresholdMin"] as const;
const TRANSPORT_KEYS = ["reachabilityTimeoutMs", "internetSendTimeoutMs", "backendBaseUrl", "autoResendOutbox"] as const;
const BEACON_KEYS = [
  "movingIntervalSec", "stationaryIntervalSec", "stationarySpeedKmh", "vhfFloorSec", "maxJitterSec",
  "cadQuietPeriodMs", "staleAgeSec", "maxGpsFixAgeSec", "noContactTimeoutSec", "positionRetentionDays",
] as const;
const TICKETS_KEYS = [
  "retryIntervalSec", "maxAttempts", "notesMaxBytes", "fragmentSizeBytes", "maxDownlinkBackoffMs",
  "reassemblyTimeoutSec", "pollIntervalSec", "maxVolumeM3",
] as const;
const POUR_KEYS = ["volumeToleranceM3", "siteFreeMinutes", "siteRatePerMinuteTTD"] as const;
const THEME_KEYS = [
  "sunriseLocal", "sunsetLocal", "toNightBelowLux", "toDayAboveLux", "themeHoldSec", "driverVibrationDefault",
] as const;
const SERVER_KEYS = ["radioBufferMaxFrames", "operationalDayOffsetMinutes"] as const;
const MAP_KEYS = ["west", "south", "east", "north"] as const;

const QUARRY_SITE_CODES: readonly string[] = ["TAPANA_QTZ", "MARACAS_LMS"];
const isProtocolSite = (key: string): boolean => (SITE_CODES as readonly string[]).includes(key);
const own = <T>(rec: Record<string, T> | undefined, key: string): T | undefined =>
  rec !== undefined && has(rec, key) ? rec[key] : undefined;

/**
 * The audit value of one entity in `cfg`, or null when it does not exist. Built from known fields only, in the units of
 * `SystemConfig`. Exported so tests and the service read entities the same way the audit does.
 */
export function entityValue(cfg: SystemConfig, part: ConfigPart, key: string): unknown {
  switch (part) {
    case "vehicleClasses": {
      const v = own(cfg.vehicleClasses, key);
      return v === undefined ? null : pick(v, VEHICLE_CLASS_KEYS);
    }
    case "callSigns": {
      const v = own(cfg.callSigns, key);
      return v === undefined ? null : pick(v, CALL_SIGN_KEYS);
    }
    case "sites": {
      const v = own(cfg.sites as Record<string, unknown>, key) ?? own(cfg.savedSites, key);
      return v === undefined ? null : pick(v, SITE_KEYS);
    }
    case "loadingSites": {
      const v = own(cfg.loadingSites as Record<string, unknown>, key);
      return v === undefined ? null : pick(v, LOADING_SITE_KEYS);
    }
    case "lowStock": {
      const { plantCode, aggregate } = parseLowStockKey(key);
      const plant = own(cfg.lowStockTons as Record<string, Record<string, number>>, plantCode);
      const tons = plant === undefined ? undefined : own(plant, aggregate);
      return tons === undefined ? null : { tons };
    }
    case "returnReasons": {
      const v = cfg.pour.returnReasons.find((r) => String(r.code) === key);
      return v === undefined ? null : pick(v, RETURN_REASON_KEYS);
    }
    case "statusLabels": {
      const label = own(cfg.ui.statusLabels as Record<string, string>, key);
      return label === undefined ? null : { label };
    }
    case "hydration": return pick(cfg.hydration, HYDRATION_KEYS);
    case "transport": return pick(cfg.transport, TRANSPORT_KEYS);
    case "beacon": return pick(cfg.beacon, BEACON_KEYS);
    case "tickets": return pick(cfg.tickets, TICKETS_KEYS);
    case "pour": return pick(cfg.pour, POUR_KEYS);
    case "theme": return pick(cfg.ui, THEME_KEYS);
    case "server": return pick(cfg.server, SERVER_KEYS);
    case "map": return pick(cfg.map.bounds, MAP_KEYS);
    default:
      throw new ChangeError("UNKNOWN_PART", `Configuration part ${String(part)} does not exist.`);
  }
}

/** A record with `key` set, in the same order (new keys last). Own-property safe for keys like `__proto__`. */
function withEntry<T>(rec: Record<string, T>, key: string, value: T): Record<string, T> {
  const entries = Object.entries(rec);
  const i = entries.findIndex(([k]) => k === key);
  if (i >= 0) entries[i] = [key, value];
  else entries.push([key, value]);
  return Object.fromEntries(entries);
}
const withoutEntry = <T>(rec: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(rec).filter(([k]) => k !== key));

function requireObject(op: ChangeOp): Rec {
  if (!isObj(op.value)) {
    throw new ChangeError("BAD_VALUE", `${op.part} ${op.key}: the value must be an object.`);
  }
  return structuredClone(op.value);
}

/** The identity field of a value, when present, must agree with the key (permanent keys, Req 5.1, 6.2). */
function checkIdentity(op: ChangeOp, value: Rec, field: string, expected: unknown): void {
  if (value[field] !== undefined && value[field] !== expected) {
    throw new ChangeError("UNSUPPORTED", `${op.part} ${op.key}: ${field} cannot be changed.`);
  }
}

const unsupported = (op: ChangeOp): ChangeError =>
  new ChangeError("UNSUPPORTED", `${op.part} ${op.key}: ${op.action} is not available for this part.`);
const notFound = (op: ChangeOp): ChangeError => new ChangeError("NOT_FOUND", `${op.part} ${op.key} does not exist.`);
const exists = (op: ChangeOp): ChangeError => new ChangeError("ALREADY_EXISTS", `${op.part} ${op.key} already exists.`);

/** Builds the candidate for a table part by editing one entity of `next`. */
function applyTable(next: SystemConfig, op: ChangeOp): void {
  const { part, action, key } = op;
  const present = entityValue(next, part, key) !== null;
  if (action === "create" && present) throw exists(op);
  if (action !== "create" && !present) throw notFound(op);

  switch (part) {
    case "vehicleClasses": {
      if (action === "retire" || action === "restore") throw unsupported(op);
      if (action === "delete") next.vehicleClasses = withoutEntry(next.vehicleClasses, key);
      else next.vehicleClasses = withEntry(next.vehicleClasses, key, requireObject(op) as SystemConfig["vehicleClasses"][string]);
      return;
    }
    case "callSigns": {
      const prev = own(next.callSigns, key);
      if (action === "delete") {
        next.callSigns = withoutEntry(next.callSigns, key);
        return;
      }
      if (action === "retire" || action === "restore") {
        const { retired: _drop, ...rest } = prev!;
        next.callSigns = withEntry(next.callSigns, key, action === "retire" ? { ...rest, retired: true } : rest);
        return;
      }
      const value = requireObject(op);
      checkIdentity(op, value, "callSign", key);
      delete value.callSign;
      delete value.retired;
      if (action === "update" && prev?.retired) value.retired = true;
      next.callSigns = withEntry(next.callSigns, key, value as SystemConfig["callSigns"][string]);
      return;
    }
    case "sites": {
      const protocol = isProtocolSite(key);
      if (action === "retire" || action === "restore") throw unsupported(op);
      if (protocol && action !== "update") {
        throw new ChangeError("UNSUPPORTED", `Site ${key} is a protocol site and cannot be ${action === "create" ? "added" : "removed"}.`);
      }
      if (action === "delete") {
        next.savedSites = withoutEntry(next.savedSites, key);
        return;
      }
      const value = requireObject(op);
      checkIdentity(op, value, "code", key);
      checkIdentity(op, value, "kind", !protocol ? "POUR_SITE" : QUARRY_SITE_CODES.includes(key) ? "QUARRY" : "PLANT");
      delete value.code;
      delete value.kind;
      if (protocol) next.sites = withEntry(next.sites as Record<string, never>, key, value as never) as SystemConfig["sites"];
      else next.savedSites = withEntry(next.savedSites, key, value as unknown as SystemConfig["savedSites"][string]);
      return;
    }
    case "loadingSites": {
      if (action === "retire" || action === "restore") throw unsupported(op);
      next.loadingSites = (action === "delete"
        ? withoutEntry(next.loadingSites as Record<string, unknown>, key)
        : withEntry(next.loadingSites as Record<string, unknown>, key, requireObject(op))) as SystemConfig["loadingSites"];
      return;
    }
    case "lowStock": {
      if (action !== "update") throw unsupported(op);
      const value = requireObject(op);
      const { plantCode, aggregate } = parseLowStockKey(key);
      const plant = { ...next.lowStockTons[plantCode as keyof SystemConfig["lowStockTons"]] };
      (plant as Record<string, unknown>)[aggregate] = value.tons;
      next.lowStockTons = withEntry(next.lowStockTons as Record<string, unknown>, plantCode, plant) as SystemConfig["lowStockTons"];
      return;
    }
    case "returnReasons": {
      let code: number;
      try {
        code = parseReasonCode(key);
      } catch {
        throw new ChangeError("BAD_VALUE", `returnReasons ${key}: the key must be a code from 0 to 255.`);
      }
      const list = next.pour.returnReasons;
      const prev = list.find((r) => r.code === code);
      let entry: Rec | undefined;
      if (action === "delete") {
        next.pour = { ...next.pour, returnReasons: list.filter((r) => r.code !== code) };
        return;
      }
      if (action === "retire" || action === "restore") {
        const { retired: _drop, ...rest } = prev!;
        entry = action === "retire" ? { ...rest, retired: true } : rest;
      } else {
        const value = requireObject(op);
        checkIdentity(op, value, "code", code);
        delete value.retired;
        entry = { ...value, code };
        if (action === "update" && prev?.retired) entry.retired = true;
      }
      const e = entry as unknown as SystemConfig["pour"]["returnReasons"][number];
      const out = action === "create" ? [...list, e] : list.map((r) => (r.code === code ? e : r));
      next.pour = { ...next.pour, returnReasons: out.sort((a, b) => a.code - b.code) };
      return;
    }
    case "statusLabels": {
      if (action !== "update") throw unsupported(op);
      if (!(TICKET_STATUS_LABEL_KEYS as readonly string[]).includes(key)) throw notFound(op);
      const value = requireObject(op);
      next.ui = { ...next.ui, statusLabels: { ...next.ui.statusLabels, [key as TicketStatusLabelKey]: value.label as string } };
      return;
    }
  }
}

/** Replaces one singleton block with the submitted value. */
function applySingleton(next: SystemConfig, op: ChangeOp): void {
  if (op.action !== "update") throw unsupported(op);
  const value = requireObject(op) as never;
  switch (op.part as SingletonPart) {
    case "hydration": next.hydration = value; return;
    case "transport": next.transport = value; return;
    case "beacon": next.beacon = value; return;
    case "tickets": next.tickets = value; return;
    case "pour": next.pour = { ...(value as object), returnReasons: next.pour.returnReasons } as SystemConfig["pour"]; return;
    case "theme": next.ui = { ...(value as object), statusLabels: next.ui.statusLabels } as SystemConfig["ui"]; return;
    case "server": next.server = value; return;
    case "map": next.map = { bounds: value }; return;
  }
}

/** True when the two configs store the same rows, so unit conversion (tenths, cents) is applied before comparing (Req 4.8). */
function sameStored(a: SystemConfig, b: SystemConfig): boolean {
  try {
    return isEmptyDiff(diffRows(toRows(a), toRows(b)));
  } catch {
    // A candidate that cannot be mapped to rows is not equal to a stored one.
    return false;
  }
}

const ACTION: Record<ChangeOp["action"], ChangeAction> = {
  create: "CREATE", update: "UPDATE", delete: "DELETE", retire: "RETIRE", restore: "RESTORE",
};

/**
 * Builds the candidate configuration for `op` and the audit content. `current` is not modified.
 * A change whose stored values equal the current ones gives `changed: false`, `candidate === current` and no audit
 * entry (Req 4.8). Throws `ChangeError` for an op that cannot be built.
 */
export function applyChange(current: SystemConfig, op: ChangeOp): ChangeResult {
  const part = op.part;
  const singleton = (SINGLETON_PARTS as readonly string[]).includes(part);
  if (!singleton && !(TABLE_PARTS as readonly string[]).includes(part)) {
    throw new ChangeError("UNKNOWN_PART", `Configuration part ${String(part)} does not exist.`);
  }
  if (!has(ACTION, op.action)) throw new ChangeError("UNSUPPORTED", `Action ${String(op.action)} does not exist.`);
  const key = singleton ? SINGLETON_KEY : op.key;
  if (typeof key !== "string") throw new ChangeError("BAD_VALUE", `${part}: the key must be a string.`);

  const candidate = structuredClone(current);
  const keyed = singleton ? ({ ...op, key } as ChangeOp) : op;
  if (singleton) applySingleton(candidate, keyed);
  else applyTable(candidate, keyed);

  // Retire of a retired entry, restore of an active one, or a value equal after unit conversion.
  if (sameStored(current, candidate)) {
    return { candidate: current, audit: [], changed: false };
  }
  const oldValue = entityValue(current, part, key);
  const newValue = entityValue(candidate, part, key);
  return {
    candidate,
    audit: [{ part, entityKey: key, action: ACTION[op.action], oldValue, newValue }],
    changed: true,
  };
}
