// Transport Selector (Req 5.5, 14.16, 16.1-16.9, 16.11, 17.1-17.4, 18.2-18.5, 18.7, 18.8, 23.7, 26.4-26.6, 33.19).
// Chooses INTERNET or VHF per frame, sends the unmodified bytes, and implements `BeaconTransport` for the Beacon
// Scheduler. Only the GhostLink server is contacted, through relative URLs.

import type { SystemConfig } from "../../config/config-schema";
import type { AssembledFrame } from "./frame-assembler";
import type { SendOutcome, StoredFrame } from "./outbox";
import { txPriorityOf, type TxPriority, type TxQueue } from "./tx-queue";
import type { TimerApi } from "./beacon-scheduler";
import type {
  BeaconTransport,
  ChannelSource,
  StatusTransmissionEvent,
  TransportKind,
  VhfSendResult,
} from "./transport-types";

export const HEALTH_PATH = "/api/health";
export const FRAMES_PATH = "/api/frames";
/** How often an ACK waiting on a busy channel or a status looks again. Not a product setting. */
export const ACK_POLL_MS = 250;

export type TransportSettings = Pick<
  SystemConfig["transport"],
  "reachabilityTimeoutMs" | "internetSendTimeoutMs" | "autoResendOutbox"
>;
export type HoldSettings = Pick<SystemConfig["beacon"], "cadQuietPeriodMs" | "maxJitterSec">;

/** Pure rule: the internet is tried only when the browser is online and the reachability check passed (Req 16.1-16.3). */
export function chooseTransport(reachable: boolean, online: boolean): TransportKind {
  return online && reachable ? "INTERNET" : "VHF";
}

/**
 * Pure rule for an ingest response. 200 (accepted or duplicate) delivers, 400 is a permanent rejection with no VHF
 * fallback, anything else (5xx including 503, other statuses, network error, timeout: `null`) keeps the frame and
 * falls back to VHF (Req 16.7-16.9, 16.11, 14.16, 18.2, 18.3, 18.7, 18.8).
 */
export function classifyResponse(httpStatus: number | null): SendOutcome {
  if (httpStatus === 200) return "delivered";
  if (httpStatus === 400) return "rejected";
  return "failed";
}

