/**
 * Ticket Downlink Sender: starts delivery attempts, retries and resend (Req 31.5, 31.14, 31.16, 32.1, 32.2, 32.5,
 * 32.6, 32.7, 32.15, 32.16, 32.18, 32.19). ACK handling is task 14.4, routes are 14.5, the Transmit Station
 * client channel is 14.6. Every write is one transaction and events publish after commit (tech.md).
 *
 * State machine (`nextDeliveryStep`), over the latest revision:
 *   PENDING --attempt n (n <= max), retry timer armed--> PENDING
 *   PENDING --timer fires with attemptCount == max, still no ACK--> UNDELIVERED
 *   UNDELIVERED --resend (count reset to 0)--> PENDING
 *   An ACK (task 14.4) sets DELIVERED and clears `nextRetryAt`. The timer re-checks both and never starts a
 *   fresh attempt after an ACK.
 */
import type { ResolvedConfig } from "../../../config/config-schema";
import { StatusCode } from "../../protocol/types";
import { encodeFrame } from "../../protocol/frame";
import { fragment } from "../../protocol/fragment";
import { encodeTicketBody } from "../../protocol/ticket-body";
import { encodeTicketDownlinkPayload } from "../../protocol/ticket-downlink";
import type { AgentEvent } from "../agent/crew-agent";
import type { AgentRepo, AgentRepoTransactions, DeliveryAttempt, TicketRow } from "../db/agent-repo";
import type { StationMessage } from "../sync/messages";
import type { StationReport } from "../sync/sync-hub";
import { chooseTransport, type DeliveryTransport, type InternetTicketSink } from "./presence";
import type { TicketFailure } from "./ticket-service";

type Repo = AgentRepo & AgentRepoTransactions;
type Tx = AgentRepo;

/** Delay before a retry timer is tried again after its transaction failed. */
export const SENDER_ERROR_RETRY_MS = 5_000;

export const retryKey = (ticketId: number): string => `ticket-retry:${ticketId}`;

// ------------------------------------------------------------- pure state machine

export type DeliveryOrigin = "START" | "TIMER";

export type DeliveryStep =
  | { kind: "SKIP"; reason: "NOT_PENDING" | "RETRY_CLEARED" | "ALREADY_STARTED" }
  | { kind: "UNDELIVERED" }
  | { kind: "ATTEMPT"; attemptNo: number };

/**
 * What to do with the latest revision when an attempt is due. `START` is a stored revision or a resend (the
 * count is 0). `TIMER` is the retry timer: a cleared `nextRetryAt` means an ACK, a new revision or a completed
 * pour stopped the retries (Req 32.18, 36.4).
 */
export function nextDeliveryStep(
  t: Pick<TicketRow, "deliveryState" | "attemptCount" | "nextRetryAt">, maxAttempts: number, origin: DeliveryOrigin,
): DeliveryStep {
  if (t.deliveryState !== "PENDING") return { kind: "SKIP", reason: "NOT_PENDING" };
  if (origin === "TIMER" && t.nextRetryAt === null) return { kind: "SKIP", reason: "RETRY_CLEARED" };
  if (origin === "START" && t.attemptCount > 0) return { kind: "SKIP", reason: "ALREADY_STARTED" };
  if (t.attemptCount >= maxAttempts) return { kind: "UNDELIVERED" }; // Req 32.16
  return { kind: "ATTEMPT", attemptNo: t.attemptCount + 1 };
}

// ------------------------------------------------------------- frame construction

export interface BuildFramesOptions {
  fragmentSizeBytes: number;
  now: Date;
}

/**
 * Encodes the Ticket Body, splits it by Fragment Size, takes one consecutive Sequence Number per fragment from
 * the persisted downlink counter of the call sign and returns the full frames in fragment order (Req 32.6, 32.7).
 * Call it inside the transaction that records the attempt so the counter and the attempt commit together.
 */
