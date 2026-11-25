// Transmit Station client (Req 32.6, 32.8, 32.9, 32.10, 32.11, 13.23, 13.24, 1.7). The Dispatch Dashboard that the
// server named the Transmit Station plays the Ticket Downlink Frames of a `tx.cmd` through the AFSK modem, one frame at
// a time, and follows the channel courtesy protocol before each frame:
//   1. wait while the dispatch radio input is busy (receiving a frame or the Channel Activity Detector is busy),
//   2. wait the quiet period, then a random Downlink Backoff in [0, max],
//   3. if activity starts during that wait, restart from the end of the activity.
// It then reports `tx.done` or `tx.failed`, and sends `station.state` so the server knows about the audio permission.
// Plain classes with an injected clock, random source, audio output and busy signal, so Node tests need no browser.
// The frames are built by the server (call sign, sequence numbers, CRC) and arrive base64 encoded.
import { DEFAULT_QUIET_PERIOD_MS } from "../modem/channel-activity";
import type { ModemResult, TxOutcome } from "../modem/modem-host";
import type { ClientMessage, ServerMessage, StationRole } from "../server/sync/messages";

/** Fallback used only when `GET /api/config` cannot be read (Req 13.23). The quiet period fallback is the CAD default. */
export const DEFAULT_MAX_BACKOFF_MS = 5000;

export interface CourtesySettings {
  /** `beacon.cadQuietPeriodMs` (Req 13.24). */
  quietPeriodMs: number;
  /** `tickets.maxDownlinkBackoffMs` (Req 13.23). */
  maxBackoffMs: number;
}

export type CourtesyDecision =
  /** The channel is busy. Nothing to wait for but the end of the activity. */
  | { kind: "busy" }
  /** Quiet period or backoff still running. Decide again at `until` (ms on the clock) or when the busy signal changes. */
  | { kind: "wait"; until: number }
  | { kind: "transmit" };

/**
 * Pure channel courtesy state for one frame (Req 32.10, 32.11). The caller feeds it the busy signal and the time and
 * asks what to do. It holds no timers, so a property test can drive it with any event sequence.
 *
 * The frame may go out at `clearSince + quietPeriodMs + backoff`, where `clearSince` is the end of the latest activity
 * (or the creation time when the channel was already clear) and `backoff` is drawn once per quiet stretch. Activity
 * discards the draw, so the wait restarts from the end of that activity and draws again.
 */
export class CourtesyGate {
  private busy: boolean;
  private clearSince: number;
  private target: number | null = null;

  constructor(
    private readonly settings: CourtesySettings,
    private readonly random: () => number,
    nowMs: number,
    busy = false,
  ) {
    this.busy = busy;
    this.clearSince = nowMs;
  }

  /** Reports the busy signal at `nowMs`. Only changes matter. */
  observe(busy: boolean, nowMs: number): void {
    if (busy === this.busy) return;
    this.busy = busy;
    this.target = null; // any backoff already drawn belongs to the stretch that just ended
    if (!busy) this.clearSince = nowMs; // end of the activity
  }

  decide(nowMs: number): CourtesyDecision {
    if (this.busy) return { kind: "busy" };
    const quietEnd = this.clearSince + Math.max(0, this.settings.quietPeriodMs);
    if (nowMs < quietEnd) return { kind: "wait", until: quietEnd };
    if (this.target === null) this.target = quietEnd + this.drawBackoff();
    return nowMs >= this.target ? { kind: "transmit" } : { kind: "wait", until: this.target };
  }

  /** Random Downlink Backoff, an integer in `[0, maxBackoffMs]`. */
  private drawBackoff(): number {
    const max = Math.max(0, Math.floor(this.settings.maxBackoffMs));
    const r = Math.min(Math.max(this.random(), 0), 1);
    return Math.min(max, Math.floor(r * (max + 1)));
  }
}

