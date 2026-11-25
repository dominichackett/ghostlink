// Pure model of the RETURNED tab (Req 37.4, 37.5, 37.8). No React and no browser dependency, so Node tests drive it
// directly. Volumes are integer tenths of a cubic metre.
import type { Wire } from "../../server/sync/messages";
import type { SettableDisposition } from "../../server/agent/disposition-rules";

export type DispositionName = "PENDING" | SettableDisposition;

export interface ReturnedRow {
  /** Id of the Returned Concrete Record (the route key). */
  id: number;
  ticketId: number;
  plantCode: string;
  volumeTenths: number;
  reasonCode: number;
  /** Configured label of the Return Reason Code, `Code n` when it is not configured, null for `NONE`. */
  reason: string | null;
  returnedMs: number | null;
  disposition: DispositionName;
  dispositionBy: string | null;
  dispositionAtMs: number | null;
}

const str = (w: Wire, k: string): string | null => (typeof w[k] === "string" ? (w[k] as string) : null);
const num = (w: Wire, k: string): number | null => (typeof w[k] === "number" && Number.isFinite(w[k]) ? (w[k] as number) : null);
const time = (w: Wire, k: string): number | null => {
  const s = str(w, k);
  if (s === null) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
};

const isDisposition = (v: string | null): v is DispositionName =>
  v === "PENDING" || v === "REUSED" || v === "WASTED" || v === "CREDITED";

/**
 * Disposition fields a successful submission returned, kept until the broadcast of the same change arrives. The tab
 * shows them over a record whose own Disposition is older, so the row changes on the answer of the server even when
 * the `returned` message is late (Req 37.5, 37.8).
 */
export type DispositionOverrides = ReadonlyMap<number, Wire>;

/** The record with the Disposition of `override` when that one was set later than the Disposition the record holds. */
export function applyOverride(record: Wire, override: Wire | undefined): Wire {
  if (!override) return record;
  const own = time(record, "dispositionAt");
  const theirs = time(override, "dispositionAt");
  if (theirs === null || (own !== null && own >= theirs)) return record;
  return {
    ...record,
    disposition: override.disposition,
    dispositionBy: override.dispositionBy ?? null,
    dispositionAt: override.dispositionAt,
  };
}

/**
 * Rows of the tab. `PENDING` records come first so none is missed, then the settled ones. Within each group the
 * newest return comes first (highest id breaks a tie).
 */
export function buildReturnedRows(
  records: readonly Wire[], labels: ReadonlyMap<number, string> = new Map(), overrides: DispositionOverrides = new Map(),
): ReturnedRow[] {
  const rows: ReturnedRow[] = [];
  for (const raw of records) {
    const id = num(raw, "id");
    const ticketId = num(raw, "ticketId");
    const volumeTenths = num(raw, "volumeTenths");
    if (id === null || ticketId === null || volumeTenths === null) continue;
    const w = applyOverride(raw, overrides.get(id));
    const d = str(w, "disposition");
    const reasonCode = num(w, "reasonCode") ?? 0;
    rows.push({
      id,
      ticketId,
      plantCode: str(w, "plantCode") ?? "UNASSIGNED",
      volumeTenths,
      reasonCode,
      reason: reasonCode === 0 ? null : labels.get(reasonCode) ?? `Code ${reasonCode}`,
      returnedMs: time(w, "returnedAt"),
      disposition: isDisposition(d) ? d : "PENDING",
      dispositionBy: str(w, "dispositionBy"),
      dispositionAtMs: time(w, "dispositionAt"),
    });
  }
  const rank = (r: ReturnedRow) => (r.disposition === "PENDING" ? 0 : 1);
  return rows.sort((a, b) => rank(a) - rank(b) || (b.returnedMs ?? 0) - (a.returnedMs ?? 0) || b.id - a.id);
}

export function pendingCount(rows: readonly ReturnedRow[]): number {
  return rows.reduce((n, r) => n + (r.disposition === "PENDING" ? 1 : 0), 0);
}
