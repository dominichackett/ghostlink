/**
 * Alert rules owned by the inventory and tonnage tasks (task 9.2): low-stock alerts, Tonnage Review Alerts
 * and acknowledgement. Hydration and Volume Review alerts are written by their own rules.
 * Events are pushed to `events` and published by the caller after commit (tech.md).
 */
import type { ResolvedConfig } from "../../../config/config-schema";
import type { AgentRepo, Aggregate, AlertRow, PlantCode } from "../db/agent-repo";
import type { AgentEvent } from "./crew-agent";

/** Threshold in integer tenths, or undefined when the plant has no configured threshold (Req 13.3). */
export function lowStockThresholdTenths(cfg: ResolvedConfig, plant: PlantCode, agg: Aggregate): number | undefined {
  const t = (cfg.lowStockTons as Record<string, { QUARTZITE: number; LIMESTONE: number } | undefined>)[plant]?.[agg];
  return t === undefined ? undefined : Math.round(t * 10);
}

/**
 * Emits one low-stock alert per plant and aggregate when `levelTenths` is below the threshold and no unacknowledged
 * (`ACTIVE`) alert exists for the pair (Req 8.3). Returns the new alert id, or undefined when none was written.
 */
export async function evaluateLowStock(
  repo: AgentRepo, cfg: ResolvedConfig, plant: PlantCode, agg: Aggregate, levelTenths: number,
  now: Date, events: AgentEvent[],
): Promise<number | undefined> {
  const threshold = lowStockThresholdTenths(cfg, plant, agg);
  if (threshold === undefined || levelTenths >= threshold) return undefined;
  const open = await repo.findAlerts({ type: "LOW_STOCK", status: "ACTIVE", plantCode: plant, aggregate: agg });
  if (open.length > 0) return undefined;
  const alertId = await repo.insertAlert({
    type: "LOW_STOCK", plantCode: plant, aggregate: agg, levelTenths, thresholdTenths: threshold, createdAt: now,
  });
  events.push({ type: "alert", alertType: "LOW_STOCK", alertId, plantCode: plant, aggregate: agg });
  return alertId;
}

interface HaulReviewBase {
  callSign: string;
  /** Frame ID of the flagged `LOADED` frame. At most one alert per frame (unique key). */
  frameId: string;
  createdAt: Date;
}

/**
 * A Haul Review Alert is either for an out-of-bounds haul volume (reported value and bounds) or for a `LOADED` frame
 * sent before the Haul Unit Cutover Time (`preCutover: true`, no volume fields) (haul-cubic-yards Req 2.5, 4.1).
 */
export type TonnageReviewInput = HaulReviewBase & (
  | { reportedTenths: number; minTenths: number; maxTenths: number; preCutover?: undefined }
  | { preCutover: true; reportedTenths?: undefined; minTenths?: undefined; maxTenths?: undefined }
);

/** Records a Haul Review Alert for an out-of-bounds or pre-cutover `LOADED` frame (Req 30.2, 30.18; haul-cubic-yards Req 2.5, 4.1). Used by ingest. */
export async function raiseTonnageReview(repo: AgentRepo, a: TonnageReviewInput, events: AgentEvent[]): Promise<number> {
  const detail = a.preCutover === true
    ? { preCutover: true }
    : { reportedTenths: a.reportedTenths, minTenths: a.minTenths, maxTenths: a.maxTenths };
  const alertId = await repo.insertAlert({
    type: "TONNAGE_REVIEW", callSign: a.callSign, frameId: a.frameId, createdAt: a.createdAt, detail,
  });
  events.push({ type: "alert", alertType: "TONNAGE_REVIEW", alertId, callSign: a.callSign });
  return alertId;
}

/** True when the `LOADED` frame carries a Haul Review Alert (Req 30.17). */
export async function hasTonnageReview(repo: AgentRepo, loadedFrameId: string): Promise<boolean> {
  return (await repo.findAlerts({ type: "TONNAGE_REVIEW", frameId: loadedFrameId })).length > 0;
}

/**
 * True when the `LOADED` frame carries a Haul Review Alert that ingest raised for a frame sent before the Haul Unit
 * Cutover Time (`detail.preCutover === true`). The agent reads this instead of the cutover time (haul-cubic-yards
 * Req 2.5, 4.5).
 */
export async function hasPreCutoverReview(repo: AgentRepo, loadedFrameId: string): Promise<boolean> {
  const alerts = await repo.findAlerts({ type: "TONNAGE_REVIEW", frameId: loadedFrameId });
  return alerts.some((a) => (a.detail as { preCutover?: unknown } | null)?.preCutover === true);
}

export interface DumpUnroutedInput {
  callSign: string;
  /** Frame ID of the `DUMPED_AT_HOPPER` frame. At most one alert per frame (unique key `uq_alerts_type_frame`). */
  frameId: string;
  sourceCode: number;
  destCode: number;
  /** Frame timestamp, stored as the alert's `createdAt` (haul-cubic-yards Req 12.2). */
  createdAt: Date;
}

/**
 * Records an Unrouted Dump Alert for a `DUMPED_AT_HOPPER` frame that names no quarry or no plant (haul-cubic-yards
 * Req 12.1-12.3). The unique key (`type`, `frameId`) allows one alert per Frame ID. A row that already exists is
 * left alone, so a second call neither fails the transaction nor publishes a second event. Returns the alert id.
 */
export async function raiseDumpUnrouted(repo: AgentRepo, a: DumpUnroutedInput, events: AgentEvent[]): Promise<number> {
  const [existing] = await repo.findAlerts({ type: "DUMP_UNROUTED", frameId: a.frameId });
  if (existing) return existing.id;
  const alertId = await repo.insertAlert({
    type: "DUMP_UNROUTED", callSign: a.callSign, frameId: a.frameId, createdAt: a.createdAt,
    detail: { sourceCode: a.sourceCode, destCode: a.destCode },
  });
  events.push({ type: "alert", alertType: "DUMP_UNROUTED", alertId, callSign: a.callSign });
  return alertId;
}

/** Links the Tonnage Review Alert of the `LOADED` frame to the new tonnage log entry (Req 30.17). */
export async function linkTonnageReview(repo: AgentRepo, loadedFrameId: string, tonnageLogId: number): Promise<void> {
  for (const a of await repo.findAlerts({ type: "TONNAGE_REVIEW", frameId: loadedFrameId })) {
    await repo.updateAlert(a.id, { tonnageLogId });
  }
}

export type AcknowledgeResult =
  | { ok: true; alert: AlertRow }
  | { ok: false; reason: "not_found" | "not_active" };

/**
 * Dispatcher acknowledgement (Req 8.5, 30.18). Only an `ACTIVE` alert moves to `ACKNOWLEDGED`, so a repeated
 * acknowledgement or an acknowledgement of a resolved alert changes nothing.
 */
export async function acknowledgeAlert(
  repo: AgentRepo, alertId: number, by: string, at: Date, events: AgentEvent[] = [],
): Promise<AcknowledgeResult> {
  const a = await repo.getAlert(alertId);
  if (!a) return { ok: false, reason: "not_found" };
  if (a.status !== "ACTIVE") return { ok: false, reason: "not_active" };
  await repo.updateAlert(alertId, { status: "ACKNOWLEDGED", acknowledgedAt: at, acknowledgedBy: by });
  events.push({ type: "alertAck", alertType: a.type, alertId });
  return { ok: true, alert: { ...a, status: "ACKNOWLEDGED", acknowledgedAt: at, acknowledgedBy: by } };
}
