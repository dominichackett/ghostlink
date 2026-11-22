/**
 * Ticket Service: Delivery Ticket create, update, cancel, status changes, list and get (Req 31). It owns CRUD and
 * the legal state transitions. Delivery, retry and ACK handling belong to the Ticket Downlink Sender (tasks 14.2, 14.4).
 * Each write is one transaction. Events are collected inside it and published after commit (tech.md).
 */
import type { ResolvedConfig } from "../../../config/config-schema";
import type { AgentEvent } from "../agent/crew-agent";
import {
  UniqueViolationError,
  type AgentRepo, type AgentRepoTransactions, type DeliveryAttempt, type NewTicket, type TicketRow, type TicketStatus,
} from "../db/agent-repo";
import {
  MAX_TICKET_ID, MAX_TICKET_REVISION, validateTicketId, validateTicketInput,
  type TicketInput, type TicketValidationError,
} from "./ticket-validation";

export type TicketAction = "update" | "cancel" | "arrived" | "complete";

/**
 * Legal transitions (Req 31.7-31.10, design "Ticket state rules"). `revision` stores a new Ticket Revision,
 * `status` changes the status of the latest revision in place. A dispatcher marking `COMPLETED` on a `COMPLETED`
 * ticket is a no-op success (Req 31.8).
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

export type TicketFailure =
  | TicketValidationError
  | { ok: false; status: 404 | 409; message: string };

export type TicketResult<T> = { ok: true; value: T } | TicketFailure;

export interface TicketDetail {
  /** Latest revision. */
  ticket: TicketRow;
  /** Every revision, ascending (Req 31.12). */
  revisions: TicketRow[];
  /** Every delivery attempt of every revision, ascending by id. */
  attempts: DeliveryAttempt[];
}

export interface TicketServiceDeps {
  repo: AgentRepo & AgentRepoTransactions;
  config: { get(): ResolvedConfig };
  /** Post-commit publish hook (container `publishEvents`). Errors are swallowed: the write is committed. */
  publish?: (events: readonly AgentEvent[]) => void | Promise<void>;
  now?: () => Date;
}

export class TicketService {
  /**
   * Called after commit with each newly stored Ticket Revision (create, update, cancel) so the Ticket Downlink
   * Sender can start delivery within 2 s (Req 32.1, task 14.2). Errors are swallowed.
   */
  onRevisionStored?: (ticket: TicketRow) => void;

  constructor(private readonly deps: TicketServiceDeps) {}

  private now(): Date {
    return (this.deps.now ?? (() => new Date()))();
  }

  private after(events: AgentEvent[], stored?: TicketRow): void {
    try {
      if (events.length) void Promise.resolve(this.deps.publish?.(events)).catch(() => undefined);
    } catch { /* best effort */ }
    try {
      if (stored) this.onRevisionStored?.(stored);
    } catch { /* best effort */ }
  }

  /**
   * Creates revision 1 with `CREATED` and `PENDING` (Req 31.4). A blank Ticket ID is assigned as
   * `COALESCE(MAX(ticket_id),0)+1` under `FOR UPDATE`, with one retry on a duplicate key (Req 31.1).
   * An entered Ticket ID that is in use returns 409 (Req 31.2, 31.11).
   */
  async create(input: TicketInput): Promise<TicketResult<TicketRow>> {
    const v = validateTicketInput(input, this.deps.config.get());
    if (!v.ok) return v;
    const now = this.now();
    const row = {
      ...v.fields, revision: 1, action: "ISSUE", ticketStatus: "CREATED", deliveryState: "PENDING", createdAt: now,
    } as const;

    const result = await this.deps.repo.transaction(async (repo): Promise<TicketResult<TicketRow>> => {
      const inUse = (id: number): TicketFailure => ({
        ok: false, status: 409, message: `Ticket ID ${id} is already in use. Enter a different ID or leave it blank.`,
      });
      const insert = async (ticketId: number): Promise<TicketRow | "duplicate"> => {
        try {
          await repo.insertTicket({ ...row, ticketId });
        } catch (e) {
          if (e instanceof UniqueViolationError) return "duplicate";
          throw e;
        }
        return (await repo.getTicketRevision(ticketId, 1))!;
      };

      if (v.ticketId !== undefined) {
        if (await repo.getTicketLatest(v.ticketId)) return inUse(v.ticketId);
        const r = await insert(v.ticketId);
        return r === "duplicate" ? inUse(v.ticketId) : { ok: true, value: r };
      }
      for (let attempt = 0; attempt < 2; attempt++) {
        const id = await repo.nextTicketId();
        if (id > MAX_TICKET_ID) {
          return { ok: false, status: 409, message: `Ticket IDs are exhausted at ${MAX_TICKET_ID}. Enter an unused ID.` };
        }
        const r = await insert(id);
        if (r !== "duplicate") return { ok: true, value: r };
      }
      return { ok: false, status: 409, message: "Ticket ID was taken by another request. Submit the ticket again." };
    });

    if (result.ok) this.after([{ type: "ticket", ticketId: result.value.ticketId, ticketStatus: "CREATED" }], result.value);
    return result;
  }

