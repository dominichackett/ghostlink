/**
 * Legal Delivery Ticket transitions (Req 31.7-31.11, design "Ticket state rules"). Pure: no repo access, so the
 * Ticket Service and the dashboard ticket list apply the same rules.
 */
import type { TicketRow, TicketStatus } from "../db/agent-repo";
import { MAX_TICKET_REVISION } from "./ticket-validation";

export type TicketAction = "update" | "cancel" | "arrived" | "complete";

/**
 * `revision` stores a new Ticket Revision, `status` changes the status of the latest revision in place. A dispatcher
 * marking `COMPLETED` on a `COMPLETED` ticket is a no-op success (Req 31.8).
 */
export const TICKET_TRANSITIONS: Record<TicketAction, {
  effect: "revision" | "status";
  from: readonly TicketStatus[];
  to: TicketStatus;
}> = {
  update: { effect: "revision", from: ["CREATED", "SENT", "ACKNOWLEDGED"], to: "CREATED" },
  cancel: { effect: "revision", from: ["CREATED", "SENT", "ACKNOWLEDGED", "ARRIVED_POURING"], to: "CANCELLED" },
  arrived: { effect: "status", from: ["SENT", "ACKNOWLEDGED"], to: "ARRIVED_POURING" },
  complete: { effect: "status", from: ["SENT", "ACKNOWLEDGED", "ARRIVED_POURING"], to: "COMPLETED" },
};

export type TransitionResult =
  | { ok: true; effect: "revision" | "status" | "noop"; to: TicketStatus }
  | { ok: false; status: 409; message: string };

export const statusText = (s: TicketStatus): string => s.replace("_", "/");

/** Decides whether `action` is legal for the ticket (Req 31.11). Revision 255 rejects every change except the no-op. */
export function transitionTicket(
  current: Pick<TicketRow, "ticketId" | "ticketStatus" | "revision">, action: TicketAction,
): TransitionResult {
  if (action === "complete" && current.ticketStatus === "COMPLETED") {
    return { ok: true, effect: "noop", to: "COMPLETED" };
  }
  const rule = TICKET_TRANSITIONS[action];
  const verb = { update: "updated", cancel: "cancelled", arrived: "marked ARRIVED/POURING", complete: "marked COMPLETED" }[action];
  if (!rule.from.includes(current.ticketStatus)) {
    return {
      ok: false, status: 409,
      message: `Ticket ${current.ticketId} is ${statusText(current.ticketStatus)} and cannot be ${verb}. Check the ticket status and try again.`,
    };
  }
  if (current.revision >= MAX_TICKET_REVISION) {
    return {
      ok: false, status: 409,
      message: `Ticket ${current.ticketId} is at revision ${MAX_TICKET_REVISION} and cannot be ${verb}. Create a new ticket instead.`,
    };
  }
  return { ok: true, effect: rule.effect, to: rule.to };
}
