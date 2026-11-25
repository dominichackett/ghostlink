// Pure model of the inventory panel (Req 8.2, 8.3, 8.4). Levels are integer tenths of a tonne and may be negative.
import systemConfig from "../../../config/system-config";
import type { SystemConfig } from "../../../config/config-schema";
import type { Wire } from "../../server/sync/messages";

const config: SystemConfig = systemConfig;
// The schema keys these by site and plant code. Wire rows carry any string, so they are looked up as plain records.
const lowStockTons: Readonly<Record<string, Partial<Record<"QUARTZITE" | "LIMESTONE", number>>>> = config.lowStockTons;
const siteNames: Readonly<Record<string, { name: string }>> = config.sites;

export type AggregateName = "QUARTZITE" | "LIMESTONE";
export const AGGREGATES: readonly AggregateName[] = ["QUARTZITE", "LIMESTONE"];

export interface StockCell {
  levelTenths: number;
  /** Configured low-stock threshold in tenths, or null when the plant has none. */
  thresholdTenths: number | null;
  /** True when the level is below the threshold (Req 8.3). */
  low: boolean;
}

export interface InventoryRow {
  plantCode: string;
  plantName: string;
  QUARTZITE: StockCell | null;
  LIMESTONE: StockCell | null;
}

const str = (w: Wire, k: string): string | null => (typeof w[k] === "string" ? (w[k] as string) : null);
const num = (w: Wire, k: string): number | null => (typeof w[k] === "number" && Number.isFinite(w[k]) ? (w[k] as number) : null);

function thresholdTenths(plantCode: string, aggregate: AggregateName): number | null {
  const t = lowStockTons[plantCode]?.[aggregate];
  return typeof t === "number" ? Math.round(t * 10) : null;
}

/** One row per plant that has a level, sorted by plant name. An aggregate with no level yet is null. */
export function buildInventoryRows(rows: readonly Wire[]): InventoryRow[] {
  const by = new Map<string, InventoryRow>();
  for (const r of rows) {
    const plantCode = str(r, "plantCode");
    const aggregate = str(r, "aggregate");
    const level = num(r, "levelTenths");
    if (plantCode === null || level === null || (aggregate !== "QUARTZITE" && aggregate !== "LIMESTONE")) continue;
    const row = by.get(plantCode) ?? {
      plantCode, plantName: siteNames[plantCode]?.name ?? plantCode, QUARTZITE: null, LIMESTONE: null,
    };
    const threshold = thresholdTenths(plantCode, aggregate);
    row[aggregate] = { levelTenths: level, thresholdTenths: threshold, low: threshold !== null && level < threshold };
    by.set(plantCode, row);
  }
  return [...by.values()].sort((a, b) => (a.plantName < b.plantName ? -1 : a.plantName > b.plantName ? 1 : 0));
}
