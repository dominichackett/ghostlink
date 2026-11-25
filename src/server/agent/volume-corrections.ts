/**
 * Volume corrections with audit (task 9.24, Req 36.7, 37.3, 38.2-38.7, 38.9). One transaction per correction.
 * Volumes are integer tenths of a cubic metre. Events are returned for the caller to publish after commit
 * (Req 38.9, tech.md). The REST route (task 11.7) calls `applyVolumeCorrection`.
 */
import type { ResolvedConfig } from "../../../config/config-schema";
import type { AgentRepo, AgentRepoTransactions, PourRecord, ReturnedConcrete } from "../db/agent-repo";
import type { AgentEvent } from "./crew-agent";
import { syncReturnedConcrete } from "./returned-concrete";

import {
  REASON_NONE, validateVolumeCorrectionInput, validateVolumeCorrectionValues,
  type VolumeCorrectionError, type VolumeCorrectionInput,
} from "./volume-correction-rules";

// The pure rules live in `volume-correction-rules.ts`, which the dashboard dialog imports too (Req 38.6).
export { REASON_NONE, validateVolumeCorrectionInput, validateVolumeCorrectionValues };
export type { VolumeCorrectionError, VolumeCorrectionInput };
/** JSON-safe copy of the corrected records. Stored as `result_snapshot` and returned again for a repeated Correction ID. */
export interface VolumeCorrectionSnapshot {
  pour: {
    ticketId: number; ticketRevision: number; callSign: string; orderedTenths: number;
    pouredTenths: number | null; returnedTenths: number | null; reasonCode: number | null; corrected: boolean;
  };
  returned: { id: number; plantCode: string; volumeTenths: number; reasonCode: number; disposition: ReturnedConcrete["disposition"] } | null;
}

export interface VolumeCorrectionApplied {
  ok: true;
  /** `applied` wrote an audit entry. `unchanged` means equal values (Req 38.5). `replayed` returned the first result (Req 38.4). */
  outcome: "applied" | "unchanged" | "replayed";
  snapshot: VolumeCorrectionSnapshot;
  /** Events to publish after commit. Empty unless `outcome` is `applied`. */
  events: AgentEvent[];
}

export type VolumeCorrectionResult = VolumeCorrectionApplied | VolumeCorrectionError;

export interface VolumeCorrectionDeps {
  repo: AgentRepo & AgentRepoTransactions;
  config: { get(): ResolvedConfig };
  now?: () => Date;
}

function snapshotOf(p: PourRecord, r: ReturnedConcrete | undefined): VolumeCorrectionSnapshot {
  return {
    pour: {
      ticketId: p.ticketId, ticketRevision: p.ticketRevision, callSign: p.callSign, orderedTenths: p.orderedTenths,
      pouredTenths: p.pouredTenths, returnedTenths: p.returnedTenths, reasonCode: p.reasonCode, corrected: p.corrected,
    },
    returned: r
      ? { id: r.id, plantCode: r.plantCode, volumeTenths: r.volumeTenths, reasonCode: r.reasonCode, disposition: r.disposition }
      : null,
  };
}

/**
 * Applies one Volume Correction (Req 38.2-38.7). Order: validate input, lock the latest ticket revision (404 when
 * missing) and the Pour Record, return the first result for a repeated Correction ID (409 for another ticket),
 * validate the values, return unchanged when equal, then update or create the Pour Record with `corrected` set,
 * write one `DISPATCHER` Volume Audit Entry, sync the Returned Concrete Record and resolve Volume Review Alerts.
 * Any write failure rolls the whole transaction back (Req 38.3). A validation or not-found result writes nothing.
 * A created Pour Record has no times and the Ticket Status stays unchanged (Req 38.7).
 */