  /** Stores revision + 1 with the new fields, `CREATED` and `PENDING` (Req 31.9). */
  async update(ticketId: number, input: Omit<TicketInput, "ticketId">): Promise<TicketResult<TicketRow>> {
    const idError = validateTicketId(ticketId);
    if (idError) return idError;
    const v = validateTicketInput({ ...input, ticketId: null }, this.deps.config.get());
    if (!v.ok) return v;
    return this.newRevision(ticketId, "update", (cur): NewTicket => ({
      ...v.fields, ticketId, revision: cur.revision + 1, action: "ISSUE", ticketStatus: "CREATED", deliveryState: "PENDING",
      createdAt: this.now(),
    }));
  }

  /** Stores revision + 1 with the action cancel, `CANCELLED` and `PENDING` (Req 31.10). Other fields carry over. */
  async cancel(ticketId: number): Promise<TicketResult<TicketRow>> {
    return this.newRevision(ticketId, "cancel", (cur): NewTicket => ({
      ticketId, revision: cur.revision + 1, action: "CANCEL", callSign: cur.callSign, customer: cur.customer,
      jobSite: cur.jobSite, siteLat: cur.siteLat, siteLon: cur.siteLon, mixDesign: cur.mixDesign,
      volumeTenths: cur.volumeTenths, batchTime: cur.batchTime, batchingPlant: cur.batchingPlant, notes: cur.notes,
      ticketStatus: "CANCELLED", deliveryState: "PENDING", createdAt: this.now(),
    }));
  }

  /** Dispatcher marks the ticket `ARRIVED/POURING` from `SENT` or `ACKNOWLEDGED` (Req 31.7). */
  markArrived(ticketId: number): Promise<TicketResult<TicketRow>> {
    return this.changeStatus(ticketId, "arrived");
  }

  /** Dispatcher marks the ticket `COMPLETED`. A `COMPLETED` ticket returns success unchanged (Req 31.8). */
  markCompleted(ticketId: number): Promise<TicketResult<TicketRow>> {
    return this.changeStatus(ticketId, "complete");
  }

  /** Latest revision of every ticket, ascending by Ticket ID (Req 31.12, sync snapshot). */
  list(): Promise<TicketRow[]> {
    return this.deps.repo.listTicketsLatest();
  }

  /** Latest revision, every revision and every delivery attempt. 404 for an unknown ticket (Req 31.12). */
  async get(ticketId: number): Promise<TicketResult<TicketDetail>> {
    const idError = validateTicketId(ticketId);
    if (idError) return idError;
    const { repo } = this.deps;
    const revisions = await repo.listTicketRevisions(ticketId);
    if (revisions.length === 0) return notFound(ticketId);
    return { ok: true, value: { ticket: revisions[revisions.length - 1], revisions, attempts: await repo.listDeliveryAttempts(ticketId) } };
  }

  private async newRevision(
    ticketId: number, action: "update" | "cancel", build: (cur: TicketRow) => NewTicket,
  ): Promise<TicketResult<TicketRow>> {
    const idError = validateTicketId(ticketId);
    if (idError) return idError;
    const result = await this.deps.repo.transaction(async (repo): Promise<TicketResult<TicketRow>> => {
      const cur = await repo.lockTicketLatest(ticketId);
      if (!cur) return notFound(ticketId);
      const t = transitionTicket(cur, action);
      if (!t.ok) return t;
      await repo.clearTicketRetries(ticketId); // earlier revisions stop retrying (Req 32.18)
      const next = build(cur);
      await repo.insertTicket(next);
      return { ok: true, value: (await repo.getTicketRevision(ticketId, next.revision))! };
    });
    if (result.ok) this.after([{ type: "ticket", ticketId, ticketStatus: result.value.ticketStatus }], result.value);
    return result;
  }

  private async changeStatus(ticketId: number, action: "arrived" | "complete"): Promise<TicketResult<TicketRow>> {
    const idError = validateTicketId(ticketId);
    if (idError) return idError;
    const out = await this.deps.repo.transaction(async (repo): Promise<TicketResult<{ row: TicketRow; changed: boolean }>> => {
      const cur = await repo.lockTicketLatest(ticketId);
      if (!cur) return notFound(ticketId);
      const t = transitionTicket(cur, action);
      if (!t.ok) return t;
      if (t.effect === "noop") return { ok: true, value: { row: cur, changed: false } };
      await repo.updateTicket(ticketId, cur.revision, { ticketStatus: t.to });
      if (t.to === "COMPLETED") await repo.clearTicketRetries(ticketId); // as for an agent completion (Req 36.4)
      return { ok: true, value: { row: { ...cur, ticketStatus: t.to }, changed: true } };
    });
    if (!out.ok) return out;
    if (out.value.changed) this.after([{ type: "ticket", ticketId, ticketStatus: out.value.row.ticketStatus }]);
    return { ok: true, value: out.value.row };
  }
}

function notFound(ticketId: number): TicketFailure {
  return { ok: false, status: 404, message: `Ticket ${ticketId} was not found. Check the ticket ID.` };
}
