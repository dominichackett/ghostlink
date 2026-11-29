// Pure model of the inventory panel (Req 8.2, 8.3, 8.4). Levels are integer tenths of a cubic yard and may be negative.
import type { Wire } from "../../server/sync/messages";

/**
 * The configuration blocks the model reads. The caller passes the active configuration (ghostlink-admin-maps Req 13.15).
 * Wire rows carry any string, so the blocks are looked up as plain records.
 */
export interface InventoryConfig {
  lowStockTons: Readonly<Record<string, Partial<Record<"QUARTZITE" | "LIMESTONE", number>>>>;
  sites: Readonly<Record<string, { name: string }>>;
}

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

function thresholdTenths(config: InventoryConfig, plantCode: string, aggregate: AggregateName): number | null {
  const t = config.lowStockTons[plantCode]?.[aggregate];
  return typeof t === "number" ? Math.round(t * 10) : null;
}

/** One row per plant that has a level, sorted by plant name. An aggregate with no level yet is null. */
export function buildInventoryRows(config: InventoryConfig, rows: readonly Wire[]): InventoryRow[] {
  const by = new Map<string, InventoryRow>();
  for (const r of rows) {
    const plantCode = str(r, "plantCode");
    const aggregate = str(r, "aggregate");
    const level = num(r, "levelTenths");
    if (plantCode === null || level === null || (aggregate !== "QUARTZITE" && aggregate !== "LIMESTONE")) continue;
    const row = by.get(plantCode) ?? {
      plantCode, plantName: config.sites[plantCode]?.name ?? plantCode, QUARTZITE: null, LIMESTONE: null,
    };
    const threshold = thresholdTenths(config, plantCode, aggregate);
    row[aggregate] = { levelTenths: level, thresholdTenths: threshold, low: threshold !== null && level < threshold };
    by.set(plantCode, row);
  }
  return [...by.values()].sort((a, b) => (a.plantName < b.plantName ? -1 : a.plantName > b.plantName ? 1 : 0));
}