export async function applyVolumeCorrection(
  deps: VolumeCorrectionDeps, input: VolumeCorrectionInput,
): Promise<VolumeCorrectionResult> {
  const bad = validateVolumeCorrectionInput(input);
  if (bad) return bad;
  const now = (deps.now ?? (() => new Date()))();

  // The callback can re-run after a deadlock, so it builds its own events (see DrizzleRepo.transaction).
  return deps.repo.transaction(async (repo): Promise<VolumeCorrectionResult> => {
    const cfg = deps.config.get();
    const events: AgentEvent[] = [];

    const ticket = await repo.lockTicketLatest(input.ticketId);
    if (!ticket) return { ok: false, kind: "not_found", status: 404, message: `Ticket ${input.ticketId} was not found.` };
    const pour = await repo.lockPour(input.ticketId);

    // Applied corrections are found in `volume_audit`, unchanged ones in `correction_ids` (Req 38.4, 38.5).
    const audit = await repo.findVolumeAuditByCorrectionId(input.correctionId);
    const rec = audit ? undefined : await repo.findCorrectionId(input.correctionId);
    const prior = audit
      ? { ticketId: audit.ticketId, snapshot: audit.resultSnapshot }
      : rec ? { ticketId: rec.kind === "VOLUME" ? rec.targetId : undefined, snapshot: rec.resultSnapshot } : undefined;
    if (prior) {
      if (prior.ticketId !== input.ticketId) {
        return {
          ok: false, kind: "conflict", status: 409,
          message: prior.ticketId === undefined
            ? `Correction ID ${input.correctionId} was already used for a tonnage correction.`
            : `Correction ID ${input.correctionId} was already used for ticket ${prior.ticketId}.`,
        };
      }
      return { ok: true, outcome: "replayed", snapshot: prior.snapshot as VolumeCorrectionSnapshot, events: [] };
    }

    const checked = validateVolumeCorrectionValues(input, {
      ticketVolumeTenths: ticket.volumeTenths, toleranceTenths: cfg.derived.volumeToleranceTenths,
      reasonCodes: cfg.pour.returnReasons.map((r) => r.code), currentReasonCode: pour?.reasonCode ?? null,
    });
    if (!checked.ok) return checked;
    const reason = checked.reasonCode;

    if (
      pour && pour.pouredTenths === input.newPouredTenths && pour.returnedTenths === input.newReturnedTenths &&
      pour.reasonCode === reason
    ) {
      const snapshot = snapshotOf(pour, await repo.getReturnedConcrete(pour.ticketId));
      // No audit row, but the ID is recorded so a repeat returns this result (Req 38.4, 38.5).
      await repo.insertCorrectionId({
        correctionId: input.correctionId, kind: "VOLUME", targetId: input.ticketId, resultSnapshot: snapshot, recordedAt: now,
      });
      return { ok: true, outcome: "unchanged", events: [], snapshot };
    }

    const row = await repo.upsertPour({
      ticketId: input.ticketId, at: now,
      ...(pour ? {} : { ticketRevision: ticket.revision, callSign: ticket.callSign, orderedTenths: ticket.volumeTenths }),
      pouredTenths: input.newPouredTenths, returnedTenths: input.newReturnedTenths, reasonCode: reason, corrected: true,
    });
    events.push({ type: "pour", pour: row });

    await syncReturnedConcrete(repo, row, events); // (Req 37.3, 38.2)
    const returned = await repo.getReturnedConcrete(input.ticketId);
    const snapshot = snapshotOf(row, returned);

    await repo.insertVolumeAudit({
      correctionId: input.correctionId, ticketId: input.ticketId, actorKind: "DISPATCHER", actor: input.dispatcher, at: now,
      oldPouredTenths: pour?.pouredTenths ?? null, oldReturnedTenths: pour?.returnedTenths ?? null,
      oldReasonCode: pour?.reasonCode ?? null,
      newPouredTenths: input.newPouredTenths, newReturnedTenths: input.newReturnedTenths, newReasonCode: reason,
      resultSnapshot: snapshot,
    });
    await resolveVolumeReview(repo, input.ticketId, events); // (Req 38.2)

    return { ok: true, outcome: "applied", snapshot, events };
  });
}

async function resolveVolumeReview(repo: AgentRepo, ticketId: number, events: AgentEvent[]): Promise<void> {
  const open = (await repo.findAlerts({ type: "VOLUME_REVIEW", ticketId })).filter((a) => a.status !== "RESOLVED");
  await repo.resolveVolumeAlerts(ticketId);
  for (const a of open) events.push({ type: "alertResolved", alertType: a.type, alertId: a.id });
}