/** Why a `tx.cmd` ended without `tx.done`. Sent as the `reason` of `tx.failed`. */
export const TX_FAILURE = {
  noAudio: "NO_AUDIO_PERMISSION",
  invalidFrames: "INVALID_FRAMES",
  audioFault: "AUDIO_FAULT",
  aborted: "TRANSMISSION_ABORTED",
  disabled: "STATION_DISABLED",
} as const;

export interface StationClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** Audio output of the station: the encoder side of the modem host. */
export interface StationAudio {
  init(): Promise<ModemResult>;
  tx(bytes: Uint8Array): Promise<TxOutcome>;
  abort(): void;
}

/** Busy state of the dispatch radio input: true while it is receiving or the Channel Activity Detector hears activity. */
export interface ChannelBusySignal {
  isBusy(): boolean;
  subscribe(listener: () => void): () => void;
}

export interface TransmitStationDeps {
  clock: StationClock;
  /** Uniform in `[0, 1)`. */
  random: () => number;
  audio: StationAudio;
  busy: ChannelBusySignal;
  /** True while the dispatch radio audio input permission is granted (Req 32.9). */
  audioGranted(): boolean;
  /** Read per `tx.cmd`, so a configuration change applies to the next transmission (Req 13.23, 13.24). */
  settings(): CourtesySettings | Promise<CourtesySettings>;
  /** Sends a client message over the WebSocket. False when there is none. */
  send(message: ClientMessage): boolean;
}

/** Decodes the base64 frames of a `tx.cmd`. Returns null when any frame is not a non-empty base64 string. */
export function decodeTxFrames(frames: readonly unknown[]): Uint8Array[] | null {
  if (frames.length === 0) return null;
  const out: Uint8Array[] = [];
  for (const f of frames) {
    if (typeof f !== "string" || f.length === 0) return null;
    try {
      const bin = atob(f);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      out.push(bytes);
    } catch {
      return null;
    }
  }
  return out;
}

interface Job {
  attemptId: number;
  frames: unknown[];
}

export class TransmitStation {
  private role: StationRole = "none";
  private readonly queue: Job[] = [];
  private running = false;
  private current: Job | null = null;
  private generation = 0;
  private gate: CourtesyGate | null = null;
  private wake: (() => void) | null = null;
  private lastSentAudio: boolean | null = null;
  private disposed = false;
  private readonly offBusy: () => void;

  constructor(private readonly deps: TransmitStationDeps) {
    this.offBusy = deps.busy.subscribe(() => this.onBusyChange());
  }

  get stationRole(): StationRole {
    return this.role;
  }

  /** Handles the server messages the station cares about: `hello`, `station` and `tx.cmd`. */
  onServerMessage(message: ServerMessage): void {
    switch (message.type) {
      case "hello":
        this.setRole("none"); // a new connection has no station until the server says so
        return;
      case "station":
        this.setRole(message.role);
        return;
      case "tx.cmd":
        if (this.role !== "this-browser" || this.disposed) return;
        this.queue.push({ attemptId: message.attemptId, frames: message.frames });
        void this.drain();
        return;
      default:
    }
  }

  /** Sets the role. Becoming the station sends `station.state`. Leaving it stops any transmission (Req 32.8). */
  setRole(role: StationRole): void {
    if (role === this.role) return;
    const was = this.role;
    this.role = role;
    this.lastSentAudio = null;
    if (was === "this-browser") this.cancelAll(TX_FAILURE.disabled);
    if (role === "this-browser") this.sendState();
  }

  /** Call when the audio input permission changes. Sends `station.state` if this is the station and the value changed. */
  refreshAudio(): void {
    if (this.role === "this-browser") this.sendState();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.offBusy();
    this.cancelAll(TX_FAILURE.disabled);
    this.role = "none";
  }

  // ---------------------------------------------------------------- state

  private sendState(): void {
    const audioGranted = this.deps.audioGranted();
    if (this.lastSentAudio === audioGranted) return;
    if (this.deps.send({ type: "station.state", audioGranted })) this.lastSentAudio = audioGranted;
  }

