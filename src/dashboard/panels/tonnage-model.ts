// Pure model of the Haul Log (Req 10.3, 10.5, 10.6, 30.12). No React and no browser dependency, so Node tests drive
// it directly. The haul volume is integer tenths of a cubic yard.
import { boundsFromTons, type HaulVolumeBoundsTenths } from "../../driver/haul-validation";
import { DestinationCode, SourceCode } from "../../protocol/types";
import type { Wire } from "../../server/sync/messages";
import type { CorrectionTarget } from "./tonnage-correction";

/** The configuration blocks the model reads. The caller passes the active configuration (ghostlink-admin-maps Req 13.15). */
export interface TonnageConfig {
  sites: Readonly<Record<string, { name: string }>>;
  callSigns: Readonly<Record<string, { vehicleClass: string }>>;
  vehicleClasses: Readonly<Record<string, { kind: string; minTons?: number | null; maxTons?: number | null }>>;
}

const str = (w: Wire, k: string): string | null => (typeof w[k] === "string" ? (w[k] as string) : null);
const num = (w: Wire, k: string): number | null => (typeof w[k] === "number" && Number.isFinite(w[k]) ? (w[k] as number) : null);
const time = (w: Wire, k: string): number | null => {
  const s = str(w, k);
  if (s === null) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
};

/** Configuration of a caller that has none loaded: no site names and no bounds. */
export const NO_TONNAGE_CONFIG: TonnageConfig = Object.freeze({ sites: {}, callSigns: {}, vehicleClasses: {} });

export type TonnageSourceName = "ENTERED" | "ESTIMATED";

export interface TonnageRow {
  id: number;
  tsMs: number | null;
  callSign: string;
  sourceCode: number | null;
  destCode: number | null;
  /** `Tapana Quarry > Block Plant`, or an empty string when a code is missing. */
  route: string;
  tenths: number;
  /** Null when the entry carries no recognised Haul Volume Source. */
  source: TonnageSourceName | null;
  scaleTicket: string | null;
  corrected: boolean;
}

/** Site name of a protocol code (Req 3.2, 3.3), else the code itself. */
function siteName(config: TonnageConfig, codes: Readonly<Record<string, number>>, code: number | null): string {
  if (code === null) return "";
  const key = Object.entries(codes).find(([, v]) => v === code)?.[0];
  if (key === undefined) return `0x${code.toString(16).toUpperCase().padStart(4, "0")}`;
  return config.sites[key]?.name ?? key;
}

export const sourceName = (config: TonnageConfig, code: number | null): string => siteName(config, SourceCode, code);
export const destinationName = (config: TonnageConfig, code: number | null): string => siteName(config, DestinationCode, code);

/** Entries of the operational day, newest first (highest id breaks a tie). Entries without a haul volume are skipped. */
export function buildTonnageRows(config: TonnageConfig, entries: readonly Wire[]): TonnageRow[] {
  const rows: TonnageRow[] = [];
  for (const e of entries) {
    const id = num(e, "id");
    const tenths = num(e, "tonnageTenths");
    const callSign = str(e, "callSign");
    if (id === null || tenths === null || callSign === null) continue;
    const sourceCode = num(e, "sourceCode");
    const destCode = num(e, "destCode");
    const s = str(e, "tonnageSource");
    rows.push({
      id,
      tsMs: time(e, "ts"),
      callSign,
      sourceCode,
      destCode,
      route: sourceCode === null && destCode === null ? "" : `${sourceName(config, sourceCode)} > ${destinationName(config, destCode)}`,
      tenths,
      source: s === "ENTERED" || s === "ESTIMATED" ? s : null,
      scaleTicket: str(e, "scaleTicket"),
      corrected: e.corrected === true,
    });
  }
  return rows.sort((a, b) => (b.tsMs ?? 0) - (a.tsMs ?? 0) || b.id - a.id);
}

export interface RouteTotal {
  key: string;
  route: string;
  /** Cumulative haul volume of the operational day, tenths of a cubic yard. */
  totalTenths: number;
  /** Portion of `totalTenths` whose Haul Volume Source is `ESTIMATED` (Req 10.6). */
  estimatedTenths: number;
  count: number;
}

/** Cumulative haul volume per source-destination pair with its `ESTIMATED` portion (Req 10.3, 10.6). Sorted by route name. */
export function cumulativeByRoute(rows: readonly TonnageRow[]): RouteTotal[] {
  const by = new Map<string, RouteTotal>();
  for (const r of rows) {
    const key = `${r.sourceCode ?? "?"}>${r.destCode ?? "?"}`;
    const t = by.get(key) ?? { key, route: r.route || "Unknown route", totalTenths: 0, estimatedTenths: 0, count: 0 };
    t.totalTenths += r.tenths;
    if (r.source === "ESTIMATED") t.estimatedTenths += r.tenths;
    t.count += 1;
    by.set(key, t);
  }
  return [...by.values()].sort((a, b) => (a.route < b.route ? -1 : a.route > b.route ? 1 : 0));
}

export interface AuditRow {
  id: number;
  correctionId: string;
  atMs: number | null;
  dispatcher: string;
  oldTenths: number;
  newTenths: number;
}

/** Haul Volume Audit Entries in ascending time order, whatever order the server sent them in (Req 30.12, 30.15). */
export function buildAuditRows(audit: readonly Wire[]): AuditRow[] {
  const rows: AuditRow[] = [];
  for (const a of audit) {
    const id = num(a, "id");
    const oldTenths = num(a, "oldTenths");
    const newTenths = num(a, "newTenths");
    if (id === null || oldTenths === null || newTenths === null) continue;
    rows.push({
      id, correctionId: str(a, "correctionId") ?? "", atMs: time(a, "correctedAt"),
      dispatcher: str(a, "dispatcher") ?? "", oldTenths, newTenths,
    });
  }
  return rows.sort((a, b) => (a.atMs ?? 0) - (b.atMs ?? 0) || a.id - b.id);
}

/** Haul Volume Bounds of the call sign's Vehicle Class in tenths, from the System Configuration (Req 30.9). */
export function boundsOf(config: TonnageConfig, callSign: string): HaulVolumeBoundsTenths {
  const cls = config.callSigns[callSign]?.vehicleClass;
  const vc = cls ? config.vehicleClasses[cls] : undefined;
  return boundsFromTons(vc?.minTons, vc?.maxTons);
}

export function targetOf(config: TonnageConfig, row: Pick<TonnageRow, "id" | "callSign" | "tenths">): CorrectionTarget {
  return { id: row.id, callSign: row.callSign, currentTenths: row.tenths, bounds: boundsOf(config, row.callSign) };
}
