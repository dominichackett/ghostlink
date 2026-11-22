/**
 * Inventory and tonnage rules (task 9.2, Req 8, 10, 30.17). Runs inside the ingest transaction.
 * Tonnage and inventory are integer tenths of a tonne.
 */
import type { ResolvedConfig } from "../../../config/config-schema";
import type { ParsedFrame } from "../../protocol/frame";
import { DestinationCode, SourceCode } from "../../protocol/types";
import type { AgentRepo, Aggregate, FrameRow, PlantCode, TonnageLogRow } from "../db/agent-repo";
import { evaluateLowStock, hasTonnageReview, linkTonnageReview } from "./alerts";
import type { AgentEvent } from "./crew-agent";
import { operationalDayBounds } from "../reports/operational-day";

export type TonnageSource = TonnageLogRow["tonnageSource"];

/** `TAPANA_QTZ` is quartzite and `MARACAS_LMS` is blue limestone (Req 8.2). */
export function aggregateForSource(sourceCode: number): Aggregate | undefined {
  if (sourceCode === SourceCode.TAPANA_QTZ) return "QUARTZITE";
  if (sourceCode === SourceCode.MARACAS_LMS) return "LIMESTONE";
  return undefined;
}

/** Plant code for a destination code, or undefined for a non-plant destination. */
export function plantForDestination(destCode: number): PlantCode | undefined {
  for (const [name, code] of Object.entries(DestinationCode)) {
    if (code === destCode && name !== "DOWNLINK") return name;
  }
  return undefined;
}

/** True for a call sign whose Vehicle Class is a dump class. A ready-mix or unknown call sign has no inventory rule. */
export function isDumpTruck(cfg: ResolvedConfig, callSign: string): boolean {
  const cls = cfg.callSigns[callSign]?.vehicleClass;
  return cls !== undefined && cfg.vehicleClasses[cls]?.kind === "DUMP";
}

/** Nominal load in tenths: the call sign entry, else the Vehicle Class (Req 13.21). */
export function nominalTenths(cfg: ResolvedConfig, callSign: string): number {
  const entry = cfg.callSigns[callSign];
  const tons = entry?.nominalTons ?? (entry ? cfg.vehicleClasses[entry.vehicleClass]?.nominalTons : undefined);
  return Math.round((tons ?? 0) * 10);
}

export interface TonnageDecision {
  tonnageTenths: number;
  source: TonnageSource;
  scaleTicket: string | null;
}

/**
 * The tonnage and source for a dump. A linked `LOADED` frame supplies its Net Tonnage with `ENTERED` only when it
 * carries a tonnage, is not out of bounds, and has no Tonnage Review Alert. Every other case uses the nominal
 * tonnage with `ESTIMATED` (Req 8.1, 10.1, 30.17).
 */
export async function decideTonnage(
  repo: AgentRepo, cfg: ResolvedConfig, callSign: string, linked: FrameRow | undefined,
): Promise<TonnageDecision> {
  if (
    linked && linked.netTonnageTenths != null && linked.tonnageInBounds !== false &&
    !(await hasTonnageReview(repo, linked.frameId))
  ) {
    return { tonnageTenths: linked.netTonnageTenths, source: "ENTERED", scaleTicket: linked.scaleTicket };
  }
  return { tonnageTenths: nominalTenths(cfg, callSign), source: "ESTIMATED", scaleTicket: null };
}

/**
 * Dump truck `LOADED`: remember the most recent `LOADED` frame so the next `DUMPED_AT_HOPPER` can link it (Req 10.2).
 * An older frame arriving late does not replace a newer open one.
 */
export async function onDumpLoaded(
  repo: AgentRepo, callSign: string, frameId: string, frameTs: Date,
): Promise<void> {
  const truck = await repo.getTruck(callSign);
  if (truck?.openLoadedFrameId) {
    const open = await repo.getFrameByFrameId(truck.openLoadedFrameId);
    if (open && open.frameTs.getTime() > frameTs.getTime()) return;
  }
  await repo.upsertTruck({ callSign, openLoadedFrameId: frameId });
}

/**
 * Dump truck `DUMPED_AT_HOPPER` (Req 8.1, 8.2, 8.3, 10.1, 10.2, 10.7, 30.17). Consumes the open `LOADED` frame,
 * writes the tonnage log entry and the inventory increment with the same tonnage and source, links a Tonnage Review
 * Alert, and evaluates low stock. Does nothing when the source is not a quarry or the destination is not a plant,
 * because the aggregate or the inventory counter cannot be determined.
 */
export async function onDumpedAtHopper(
  f: ParsedFrame, repo: AgentRepo, cfg: ResolvedConfig, frameId: string, frameTs: Date, events: AgentEvent[],
): Promise<void> {
  const h = f.header;
  const truck = await repo.getTruck(h.callSign);
  const linkedId = truck?.openLoadedFrameId ?? null;
  const linked = linkedId ? await repo.getFrameByFrameId(linkedId) : undefined;
  if (linkedId) await repo.upsertTruck({ callSign: h.callSign, openLoadedFrameId: null }); // consume

  const aggregate = aggregateForSource(linked ? linked.sourceCode : h.source) ?? aggregateForSource(h.source);
  const plant = plantForDestination(h.destination);
  if (!aggregate || !plant) return;

  const d = await decideTonnage(repo, cfg, h.callSign, linked);
  const logId = await repo.insertTonnageLog({
    dumpFrameId: frameId, loadedFrameId: linked?.frameId ?? null, callSign: h.callSign,
    sourceCode: h.source, destCode: h.destination, aggregate, tonnageTenths: d.tonnageTenths,
    tonnageSource: d.source, scaleTicket: d.scaleTicket, lat: h.lat, lon: h.lon, ts: frameTs,
  });
  const level = await repo.addInventory(plant, aggregate, d.tonnageTenths, frameTs);
  if (linked) await linkTonnageReview(repo, linked.frameId, logId);

  events.push({ type: "tonnage", callSign: h.callSign, tonnageLogId: logId, tonnageTenths: d.tonnageTenths, source: d.source });
  events.push({ type: "inventory", plantCode: plant, aggregate, levelTenths: level });
  await evaluateLowStock(repo, cfg, plant, aggregate, level, frameTs, events);
}

export { operationalDayBounds };

export interface PairTonnage {
  sourceCode: number;
  destCode: number;
  totalTenths: number;
  /** Portion of `totalTenths` whose Tonnage Source is `ESTIMATED` (Req 10.6). */
  estimatedTenths: number;
}

/** Cumulative tonnage per source-destination pair for the operational day containing `at` (Req 10.3, 10.6). */
export async function cumulativeTonnage(repo: AgentRepo, cfg: ResolvedConfig, at: Date): Promise<PairTonnage[]> {
  const { start, end } = operationalDayBounds(at, cfg.server.operationalDayOffsetMinutes);
  const out = new Map<string, PairTonnage>();
  for (const e of await repo.listTonnageLog(start, end)) {
    const key = `${e.sourceCode}:${e.destCode}`;
    const p = out.get(key) ?? { sourceCode: e.sourceCode, destCode: e.destCode, totalTenths: 0, estimatedTenths: 0 };
    p.totalTenths += e.tonnageTenths;
    if (e.tonnageSource === "ESTIMATED") p.estimatedTenths += e.tonnageTenths;
    out.set(key, p);
  }
  return [...out.values()].sort((a, b) => a.sourceCode - b.sourceCode || a.destCode - b.destCode);
}
