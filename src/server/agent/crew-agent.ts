/**
 * Kiro Crew Agent core (task 9.1): deterministic rules over `AgentRepo`, run inside the ingest transaction.
 * This module owns the common step for every frame (frame or position row, last-seen, position, most recent
 * load status, no-contact clearing). Inventory, demurrage, hydration and alert rules attach in later tasks.
 * Broadcast events are collected in `ctx.events` and published by the caller after commit.
 */
import type { ResolvedConfig } from "../../../config/config-schema";
import { frameId } from "../../protocol/frame-id";
import type { ParsedFrame } from "../../protocol/frame";
import { StatusCode, type FrameHeader, type StatusCodeValue } from "../../protocol/types";
import type { AgentRepo, AlertType, PourRecord, TicketStatus, Truck, TruckPatch } from "../db/agent-repo";
import { applyPourFrame } from "./pour-tracking";
import { applyTicketAck } from "./ticket-ack";
import { onDemurrageEnRoute, onDemurrageLoaded } from "./demurrage";
import { isReadyMixTruck, onHydrationLoaded } from "./hydration";
import { isDumpTruck, onDumpedAtHopper, onDumpLoaded } from "./inventory";

export type AgentChannel = "RADIO" | "INTERNET";

/** Events collected during the transaction and published after commit (tech.md). */
export type AgentEvent =
  | { type: "status"; callSign: string; frameId: string; status: StatusCodeValue; channel: AgentChannel }
  | { type: "beacon"; callSign: string; frameId: string; channel: AgentChannel; positionUpdated: boolean }
  | { type: "ack"; callSign: string; frameId: string; channel: AgentChannel }
  | { type: "noContact"; callSign: string; flag: boolean }
  | { type: "tonnage"; callSign: string; tonnageLogId: number; tonnageTenths: number; source: "ENTERED" | "ESTIMATED" }
  | { type: "inventory"; plantCode: string; aggregate: "QUARTZITE" | "LIMESTONE"; levelTenths: number }
  | { type: "alert"; alertType: AlertType; alertId: number; callSign?: string; plantCode?: string; aggregate?: "QUARTZITE" | "LIMESTONE" }
  | { type: "pour"; pour: PourRecord }
  | {
      type: "ticket"; ticketId: number; ticketStatus: TicketStatus;
      /** Set when a Ticket ACK delivered the latest revision, so the sender can stop its timer (Req 32.13). */
      delivered?: true;
    }
  | { type: "alertAck"; alertType: AlertType; alertId: number }
  | { type: "alertResolved"; alertType: AlertType; alertId: number }
  | {
      /** Returned Concrete Record created or changed, broadcast after commit (Req 37.8). */
      type: "returned"; id: number; ticketId: number; plantCode: string; volumeTenths: number; reasonCode: number;
      returnedAt: Date; disposition: "PENDING" | "REUSED" | "WASTED" | "CREDITED";
      dispositionBy: string | null; dispositionAt: Date | null;
    }
  | {
      type: "demurrage"; callSign: string; loadingSite: string; freeMinutes: number; waitSeconds: number;
      excessMinutes: number; chargeCents: number;
      /** Set for a Site Demurrage event (Req 9.8, 36.9). Absent for loading demurrage. */
      ticketId?: number;
    };

export interface AgentFrameContext {
  /** Raw frame bytes as received, stored in `frames.raw`. */
  raw: Uint8Array;
  /** Channel of first receipt (Req 19). */
  channel: AgentChannel;
  /** Server receive time, stored as `last_seen_at` (Req 28.8, design No-contact). */
  receivedAt: Date;
  /**
   * Result of the Vehicle Class Haul Volume Bounds check made by ingest for a `LOADED` frame with a haul volume payload,
   * stored as `frames.tonnage_in_bounds`. Omitted for every other frame (stored as null) (Req 30.1, 30.2).
   */
  tonnageInBounds?: boolean;
}

/** Rules that later tasks plug in. Each runs after the common step, in the same transaction. */
export interface AgentRules {
  /** Pour tracking rule for 0xD0-0xD3 (task 9.23, Req 36.1-36.13). */
  applyPourFrame?: (f: ParsedFrame, ctx: AgentContext, step: CommonStepResult) => Promise<void>;
  /** Ticket delivery acknowledgement for 0xC1 (Ticket Delivery Service, Req 32). */
  applyTicketAck?: (f: ParsedFrame, ctx: AgentContext, step: CommonStepResult) => Promise<void>;
}

