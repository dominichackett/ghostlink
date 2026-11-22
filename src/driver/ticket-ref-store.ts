// Ticket reference store (Req 5.12, 5.14, 33.17, 33.25, 33.26, 35.13).
// Source of truth for the Active Ticket: the Ticket Receiver's stored tickets (the highest stored revision that is
// not a cancellation and has not been poured). This store reads it and never keeps a second copy. It owns the Last
// Poured Ticket, the `ghostlink_last_poured` record `{ticketId, revision}`, cached in memory and written through to
// IndexedDB so it survives a restart between the pour and the return. No React.

import { StatusCode, type PourCompletePayload } from "../protocol/types";
import { resolveDestination, type Destination, type SiteCoordinates } from "./directions";
import type { AssembledFrame, TicketRef, TicketRefStatus } from "./frame-assembler";
import type { LastPouredTicket, Outbox } from "./outbox";
import type { PourEntryStore } from "./pour-entry-store";
import type { Route } from "./session-store";
import type { ReceivedTicket } from "./ticket-receiver";

// --- Pure rules ---------------------------------------------------------------------------------------------------

/**
 * Ticket reference for a ticket-reference status (Req 5.12, 5.14): `ARRIVED_ON_SITE` (0xD0) and `POUR_STARTED` (0xD1)
 * carry the Active Ticket, `RETURNED_TO_PLANT` (0xD3) carries the Last Poured Ticket. Null (encoded `0`/`0`) when the
 * corresponding ticket does not exist.
 */
export function ticketRefFor(
  status: TicketRefStatus,
  active: TicketRef | null | undefined,
  lastPoured: TicketRef | null | undefined,
): TicketRef | null {
  const src = status === StatusCode.RETURNED_TO_PLANT ? lastPoured : active;
  return src ? { ticketId: src.ticketId, revision: src.revision } : null;
}

/** Pour Complete target: the Active Ticket, else the Last Poured Ticket (design.md, Pour Complete Entry Screen). */
export function pourTargetOf(
  active: TicketRef | null | undefined,
  lastPoured: TicketRef | null | undefined,
): TicketRef | null {
  const t = active ?? lastPoured;
  return t ? { ticketId: t.ticketId, revision: t.revision } : null;
}

/** Data for the cancellation notice naming customer and job site (Req 33.17). The UI shows it (task 18.3). */
export interface CancelNotice {
  ticketId: number;
  revision: number;
  customer: string;
  jobSite: string;
}

// --- Store --------------------------------------------------------------------------------------------------------

export interface TicketRefStoreDeps {
  outbox: Pick<Outbox, "getLastPoured" | "setLastPoured" | "clearLastPoured" | "clearDriverData">;
  /** The Ticket Receiver: owns the Active Ticket. */
  tickets: { activeTicket(): ReceivedTicket | null; markPoured(ticketId: number): Promise<void> };
  pourEntries: Pick<PourEntryStore, "save">;
  /** Frame Assembler and Transport Selector, used by `sendTicketRef`. */
  assembler: { buildTicketRef(status: TicketRefStatus, ref: TicketRef | null): Promise<AssembledFrame> };
  selector: { send(frame: AssembledFrame): Promise<unknown> };
}

export class TicketRefStore {
  private lastPoured: LastPouredTicket | null = null;
  private notice: CancelNotice | null = null;
  private listeners = new Set<() => void>();

  constructor(private readonly deps: TicketRefStoreDeps) {}

  /** Reloads the Last Poured Ticket record from IndexedDB (Req 33.26). */
  async init(): Promise<void> {
    this.lastPoured = await this.deps.outbox.getLastPoured();
    this.emit();
  }

  // --- Reads -------------------------------------------------------------------------------------------------------

  /** The Active Ticket, read from the Ticket Receiver (Req 33.14). */
  activeTicket(): ReceivedTicket | null {
    return this.deps.tickets.activeTicket();
  }

  activeRef(): TicketRef | null {
    const a = this.activeTicket();
    return a ? { ticketId: a.ticketId, revision: a.revision } : null;
  }

  lastPouredTicket(): LastPouredTicket | null {
    return this.lastPoured ? { ...this.lastPoured } : null;
  }

