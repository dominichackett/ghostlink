// Ticket Receiver (Req 15.15, 33.4-33.7, 33.9-33.14, 33.16, 33.17, 33.19, 33.20, 33.22, 33.23).
// VHF fragments (0xC0) and internet tickets (SSE or poll) go through one path: keep the highest revision, display each
// revision once, store before ACK, then send a 0xC1 ACK through the Transport Selector. Frame parsing stays in
// `src/protocol/`; this module only filters and orchestrates. No React.

import { parseFrame, type ParsedFrame } from "../protocol/frame";
import { Reassembler } from "../protocol/reassembler";
import { StatusCode, type TicketBody, type TicketDownlinkPayload } from "../protocol/types";
import type { TimerApi } from "./beacon-scheduler";
import type { AssembledFrame, TicketRef } from "./frame-assembler";
import type { Outbox } from "./outbox";

export const TICKETS_STREAM_PATH = "/api/tickets/stream";
export const TICKETS_PENDING_PATH = "/api/tickets/pending";
/** Reassembly timeout check interval (Req 33.9). Not a product setting. */
export const REASSEMBLY_SWEEP_MS = 30_000;
/** Delay before the SSE stream is tried again after an interruption (matches the server `retry: 5000`). */
export const SSE_RETRY_MS = 5_000;

/** A ticket as the Driver App holds it. `batchTime` is Unix seconds. */
export interface ReceivedTicket {
  ticketId: number;
  revision: number;
  action: "ISSUE" | "CANCEL";
  callSign: string;
  customer: string;
  jobSite: string;
  siteLat: number;
  siteLon: number;
  mixDesign: string;
  volumeTenths: number;
  batchTime: number;
  notes: string;
  /** Unix ms when the revision was first stored. Orders the Active Ticket. */
  receivedAt: number;
  channel: "RADIO" | "INTERNET";
  /** Set when a Pour Complete entry for this revision was confirmed: it is no longer the Active Ticket (Req 33.25). */
  poured?: true;
}

/** A ticket row as `/api/tickets/stream` and `/api/tickets/pending` send it (JSON of the server `TicketRow`). */
export interface DeliveryTicket {
  ticketId: number;
  revision: number;
  action: "ISSUE" | "CANCEL";
  callSign: string;
  customer: string;
  jobSite: string;
  siteLat: number;
  siteLon: number;
  mixDesign: string;
  volumeTenths: number;
  /** ISO string (JSON of a Date) or Unix seconds. */
  batchTime: string | number;
  notes?: string | null;
}

interface StoredPartial {
  key: string;
  ticketId: number;
  revision: number;
  fragCount: number;
  firstSeenAt: number;
  fragments: { index: number; bytes: number[] }[];
}

// --- Pure rules ---------------------------------------------------------------------------------------------------

/**
 * Frame filter (Req 33.6): only a 0xC0 frame addressed to the stored call sign yields a fragment. Anything else
 * (other status, other call sign, no stored call sign) returns null: no display, storage or ACK.
 */
export function ticketFragmentFor(frame: ParsedFrame, storedCallSign: string | null): TicketDownlinkPayload | null {
  if (!storedCallSign || frame.header.callSign !== storedCallSign) return null;
  if (frame.body.status !== StatusCode.TICKET_DOWNLINK) return null;
  return frame.body.payload;
}

export type ReceiveDecision = "discard" | "ack_only" | "display";

/**
 * Display rule (Req 33.10-33.12). `held` is the highest stored revision for the Ticket ID (0 for none). A lower
 * revision is discarded with no ACK. The held revision is not displayed again but is ACKed again. A higher one is
 * displayed once.
 */
export function decideReceive(held: number, revision: number): ReceiveDecision {
  if (revision < held) return "discard";
  if (revision === held) return "ack_only";
  return "display";
}

/** Ticket reference carried by the ACK of a received ticket (Req 33.13, 3.24). */
export function ackRefFor(ticket: Pick<ReceivedTicket, "ticketId" | "revision">): TicketRef {
  return { ticketId: ticket.ticketId, revision: ticket.revision };
}