export interface FetchResponseLike {
  status: number;
}
export type FetchLike = (
  url: string,
  init: { method: string; body?: Uint8Array; headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<FetchResponseLike>;

/** What the selector needs from the Outbox. `Outbox` satisfies it. */
export interface SelectorOutbox {
  put(frame: AssembledFrame): Promise<void>;
  resolve(frame: Pick<StoredFrame, "frameId" | "isBeacon">, outcome: SendOutcome): Promise<void>;
  resendQueue(): Promise<StoredFrame[]>;
}

/** Transport Indicator state (Req 17.1-17.4). */
export interface TransportIndicator {
  /** Transport of the most recent transmission, or null before the first. Kept until the next one begins. */
  transport: TransportKind | null;
  inProgress: boolean;
}

export interface SendResult {
  transport: TransportKind;
  delivered: boolean;
  /** True for HTTP 400: removed from the Outbox and not sent over VHF. */
  rejected: boolean;
  /** VHF audio finished (false when aborted, failed or not attempted). */
  emitted: boolean;
}

export interface TransportSelectorDeps {
  settings: () => TransportSettings;
  hold: () => HoldSettings;
  outbox: SelectorOutbox;
  txQueue: TxQueue;
  fetch: FetchLike;
  isOnline: () => boolean;
  channel: ChannelSource;
  timers: TimerApi;
  /** Random number in `[0, 1)`. */
  random: () => number;
}

class TimeoutError extends Error {}

export class TransportSelector implements BeaconTransport {
  private indicator: TransportIndicator = { transport: null, inProgress: false };
  private statusCount = 0;
  private resending = false;
  private readonly statusListeners = new Set<(e: StatusTransmissionEvent) => void>();
  private readonly indicatorListeners = new Set<() => void>();

  constructor(private readonly deps: TransportSelectorDeps) {}

  // --- Transport Indicator ---------------------------------------------------------------------------------------

  get transportIndicator(): TransportIndicator {
    return this.indicator;
  }
  subscribeIndicator(listener: () => void): () => void {
    this.indicatorListeners.add(listener);
    return () => this.indicatorListeners.delete(listener);
  }
  private setIndicator(next: TransportIndicator): void {
    this.indicator = next;
    for (const l of this.indicatorListeners) l();
  }

  // --- HTTP ------------------------------------------------------------------------------------------------------

  private async request(url: string, init: Parameters<FetchLike>[1], timeoutMs: number): Promise<number | null> {
    const controller = new AbortController();
    let handle: unknown;
    const timeout = new Promise<never>((_, reject) => {
      handle = this.deps.timers.setTimeout(() => {
        controller.abort();
        reject(new TimeoutError());
      }, timeoutMs);
    });
    try {
      const res = await Promise.race([this.deps.fetch(url, { ...init, signal: controller.signal }), timeout]);
      return res.status;
    } catch {
      return null; // network error or timeout
    } finally {
      this.deps.timers.clearTimeout(handle);
    }
  }

  /** `GET /api/health` at the reachability timeout. Any HTTP response counts as reachable, even a 503 (Req 16.2, 16.3). */
  async reachable(): Promise<boolean> {
    if (!this.deps.isOnline()) return false;
    const status = await this.request(HEALTH_PATH, { method: "GET" }, this.deps.settings().reachabilityTimeoutMs);
    return status !== null;
  }

  /** `POST /api/frames` with the unmodified bytes at the send timeout (Req 16.6). */
  private async post(frame: StoredFrame): Promise<SendOutcome> {
    const status = await this.request(
      FRAMES_PATH,
      { method: "POST", body: frame.bytes, headers: { "Content-Type": "application/octet-stream" } },
      this.deps.settings().internetSendTimeoutMs,
    );
    return classifyResponse(status);
  }

  // --- BeaconTransport -------------------------------------------------------------------------------------------

  /** Decides without sending (Req 16.1, 16.2). Offline skips the reachability request. */
  async currentTransport(): Promise<TransportKind> {
    const online = this.deps.isOnline();
    const reachable = online ? await this.reachable() : false;
    const kind = chooseTransport(reachable, online);
    this.setIndicator({ transport: kind, inProgress: true });
    return kind;
  }

  /** POST only. No VHF fallback: the scheduler re-queues a failed beacon under the VHF rules (Req 23.2). */
  async sendInternet(frame: StoredFrame): Promise<SendOutcome> {
    this.setIndicator({ transport: "INTERNET", inProgress: true });
    const outcome = await this.post(frame);
    // A failed send falls back to VHF, which sets the indicator when the audio starts (Req 17.2).
    this.setIndicator({ transport: "INTERNET", inProgress: outcome === "failed" });
    return outcome;
  }

  async sendVhf(frame: StoredFrame): Promise<VhfSendResult> {
    const result = await this.emit(frame, txPriorityOf(frame));
    return result === "done" ? "completed" : "aborted";
  }

  abortBeaconAudio(): void {
    this.deps.txQueue.abortBeacon();
  }

  statusTransmissionInProgress(): boolean {
    return this.statusCount > 0;
  }

  onStatusTransmission(listener: (event: StatusTransmissionEvent) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  private beginStatus(): void {
    // A status takes over the audio at once: a beacon in flight is aborted, so the status starts within 50 ms (Req 23.7).
    this.deps.txQueue.abortBeacon();
    if (this.statusCount++ === 0) for (const l of this.statusListeners) l("started");
  }
  private endStatus(): void {
    if (--this.statusCount === 0) for (const l of this.statusListeners) l("ended");
  }

  // --- Sending ---------------------------------------------------------------------------------------------------

  private async emit(frame: StoredFrame, priority: TxPriority) {
    this.setIndicator({ transport: "VHF", inProgress: true });
    try {
      return await this.deps.txQueue.enqueue(frame.bytes, priority);
    } finally {
      this.setIndicator({ transport: "VHF", inProgress: false });
    }
  }

  /**
   * Sends a status or Ticket ACK frame (Req 16.1-16.9, 18.9). The frame is stored first. HTTP 200 removes it. A 400
   * removes it and sends nothing over VHF. Any other failure sends it over VHF and keeps it in the Outbox until a 200.
   * A beacon is stored in its slot and tried over the internet only: its VHF rules belong to the Beacon Scheduler.
   */
  async send(frame: AssembledFrame): Promise<SendResult> {
    const priority = txPriorityOf(frame);
    const isStatus = priority === "STATUS";
    if (isStatus) this.beginStatus();
    try {
      await this.deps.outbox.put(frame);
      const kind = await this.currentTransport();
      if (kind === "INTERNET") {
        const outcome = await this.sendInternet(frame);
        await this.deps.outbox.resolve(frame, outcome);
        if (outcome === "delivered") return { transport: "INTERNET", delivered: true, rejected: false, emitted: false };
        if (outcome === "rejected") return { transport: "INTERNET", delivered: false, rejected: true, emitted: false };
      }
      if (frame.isBeacon) return { transport: "VHF", delivered: false, rejected: false, emitted: false };
      if (priority === "TICKET_ACK") await this.holdForChannel();
      const result = await this.emit(frame, priority);
      return { transport: "VHF", delivered: false, rejected: false, emitted: result === "done" };
    } finally {
      if (isStatus) this.endStatus();
    }
  }

  /** A VHF ACK applies the CAD and jitter rules and the status guard, but not the VHF floor (Req 33.19). */
  private async holdForChannel(): Promise<void> {
    const { cadQuietPeriodMs, maxJitterSec } = this.deps.hold();
    if (this.deps.channel.channelState(cadQuietPeriodMs) === "unavailable") {
      await this.sleep(this.deps.random() * maxJitterSec * 1000);
    }
    while (this.statusCount > 0 || this.deps.channel.channelState(cadQuietPeriodMs) === "busy") {
      await this.sleep(ACK_POLL_MS);
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => this.deps.timers.setTimeout(resolve, Math.max(0, ms)));
  }

  /**
   * Outbox re-send (Req 18.4-18.8). Runs only when `autoResendOutbox` is on, the browser is online and the
   * reachability check passes. Frames go out in ascending timestamp order; each is removed on 200 or 400 and kept
   * on any other result. Call it when `navigator.onLine` becomes true. Returns the number of frames sent.
   */
  async resendOutbox(): Promise<number> {
    if (!this.deps.settings().autoResendOutbox || this.resending) return 0;
    // Claim the guard synchronously, before any await, so concurrent calls cannot both pass (Req 18.4).
    this.resending = true;
    let sent = 0;
    try {
      if (!this.deps.isOnline() || !(await this.reachable())) return 0;
      for (const frame of await this.deps.outbox.resendQueue()) {
        const outcome = await this.post(frame);
        await this.deps.outbox.resolve(frame, outcome);
        if (outcome !== "failed") sent++;
      }
    } finally {
      this.resending = false;
    }
    return sent;
  }
}