export async function buildDownlinkFrames(
  repo: Pick<Repo, "nextDownlinkSeq">, t: TicketRow, o: BuildFramesOptions,
): Promise<Uint8Array[]> {
  const body = encodeTicketBody({
    action: t.action === "CANCEL" ? 1 : 0,
    batchTime: Math.floor(t.batchTime.getTime() / 1000),
    siteLat: t.siteLat, siteLon: t.siteLon, volumeTenths: t.volumeTenths,
    mixDesign: t.mixDesign, customer: t.customer, jobSite: t.jobSite, notes: t.notes,
  });
  const parts = fragment(body, o.fragmentSizeBytes);
  const timestamp = Math.floor(o.now.getTime() / 1000);
  const frames: Uint8Array[] = [];
  for (let i = 0; i < parts.length; i++) {
    const seq = await repo.nextDownlinkSeq(t.callSign); // consecutive under the counter row lock
    frames.push(encodeFrame(
      { callSign: t.callSign, source: 0, destination: 0, status: StatusCode.TICKET_DOWNLINK, lat: 0, lon: 0, timestamp, seq },
      encodeTicketDownlinkPayload({
        ticketId: t.ticketId, revision: t.revision, fragIndex: i, fragCount: parts.length, fragment: parts[i],
      }),
    ));
  }
  return frames;
}

// ------------------------------------------------------------- sender

/** The Transmit Station as the sender sees it. `hubStationChannel` adapts `SyncHub`. Task 14.6 completes it. */
export interface StationChannel {
  get(): { audioGranted: boolean } | undefined;
  send(message: StationMessage): boolean;
  onReport(listener: (report: StationReport) => void): () => void;
  /** Sends a `notice` to every dashboard client. Used for a missing station or audio (Req 32.9). */
  notify?(code: string, message: string): void;
}

export interface SchedulerPort {
  schedule(key: string, at: Date, run: () => Promise<void>): void;
  cancel(key: string): void;
  onStart(hook: () => void | Promise<void>): void;
}

export interface DownlinkSenderDeps {
  repo: Repo;
  config: { get(): ResolvedConfig };
  scheduler: SchedulerPort;
  presence: { hasPresence(callSign: string, at?: Date): boolean };
  station: StationChannel;
  internet: InternetTicketSink;
  publish?: (events: readonly AgentEvent[]) => void | Promise<void>;
  now?: () => Date;
  /** Runs the first attempt after commit. Defaults to `setImmediate` (Req 32.1). */
  defer?: (fn: () => void) => void;
  log?: (message: string, error?: unknown) => void;
}

export type ResendResult = { ok: true; value: TicketRow } | TicketFailure;

interface Post {
  events: AgentEvent[];
  after: Array<() => void | Promise<void>>;
}

export class TicketDownlinkSender {
  /** VHF attempts waiting for `tx.done` or `tx.failed`. */
  private readonly inFlight = new Map<number, { ticketId: number; revision: number }>();
  private readonly offReport: () => void;

  constructor(private readonly d: DownlinkSenderDeps) {
    this.offReport = d.station.onReport((r) => void this.onStationReport(r).catch((e) => this.d.log?.("Station report failed.", e)));
    d.scheduler.onStart(() => this.restore());
  }

  private now(): Date {
    return this.d.now?.() ?? new Date();
  }

  dispose(): void {
    this.offReport();
  }

  /** Starts delivery for every new revision the service stores (Req 32.1, 32.18). */
  attach(service: { onRevisionStored?: (ticket: TicketRow) => void }): void {
    service.onRevisionStored = (t) => this.onRevisionStored(t);
  }

  /** Stops the timer of earlier revisions, then starts attempt 1 through `defer` (Req 32.1, 32.18). */
  onRevisionStored(t: TicketRow): void {
    this.d.scheduler.cancel(retryKey(t.ticketId));
    this.startSoon(t.ticketId);
  }

  /**
   * Resend (Req 31.14): `UNDELIVERED` only. Resets the attempt count, sets `PENDING` and starts an attempt within 2 s.
   * 404 for an unknown ticket, 409 for any other delivery state.
   */
  async resend(ticketId: number): Promise<ResendResult> {
    const post: Post = { events: [], after: [] };
    const result = await this.d.repo.transaction(async (repo): Promise<ResendResult> => {
      const t = await repo.lockTicketLatest(ticketId);
      if (!t) return { ok: false, status: 404, message: `Ticket ${ticketId} was not found. Check the ticket ID.` };
      if (t.deliveryState !== "UNDELIVERED") {
        return {
          ok: false, status: 409,
          message: `Ticket ${ticketId} is ${t.deliveryState} and cannot be resent. Only an UNDELIVERED ticket can be resent.`,
        };
      }
      await repo.updateTicket(ticketId, t.revision, { attemptCount: 0, deliveryState: "PENDING", nextRetryAt: null });
      post.events.push({ type: "ticket", ticketId, ticketStatus: t.ticketStatus });
      return { ok: true, value: { ...t, attemptCount: 0, deliveryState: "PENDING", nextRetryAt: null } };
    });
    if (result.ok) {
      this.d.scheduler.cancel(retryKey(ticketId));
      await this.publish(post.events);
      this.startSoon(ticketId);
    }
    return result;
  }

