/**
 * Loading demurrage rules (task 9.3, Req 9.1-9.4, 9.6). Runs inside the ingest transaction, dump trucks only.
 * Charges are integer cents (Req 9.3, design Loading demurrage).
 */
import type { QuarrySiteCode, ResolvedConfig } from "../../../config/config-schema";
import { SourceCode } from "../../protocol/types";
import type { AgentRepo } from "../db/agent-repo";
import type { AgentEvent } from "./crew-agent";

/** Quarry site code for a frame source code, or undefined when the source is not a loading site. */
export function quarryForSource(sourceCode: number): QuarrySiteCode | undefined {
  if (sourceCode === SourceCode.TAPANA_QTZ) return "TAPANA_QTZ";
  if (sourceCode === SourceCode.MARACAS_LMS) return "MARACAS_LMS";
  return undefined;
}

export interface DemurrageCharge {
  waitSec: number;
  excessMin: number;
  chargeCents: number;
}

/** `excessMin = ceil((waitSec - freeMinutes*60) / 60)`; a charge exists only when `excessMin > 0` (Req 9.3). */
export function computeDemurrage(waitSec: number, freeMinutes: number, ratePerMinuteTTD: number): DemurrageCharge {
  const excessMin = Math.max(0, Math.ceil((waitSec - freeMinutes * 60) / 60));
  return { waitSec, excessMin, chargeCents: excessMin * Math.round(ratePerMinuteTTD * 100) };
}

/**
 * Dump truck `LOADED`: record the loading timestamp and site and begin tracking (Req 9.1).
 * A late older frame does not replace a newer open loading.
 */
export async function onDemurrageLoaded(
  repo: AgentRepo, callSign: string, sourceCode: number, frameTs: Date,
): Promise<void> {
  const site = quarryForSource(sourceCode);
  if (!site) return;
  const truck = await repo.getTruck(callSign);
  if (truck?.loadedAt && truck.loadedAt.getTime() > frameTs.getTime()) return;
  await repo.upsertTruck({ callSign, loadedAt: frameTs, loadingSite: site });
}

/**
 * Dump truck `EN_ROUTE`: record departure and, when the wait exceeds the free time, persist and emit one
 * demurrage event (Req 9.2, 9.3, 9.4, 9.6). The open loading is consumed, so a repeated `EN_ROUTE` without a
 * new `LOADED` emits nothing.
 */
export async function onDemurrageEnRoute(
  repo: AgentRepo, cfg: ResolvedConfig, callSign: string, frameId: string, frameTs: Date, events: AgentEvent[],
): Promise<void> {
  const truck = await repo.getTruck(callSign);
  if (!truck?.loadedAt || !truck.loadingSite) return;
  const { loadedAt, loadingSite } = truck;
  if (frameTs.getTime() < loadedAt.getTime()) return; // departure before loading: keep the open loading
  await repo.upsertTruck({ callSign, loadedAt: null, loadingSite: null });

  const terms = cfg.loadingSites[loadingSite as QuarrySiteCode];
  if (!terms) return;
  const waitSec = Math.floor((frameTs.getTime() - loadedAt.getTime()) / 1000);
  const c = computeDemurrage(waitSec, terms.freeMinutes, terms.ratePerMinuteTTD);
  if (c.excessMin <= 0) return;

  const siteName = cfg.sites[loadingSite as QuarrySiteCode]?.name ?? loadingSite;
  await repo.insertDemurrage({
    frameId, callSign, loadingSite: siteName, freeMinutes: terms.freeMinutes, waitSeconds: c.waitSec,
    excessMinutes: c.excessMin, chargeCents: c.chargeCents, createdAt: frameTs,
  });
  events.push({
    type: "demurrage", callSign, loadingSite: siteName, freeMinutes: terms.freeMinutes,
    waitSeconds: c.waitSec, excessMinutes: c.excessMin, chargeCents: c.chargeCents,
  });
}
