// Pure model of the ticket list (Req 31.7-31.14, 32.15, 36.15, 39.6). Rows come from the sync snapshot: the latest
// revision of each ticket with its latest delivery attempt, the Pour Records and the Site Demurrage events. Volumes are
// integer tenths of m³, charges are integer cents, waits are seconds. No React, so Node tests drive it directly.
import type { DeliveryStateName } from "../../design/status";
import type { TicketStatus } from "../../server/db/agent-repo";
import type { Wire } from "../../server/sync/messages";
import { transitionTicket } from "../../server/tickets/ticket-transitions";

const STATUSES: readonly TicketStatus[] = ["CREATED", "SENT", "ACKNOWLEDGED", "ARRIVED_POURING", "COMPLETED", "CANCELLED"];
const DELIVERY: readonly DeliveryStateName[] = ["PENDING", "DELIVERED", "UNDELIVERED"];

const str = (w: Wire, k: string): string | null => (typeof w[k] === "string" ? (w[k] as string) : null);
const num = (w: Wire, k: string): number | null => (typeof w[k] === "number" && Number.isFinite(w[k]) ? (w[k] as number) : null);
const isObj = (v: unknown): v is Wire => v !== null && typeof v === "object" && !Array.isArray(v);
const time = (w: Wire, k: string): number | null => {
  const s = str(w, k);
  if (s === null) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
};

/** What a dispatcher can do with a ticket row. */
export type TicketRowAction = "edit" | "arrived" | "complete" | "cancel" | "resend";

export interface PourColumns {
  orderedTenths: number;
  pouredTenths: number | null;
  returnedTenths: number | null;
  /** Configured label of the Return Reason code, or the code when it is not configured. Null when none was reported. */
  reason: string | null;
  onSiteWaitSec: number | null;
  pourDurationSec: number | null;
  /** The Pour Record was corrected by the dispatcher (Req 39.4). */
  corrected: boolean;
}

export interface TicketListRow {
  ticketId: number;
  callSign: string;
  customer: string;
  jobSite: string;
  mixDesign: string;
  volumeTenths: number;
  batchMs: number | null;
  revision: number;
  status: TicketStatus;
  delivery: DeliveryStateName;
  attempts: number;
  /** Transport and start time of the latest Ticket Delivery Attempt, null before the first (Req 31.12). */
  lastAttempt: { transport: "INTERNET" | "VHF"; atMs: number | null } | null;
  pour: PourColumns | null;
  /** Site Demurrage charge of the ticket in cents, null when none is billed. */
  siteDemurrageCents: number | null;
  /** Actions that are legal for the row now, in menu order. */
  actions: readonly TicketRowAction[];
  // Fields the edit form starts from.
  siteLat: number;
  siteLon: number;
  notes: string;
  batchingPlant: string | null;
}

/**
 * Actions that are legal for a ticket now (Req 31.7-31.11, 31.14). Edit, cancel, arrived and completed use the server's
 * `transitionTicket`, so the list and the REST API agree. `COMPLETED` is not offered for a `COMPLETED` ticket, which the
 * server accepts as a no-op. Resend is offered for an `UNDELIVERED` ticket only.
 */
export function legalActions(
  t: { ticketId: number; revision: number; status: TicketStatus; delivery: DeliveryStateName },
): TicketRowAction[] {
  const cur = { ticketId: t.ticketId, ticketStatus: t.status, revision: t.revision };
  const out: TicketRowAction[] = [];
  if (t.delivery === "UNDELIVERED") out.push("resend");
  if (transitionTicket(cur, "update").ok) out.push("edit");
  if (transitionTicket(cur, "arrived").ok) out.push("arrived");
  const complete = transitionTicket(cur, "complete");
  if (complete.ok && complete.effect !== "noop") out.push("complete");
  if (transitionTicket(cur, "cancel").ok) out.push("cancel");
  return out;
}

/** Rows for the list. A malformed ticket is skipped. Order is the snapshot order, the table sorts. */
export function buildTicketRows(
  tickets: readonly Wire[],
  pours: readonly Wire[],
  demurrage: readonly Wire[],
  reasonLabels: ReadonlyMap<number, string> = new Map(),
): TicketListRow[] {
  const pourById = new Map<number, Wire>();
  for (const p of pours) {
    const id = num(p, "ticketId");
    if (id !== null) pourById.set(id, p);
  }
  const chargeById = new Map<number, number>();
  for (const e of demurrage) {
    const id = num(e, "ticketId");
    const cents = num(e, "chargeCents");
    if (id !== null && cents !== null && cents > 0) chargeById.set(id, cents);
  }
  const rows: TicketListRow[] = [];
  for (const t of tickets) {
    const ticketId = num(t, "ticketId");
    const status = STATUSES.find((s) => s === t.ticketStatus);
    const delivery = DELIVERY.find((s) => s === t.deliveryState);
    const callSign = str(t, "callSign");
    if (ticketId === null || !status || !delivery || callSign === null) continue;
    const revision = num(t, "revision") ?? 1;
    const p = pourById.get(ticketId);
    const reasonCode = p ? num(p, "reasonCode") : null;
    const attempt = isObj(t.lastAttempt) ? t.lastAttempt : null;
    rows.push({
      ticketId, callSign, revision, status, delivery,
      customer: str(t, "customer") ?? "",
      jobSite: str(t, "jobSite") ?? "",
      mixDesign: str(t, "mixDesign") ?? "",
      volumeTenths: num(t, "volumeTenths") ?? 0,
      batchMs: time(t, "batchTime"),
      attempts: num(t, "attemptCount") ?? 0,
      lastAttempt: attempt && (attempt.transport === "INTERNET" || attempt.transport === "VHF")
        ? { transport: attempt.transport, atMs: time(attempt, "startedAt") }
        : null,
      pour: p
        ? {
          orderedTenths: num(p, "orderedTenths") ?? num(t, "volumeTenths") ?? 0,
          pouredTenths: num(p, "pouredTenths"),
          returnedTenths: num(p, "returnedTenths"),
          reason: reasonCode === null || reasonCode === 0 ? null : reasonLabels.get(reasonCode) ?? `Code ${reasonCode}`,
          onSiteWaitSec: num(p, "onSiteWaitSec"),
          pourDurationSec: num(p, "pourDurationSec"),
          corrected: p.corrected === true,
        }
        : null,
      siteDemurrageCents: chargeById.get(ticketId) ?? null,
      actions: legalActions({ ticketId, revision, status, delivery }),
      siteLat: num(t, "siteLat") ?? 0,
      siteLon: num(t, "siteLon") ?? 0,
      notes: str(t, "notes") ?? "",
      batchingPlant: str(t, "batchingPlant"),
    });
  }
  return rows;
}

/** Default order of the list: batch time descending, then Ticket ID descending (Req 31.12). */
export function sortByBatchTimeDesc(rows: readonly TicketListRow[]): TicketListRow[] {
  return [...rows].sort((a, b) => (b.batchMs ?? 0) - (a.batchMs ?? 0) || b.ticketId - a.ticketId);
}

/** `ARRIVED_POURING` shown as `ARRIVED/POURING`. */
export const statusDisplay = (s: TicketStatus): string => s.replace("_", "/");

/** The `UNDELIVERED` rows, which the list shows as a prominent alert identified by Ticket ID and call sign (Req 31.13). */
export function undeliveredRows(rows: readonly TicketListRow[]): TicketListRow[] {
  return rows.filter((r) => r.delivery === "UNDELIVERED" && r.status !== "CANCELLED");
}