  /**
   * Stops every scheduled retry of the ticket (Req 36.4): cancels the timer and clears `next_retry_at`.
   * Even without this call, a timer that fires after the database row was cleared does nothing.
   */
  async clearTicketRetries(ticketId: number): Promise<void> {
    this.d.scheduler.cancel(retryKey(ticketId));
    await this.d.repo.transaction((r) => r.clearTicketRetries(ticketId));
  }

  /** Re-arms the retry of every `ticket_pending_retries` row with its remaining time. Overdue ones fire at once (Req 31.16). */
  async restore(): Promise<void> {
    for (const t of await this.d.repo.transaction((r) => r.listPendingRetries())) {
      if (t.nextRetryAt) this.arm(t.ticketId, t.nextRetryAt);
    }
  }

  /** Runs the attempt due for the ticket. Exposed for tests and for the timer. */
  async runAttempt(ticketId: number, origin: DeliveryOrigin): Promise<void> {
    const post: Post = { events: [], after: [] };
    try {
      await this.d.repo.transaction(async (repo) => {
        post.events.length = 0;
        post.after.length = 0;
        await this.attemptIn(repo, ticketId, origin, post);
      });
    } catch (error) {
      this.d.log?.(`Delivery attempt for ticket ${ticketId} failed.`, error);
      if (origin === "TIMER") this.arm(ticketId, new Date(this.now().getTime() + SENDER_ERROR_RETRY_MS));
      return;
    }
    await this.publish(post.events);
    for (const fn of post.after) {
      try {
        await fn();
      } catch (error) {
        this.d.log?.(`Delivery follow-up for ticket ${ticketId} failed.`, error);
      }
    }
  }

  // ------------------------------------------------------------- internals

  private startSoon(ticketId: number): void {
    const run = () => void this.runAttempt(ticketId, "START");
    (this.d.defer ?? ((fn) => void setImmediate(fn)))(run);
  }

  private arm(ticketId: number, at: Date): void {
    this.d.scheduler.schedule(retryKey(ticketId), at, () => this.runAttempt(ticketId, "TIMER"));
  }

  private async attemptIn(repo: Tx, ticketId: number, origin: DeliveryOrigin, post: Post): Promise<void> {
    const t = await repo.lockTicketLatest(ticketId);
    if (!t) return;
    const cfg = this.d.config.get().tickets;
    const now = this.now();
    const step = nextDeliveryStep(t, cfg.maxAttempts, origin);
    if (step.kind === "SKIP") return;

    const existing = await repo.listDeliveryAttempts(ticketId, t.revision);
    // A VHF attempt that never reported counts as used, recorded as TIMEOUT (design, Delivery algorithm).
    for (const a of existing) {
      if (a.result === "TX_PENDING") {
        await repo.updateDeliveryAttempt(a.id, { result: "TIMEOUT", endedAt: now });
        this.inFlight.delete(a.id);
      }
    }

    if (step.kind === "UNDELIVERED") {
      await repo.updateTicket(ticketId, t.revision, { deliveryState: "UNDELIVERED", nextRetryAt: null });
      post.events.push({ type: "ticket", ticketId, ticketStatus: t.ticketStatus });
      return;
    }

    const n = step.attemptNo;
    const previous = n > 1 ? lastAttempt(existing) : undefined;
    const transport = chooseTransport({
      presence: this.d.presence.hasPresence(t.callSign, now), previous: previous?.transport,
    });
    const retryAt = new Date(now.getTime() + cfg.retryIntervalSec * 1000);
    const status = n === 1 && t.ticketStatus === "CREATED" ? "SENT" : t.ticketStatus; // Req 31.5
    const base = { ticketId, revision: t.revision, attemptNo: n, transport, startedAt: now } as const;
    const ticket: TicketRow = { ...t, attemptCount: n, nextRetryAt: retryAt, ticketStatus: status };

    if (transport === "INTERNET") {
      await repo.insertDeliveryAttempt({ ...base, result: "PUSHED" });
      post.after.push(() => this.d.internet.push(t.callSign, ticket));
    } else {
      const station = this.d.station.get();
      if (!station || !station.audioGranted) { // Req 32.9
        await repo.insertDeliveryAttempt({ ...base, result: "FAILED_NO_STATION", endedAt: now });
        const code = station ? "NO_AUDIO_PERMISSION" : "NO_TRANSMIT_STATION";
        const message = station
          ? `Ticket ${ticketId} could not be sent over VHF. The Transmit Station has no audio permission. Grant audio permission on the Transmit Station.`
          : `Ticket ${ticketId} could not be sent over VHF. No Transmit Station is enabled. Enable a Transmit Station.`;
        // Every dashboard sees it, because with no station `send` would reach nobody (Req 32.9).
        post.after.push(() => {
          if (this.d.station.notify) this.d.station.notify(code, message);
          else this.d.station.send({ type: "notice", code, message });
        });
      } else {
        const frames = await buildDownlinkFrames(repo, t, { fragmentSizeBytes: cfg.fragmentSizeBytes, now });
        const attemptId = await repo.insertDeliveryAttempt({ ...base, result: "TX_PENDING" });
        this.inFlight.set(attemptId, { ticketId, revision: t.revision });
        post.after.push(() => this.sendToStation(attemptId, ticketId, frames));
      }
    }
    await repo.updateTicket(ticketId, t.revision, { attemptCount: n, nextRetryAt: retryAt, ticketStatus: status });
    post.events.push({ type: "ticket", ticketId, ticketStatus: status });
    post.after.unshift(() => this.arm(ticketId, retryAt)); // the timer is armed first, then the transport runs
  }