  // ------------------------------------------------------------- playback

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (let job = this.queue.shift(); job; job = this.queue.shift()) await this.play(job);
    } finally {
      this.running = false;
    }
  }

  private async play(job: Job): Promise<void> {
    this.current = job;
    try {
      await this.playJob(job);
    } finally {
      if (this.current === job) this.current = null;
    }
  }

  private async playJob(job: Job): Promise<void> {
    const gen = this.generation;
    const alive = () => gen === this.generation && !this.disposed && this.role === "this-browser";
    const fail = (reason: string) => {
      this.deps.send({ type: "tx.failed", attemptId: job.attemptId, reason });
    };
    if (!this.deps.audioGranted()) return fail(TX_FAILURE.noAudio);
    const frames = decodeTxFrames(job.frames);
    if (!frames) return fail(TX_FAILURE.invalidFrames);
    let settings: CourtesySettings;
    try {
      settings = await this.deps.settings();
    } catch {
      settings = { quietPeriodMs: DEFAULT_QUIET_PERIOD_MS, maxBackoffMs: DEFAULT_MAX_BACKOFF_MS };
    }
    const init = await this.deps.audio.init().catch((): ModemResult => ({ ok: false, reason: "AUDIO_FAULT", detail: "init failed" }));
    if (!alive()) return; // `cancelAll` reported this attempt
    if (!init.ok) return fail(init.reason === "PERMISSION_DENIED" ? TX_FAILURE.noAudio : TX_FAILURE.audioFault);

    for (const bytes of frames) {
      if (!(await this.waitForTurn(settings, alive))) return;
      let outcome: TxOutcome;
      try {
        outcome = await this.deps.audio.tx(bytes);
      } catch {
        if (alive()) fail(TX_FAILURE.audioFault);
        return;
      }
      if (!alive()) return;
      if (outcome !== "done") return fail(TX_FAILURE.aborted);
    }
    this.deps.send({ type: "tx.done", attemptId: job.attemptId, endedAt: new Date(this.deps.clock.now()).toISOString() });
  }

  /** Runs the courtesy protocol for one frame. Resolves true when the frame may go out, false when cancelled. */
  private async waitForTurn(settings: CourtesySettings, alive: () => boolean): Promise<boolean> {
    const clock = this.deps.clock;
    const gate = new CourtesyGate(settings, this.deps.random, clock.now(), this.deps.busy.isBusy());
    this.gate = gate;
    try {
      for (;;) {
        if (!alive()) return false;
        const decision = gate.decide(clock.now());
        if (decision.kind === "transmit") return true;
        await this.sleep(decision.kind === "wait" ? Math.max(0, decision.until - clock.now()) : null);
      }
    } finally {
      this.gate = null;
    }
  }

  /** Resolves after `ms`, or on the next busy change or cancellation. `null` waits for those two only. */
  private sleep(ms: number | null): Promise<void> {
    return new Promise<void>((resolve) => {
      let handle: unknown = null;
      const done = () => {
        if (handle !== null) this.deps.clock.clearTimeout(handle);
        if (this.wake === done) this.wake = null;
        resolve();
      };
      this.wake = done;
      if (ms !== null) handle = this.deps.clock.setTimeout(done, ms);
    });
  }

  private onBusyChange(): void {
    this.gate?.observe(this.deps.busy.isBusy(), this.deps.clock.now());
    this.wake?.();
  }

  /** Stops the running transmission and reports every unfinished attempt as failed. */
  private cancelAll(reason: string): void {
    this.generation += 1;
    const unfinished = [...(this.current ? [this.current] : []), ...this.queue.splice(0)];
    this.current = null;
    for (const job of unfinished) this.deps.send({ type: "tx.failed", attemptId: job.attemptId, reason });
    if (this.running) this.deps.audio.abort();
    this.wake?.();
  }
}
