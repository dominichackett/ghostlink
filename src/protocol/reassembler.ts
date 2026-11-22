/** Ticket Body reassembly on the Driver App (Req 3.23, 33.7, 33.8, 33.9, 33.11). */
import { concatFragments } from "./fragment";
import { decodeTicketBody } from "./ticket-body";
import type { TicketBody, TicketDownlinkPayload } from "./types";

export const DEFAULT_REASSEMBLY_TIMEOUT_MS = 600_000;

export type ReassemblyResult =
  | { kind: "pending" }
  | { kind: "complete"; ticketId: number; revision: number; body: Uint8Array; ticket: TicketBody }
  | {
      kind: "discarded";
      reason: "lower_revision" | "count_mismatch" | "invalid_fragment" | "invalid_body";
    };

export interface ReassemblerOptions {
  /** Reassembly timeout in ms (config `reassemblyTimeoutSec` * 1000). */
  timeoutMs?: number;
  /** Injected clock in ms. */
  now?: () => number;
}

interface Partial {
  ticketId: number;
  revision: number;
  fragCount: number;
  firstSeenAt: number;
  parts: Map<number, Uint8Array>;
}

/**
 * Keyed by `ticketId:revision`. The caller filters by frame type and call sign
 * (Req 33.6) and passes the decoded 0xC0 payload.
 */
export class Reassembler {
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private readonly partials = new Map<string, Partial>();
  private readonly highestRevision = new Map<number, number>();

  constructor(opts: ReassemblerOptions = {}) {
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_REASSEMBLY_TIMEOUT_MS;
    this.now = opts.now ?? Date.now;
  }

  /** Records a revision held or displayed elsewhere (for example received over the internet). */
  noteRevision(ticketId: number, revision: number): void {
    if (revision > (this.highestRevision.get(ticketId) ?? 0)) this.highestRevision.set(ticketId, revision);
  }

  /** Number of partial bodies currently held. */
  get size(): number {
    return this.partials.size;
  }

  /** Discards partials held longer than the timeout. Returns how many were removed (Req 33.9). */
  sweep(): number {
    const t = this.now();
    let n = 0;
    for (const [key, p] of this.partials) {
      if (t - p.firstSeenAt > this.timeoutMs) {
        this.partials.delete(key);
        n++;
      }
    }
    return n;
  }

  receive(f: TicketDownlinkPayload): ReassemblyResult {
    this.sweep();
    if (f.fragCount < 1 || f.fragIndex < 0 || f.fragIndex >= f.fragCount || f.fragment.length < 1) {
      return { kind: "discarded", reason: "invalid_fragment" };
    }
    const highest = this.highestRevision.get(f.ticketId) ?? 0;
    if (f.revision < highest) return { kind: "discarded", reason: "lower_revision" };

    if (f.revision > highest) {
      // A higher revision supersedes every partial of this Ticket ID (Req 33.9).
      for (const [key, p] of this.partials) if (p.ticketId === f.ticketId) this.partials.delete(key);
      this.highestRevision.set(f.ticketId, f.revision);
    }

    const key = `${f.ticketId}:${f.revision}`;
    let entry = this.partials.get(key);
    if (entry && entry.fragCount !== f.fragCount) {
      this.partials.delete(key);
      return { kind: "discarded", reason: "count_mismatch" };
    }
    if (!entry) {
      entry = { ticketId: f.ticketId, revision: f.revision, fragCount: f.fragCount, firstSeenAt: this.now(), parts: new Map() };
      this.partials.set(key, entry);
    }
    if (!entry.parts.has(f.fragIndex)) entry.parts.set(f.fragIndex, f.fragment.slice());
    if (entry.parts.size < entry.fragCount) return { kind: "pending" };

    this.partials.delete(key);
    const ordered: Uint8Array[] = [];
    for (let i = 0; i < entry.fragCount; i++) ordered.push(entry.parts.get(i)!);
    const body = concatFragments(ordered);
    try {
      const ticket = decodeTicketBody(body);
      return { kind: "complete", ticketId: f.ticketId, revision: f.revision, body, ticket };
    } catch {
      return { kind: "discarded", reason: "invalid_body" };
    }
  }
}
