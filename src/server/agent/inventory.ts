/**
 * Inventory and haul volume rules (task 9.2, Req 8, 10, 30.17; haul-cubic-yards Req 2.5, 4, 5, 6, 12). Runs inside the
 * ingest transaction. Haul volume and stockpile levels are integer tenths of a cubic yard.
 */
import type { ResolvedConfig } from "../../../config/config-schema";
import type { ParsedFrame } from "../../protocol/frame";
import { DestinationCode, SourceCode } from "../../protocol/types";
import type { AgentRepo, Aggregate, FrameRow, PlantCode, TonnageLogRow } from "../db/agent-repo";
import {
  evaluateLowStock, hasPreCutoverReview, hasTonnageReview, linkTonnageReview, raiseDumpUnrouted,
} from "./alerts";
import type { AgentEvent } from "./crew-agent";
import { operationalDayBounds } from "../reports/operational-day";

export type TonnageSource = TonnageLogRow["volumeSource"];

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

/** `PRE_CUTOVER` is a decision only: no Haul Log row ever stores it (haul-cubic-yards design, Haul volume decision). */
export type HaulVolumeSource = TonnageSource | "PRE_CUTOVER";

export interface HaulVolumeDecision {
  /** 0 when `source` is `PRE_CUTOVER`: the caller must not use the value. */
  volumeTenths: number;
  source: HaulVolumeSource;
  loadTicket: string | null;
}

/**
 * The haul volume and source for a dump (haul-cubic-yards Req 2.5, 4.4, 4.5, 5.1, 5.2).
 * `PRE_CUTOVER` when the linked `LOADED` frame carries the pre-cutover Haul Review Alert that ingest wrote. The agent
 * reads that alert and never the cutover time. A linked frame supplies its Haul Volume with `ENTERED` only when it
 * carries one, is not out of bounds, and has no Haul Review Alert. Every other case uses the Nominal Load with
 * `ESTIMATED` (Req 8.1, 10.1, 30.17).
 */
export async function decideHaulVolume(
  repo: AgentRepo, cfg: ResolvedConfig, callSign: string, linked: FrameRow | undefined,
): Promise<HaulVolumeDecision> {
  if (linked && (await hasPreCutoverReview(repo, linked.frameId))) {
    return { volumeTenths: 0, source: "PRE_CUTOVER", loadTicket: null };
  }
  if (
    linked && linked.netVolumeTenths != null && linked.volumeInBounds !== false &&
    !(await hasTonnageReview(repo, linked.frameId))
  ) {
    return { volumeTenths: linked.netVolumeTenths, source: "ENTERED", loadTicket: linked.loadTicket };
  }
  return { volumeTenths: nominalTenths(cfg, callSign), source: "ESTIMATED", loadTicket: null };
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
 * Dump truck `DUMPED_AT_HOPPER` (Req 8.1, 8.2, 8.3, 10.1, 10.2, 10.7, 30.17; haul-cubic-yards Req 2.5, 12). Consumes
 * the open `LOADED` frame, writes the Haul Log entry and the stockpile increment with the same volume and source,
 * links a Haul Review Alert, and evaluates low stock. When the source is not a quarry or the destination is not a plant
 * it raises an Unrouted Dump Alert and books nothing. A linked pre-cutover `LOADED` frame books nothing either.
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
  if (!aggregate || !plant) {
    // No quarry or no plant: the haul cannot be booked. Raise one alert in this transaction and write nothing else
    // (haul-cubic-yards Req 12.1-12.3). The frame row and load status are already stored and the LOADED frame is consumed.
    await raiseDumpUnrouted(repo, {
      callSign: h.callSign, frameId, sourceCode: linked ? linked.sourceCode : h.source, destCode: h.destination,
      createdAt: frameTs,
    }, events);
    return;
  }

  const d = await decideHaulVolume(repo, cfg, h.callSign, linked);
  if (d.source === "PRE_CUTOVER") return; // no Haul Log entry, no stockpile change, alert stays unresolved (Req 2.5, 4.5)
  const logId = await repo.insertTonnageLog({
    dumpFrameId: frameId, loadedFrameId: linked?.frameId ?? null, callSign: h.callSign,
    sourceCode: h.source, destCode: h.destination, aggregate, volumeTenths: d.volumeTenths,
    volumeSource: d.source, loadTicket: d.loadTicket, lat: h.lat, lon: h.lon, ts: frameTs,
  });
  const level = await repo.addInventory(plant, aggregate, d.volumeTenths, frameTs);
  if (linked) await linkTonnageReview(repo, linked.frameId, logId);

  events.push({ type: "tonnage", callSign: h.callSign, tonnageLogId: logId, tonnageTenths: d.volumeTenths, source: d.source });
  events.push({ type: "inventory", plantCode: plant, aggregate, levelTenths: level });
  await evaluateLowStock(repo, cfg, plant, aggregate, level, frameTs, events);
}

export { operationalDayBounds };

export interface PairTonnage {
  sourceCode: number;
  destCode: number;
  totalTenths: number;
  /** Portion of `totalTenths` whose Haul Volume Source is `ESTIMATED` (Req 10.6). */
  estimatedTenths: number;
}

/** Cumulative haul volume per source-destination pair for the operational day containing `at` (Req 10.3, 10.6). */
export async function cumulativeTonnage(repo: AgentRepo, cfg: ResolvedConfig, at: Date): Promise<PairTonnage[]> {
  const { start, end } = operationalDayBounds(at, cfg.server.operationalDayOffsetMinutes);
  const out = new Map<string, PairTonnage>();
  for (const e of await repo.listTonnageLog(start, end)) {
    const key = `${e.sourceCode}:${e.destCode}`;
    const p = out.get(key) ?? { sourceCode: e.sourceCode, destCode: e.destCode, totalTenths: 0, estimatedTenths: 0 };
    p.totalTenths += e.volumeTenths;
    if (e.volumeSource === "ESTIMATED") p.estimatedTenths += e.volumeTenths;
    out.set(key, p);
  }
  return [...out.values()].sort((a, b) => a.sourceCode - b.sourceCode || a.destCode - b.destCode);
}
