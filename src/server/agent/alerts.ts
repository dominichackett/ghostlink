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

export interface TonnageReviewInput {
  callSign: string;
  /** Frame ID of the out-of-bounds `LOADED` frame. At most one alert per frame (unique key). */
  frameId: string;
  reportedTenths: number;
  minTenths: number;
  maxTenths: number;
  createdAt: Date;
}

/** Records a Tonnage Review Alert for an out-of-bounds `LOADED` frame (Req 30.2, 30.18). Used by ingest (task 9.6). */
export async function raiseTonnageReview(repo: AgentRepo, a: TonnageReviewInput, events: AgentEvent[]): Promise<number> {
  const alertId = await repo.insertAlert({
    type: "TONNAGE_REVIEW", callSign: a.callSign, frameId: a.frameId, createdAt: a.createdAt,
    detail: { reportedTenths: a.reportedTenths, minTenths: a.minTenths, maxTenths: a.maxTenths },
  });
  events.push({ type: "alert", alertType: "TONNAGE_REVIEW", alertId, callSign: a.callSign });
  return alertId;
}

/** True when the `LOADED` frame carries a Tonnage Review Alert (Req 30.17). */
export async function hasTonnageReview(repo: AgentRepo, loadedFrameId: string): Promise<boolean> {
  return (await repo.findAlerts({ type: "TONNAGE_REVIEW", frameId: loadedFrameId })).length > 0;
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