export interface AgentContext extends AgentFrameContext {
  repo: AgentRepo;
  /** `ConfigProvider` satisfies this. Read once per frame so a reload applies to later frames (Req 13.6). */
  config: { get(): ResolvedConfig };
  events: AgentEvent[];
  rules?: AgentRules;
}

export interface CommonStepResult {
  /** The Frame ID was already stored, nothing was changed (Req 27.6). */
  duplicate: boolean;
  frameId: string;
  frameTs: Date;
  /** Config snapshot read for this frame. */
  config: ResolvedConfig;
  /** Truck row after the common step. Undefined for a duplicate. */
  truck?: Truck;
}

const DUMP_OR_READY_MIX_LOAD_STATUSES: readonly number[] = [
  StatusCode.LOADED, StatusCode.EN_ROUTE, StatusCode.DUMPED_AT_HOPPER, StatusCode.RETURNING,
  StatusCode.ARRIVED_ON_SITE, StatusCode.POUR_STARTED, StatusCode.POUR_COMPLETE, StatusCode.RETURNED_TO_PLANT,
];

/** Ready-mix pour frames 0xD0-0xD3 (Req 36.13). */
export const isPourStatus = (s: number): boolean => s >= StatusCode.ARRIVED_ON_SITE && s <= StatusCode.RETURNED_TO_PLANT;

/** Frames that set the most recent load status: 0xA0-0xA3 and 0xD0-0xD3, never 0xB0 or 0xC1 (Req 27.2, 32.21, 36.13). */
export const isLoadStatus = (s: number): boolean => DUMP_OR_READY_MIX_LOAD_STATUSES.includes(s);

/**
 * No-Contact flag (Req 28.8). True when the time since `lastSeen` exceeds `timeoutSec`.
 * A truck that was never seen is not flagged. Any new frame sets `last_seen_at` to the receive time,
 * so the flag clears on the next call (Req 28.9).
 */
export function noContact(lastSeen: Date | null | undefined, now: Date, timeoutSec: number): boolean {
  return lastSeen != null && (now.getTime() - lastSeen.getTime()) / 1000 > timeoutSec;
}

const hasFix = (h: FrameHeader): boolean => !(h.lat === 0 && h.lon === 0);

function resolveVehicleClass(cfg: ResolvedConfig, callSign: string): string {
  return cfg.callSigns[callSign]?.vehicleClass ?? "UNKNOWN";
}

/**
 * Applies one validated frame. Returns `duplicate: true` without any change when the Frame ID is stored (Req 27.6).
 * Position Beacons and Ticket ACK Frames only touch last-seen (and, for beacons, the position): no inventory,
 * demurrage, haul volume, hydration, alert or most-recent-status processing (Req 27.2, 27.3, 32.20, 32.21).
 */
export async function applyFrame(f: ParsedFrame, ctx: AgentContext): Promise<CommonStepResult> {
  const cfg = ctx.config.get();
  const step = await commonStep(f, ctx, cfg);
  if (step.duplicate) return step;

  switch (f.header.status) {
    case StatusCode.POSITION_BEACON:
      break; // nothing beyond the common step (Req 27.2, 27.3)
    case StatusCode.TICKET_ACK:
      await (ctx.rules?.applyTicketAck ?? applyTicketAck)(f, ctx, step); // delivery acknowledgement (Req 32.13, 32.20)
      break;
    default:
      if (isPourStatus(f.header.status)) {
        // Pour frames stay out of stockpile and haul volume, and only 0xD2 reaches hydration (Req 36.13).
        await (ctx.rules?.applyPourFrame ?? applyPourFrame)(f, ctx, step); // pour tracking rule (Req 36)
      }
      else if (isReadyMixTruck(cfg, f.header.callSign)) {
        // Hydration starts on a ready-mix LOADED (Req 11.1). Other statuses leave the timer alone (Req 11.4, 36.4).
        if (f.header.status === StatusCode.LOADED) {
          await onHydrationLoaded(ctx.repo, cfg, f.header.callSign, step.frameTs, ctx.receivedAt, ctx.events);
        }
      }
      else if (isDumpTruck(cfg, f.header.callSign)) {
        // Stockpile, haul volume and demurrage rules apply to dump trucks only (Req 8.1, 9.1, 10.1).
        if (f.header.status === StatusCode.LOADED) {
          await onDumpLoaded(ctx.repo, f.header.callSign, step.frameId, step.frameTs);
          await onDemurrageLoaded(ctx.repo, f.header.callSign, f.header.source, step.frameTs); // (Req 9.1)
        } else if (f.header.status === StatusCode.EN_ROUTE) {
          await onDemurrageEnRoute(ctx.repo, cfg, f.header.callSign, step.frameId, step.frameTs, ctx.events); // (Req 9.2-9.4)
        } else if (f.header.status === StatusCode.DUMPED_AT_HOPPER) {
          await onDumpedAtHopper(f, ctx.repo, cfg, step.frameId, step.frameTs, ctx.events);
        }
      }
      break;
  }
  return step;
}

