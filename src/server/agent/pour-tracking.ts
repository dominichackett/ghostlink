/**
 * Pour tracking rule (task 9.23, Req 11.4, 36.1-36.6, 36.8, 36.10-36.16) for ready-mix frames 0xD0-0xD3.
 * Runs inside the ingest transaction after the common step. Merges are order independent. Frames never touch
 * inventory, tonnage or loading demurrage (Req 36.13). Events are collected and published after commit.
 * Volumes are integer tenths of a cubic metre. Dispatcher corrections are task 9.24.
 */
import type { ParsedFrame } from "../../protocol/frame";
import { StatusCode } from "../../protocol/types";
import type { AgentRepo, PourRecord, PourRecordPatch } from "../db/agent-repo";
import type { AgentContext, CommonStepResult } from "./crew-agent";
import { returnPlantForDestination, syncReturnedConcrete } from "./returned-concrete";
import { applySiteDemurrage } from "./site-demurrage";

export type VolumeCondition = "OVER_TOLERANCE" | "UNLINKED" | "TICKET_CANCELLED" | "REASON_INVALID";

const minDate = (a: Date | null | undefined, b: Date): Date => (a && a.getTime() <= b.getTime() ? a : b);

/** `max(0, later - earlier)` in whole seconds, or null when either time is missing (Req 36.8). */
export function diffSec(earlier: Date | null | undefined, later: Date | null | undefined): number | null {
  if (!earlier || !later) return null;
  return Math.max(0, Math.floor((later.getTime() - earlier.getTime()) / 1000));
}

/** Suspect checks of a `POUR_COMPLETE` (Req 36.6). */
export function volumeConditions(i: {
  pouredTenths: number; returnedTenths: number; reasonCode: number; ticketVolumeTenths: number; toleranceTenths: number;
  linked: boolean; cancelled: boolean; reasonCodes: readonly number[];
}): VolumeCondition[] {
  const out: VolumeCondition[] = [];
  if (i.pouredTenths + i.returnedTenths > i.ticketVolumeTenths + i.toleranceTenths) out.push("OVER_TOLERANCE");
  if (!i.linked) out.push("UNLINKED");
  if (i.cancelled) out.push("TICKET_CANCELLED");
  if (i.returnedTenths > 0 && (i.reasonCode === 0 || !i.reasonCodes.includes(i.reasonCode))) out.push("REASON_INVALID");
  return out;
}

