/**
 * Driver Presence and transport choice for ticket delivery (Req 32.2, 32.4, 32.5).
 * `SyncHub` owns the live presence map (`openPresence`, `recordPoll`, `hasPresence`). This module holds the pure
 * rules and the internet delivery sink that the ticket SSE stream and `GET /api/tickets/pending` (task 14.5) read.
 */
import type { TicketRow } from "../db/agent-repo";

export type DeliveryTransport = "INTERNET" | "VHF";

/** Driver Presence record of one call sign. `lastPollAt` is epoch ms, 0 for never. */
export interface PresenceRecord {
  sse: number;
  lastPollAt: number;
}

/** True with an open SSE stream, or a poll within 2 x the poll interval (Req 32.4). */
export function presenceActive(p: PresenceRecord | undefined, nowMs: number, pollIntervalSec: number): boolean {
  if (!p) return false;
  if (p.sse > 0) return true;
  return p.lastPollAt > 0 && nowMs - p.lastPollAt <= 2 * pollIntervalSec * 1000;
}

/**
 * Internet when Driver Presence exists and the previous attempt of the revision was not an internet attempt
 * (an internet attempt got no ACK within the retry interval). VHF otherwise (Req 32.2, 32.5).
 */
export function chooseTransport(input: { presence: boolean; previous?: DeliveryTransport }): DeliveryTransport {
  return input.presence && input.previous !== "INTERNET" ? "INTERNET" : "VHF";
}

/** Where an internet attempt hands the complete ticket (Req 32.2). */
export interface InternetTicketSink {
  push(callSign: string, ticket: TicketRow): void;
}

/**
 * Per-call-sign delivery queue. `push` stores the newest revision of each ticket and notifies SSE listeners.
 * Task 14.5 subscribes the SSE route with `subscribe` and the poll route reads `take`.
 */
export class TicketPushQueue implements InternetTicketSink {
  private readonly pending = new Map<string, Map<number, TicketRow>>();
  private readonly listeners = new Map<string, Set<(ticket: TicketRow) => void>>();

  push(callSign: string, ticket: TicketRow): void {
    const byTicket = this.pending.get(callSign) ?? new Map<number, TicketRow>();
    const cur = byTicket.get(ticket.ticketId);
    if (!cur || cur.revision <= ticket.revision) byTicket.set(ticket.ticketId, { ...ticket });
    this.pending.set(callSign, byTicket);
    for (const l of [...(this.listeners.get(callSign) ?? [])]) {
      try {
        l(ticket);
      } catch {
        // A broken stream must not stop delivery to the others.
      }
    }
  }

  /** Receives each pushed ticket of the call sign. Returns an unsubscribe function. */
  subscribe(callSign: string, listener: (ticket: TicketRow) => void): () => void {
    const set = this.listeners.get(callSign) ?? new Set();
    set.add(listener);
    this.listeners.set(callSign, set);
    return () => void set.delete(listener);
  }

  /** Returns and removes the tickets queued for the call sign, ascending by Ticket ID. */
  take(callSign: string): TicketRow[] {
    const byTicket = this.pending.get(callSign);
    this.pending.delete(callSign);
    return byTicket ? [...byTicket.values()].sort((a, b) => a.ticketId - b.ticketId) : [];
  }
}
