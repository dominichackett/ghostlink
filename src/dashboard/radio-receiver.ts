// Dashboard radio receiver (Req 2.5, 2.6, 6.2, 6.6, 6.9, 27.9, 32.22). Runs the decoder worklet through the modem
// host and passes each decoded frame on:
//   0xA*, 0xB0, 0xC1, 0xD*  POST to /api/frames/radio (Channel RADIO), the server de-duplicates by Frame ID
//   0xC0                    reported over the WebSocket as `decoder.downlinkSeen`, never submitted (Req 32.22)
//   discard                 reported over the WebSocket as `decoder.discard` (Req 6.6)
// A refused microphone shows an error with a retry prompt (Req 2.6). Frame parsing is the protocol module's job.
import { MIC_DENIED_MESSAGE, MIC_FAULT_MESSAGE, MIC_RETRY_LABEL } from "../copy/radio-receiver";
import { parseFrame } from "../protocol/frame";
import { StatusCode } from "../protocol/types";
import type { ChannelState } from "../modem/channel-activity";
import type { ModemHostListeners, ModemResult } from "../modem/modem-host";
import type { ClientMessage } from "../server/sync/messages";

export const RADIO_INGEST_PATH = "/api/frames/radio";
/** Frames that failed to reach the server wait here and are retried. The server ignores a repeat by Frame ID. */
export const MAX_PENDING_FRAMES = 100;
export const RETRY_MS = 5_000;

/** The part of `ModemHost` the receiver uses. */
export interface ReceiverModem {
  startRx(): Promise<ModemResult>;
  stopRx(): void;
  setListeners(listeners: ModemHostListeners): void;
}

export interface ReceiverDeps {
  modem: ReceiverModem;
  fetch(input: string, init: { method: "POST"; headers: Record<string, string>; body: Uint8Array }): Promise<{ status: number; ok: boolean }>;
  /** Sends a client message over the WebSocket. False when there is no WebSocket (for example on SSE). */
  report(message: ClientMessage): boolean;
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}

export type ReceiverState = "off" | "starting" | "listening" | "denied" | "fault";

export interface ReceiverError {
  message: string;
  retryLabel: string;
}

export interface ReceiverStatus {
  state: ReceiverState;
  /** Set while the microphone is refused or the decoder failed (Req 2.6). */
  error: ReceiverError | null;
  /** Frames the server accepted. */
  submitted: number;
  /** Frames the server answered with 4xx. A rejected radio frame cannot be resent. */
  rejected: number;
  downlinkSeen: number;
  discards: number;
  pending: number;
  /** Channel Activity Detector of the dispatch radio: true while the decoder hears the channel busy (task 5.3). */
  busy: boolean;
}

export class RadioReceiver {
  private state: ReceiverState = "off";
  private submitted = 0;
  private rejected = 0;
  private downlinkSeen = 0;
  private discards = 0;
  private busy = false;
  private pending: Uint8Array[] = [];
  private timer: unknown = null;
  private starting: Promise<ReceiverState> | null = null;
  private status: ReceiverStatus;
  private readonly listeners = new Set<() => void>();
  private readonly now: () => number;

  constructor(private readonly deps: ReceiverDeps) {
    this.now = deps.now ?? Date.now;
    this.status = this.build();
  }

  getSnapshot = (): ReceiverStatus => this.status;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /**
   * Requests the microphone and starts the decoder. Call it from a user gesture on page load and again from the
   * RETRY control after a refusal (Req 2.6). Never throws.
   */
  start(): Promise<ReceiverState> {
    if (this.state === "listening") return Promise.resolve(this.state);
    if (this.starting) return this.starting;
    this.set("starting");
    this.deps.modem.setListeners({
      onFrame: (bytes) => this.onFrame(bytes),
      onDiscard: (reason) => this.onDiscard(reason),
      onChannel: (state) => this.onChannel(state),
    });
    this.starting = this.deps.modem
      .startRx()
      .then<ReceiverState>((r) => (r.ok ? "listening" : r.reason === "PERMISSION_DENIED" ? "denied" : "fault"))
      .catch<ReceiverState>(() => "fault")
      .then((next) => {
        this.starting = null;
        if (next !== "listening") this.busy = false;
        this.set(next);
        return next;
      });
    return this.starting;
  }