/** The Active Ticket: the most recently stored non-cancel ticket, unless its Ticket ID was cancelled later (Req 33.17). */
export function activeTicketOf(stored: readonly ReceivedTicket[]): ReceivedTicket | null {
  let best: ReceivedTicket | null = null;
  for (const t of stored) {
    if (t.action === "CANCEL" || t.poured) continue;
    if (!best || t.receivedAt > best.receivedAt || (t.receivedAt === best.receivedAt && t.ticketId > best.ticketId)) best = t;
  }
  return best;
}

export function ticketFromBody(
  ticketId: number,
  revision: number,
  callSign: string,
  body: TicketBody,
  receivedAt: number,
): ReceivedTicket {
  return {
    ticketId,
    revision,
    action: body.action === 1 ? "CANCEL" : "ISSUE",
    callSign,
    customer: body.customer,
    jobSite: body.jobSite,
    siteLat: body.siteLat,
    siteLon: body.siteLon,
    mixDesign: body.mixDesign,
    volumeTenths: body.volumeTenths,
    batchTime: body.batchTime,
    notes: body.notes,
    receivedAt,
    channel: "RADIO",
  };
}

export function ticketFromDelivery(t: DeliveryTicket, receivedAt: number): ReceivedTicket {
  const ms = typeof t.batchTime === "number" ? t.batchTime * 1000 : Date.parse(t.batchTime);
  return {
    ticketId: t.ticketId,
    revision: t.revision,
    action: t.action,
    callSign: t.callSign,
    customer: t.customer,
    jobSite: t.jobSite,
    siteLat: t.siteLat,
    siteLon: t.siteLon,
    mixDesign: t.mixDesign,
    volumeTenths: t.volumeTenths,
    batchTime: Number.isFinite(ms) ? Math.floor(ms / 1000) : 0,
    notes: t.notes ?? "",
    receivedAt,
    channel: "INTERNET",
  };
}

// --- Receiver -----------------------------------------------------------------------------------------------------

