// Storage interface for the database-backed System Configuration (ghostlink-admin-maps, Req 1.3, 1.5, 4.4, 4.6, 11.1, 11.3).
// The repo only moves rows. Validation, change building and audit content belong to the ConfigService.
// Two implementations: `drizzle-config-repo.ts` (MySQL) and `memory-config-repo.ts` (tests), same pattern as `AgentRepo`.
import { TICKET_STATUS_LABEL_KEYS } from "../../../config/config-schema";
import type {
  Aggregate,
  BeaconRow,
  CallSignRow,
  ConfigRows,
  HydrationRow,
  LoadingSiteRow,
  LowStockRow,
  MapRow,
  PourRow,
  ReturnReasonRow,
  ServerRow,
  SiteRow,
  StatusLabelRow,
  ThemeRow,
  TicketsRow,
  TransportRow,
  VehicleClassRow,
} from "./config-rows";

// ---------------------------------------------------------------------------------------------------------------------
// Meta and audit
// ---------------------------------------------------------------------------------------------------------------------

/** The `version` and `seeded` rows of `cfg_meta`. An empty database reads as version 0, not seeded. */
export interface ConfigMeta {
  version: number;
  seeded: boolean;
  /** When the `version` row was last written, or null when it was never written. */
  updatedAt: Date | null;
}

export type ConfigAuditAction = "CREATE" | "UPDATE" | "DELETE" | "RETIRE" | "RESTORE" | "SEED" | "AUTH";
export type ConfigActorKind = "ACCOUNT" | "SYSTEM" | "HOST_CLI";

/** One Configuration Audit Entry (Req 11.1). The caller supplies the time, so the repo has no hidden clock here. */
export interface ConfigAuditEntry {
  /** The Configuration Version the entry belongs to. */
  version: number;
  part: string;
  entityKey: string;
  action: ConfigAuditAction;
  actorKind: ConfigActorKind;
  actorAccountId?: number | null;
  actorName: string;
  at: Date;
  oldValue?: unknown;
  newValue?: unknown;
  remoteAddr?: string | null;
}