  /** The RETRY control of the permission error. */
  retry(): Promise<ReceiverState> {
    return this.start();
  }

  stop(): void {
    this.deps.modem.stopRx();
    this.clearTimer();
    this.busy = false;
    this.set("off");
  }

  /** Sends the frames that failed earlier. Called by the retry timer and after any successful submit. */
  async flush(): Promise<void> {
    this.clearTimer();
    const batch = this.pending.splice(0);
    for (let i = 0; i < batch.length; i++) {
      if (!(await this.post(batch[i]))) {
        this.pending.unshift(...batch.slice(i)); // the rest stay in order
        this.pending = this.pending.slice(0, MAX_PENDING_FRAMES);
        break;
      }
    }
    this.armTimer();
    this.refresh();
  }

  // ----------------------------------------------------------------- frames

  private onFrame(bytes: Uint8Array): void {
    const parsed = parseFrame(bytes, { mode: "decode" });
    if (!parsed.ok) {
      this.onDiscard(`parse:${parsed.reason}`); // the decoder checked the CRC, so this is a payload fault
      return;
    }
    if (parsed.header.status === StatusCode.TICKET_DOWNLINK) {
      if (parsed.body.status !== StatusCode.TICKET_DOWNLINK) return;
      const p = parsed.body.payload;
      this.downlinkSeen += 1;
      this.deps.report({
        type: "decoder.downlinkSeen",
        callSign: parsed.header.callSign,
        ticketId: p.ticketId,
        revision: p.revision,
        fragIndex: p.fragIndex,
        receivedAt: new Date(this.now()).toISOString(),
      });
      this.refresh();
      return;
    }
    void this.submit(bytes.slice());
  }

  /** `busy` only while the detector hears the channel. `quiet` and `unavailable` (no microphone) both clear it. */
  private onChannel(state: ChannelState): void {
    const busy = state === "busy";
    if (busy === this.busy) return;
    this.busy = busy;
    this.refresh();
  }

  private onDiscard(reason: string): void {
    this.discards += 1;
    this.deps.report({ type: "decoder.discard", reason: reason.slice(0, 200) });
    this.refresh();
  }

  private async submit(bytes: Uint8Array): Promise<void> {
    if (this.pending.length > 0) {
      this.queue(bytes); // keep arrival order behind frames that are waiting
      return;
    }
    if (!(await this.post(bytes))) this.queue(bytes);
    this.refresh();
  }

  /** Returns false when the frame should be tried again (network failure or 5xx). */
  private async post(bytes: Uint8Array): Promise<boolean> {
    try {
      const res = await this.deps.fetch(RADIO_INGEST_PATH, {
        method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: bytes,
      });
      if (res.status >= 500) return false;
      if (res.ok) this.submitted += 1;
      else this.rejected += 1; // 4xx: a rejected frame is final (tech.md)
      return true;
    } catch {
      return false;
    }
  }

  private queue(bytes: Uint8Array): void {
    this.pending.push(bytes);
    if (this.pending.length > MAX_PENDING_FRAMES) this.pending.shift();
    this.armTimer();
    this.refresh();
  }

  private armTimer(): void {
    if (this.timer !== null || this.pending.length === 0) return;
    const set = this.deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
    this.timer = set(() => {
      this.timer = null;
      void this.flush();
    }, RETRY_MS);
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    (this.deps.clearTimeout ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>)))(this.timer);
    this.timer = null;
  }

  // ------------------------------------------------------------------ state

  private set(next: ReceiverState): void {
    this.state = next;
    this.refresh();
  }

  private refresh(): void {
    this.status = this.build();
    for (const l of [...this.listeners]) l();
  }

  private build(): ReceiverStatus {
    return {
      state: this.state,
      error: this.state === "denied"
        ? { message: MIC_DENIED_MESSAGE, retryLabel: MIC_RETRY_LABEL }
        : this.state === "fault" ? { message: MIC_FAULT_MESSAGE, retryLabel: MIC_RETRY_LABEL } : null,
      submitted: this.submitted,
      rejected: this.rejected,
      downlinkSeen: this.downlinkSeen,
      discards: this.discards,
      pending: this.pending.length,
      busy: this.state === "listening" && this.busy,
    };
  }
}