export interface EventSourceLike {
  readyState: number;
  onopen: ((e: unknown) => void) | null;
  onmessage: ((e: { data: string }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  /** Named events. The server sends config on a configuration change (ghostlink-admin-maps Req 13.10). */
  addEventListener?(type: string, listener: (e: { data: string }) => void): void;
  close(): void;
}

export interface TicketReceiverDeps {
  outbox: Pick<
    Outbox,
    | "putTicket"
    | "getTicket"
    | "allTickets"
    | "deleteTicket"
    | "putPartial"
    | "allPartials"
    | "deletePartial"
    | "clearDriverData"
  >;
  assembler: { buildTicketAck(ref: TicketRef): Promise<AssembledFrame> };
  selector: { send(frame: AssembledFrame): Promise<unknown>; reachable(): Promise<boolean> };
  /** Stored call sign, or null before one is selected. */
  callSign: () => string | null;
  /** Clock in ms since the epoch. */
  now: () => number;
  timers: TimerApi;
  isOnline: () => boolean;
  fetch: (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
  createEventSource: (url: string) => EventSourceLike;
  /** `tickets.pollIntervalSec` (default 15). */
  pollIntervalSec: () => number;
  /** `tickets.reassemblyTimeoutSec`. */
  reassemblyTimeoutSec: () => number;
  /** A revision shown for the first time (issue or update). The Active Ticket is now this ticket (Req 33.10, 33.14). */
  onDisplay?: (ticket: ReceivedTicket) => void;
  /**
   * A cancellation revision was stored. When `wasActive`, show the cancellation notice naming customer and job site,
   * clear the Active Ticket and restore the route destination (Req 33.17, 15.15).
   */
  onCancel?: (ticket: ReceivedTicket, info: { wasActive: boolean }) => void;
  onError?: (message: string, error?: unknown) => void;
  /**
   * The stream opened, or the server sent a config event with ersion. The Driver App refreshes its configuration (Req 13.10).
   * ersion is null when the stream only opened.
   */
  onConfigSignal?: (version: number | null) => void;
}

const ticketKey = (ticketId: number) => ticketId;

export class TicketReceiver {
  private reassembler: Reassembler;
  private replayAt: number | null = null;
  private tickets = new Map<number, ReceivedTicket>();
  private partials = new Map<string, StoredPartial>();
  private chain: Promise<void> = Promise.resolve();
  private pendingAcks = new Set<Promise<void>>();
  private sweepHandle: unknown = null;
  private pollHandle: unknown = null;
  private retryHandle: unknown = null;
  private es: EventSourceLike | null = null;
  private sseOpen = false;
  private running = false;
  private generation = 0;

  constructor(private readonly deps: TicketReceiverDeps) {
    this.reassembler = new Reassembler({
      timeoutMs: deps.reassemblyTimeoutSec() * 1000,
      now: () => this.replayAt ?? deps.now(),
    });
  }

  // --- Lifecycle ---------------------------------------------------------------------------------------------------

  /** Reloads stored tickets and partial bodies from IndexedDB (Req 33.22) and starts the sweep timer. */
  async init(): Promise<void> {
    const [stored, parts] = await Promise.all([
      this.deps.outbox.allTickets<ReceivedTicket>(),
      this.deps.outbox.allPartials<StoredPartial>(),
    ]);
    this.tickets = new Map(stored.map((t) => [ticketKey(t.ticketId), t]));
    for (const t of stored) this.reassembler.noteRevision(t.ticketId, t.revision);
    const timeoutMs = this.deps.reassemblyTimeoutSec() * 1000;
    for (const p of [...parts].sort((a, b) => a.revision - b.revision)) {
      const held = this.tickets.get(ticketKey(p.ticketId))?.revision ?? 0;
      if (p.revision < held || this.deps.now() - p.firstSeenAt > timeoutMs) {
        await this.deps.outbox.deletePartial(p.key);
        continue;
      }
      this.partials.set(p.key, p);
      this.replayAt = p.firstSeenAt;
      for (const f of p.fragments) {
        this.reassembler.receive({
          ticketId: p.ticketId,
          revision: p.revision,
          fragIndex: f.index,
          fragCount: p.fragCount,
          fragment: Uint8Array.from(f.bytes),
        });
      }
      this.replayAt = null;
    }
    this.scheduleSweep();
  }

  /** Change Driver: stops delivery and deletes tickets and partial bodies (Req 33.23, 25.8). */
  async reset(): Promise<void> {
    this.stopInternet();
    this.cancelSweep();
    await this.idle();
    this.tickets.clear();
    this.partials.clear();
    this.reassembler.sweep();
    await this.deps.outbox.clearDriverData();
    // A fresh Reassembler state is needed so held revisions of the previous driver do not leak.
    this.reassembler = new Reassembler({
      timeoutMs: this.deps.reassemblyTimeoutSec() * 1000,
      now: () => this.replayAt ?? this.deps.now(),
    });
  }

  /** Resolves when every queued ticket and ACK send has finished. For tests and shutdown. */
  async idle(): Promise<void> {
    await this.chain;
    while (this.pendingAcks.size) await Promise.all([...this.pendingAcks]);
  }

  /** The Active Ticket (Req 33.14). */
  activeTicket(): ReceivedTicket | null {
    return activeTicketOf([...this.tickets.values()]);
  }

  /**
   * Pour Complete confirmed: the ticket stays stored (its revision is still held) but stops being the Active
   * Ticket, and this survives a reload (Req 33.25).
   */
  async markPoured(ticketId: number): Promise<void> {
    const t = this.tickets.get(ticketKey(ticketId));
    if (!t || t.poured) return;
    const next: ReceivedTicket = { ...t, poured: true };
    this.tickets.set(ticketKey(ticketId), next);
    await this.deps.outbox.putTicket(ticketKey(ticketId), next);
  }

  /** Stored tickets (highest revision per Ticket ID). */
  storedTickets(): ReceivedTicket[] {
    return [...this.tickets.values()];
  }

  // --- Inputs ------------------------------------------------------------------------------------------------------

  /** Frame bytes from the RxController. Frames that do not parse are ignored (Req 33.6). */
  onRadioBytes(bytes: Uint8Array): void {
    const parsed = parseFrame(bytes, { mode: "decode" });
    if (parsed.ok) this.onRadioFrame(parsed);
  }

  onRadioFrame(frame: ParsedFrame): void {
    const frag = ticketFragmentFor(frame, this.deps.callSign());
    if (!frag) return;
    const callSign = frame.header.callSign;
    this.enqueue(() => this.handleFragment(frag, callSign));
  }

  onInternetTicket(t: DeliveryTicket): void {
    if (t.callSign !== this.deps.callSign()) return;
    this.enqueue(() => this.accept(ticketFromDelivery(t, this.deps.now())));
  }

  private enqueue(job: () => Promise<void>): void {
    this.chain = this.chain.then(job).catch((e) => this.deps.onError?.("Ticket processing failed.", e));
  }

  // --- VHF reassembly ----------------------------------------------------------------------------------------------

  private async handleFragment(frag: TicketDownlinkPayload, callSign: string): Promise<void> {
    const res = this.reassembler.receive(frag);
    const key = `${frag.ticketId}:${frag.revision}`;
    // A higher revision supersedes every partial of this Ticket ID (Req 33.9).
    for (const [k, p] of this.partials) {
      if (p.ticketId === frag.ticketId && p.revision < frag.revision) await this.dropPartial(k);
    }
    if (res.kind === "pending") {
      let p = this.partials.get(key);
      if (!p) {
        p = { key, ticketId: frag.ticketId, revision: frag.revision, fragCount: frag.fragCount, firstSeenAt: this.deps.now(), fragments: [] };
        this.partials.set(key, p);
      }
      if (!p.fragments.some((f) => f.index === frag.fragIndex)) {
        p.fragments.push({ index: frag.fragIndex, bytes: Array.from(frag.fragment) });
        await this.deps.outbox.putPartial(key, p);
      }
      return;
    }
    await this.dropPartial(key);
    if (res.kind === "discarded") return;
    await this.accept(ticketFromBody(res.ticketId, res.revision, callSign, res.ticket, this.deps.now()));
  }

  private async dropPartial(key: string): Promise<void> {
    if (this.partials.delete(key)) await this.deps.outbox.deletePartial(key);
  }

  private scheduleSweep(): void {
    this.cancelSweep();
    this.sweepHandle = this.deps.timers.setTimeout(() => {
      this.sweepHandle = null;
      this.reassembler.sweep();
      this.enqueue(async () => {
        const limit = this.deps.reassemblyTimeoutSec() * 1000;
        for (const [k, p] of [...this.partials]) {
          if (this.deps.now() - p.firstSeenAt > limit) await this.dropPartial(k);
        }
      });
      this.scheduleSweep();
    }, REASSEMBLY_SWEEP_MS);
  }

  private cancelSweep(): void {
    if (this.sweepHandle !== null) this.deps.timers.clearTimeout(this.sweepHandle);
    this.sweepHandle = null;
  }

  // --- Common path (Req 33.10-33.17) -------------------------------------------------------------------------------

  private async accept(ticket: ReceivedTicket): Promise<void> {
    const held = this.tickets.get(ticketKey(ticket.ticketId))?.revision ?? 0;
    const decision = decideReceive(held, ticket.revision);
    if (decision === "discard") return;
    if (decision === "ack_only") {
      this.ack(ticket);
      return;
    }
    const wasActive = this.activeTicket()?.ticketId === ticket.ticketId;
    this.reassembler.noteRevision(ticket.ticketId, ticket.revision);
    for (const [k, p] of this.partials) {
      if (p.ticketId === ticket.ticketId && p.revision <= ticket.revision) await this.dropPartial(k);
    }
    // Stored before the ACK is sent (Req 33.13).
    this.tickets.set(ticketKey(ticket.ticketId), ticket);
    await this.deps.outbox.putTicket(ticketKey(ticket.ticketId), ticket);
    if (ticket.action === "CANCEL") this.deps.onCancel?.(ticket, { wasActive });
    else this.deps.onDisplay?.(ticket);
    this.ack(ticket);
  }

  /** Assembles and sends the 0xC1 ACK without driver action; never blocks receiving (Req 33.13, 33.19). */
  private ack(ticket: ReceivedTicket): void {
    const p = this.deps.assembler
      .buildTicketAck(ackRefFor(ticket))
      .then((frame) => this.deps.selector.send(frame))
      .then(() => undefined)
      .catch((e) => this.deps.onError?.(`Ticket ${ticket.ticketId} ACK was not sent.`, e))
      .finally(() => this.pendingAcks.delete(p));
    this.pendingAcks.add(p);
  }

  // --- Internet delivery (Req 33.4, 33.5) --------------------------------------------------------------------------

  /** Starts SSE (with polling as fallback) while online. Call again when connectivity or the call sign changes. */
  startInternet(): void {
    this.running = true;
    void this.connect();
  }

  stopInternet(): void {
    this.running = false;
    this.generation++;
    this.closeStream();
    this.stopPolling();
    if (this.retryHandle !== null) this.deps.timers.clearTimeout(this.retryHandle);
    this.retryHandle = null;
  }

  private closeStream(): void {
    if (this.es) {
      this.es.onopen = this.es.onmessage = this.es.onerror = null;
      this.es.close();
    }
    this.es = null;
    this.sseOpen = false;
  }

  private async connect(): Promise<void> {
    const gen = ++this.generation;
    this.closeStream();
    const callSign = this.deps.callSign();
    if (!this.running || !callSign || !this.deps.isOnline()) return;
    let reachable = false;
    try {
      reachable = await this.deps.selector.reachable();
    } catch {
      reachable = false;
    }
    if (gen !== this.generation || !this.running) return;
    if (!reachable) {
      this.fallBack(gen);
      return;
    }
    const es = this.deps.createEventSource(`${TICKETS_STREAM_PATH}?callSign=${encodeURIComponent(callSign)}`);
    this.es = es;
    es.onopen = () => {
      if (gen !== this.generation) return;
      this.sseOpen = true;
      this.stopPolling();
      this.deps.onConfigSignal?.(null);
    };
    es.addEventListener?.("config", (e) => {
      if (gen !== this.generation) return;
      try {
        const v = (JSON.parse(e.data) as { version?: unknown }).version;
        this.deps.onConfigSignal?.(typeof v === "number" && Number.isFinite(v) ? v : null);
      } catch {
        this.deps.onConfigSignal?.(null);
      }
    });
    es.onmessage = (e) => {
      if (gen !== this.generation) return;
      try {
        this.onInternetTicket(JSON.parse(e.data) as DeliveryTicket);
      } catch (err) {
        this.deps.onError?.("A ticket message from the server could not be read.", err);
      }
    };
    es.onerror = () => {
      if (gen !== this.generation) return;
      this.closeStream();
      this.fallBack(gen);
    };
  }

  /** SSE is not available: poll at the poll interval and try the stream again later (Req 33.4, 33.5). */
  private fallBack(gen: number): void {
    if (this.pollHandle === null) void this.poll(gen);
    if (this.retryHandle === null) {
      this.retryHandle = this.deps.timers.setTimeout(() => {
        this.retryHandle = null;
        if (gen === this.generation && this.running) void this.connect();
      }, SSE_RETRY_MS);
    }
  }

  private stopPolling(): void {
    if (this.pollHandle !== null) this.deps.timers.clearTimeout(this.pollHandle);
    this.pollHandle = null;
  }

  private async poll(gen: number): Promise<void> {
    this.pollHandle = this.deps.timers.setTimeout(() => void this.poll(gen), this.deps.pollIntervalSec() * 1000);
    await this.pollOnce();
  }

  /** One `GET /api/tickets/pending` (also sets Driver Presence on the server). */
  async pollOnce(): Promise<void> {
    const callSign = this.deps.callSign();
    if (!callSign || !this.deps.isOnline()) return;
    try {
      const res = await this.deps.fetch(`${TICKETS_PENDING_PATH}?callSign=${encodeURIComponent(callSign)}`);
      if (!res.ok) return;
      const body = (await res.json()) as { tickets?: DeliveryTicket[] };
      for (const t of body.tickets ?? []) this.onInternetTicket(t);
    } catch {
      // Offline or unreachable: the next interval tries again.
    }
  }
}