export interface ConfigAuditRow extends ConfigAuditEntry {
  id: number;
  actorAccountId: number | null;
  oldValue: unknown;
  newValue: unknown;
  remoteAddr: string | null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Row diffs
// ---------------------------------------------------------------------------------------------------------------------

/** Rows to insert or replace, and keys to delete. Keys come from the `*Key` functions below. */
export interface TableDiff<T> {
  upsert: T[];
  remove: string[];
}

/**
 * The difference between two `ConfigRows`. Table parts hold per-row changes. A singleton part is present only when it
 * changed, and then holds the whole new row. `retiredAt` is ignored when rows are compared and stamped by the repo.
 */
export interface ConfigRowsDiff {
  vehicleClasses: TableDiff<VehicleClassRow>;
  callSigns: TableDiff<CallSignRow>;
  sites: TableDiff<SiteRow>;
  loadingSites: TableDiff<LoadingSiteRow>;
  lowStock: TableDiff<LowStockRow>;
  returnReasons: TableDiff<ReturnReasonRow>;
  statusLabels: TableDiff<StatusLabelRow>;
  hydration?: HydrationRow;
  transport?: TransportRow;
  beacon?: BeaconRow;
  tickets?: TicketsRow;
  pour?: PourRow;
  theme?: ThemeRow;
  server?: ServerRow;
  map?: MapRow;
}

export const SINGLETON_PARTS = ["hydration", "transport", "beacon", "tickets", "pour", "theme", "server", "map"] as const;
export type SingletonPart = (typeof SINGLETON_PARTS)[number];

export const vehicleClassKey = (r: VehicleClassRow): string => r.name;
export const callSignKey = (r: CallSignRow): string => r.callSign;
export const siteKey = (r: SiteRow): string => r.code;
export const loadingSiteKey = (r: LoadingSiteRow): string => r.siteCode;
export const lowStockKey = (r: { plantCode: string; aggregate: Aggregate }): string => `${r.plantCode}|${r.aggregate}`;
export const returnReasonKey = (r: ReturnReasonRow): string => String(r.code);
export const statusLabelKey = (r: StatusLabelRow): string => r.statusKey;

/** Splits a `lowStockKey` back into its parts. */
export function parseLowStockKey(key: string): { plantCode: string; aggregate: Aggregate } {
  const i = key.lastIndexOf("|");
  return { plantCode: key.slice(0, i), aggregate: key.slice(i + 1) as Aggregate };
}

/** Code-unit order, independent of locale. Same as `toRows`. */
const byKey = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const AGGREGATE_ORDER: readonly string[] = ["QUARTZITE", "LIMESTONE"];

/** Puts rows in the order `toRows` produces, so every repo returns the same order. Returns new arrays. */
export function sortRows(rows: ConfigRows): ConfigRows {
  return {
    ...rows,
    vehicleClasses: [...rows.vehicleClasses].sort((a, b) => byKey(a.name, b.name)),
    callSigns: [...rows.callSigns].sort((a, b) => byKey(a.callSign, b.callSign)),
    sites: [...rows.sites].sort((a, b) => byKey(a.code, b.code)),
    loadingSites: [...rows.loadingSites].sort((a, b) => byKey(a.siteCode, b.siteCode)),
    lowStock: [...rows.lowStock].sort(
      (a, b) => byKey(a.plantCode, b.plantCode) || AGGREGATE_ORDER.indexOf(a.aggregate) - AGGREGATE_ORDER.indexOf(b.aggregate),
    ),
    returnReasons: [...rows.returnReasons].sort((a, b) => a.code - b.code),
    statusLabels: [...rows.statusLabels].sort(
      (a, b) => TICKET_STATUS_LABEL_KEYS.indexOf(a.statusKey) - TICKET_STATUS_LABEL_KEYS.indexOf(b.statusKey),
    ),
  };
}

/** A string that is equal for equal rows whatever their key order. `retiredAt` is left out on purpose. */
function canon(row: object): string {
  const entries = Object.entries(row)
    .filter(([k]) => k !== "retiredAt")
    .sort(([a], [b]) => byKey(a, b));
  return JSON.stringify(entries);
}

function diffTable<T extends object>(before: readonly T[], after: readonly T[], key: (r: T) => string): TableDiff<T> {
  const old = new Map(before.map((r) => [key(r), r] as const));
  const next = new Set(after.map(key));
  return {
    upsert: after.filter((r) => {
      const prev = old.get(key(r));
      return prev === undefined || canon(prev) !== canon(r);
    }),
    remove: [...old.keys()].filter((k) => !next.has(k)).sort(byKey),
  };
}

/** What `writeRows` must apply to turn `before` into `after`. `before` is undefined for an unseeded database. */
export function diffRows(before: ConfigRows | undefined, after: ConfigRows): ConfigRowsDiff {
  const diff: ConfigRowsDiff = {
    vehicleClasses: diffTable(before?.vehicleClasses ?? [], after.vehicleClasses, vehicleClassKey),
    callSigns: diffTable(before?.callSigns ?? [], after.callSigns, callSignKey),
    sites: diffTable(before?.sites ?? [], after.sites, siteKey),
    loadingSites: diffTable(before?.loadingSites ?? [], after.loadingSites, loadingSiteKey),
    lowStock: diffTable(before?.lowStock ?? [], after.lowStock, lowStockKey),
    returnReasons: diffTable(before?.returnReasons ?? [], after.returnReasons, returnReasonKey),
    statusLabels: diffTable(before?.statusLabels ?? [], after.statusLabels, statusLabelKey),
  };
  const set = <K extends SingletonPart>(part: K): void => {
    const next = after[part];
    const prev = before?.[part];
    if (prev === undefined || canon(prev) !== canon(next)) (diff as unknown as Record<K, unknown>)[part] = next;
  };
  for (const part of SINGLETON_PARTS) set(part);
  return diff;
}

export function isEmptyDiff(diff: ConfigRowsDiff): boolean {
  const tables = [diff.vehicleClasses, diff.callSigns, diff.sites, diff.loadingSites, diff.lowStock, diff.returnReasons, diff.statusLabels];
  return tables.every((t) => t.upsert.length === 0 && t.remove.length === 0) && SINGLETON_PARTS.every((p) => diff[p] === undefined);
}

/**
 * Sets `retiredAt` for a row being written. A row that is not retired gets null. A retired row keeps the time of its
 * first retirement, so a later edit of a retired entry does not move it (Req 5.7).
 */
export function stampRetiredAt(
  existing: { retiredAt: Date | null } | undefined,
  row: { retired: boolean; retiredAt: Date | null },
  now: Date,
): Date | null {
  if (!row.retired) return null;
  return existing?.retiredAt ?? row.retiredAt ?? now;
}

/**
 * Applies a diff to rows, stamping `retiredAt`. Pure, so the in-memory repo and tests share it.
 * Throws when a diff built for an unseeded database lacks a singleton row.
 */
export function applyDiff(base: ConfigRows | undefined, diff: ConfigRowsDiff, now: Date): ConfigRows {
  const merge = <T extends object>(
    rows: readonly T[],
    d: TableDiff<T>,
    key: (r: T) => string,
    prepare: (existing: T | undefined, row: T) => T = (_e, r) => r,
  ): T[] => {
    const map = new Map(rows.map((r) => [key(r), r] as const));
    for (const k of d.remove) map.delete(k);
    for (const r of d.upsert) map.set(key(r), prepare(map.get(key(r)), r));
    return [...map.values()];
  };
  const stamp = <T extends { retired: boolean; retiredAt: Date | null }>(existing: T | undefined, row: T): T => ({
    ...row,
    retiredAt: stampRetiredAt(existing, row, now),
  });

  const single = <K extends SingletonPart>(part: K): ConfigRows[K] => {
    const value = (diff[part] ?? base?.[part]) as ConfigRows[K] | undefined;
    if (value === undefined) throw new Error(`No ${part} row to apply the diff to`);
    return structuredClone(value);
  };

  return sortRows({
    vehicleClasses: merge(base?.vehicleClasses ?? [], diff.vehicleClasses, vehicleClassKey),
    callSigns: merge(base?.callSigns ?? [], diff.callSigns, callSignKey, stamp),
    sites: merge(base?.sites ?? [], diff.sites, siteKey),
    loadingSites: merge(base?.loadingSites ?? [], diff.loadingSites, loadingSiteKey),
    lowStock: merge(base?.lowStock ?? [], diff.lowStock, lowStockKey),
    returnReasons: merge(base?.returnReasons ?? [], diff.returnReasons, returnReasonKey, stamp),
    statusLabels: merge(base?.statusLabels ?? [], diff.statusLabels, statusLabelKey),
    hydration: single("hydration"),
    transport: single("transport"),
    beacon: single("beacon"),
    tickets: single("tickets"),
    pour: single("pour"),
    theme: single("theme"),
    server: single("server"),
    map: single("map"),
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// References to operational data (Req 5.10 to 5.13, 7.2, 7.5)
// ---------------------------------------------------------------------------------------------------------------------

export const CALL_SIGN_REFERENCE_TABLES = [
  "frames", "trucks", "positions", "tonnage_log", "tickets", "pour_records", "hydration_timers", "alerts",
] as const;
export const RETURN_REASON_REFERENCE_TABLES = ["pour_records", "returned_concrete", "volume_audit"] as const;
export const VEHICLE_CLASS_REFERENCE_TABLES = ["cfg_call_signs", "trucks"] as const;
/** Work in progress for a call sign: the latest revision of a ticket not COMPLETED or CANCELLED, an ACTIVE hydration timer, an open load. */
export const CALL_SIGN_OPEN_KEYS = ["open_tickets", "active_hydration_timers", "open_loads"] as const;

/** Statuses of the latest ticket revision that count as open. */
export const OPEN_TICKET_STATUSES = ["CREATED", "SENT", "ACKNOWLEDGED", "ARRIVED_POURING"] as const;

/**
 * What `countReferences` counts:
 * - `CALL_SIGN`: rows per table of `CALL_SIGN_REFERENCE_TABLES` that carry the call sign.
 * - `RETURN_REASON`: rows per table of `RETURN_REASON_REFERENCE_TABLES` that carry the code (`volume_audit` counts a row
 *   when either its old or its new reason is the code). The key is the decimal code.
 * - `VEHICLE_CLASS`: rows per table of `VEHICLE_CLASS_REFERENCE_TABLES` that carry the class name.
 * - `CALL_SIGN_OPEN`: the three `CALL_SIGN_OPEN_KEYS` for the call sign.
 */
export type ReferenceKind = "CALL_SIGN" | "RETURN_REASON" | "VEHICLE_CLASS" | "CALL_SIGN_OPEN";

/** One entry per table or key of the kind, zeros included, so the Admin API can report "per table". */
export type ReferenceCounts = Readonly<Record<string, number>>;

export const referenceKeysFor = (kind: ReferenceKind): readonly string[] =>
  kind === "CALL_SIGN" ? CALL_SIGN_REFERENCE_TABLES
    : kind === "RETURN_REASON" ? RETURN_REASON_REFERENCE_TABLES
    : kind === "VEHICLE_CLASS" ? VEHICLE_CLASS_REFERENCE_TABLES
    : CALL_SIGN_OPEN_KEYS;

/** The numeric return reason code of a key, or a RangeError when the key is not a code from 0 through 255. */
export function parseReasonCode(key: string): number {
  const n = Number(key);
  if (!/^\d+$/.test(key) || n > 255) throw new RangeError(`Return reason key "${key}" is not a code from 0 to 255`);
  return n;
}

// ---------------------------------------------------------------------------------------------------------------------
// The repo
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Operations inside one transaction. Call `lockMeta()` first: it takes the lock that serialises changes, and the reads
 * after it see every change committed before the lock was granted (Req 4.6, 4.7).
 */
export interface ConfigRepoTransaction {
  /**
   * Locks the `cfg_meta` version row (`SELECT ... FOR UPDATE` on MySQL) and returns the meta. A second transaction
   * waits here until the first commits or rolls back. Creates the row at version 0 for an empty database.
   */
  lockMeta(): Promise<ConfigMeta>;
  /** The rows of every Config Table, or undefined when the database is not seeded. Throws `ConfigRowsError` when only some singleton rows exist. */
  readRows(): Promise<ConfigRows | undefined>;
  /** Applies the diff. Stamps `retiredAt` for retired call signs and return reasons (see `stampRetiredAt`). */
  writeRows(diff: ConfigRowsDiff): Promise<void>;
  /** Appends audit entries. There is no way to change or delete one (Req 11.3). A failure rejects, so the transaction rolls back (Req 11.2). */
  appendAudit(entries: readonly ConfigAuditEntry[]): Promise<void>;
  /** Sets the Configuration Version. */
  setVersion(version: number): Promise<void>;
  /** Sets the seeded marker (Req 1.5). */
  markSeeded(): Promise<void>;
  countReferences(kind: ReferenceKind, key: string): Promise<ReferenceCounts>;
}

export interface ConfigRepo {
  readMeta(): Promise<ConfigMeta>;
  /**
   * Unix seconds from `cfg_meta.haul_unit_cutover_at`, or undefined when the row does not exist, that is before migration
   * 0005 has run (haul-cubic-yards Req 2.5, 9.2). Not a Configuration Part: it is never edited or audited.
   */
  readHaulUnitCutoverAt(): Promise<number | undefined>;
  /** Committed rows, or undefined when the database is not seeded. */
  readRows(): Promise<ConfigRows | undefined>;
  /** Every audit entry, oldest first. The audit view with filters and paging belongs to the ConfigService. */
  readAudit(): Promise<ConfigAuditRow[]>;
  /**
   * Runs `fn` in one transaction and rolls back when it throws (Req 4.4, 4.5). The Drizzle repo re-runs `fn` after a
   * deadlock, so `fn` must be safe to run again.
   */
  transaction<T>(fn: (tx: ConfigRepoTransaction) => Promise<T>): Promise<T>;
}

export interface ConfigRepoOptions {
  /** Clock for `cfg_meta.updated_at` and `retiredAt`. Default `() => new Date()`. */
  now?: () => Date;
}
