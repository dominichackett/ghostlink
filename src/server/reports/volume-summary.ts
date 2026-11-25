/**
 * Pure daily volume aggregation, shared by the server (`VolumeReportService`, task 11.6) and the Dashboard client
 * (`src/dashboard/panels/volume-model.ts`, task 20.10), so both compute the same totals (Req 39.2, 39.3, 39.4, 40.7).
 * This module imports no repository, database or Node module. It holds plain data and pure functions only.
 *
 * Volumes are integer tenths of a cubic metre and charges are integer cents. Units appear only in the formatting
 * layer (`src/copy/format.ts`). A Pour Record counts in the operational day of its pour complete time.
 */
import { operationalDayKey } from "./operational-day";

/** Group key for tickets with no Batching Plant (Req 39.2). */
export const UNASSIGNED_PLANT = "UNASSIGNED";
/** Group key for a Pour Record whose ticket is unknown, so it has no customer name. */
export const UNKNOWN_CUSTOMER = "UNKNOWN";

export interface VolumeSums {
  orderedTenths: number;
  pouredTenths: number;
  returnedTenths: number;
  /** Number of Pour Records in the sums. */
  pours: number;
}
export interface VolumeRow extends VolumeSums {
  /** Plant code or `UNASSIGNED` for the plant breakdown, customer name for the customer breakdown. */
  key: string;
}
export interface DailyVolumeSummary {
  /** Operational day, `YYYY-MM-DD` at the configured offset. */
  day: string;
  /** Sorted by key. */
  byPlant: VolumeRow[];
  /** Sorted by key. */
  byCustomer: VolumeRow[];
  totals: VolumeSums;
  /** Sum of the Site Demurrage charges of the Pour Records in the day, in cents (Req 40.7). */
  siteDemurrageCents: number;
}
export interface VolumeReport {
  days: DailyVolumeSummary[];
  /** Sum of `siteDemurrageCents` over `days`. */
  siteDemurrageCents: number;
}

/** One Pour Record with the ticket data needed to group it. All inputs are plain data so the sums need no repo. */
export interface VolumeEntry {
  pourCompleteAt: Date | null;
  orderedTenths: number;
  /** `null` is counted as 0. */
  pouredTenths: number | null;
  returnedTenths: number | null;
  /** Batching Plant of the ticket, `null` or `undefined` when none (grouped as `UNASSIGNED`). */
  plant?: string | null;
  /** Customer name of the ticket, `null` or `undefined` when the ticket is unknown. */
  customer?: string | null;
  siteDemurrageCents?: number;
}

const zero = (): VolumeSums => ({ orderedTenths: 0, pouredTenths: 0, returnedTenths: 0, pours: 0 });
function add(into: VolumeSums, e: VolumeEntry): void {
  into.orderedTenths += e.orderedTenths;
  into.pouredTenths += e.pouredTenths ?? 0;
  into.returnedTenths += e.returnedTenths ?? 0;
  into.pours += 1;
}
function rows(map: Map<string, VolumeSums>): VolumeRow[] {
  return [...map.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, s]) => ({ key, ...s }));
}

/**
 * Pure daily summary (Req 39.2, 39.3, 40.7). Entries with no pour complete time are skipped. A day listed in
 * `days` but without entries appears with zero sums and no rows. Entries in other days are added as well, so
 * the result has one element per operational day, ascending.
 */
export function summarizeVolumes(entries: readonly VolumeEntry[], offsetMinutes: number, days: readonly string[] = []): VolumeReport {
  const byDay = new Map<string, { plant: Map<string, VolumeSums>; customer: Map<string, VolumeSums>; totals: VolumeSums; cents: number }>();
  const slot = (day: string) => {
    let d = byDay.get(day);
    if (!d) byDay.set(day, d = { plant: new Map(), customer: new Map(), totals: zero(), cents: 0 });
    return d;
  };
  for (const day of days) slot(day);
  for (const e of entries) {
    if (!e.pourCompleteAt) continue;
    const d = slot(operationalDayKey(e.pourCompleteAt, offsetMinutes));
    const plant = e.plant ?? UNASSIGNED_PLANT;
    const customer = e.customer ?? UNKNOWN_CUSTOMER;
    add(d.plant.get(plant) ?? (d.plant.set(plant, zero()), d.plant.get(plant)!), e);
    add(d.customer.get(customer) ?? (d.customer.set(customer, zero()), d.customer.get(customer)!), e);
    add(d.totals, e);
    d.cents += e.siteDemurrageCents ?? 0;
  }
  const out: DailyVolumeSummary[] = [...byDay.keys()].sort().map((day) => {
    const d = byDay.get(day)!;
    return { day, byPlant: rows(d.plant), byCustomer: rows(d.customer), totals: d.totals, siteDemurrageCents: d.cents };
  });
  return { days: out, siteDemurrageCents: out.reduce((s, d) => s + d.siteDemurrageCents, 0) };
}