/** Apply one 0xD0-0xD3 frame (Req 36.1-36.16). */
export async function applyPourFrame(f: ParsedFrame, ctx: AgentContext, step: CommonStepResult): Promise<void> {
  const body = f.body;
  if (
    body.status !== StatusCode.ARRIVED_ON_SITE && body.status !== StatusCode.POUR_STARTED &&
    body.status !== StatusCode.POUR_COMPLETE && body.status !== StatusCode.RETURNED_TO_PLANT
  ) return;
  const { repo, events } = ctx;
  const h = f.header;
  const ts = step.frameTs;
  const now = ctx.receivedAt;
  const { ticketId, revision } = body.payload;
  const linked = ticketId !== 0; // a frame with Ticket ID 0 creates no Pour Record (Req 36.1)
  const complete = body.status === StatusCode.POUR_COMPLETE ? body.payload : undefined;

  const pour = linked ? await repo.lockPour(ticketId) : undefined;
  const latest = linked ? await repo.getTicketLatest(ticketId) : undefined;
  const t0 = pour?.pourCompleteAt ?? null;
  const firstCompletion = complete !== undefined && t0 === null;
  const reentry = complete !== undefined && t0 !== null && ts.getTime() > t0.getTime();

  // A completion that is not newer leaves the Pour Record unchanged (Req 36.12).
  if (complete && !firstCompletion && !reentry) return;

  // First completion also ends the hydration countdown when the frame cannot be linked (Req 11.4, 36.4).
  if (firstCompletion) await repo.cancelHydration(h.callSign);

  const named = linked ? ((await repo.getTicketRevision(ticketId, revision)) ?? latest) : undefined;
  const ticketVolume = named?.volumeTenths ?? 0;

  const patch: PourRecordPatch = { ticketId, at: now };
  if (linked) {
    if (!pour || revision > pour.ticketRevision) {
      patch.ticketRevision = revision; // highest revision named, with its ordered volume (Req 36.14)
      patch.orderedTenths = ticketVolume;
    }
    if (!pour) patch.callSign = h.callSign;
  }

  let arrivedAt = pour?.arrivedAt ?? null;
  let startedAt = pour?.pourStartedAt ?? null;
  let completeAt = pour?.pourCompleteAt ?? null;
  switch (body.status) {
    case StatusCode.ARRIVED_ON_SITE:
      arrivedAt = minDate(arrivedAt, ts);
      patch.arrivedAt = arrivedAt;
      break;
    case StatusCode.POUR_STARTED:
      startedAt = minDate(startedAt, ts);
      patch.pourStartedAt = startedAt;
      break;
    case StatusCode.RETURNED_TO_PLANT:
      if (!pour?.returnedAt || ts.getTime() < pour.returnedAt.getTime()) {
        patch.returnedAt = ts;
        patch.returnPlantCode = returnPlantForDestination(h.destination) ?? null; // (Req 37.2)
      }
      break;
    case StatusCode.POUR_COMPLETE: {
      const p = body.payload;
      patch.pouredTenths = p.pouredTenths;
      patch.returnedTenths = p.returnedTenths;
      patch.reasonCode = p.reasonCode;
      patch.signeeName = p.signee;
      patch.pourCompleteAt = ts;
      completeAt = ts;
      if (firstCompletion) patch.channel = ctx.channel;
      break;
    }
  }
  patch.onSiteWaitSec = diffSec(arrivedAt, startedAt);
  patch.pourDurationSec = diffSec(startedAt, completeAt);

  // Volume Audit Entry for a driver re-entry, or a first completion over dispatcher-corrected volumes (Req 36.11, 38.7).
  if (complete && pour && (reentry || pour.pouredTenths !== null)) {
    const changed = pour.pouredTenths !== complete.pouredTenths || pour.returnedTenths !== complete.returnedTenths ||
      pour.reasonCode !== complete.reasonCode;
    if (changed) {
      await repo.insertVolumeAudit({
        correctionId: null, ticketId, actorKind: "DRIVER", actor: h.callSign, at: now,
        oldPouredTenths: pour.pouredTenths, oldReturnedTenths: pour.returnedTenths, oldReasonCode: pour.reasonCode,
        newPouredTenths: complete.pouredTenths, newReturnedTenths: complete.returnedTenths, newReasonCode: complete.reasonCode,
      });
    }
  }

  let row: PourRecord | undefined;
  if (linked) {
    row = await repo.upsertPour(patch);
    events.push({ type: "pour", pour: row });
  }

  if (firstCompletion && linked) {
    if (await repo.setTicketStatusForward(ticketId, "COMPLETED")) {
      events.push({ type: "ticket", ticketId, ticketStatus: "COMPLETED" });
    }
    await repo.clearTicketRetries(ticketId);
  } else if (!complete && linked && body.status !== StatusCode.RETURNED_TO_PLANT) {
    if (await repo.setTicketStatusForward(ticketId, "ARRIVED_POURING")) {
      events.push({ type: "ticket", ticketId, ticketStatus: "ARRIVED_POURING" });
    }
  }

  if (complete) await raiseVolumeReview(repo, ctx, step, h.callSign, complete, ticketVolume, linked, latest?.ticketStatus);

  if (row) {
    if (row.onSiteWaitSec !== null) {
      await applySiteDemurrage(repo, step.config, ticketId, h.callSign, row.onSiteWaitSec, ts, events);
    }
    if (complete || body.status === StatusCode.RETURNED_TO_PLANT) await syncReturnedConcrete(repo, row, events);
  }
}

async function raiseVolumeReview(
  repo: AgentRepo, ctx: AgentContext, step: CommonStepResult, callSign: string,
  c: { ticketId: number; pouredTenths: number; returnedTenths: number; reasonCode: number },
  ticketVolumeTenths: number, linked: boolean, ticketStatus: string | undefined,
): Promise<void> {
  const toleranceTenths = step.config.derived.volumeToleranceTenths;
  const conditions = volumeConditions({
    pouredTenths: c.pouredTenths, returnedTenths: c.returnedTenths, reasonCode: c.reasonCode, ticketVolumeTenths,
    toleranceTenths, linked: linked && ticketStatus !== undefined, cancelled: ticketStatus === "CANCELLED",
    reasonCodes: step.config.pour.returnReasons.map((r) => r.code),
  });
  if (conditions.length === 0) return;
  const alertId = await repo.insertAlert({
    type: "VOLUME_REVIEW", callSign, frameId: step.frameId, ticketId: linked ? c.ticketId : null, createdAt: ctx.receivedAt,
    detail: {
      ticketVolumeTenths, pouredTenths: c.pouredTenths, returnedTenths: c.returnedTenths, reasonCode: c.reasonCode,
      toleranceTenths, conditions,
    },
  });
  ctx.events.push({ type: "alert", alertType: "VOLUME_REVIEW", alertId, callSign });
}