async function commonStep(f: ParsedFrame, ctx: AgentContext, config: ResolvedConfig): Promise<CommonStepResult> {
  const { repo } = ctx;
  const h = f.header;
  const id = frameId(h.callSign, h.seq, h.timestamp);
  const frameTs = new Date(h.timestamp * 1000);
  const isBeacon = h.status === StatusCode.POSITION_BEACON;
  const isAck = h.status === StatusCode.TICKET_ACK;

  const truck = await repo.getTruck(h.callSign);

  // Store the row. A repeated Frame ID changes nothing else (Req 27.6, 28.3).
  if (f.body.status === StatusCode.POSITION_BEACON) {
    const b = f.body.payload;
    // The ordering check reads the displayed position before this beacon is stored (Req 27.7).
    const r = await repo.insertPosition({
      frameId: id, callSign: h.callSign, lat: h.lat, lon: h.lon, speedKmh: b.speedKmh, headingDeg: b.headingDeg,
      lastStatus: b.lastStatus, sourceCode: h.source, destCode: h.destination, frameTs,
      channel: ctx.channel, receivedAt: ctx.receivedAt,
    });
    if (!r.inserted) return { duplicate: true, frameId: id, frameTs, config };
  } else {
    const loaded = f.body.status === StatusCode.LOADED ? f.body.payload : null;
    const r = await repo.insertFrame({
      frameId: id, callSign: h.callSign, status: h.status, sourceCode: h.source, destCode: h.destination,
      lat: h.lat, lon: h.lon, seq: h.seq, frameTs, channel: ctx.channel, receivedAt: ctx.receivedAt,
      netVolumeTenths: loaded ? loaded.volumeTenths : null,
      volumeInBounds: loaded ? (ctx.tonnageInBounds ?? null) : null,
      loadTicket: loaded ? loaded.loadTicket : null,
      payload: Buffer.from(f.payload), raw: Buffer.from(ctx.raw),
    });
    if (!r.inserted) return { duplicate: true, frameId: id, frameTs, config };
  }

  // Last-seen is the server receive time and never moves backwards. Any frame clears No-Contact (Req 28.9).
  const patch: TruckPatch = { callSign: h.callSign };
  if (!truck) patch.vehicleClass = resolveVehicleClass(config, h.callSign);
  const prevSeen = truck?.lastSeenAt ?? null;
  patch.lastSeenAt = prevSeen && prevSeen.getTime() > ctx.receivedAt.getTime() ? prevSeen : ctx.receivedAt;

  if (!truck?.lastFrameTs || frameTs.getTime() > truck.lastFrameTs.getTime()) patch.lastFrameTs = frameTs;

  // Most recent load status: status frames only, and only when not older than the stored one (Req 27.2, 32.21, 36.13).
  if (isLoadStatus(h.status) && (!truck?.lastStatusTs || frameTs.getTime() >= truck.lastStatusTs.getTime())) {
    patch.lastStatus = h.status;
    patch.lastStatusTs = frameTs;
  }

  // Displayed position: beacons and status frames with a GPS fix. A frame older than the stored
  // position is stored but does not move the truck (Req 27.7, 28.1).
  let positionUpdated = false;
  if (!isAck && hasFix(h)) {
    const stored = truck?.lastPositionTs ?? null;
    if (!stored || frameTs.getTime() >= stored.getTime()) {
      patch.lastLat = h.lat;
      patch.lastLon = h.lon;
      patch.lastPositionTs = frameTs;
      positionUpdated = true;
    }
  }

  await repo.upsertTruck(patch);

  if (noContact(prevSeen, ctx.receivedAt, config.beacon.noContactTimeoutSec)) {
    ctx.events.push({ type: "noContact", callSign: h.callSign, flag: false });
  }
  if (isBeacon) ctx.events.push({ type: "beacon", callSign: h.callSign, frameId: id, channel: ctx.channel, positionUpdated });
  else if (isAck) ctx.events.push({ type: "ack", callSign: h.callSign, frameId: id, channel: ctx.channel });
  else ctx.events.push({ type: "status", callSign: h.callSign, frameId: id, status: h.status, channel: ctx.channel });

  const updated = await repo.getTruck(h.callSign);
  return { duplicate: false, frameId: id, frameTs, config, truck: updated };
}
