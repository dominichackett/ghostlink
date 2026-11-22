/**
 * Returned concrete rule and disposition (task 9.22, Req 36.16, 37.1-37.3, 37.5, 37.6, 37.8).
 * `syncReturnedConcrete` is called by the pour tracking rule (task 9.23) and the volume correction (task 9.24)
 * inside their transaction. `setDisposition` is the service function behind the disposition route (task 11.7).
 * Volumes are integer tenths of a cubic metre. Events are collected and published after commit (tech.md).
 */
import { DestinationCode } from "../../protocol/types";
import type { AgentRepo, AgentRepoTransactions, PourRecord, ReturnedConcrete } from "../db/agent-repo";
import { PLANT_CODES } from "../db/schema";
import type { AgentEvent } from "./crew-agent";
import { MAX_DISPATCHER_LENGTH } from "./corrections";

export const UNASSIGNED_PLANT = "UNASSIGNED";
export const SETTABLE_DISPOSITIONS = ["REUSED", "WASTED", "CREDITED"] as const;
export type SettableDisposition = (typeof SETTABLE_DISPOSITIONS)[number];

const isConcretePlant = (v: string | null | undefined): v is string =>
  v != null && (PLANT_CODES as readonly string[]).includes(v);

/** Plant code of a `RETURNED_TO_PLANT` destination code, only for `CONCRETE_PLANT_1`-`5` (Req 37.2). */
export function returnPlantForDestination(destCode: number): string | undefined {
  for (const name of PLANT_CODES) if (DestinationCode[name] === destCode) return name;
  return undefined;
}

/** The subset of a Pour Record the rule reads. */
export type ReturnedPourInput = Pick<
  PourRecord, "ticketId" | "returnedTenths" | "reasonCode" | "returnedAt" | "returnPlantCode"
>;

export function returnedEvent(r: ReturnedConcrete): AgentEvent {
  return {
    type: "returned", id: r.id, ticketId: r.ticketId, plantCode: r.plantCode, volumeTenths: r.volumeTenths,
    reasonCode: r.reasonCode, returnedAt: r.returnedAt, disposition: r.disposition,
    dispositionBy: r.dispositionBy, dispositionAt: r.dispositionAt,
  };
}

/**
 * Create or update the one Returned Concrete Record of a ticket from its Pour Record (Req 37.1-37.3).
 * - Record exists: update only the volume and reason code. Disposition, plant and time stay (Req 37.3).
 *   A volume of 0 keeps the record. No write or event when nothing changes.
 * - No record: create one when the Volume Returned is above zero and a return time is set, in either processing
 *   order of `POUR_COMPLETE` and `RETURNED_TO_PLANT`. Plant is the return plant when it is `CONCRETE_PLANT_1`-`5`,
 *   else the ticket Batching Plant, else `UNASSIGNED` (Req 37.2). Disposition is `PENDING` (Req 37.1).
 * Returns the record when it was created or changed, otherwise undefined.
 */
export async function syncReturnedConcrete(
  repo: AgentRepo, pour: ReturnedPourInput, events: AgentEvent[],
): Promise<ReturnedConcrete | undefined> {
  const volume = pour.returnedTenths ?? 0;
  const reason = pour.reasonCode ?? 0;
  const existing = await repo.getReturnedConcrete(pour.ticketId);
  let row: ReturnedConcrete;
  if (existing) {
    if (existing.volumeTenths === volume && existing.reasonCode === reason) return undefined;
    row = await repo.upsertReturnedConcrete({ ticketId: pour.ticketId, volumeTenths: volume, reasonCode: reason });
  } else if (volume > 0 && pour.returnedAt) {
    const ticket = isConcretePlant(pour.returnPlantCode) ? undefined : await repo.getTicketLatest(pour.ticketId);
    const plant = isConcretePlant(pour.returnPlantCode)
      ? pour.returnPlantCode
      : ticket?.batchingPlant ?? UNASSIGNED_PLANT;
    row = await repo.upsertReturnedConcrete({
      ticketId: pour.ticketId, plantCode: plant, volumeTenths: volume, reasonCode: reason,
      returnedAt: pour.returnedAt, disposition: "PENDING",
    });
  } else {
    return undefined;
  }
  events.push(returnedEvent(row));
  return row;
}

export interface DispositionInput {
  id: number;
  disposition: string;
  dispatcher: string;
}

export type DispositionResult =
  | { ok: true; record: ReturnedConcrete; events: AgentEvent[] }
  | { ok: false; status: 400 | 404; message: string };

/** Structural check of a disposition submission (Req 37.5, 37.6). Returns an error message or undefined. */
export function validateDisposition(i: Pick<DispositionInput, "disposition" | "dispatcher">): string | undefined {
  if (!(SETTABLE_DISPOSITIONS as readonly unknown[]).includes(i.disposition)) {
    return `Disposition must be one of ${SETTABLE_DISPOSITIONS.join(", ")}.`;
  }
  if (typeof i.dispatcher !== "string" || i.dispatcher.length < 1 || i.dispatcher.length > MAX_DISPATCHER_LENGTH) {
    return `Dispatcher name must be 1 to ${MAX_DISPATCHER_LENGTH} characters.`;
  }
  return undefined;
}

export interface DispositionDeps {
  repo: AgentRepo & AgentRepoTransactions;
  now?: () => Date;
}

/**
 * Store a Disposition, the dispatcher name and the UTC time (Req 37.5). 400 with no change for an invalid
 * Disposition or dispatcher name (Req 37.6), 404 for a missing record. Setting the same Disposition again is
 * allowed and updates the actor and time. The `returned` event is returned for publishing after commit (Req 37.8).
 */
export async function setDisposition(deps: DispositionDeps, input: DispositionInput): Promise<DispositionResult> {
  const bad = validateDisposition(input);
  if (bad) return { ok: false, status: 400, message: bad };
  if (!Number.isInteger(input.id) || input.id < 1) {
    return { ok: false, status: 404, message: `Returned concrete record ${input.id} was not found.` };
  }
  const at = (deps.now ?? (() => new Date()))();
  return deps.repo.transaction(async (repo): Promise<DispositionResult> => {
    const rec = await repo.lockReturnedConcrete(input.id);
    if (!rec) return { ok: false, status: 404, message: `Returned concrete record ${input.id} was not found.` };
    const row = await repo.upsertReturnedConcrete({
      ticketId: rec.ticketId, disposition: input.disposition as SettableDisposition,
      dispositionBy: input.dispatcher, dispositionAt: at,
    });
    return { ok: true, record: row, events: [returnedEvent(row)] };
  });
}