  /** Ticket reference to put in a `0xD0`, `0xD1` or `0xD3` frame; null encodes `0`/`0` (Req 5.12, 5.14). */
  refFor(status: TicketRefStatus): TicketRef | null {
    return ticketRefFor(status, this.activeRef(), this.lastPoured);
  }

  /** Active Ticket, else Last Poured Ticket. */
  pourTarget(): TicketRef | null {
    return pourTargetOf(this.activeRef(), this.lastPoured);
  }

  /**
   * Directions destination: the Active Ticket's site, or the route destination once no Active Ticket remains
   * (Req 15.15, 33.25).
   */
  destination(route: Route | null | undefined, sites: SiteCoordinates): Destination | null {
    return resolveDestination(this.activeTicket(), route, sites);
  }

  /** The pending cancellation notice, or null. */
  cancelNotice(): CancelNotice | null {
    return this.notice ? { ...this.notice } : null;
  }

  dismissCancelNotice(): void {
    if (!this.notice) return;
    this.notice = null;
    this.emit();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  // --- Ticket Receiver hooks (pass as `onDisplay` and `onCancel`) --------------------------------------------------

  /** Ticket displayed: the Active Ticket is replaced (it is read from the receiver); Last Poured is unchanged. */
  onDisplay = (_ticket: ReceivedTicket): void => {
    this.emit();
  };

  /**
   * Cancellation revision stored. For the Active Ticket the receiver has already dropped it, so the Active Ticket is
   * cleared and Directions falls back to the route destination (Req 15.15, 33.17). Last Poured is unchanged. The
   * notice data is kept for the UI.
   */
  onCancel = (ticket: ReceivedTicket, info: { wasActive: boolean }): void => {
    if (info.wasActive) {
      this.notice = {
        ticketId: ticket.ticketId,
        revision: ticket.revision,
        customer: ticket.customer,
        jobSite: ticket.jobSite,
      };
    }
    this.emit();
  };

  // --- Events ------------------------------------------------------------------------------------------------------

  /**
   * Pour Complete confirmed (Req 33.25, 35.13). The entry is written before anything else, then the Last Poured
   * Ticket is set to the confirmed ticket and the Active Ticket is cleared. Call before the `0xD2` frame is queued.
   * Ticket ID 0 (no ticket, Req 35.15) changes nothing and is not stored.
   */
  async confirmPour(entry: PourCompletePayload): Promise<PourCompletePayload> {
    const stored = await this.deps.pourEntries.save(entry);
    if (entry.ticketId === 0) return stored;
    const ref = { ticketId: entry.ticketId, revision: entry.revision };
    await this.deps.outbox.setLastPoured(ref);
    this.lastPoured = ref;
    if (this.activeTicket()?.ticketId === entry.ticketId) await this.deps.tickets.markPoured(entry.ticketId);
    this.emit();
    return stored;
  }

  /** `RETURNED_TO_PLANT` was passed to the Transport Selector: clear the Last Poured Ticket (Req 5.14). */
  async onReturnedToPlantSent(): Promise<void> {
    await this.deps.outbox.clearLastPoured();
    this.lastPoured = null;
    this.emit();
  }

  /**
   * Builds a `0xD0`, `0xD1` or `0xD3` frame with its ticket reference and passes it to the Transport Selector. For
   * `0xD3` the Last Poured Ticket is cleared after the selector accepts the frame, and not when sending throws
   * (Req 5.12, 5.14).
   */
  async sendTicketRef(status: TicketRefStatus): Promise<AssembledFrame> {
    const frame = await this.deps.assembler.buildTicketRef(status, this.refFor(status));
    await this.deps.selector.send(frame);
    if (status === StatusCode.RETURNED_TO_PLANT) await this.onReturnedToPlantSent();
    return frame;
  }

  /**
   * Change Driver: stored tickets and partial bodies, the Last Poured Ticket and the pour entries of the previous
   * call sign are deleted (Req 33.23, 25.8). The Active Ticket goes with the stored tickets, so call this together
   * with `TicketReceiver.reset()`.
   */
  async reset(): Promise<void> {
    await this.deps.outbox.clearDriverData();
    this.lastPoured = null;
    this.notice = null;
    this.emit();
  }

  private emit(): void {
    for (const l of [...this.listeners]) l();
  }
}