  /** Sends `tx.cmd` with base64 frames. A failed send records `FAILED_NO_STATION` (counted, Req 32.9). */
  private async sendToStation(attemptId: number, ticketId: number, frames: Uint8Array[]): Promise<void> {
    const sent = this.d.station.send({
      type: "tx.cmd", attemptId, frames: frames.map((f) => Buffer.from(f).toString("base64")),
    });
    if (sent) return;
    this.inFlight.delete(attemptId);
    await this.d.repo.transaction((r) => r.updateDeliveryAttempt(attemptId, { result: "FAILED_NO_STATION", endedAt: this.now() }));
    this.d.log?.(`Transmit Station did not accept the transmission of ticket ${ticketId}.`);
  }

  /** `tx.done` starts the retry interval at the end of the transmission, `tx.failed` ends the attempt at once (design). */
  private async onStationReport(report: StationReport): Promise<void> {
    const ref = this.inFlight.get(report.attemptId);
    if (!ref) {
      this.d.log?.(`Ignored ${report.type} for unknown or finished attempt ${report.attemptId}.`);
      return;
    }
    this.inFlight.delete(report.attemptId);
    const now = this.now();
    const done = report.type === "tx.done";
    const endedAt = done && report.endedAt && !Number.isNaN(Date.parse(report.endedAt)) ? new Date(report.endedAt) : now;
    const interval = this.d.config.get().tickets.retryIntervalSec * 1000;
    const post: Post = { events: [], after: [] };
    let rearm: Date | undefined;
    await this.d.repo.transaction(async (repo) => {
      rearm = undefined;
      await repo.updateDeliveryAttempt(report.attemptId, { result: done ? "SENT" : "FAILED_TX", endedAt });
      const t = await repo.lockTicketLatest(ref.ticketId);
      if (!t || t.revision !== ref.revision || t.deliveryState !== "PENDING" || t.nextRetryAt === null) return;
      rearm = new Date((done ? endedAt : now).getTime() + interval);
      await repo.updateTicket(ref.ticketId, t.revision, { nextRetryAt: rearm });
    });
    if (rearm) this.arm(ref.ticketId, rearm);
  }

  private async publish(events: readonly AgentEvent[]): Promise<void> {
    if (events.length === 0) return;
    try {
      await this.d.publish?.(events);
    } catch (error) {
      this.d.log?.("Publishing ticket delivery events failed.", error);
    }
  }
}

function lastAttempt(attempts: readonly DeliveryAttempt[]): DeliveryAttempt | undefined {
  return attempts.length ? attempts[attempts.length - 1] : undefined;
}

/** Adapts `SyncHub` to the `StationChannel` the sender uses. */
export function hubStationChannel(hub: {
  getStation(): { audioGranted: boolean } | undefined;
  sendToStation(message: StationMessage): boolean;
  onStationReport(listener: (report: StationReport) => void): () => void;
  broadcastNotice(code: string, message: string): void;
}): StationChannel {
  return {
    get: () => hub.getStation(), send: (m) => hub.sendToStation(m), onReport: (l) => hub.onStationReport(l),
    notify: (code, message) => hub.broadcastNotice(code, message),
  };
}

export type { DeliveryTransport };
