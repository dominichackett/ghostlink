// Beacon Scheduler (Req 22.1-22.9, 23.1-23.9, 24.1, 24.2, 24.8-24.10, 25.2, 25.3, 25.6-25.8, 26.2, 26.3).
// `step(state, event, now)` is pure: time arrives as an argument and the random jitter as an event field, so
// property tests need no timers. `BeaconScheduler` is the thin runtime that executes the actions.

import type { SystemConfig } from "../../config/config-schema";
import type { ChannelState } from "../modem/channel-activity";
import type { AssembledFrame } from "./frame-assembler";
import type { SendOutcome, StoredFrame } from "./outbox";
import type { BeaconTransport, ChannelSource, TransportKind } from "./transport-types";

/** Beacon settings from the public config (`beacon.*`, Req 13.15-13.18). */
export type BeaconSettings = Pick<
  SystemConfig["beacon"],
  | "movingIntervalSec"
  | "stationaryIntervalSec"
  | "stationarySpeedKmh"
  | "vhfFloorSec"
  | "maxJitterSec"
  | "cadQuietPeriodMs"
  | "staleAgeSec"
  | "maxGpsFixAgeSec"
>;

/** How often a beacon that waits on a busy channel looks at the detector again. Not a product setting. */
export const CAD_POLL_MS = 250;

export type Beaconing = "ACTIVE" | "PAUSED" | "SUSPENDED" | "STOPPED";

/**
 * - `submitted`: assembled, the selector has not chosen a transport yet.
 * - `sending`: INTERNET chosen and the send is in flight.
 * - `waiting`: VHF chosen and held back by the floor, the channel, the jitter or a Status Transmission.
 * - `reassembling`: eligible, a replacement beacon from the current fix is being built (Req 23.9).
 * - `emitting`: the AFSK audio is playing.
 */
export type PendingPhase = "submitted" | "sending" | "waiting" | "reassembling" | "emitting";

export interface PendingBeacon {
  frameId: string;
  /** Assembly time in ms. */
  assembledAt: number;
  transport: TransportKind | null;
  /** End of the random Beacon Jitter in ms, drawn when VHF is chosen (Req 23.4). */
  jitterUntil: number | null;
  phase: PendingPhase;
}

export interface BeaconState {
  beaconing: Beaconing;
  config: BeaconSettings;
  /** Last interval attempt (assembled or skipped for a stale fix) in ms. Null before the first. */
  lastAttemptAt: number | null;
  lastAssembledAt: number | null;
  /** Start of the previous VHF beacon transmission in ms, including an aborted one (Req 23.2, 23.7). */
  lastVhfStartAt: number | null;
  pending: PendingBeacon | null;
  statusTxInProgress: boolean;
  /** Frame ID of the beacon whose audio is playing. */
  emittingFrameId: string | null;
  /** Km/h; undefined is unavailable and counts as moving (Req 22.4). */
  speedKmh: number | undefined;
  /** Time of the latest GPS fix in ms (Req 24.2). */
  lastFixAt: number | null;
  /** Last-reported status code carried by beacons (Req 22.5, 22.9). */
  lastStatus: number;
  cad: ChannelState;
  /** Where a visible page returns to after `SUSPENDED` (Req 24.9). */
  suspendedFrom: "ACTIVE" | null;
}

export type AssemblePurpose = "interval" | "resume" | "visible" | "eligible";

type Observed = { cad?: ChannelState };

export type BeaconEvent = Observed &
  (
    | { type: "start"; paused: boolean }
    | { type: "stop" }
    | { type: "config"; config: BeaconSettings }
    | { type: "fix"; atMs: number; speedKmh?: number }
    | { type: "tick" }
    | { type: "assembled"; frameId: string; purpose: AssemblePurpose }
    | { type: "assembleFailed"; purpose: AssemblePurpose }
    /** `jitterFraction` is a random number in `[0, 1)` (Req 23.4). */
    | { type: "transportChosen"; frameId: string; transport: TransportKind; jitterFraction: number }
    | { type: "internetResult"; frameId: string; outcome: SendOutcome; jitterFraction: number }
    | { type: "vhfFinished"; frameId: string; completed: boolean }
    | { type: "statusTapped"; status: number }
    | { type: "statusTxStarted" }
    | { type: "statusTxEnded" }
    | { type: "pause" }
    | { type: "resume" }
    | { type: "pageHidden" }
    | { type: "pageVisible" }
  );

export type BeaconAction =
  | { type: "ASSEMBLE"; purpose: AssemblePurpose; lastStatus: number }
  | { type: "SUBMIT"; frameId: string }
  | { type: "SEND_INTERNET"; frameId: string }
  | { type: "EMIT_VHF"; frameId: string }
  | { type: "ABORT_BEACON_AUDIO" }
  | { type: "DISCARD_PENDING" }
  | { type: "COMPLETE_BEACON"; frameId: string }
  | { type: "START_WATCH" }
  | { type: "CLEAR_WATCH" }
  | { type: "ACQUIRE_WAKE_LOCK" }
  | { type: "RELEASE_WAKE_LOCK" }
  | { type: "PERSIST_PAUSED"; paused: boolean };

export interface StepResult {
  state: BeaconState;
  actions: BeaconAction[];
}

export function initialBeaconState(config: BeaconSettings): BeaconState {
  return {
    beaconing: "STOPPED",
    config,
    lastAttemptAt: null,
    lastAssembledAt: null,
    lastVhfStartAt: null,
    pending: null,
    statusTxInProgress: false,
    emittingFrameId: null,
    speedKmh: undefined,
    lastFixAt: null,
    lastStatus: 0,
    cad: "unavailable",
    suspendedFrom: null,
  };
}

/** Moving Beacon Interval unless the speed is known and below the Stationary Speed Threshold (Req 22.2-22.4). */
export function intervalMs(s: BeaconState): number {
  const c = s.config;
  const stationary = s.speedKmh !== undefined && s.speedKmh < c.stationarySpeedKmh;
  return (stationary ? c.stationaryIntervalSec : c.movingIntervalSec) * 1000;
}

function fixIsStale(s: BeaconState, now: number): boolean {
  return s.lastFixAt === null || now - s.lastFixAt > s.config.maxGpsFixAgeSec * 1000;
}

function intervalElapsed(s: BeaconState, now: number): boolean {
  return s.lastAttemptAt === null || now - s.lastAttemptAt >= intervalMs(s);
}

/** A new beacon cannot replace one that is being emitted or rebuilt. */
function canAssemble(s: BeaconState): boolean {
  return s.emittingFrameId === null && s.pending?.phase !== "reassembling";
}

function floorEndsAt(s: BeaconState): number {
  return s.lastVhfStartAt === null ? -Infinity : s.lastVhfStartAt + s.config.vhfFloorSec * 1000;
}

/** Assembles now unless the fix is too old, in which case the beacon is skipped (Req 24.2). */
function assembleNow(s: BeaconState, purpose: AssemblePurpose, now: number, actions: BeaconAction[]): BeaconState {
  if (!canAssemble(s)) return s;
  if (fixIsStale(s, now)) return { ...s, lastAttemptAt: now };
  actions.push({ type: "ASSEMBLE", purpose, lastStatus: s.lastStatus });
  return { ...s, lastAttemptAt: now };
}

function discardPending(s: BeaconState, actions: BeaconAction[]): BeaconState {
  if (!s.pending) return s;
  actions.push({ type: "DISCARD_PENDING" });
  return { ...s, pending: null };
}

/**
 * Applies the time-based rules after every event: discards a stale pending beacon (Req 26.3), starts a due
 * interval (Req 22.2-22.4, 24.2), and moves a VHF beacon to reassembly when it becomes eligible (Req 23.2-23.6, 23.9).
 */
function settle(s: BeaconState, now: number, actions: BeaconAction[]): BeaconState {
  const p = s.pending;
  if (p && (p.phase === "waiting" || p.phase === "submitted") && now - p.assembledAt > s.config.staleAgeSec * 1000) {
    s = discardPending(s, actions);
  }
  if (s.beaconing !== "ACTIVE") return s;

  const w = s.pending;
  if (w && w.transport === "VHF" && w.phase === "waiting" && isEligible(s, w, now)) {
    if (fixIsStale(s, now)) return discardPending(s, actions);
    actions.push({ type: "ASSEMBLE", purpose: "eligible", lastStatus: s.lastStatus });
    s = { ...s, pending: { ...w, phase: "reassembling" } };
  }

  if (intervalElapsed(s, now)) s = assembleNow(s, "interval", now, actions);
  return s;
}

/** VHF eligibility (Req 23.2-23.5). */
function isEligible(s: BeaconState, p: PendingBeacon, now: number): boolean {
  if (s.statusTxInProgress || s.emittingFrameId !== null) return false;
  if (now < floorEndsAt(s)) return false;
  if (s.cad === "unavailable") return now >= (p.jitterUntil ?? now);
  return s.cad === "quiet";
}

function jitterEnd(s: BeaconState, now: number, fraction: number): number {
  const f = Math.min(Math.max(fraction, 0), 1);
  return now + f * s.config.maxJitterSec * 1000;
}

/** Pure transition function. `now` is ms since the epoch. */
export function step(state: BeaconState, event: BeaconEvent, now: number): StepResult {
  const actions: BeaconAction[] = [];
  let s: BeaconState = event.cad ? { ...state, cad: event.cad } : state;

  if (s.beaconing === "STOPPED" && event.type !== "start") {
    if (event.type === "config") s = { ...s, config: event.config };
    if (event.type === "assembled") actions.push({ type: "DISCARD_PENDING" });
    if (event.type === "statusTapped") s = { ...s, lastStatus: event.status, statusTxInProgress: true };
    if (event.type === "statusTxStarted") s = { ...s, statusTxInProgress: true };
    if (event.type === "statusTxEnded") s = { ...s, statusTxInProgress: false };
    if (event.type === "fix") s = { ...s, lastFixAt: event.atMs, speedKmh: event.speedKmh };
    return { state: s, actions };
  }

  switch (event.type) {
    case "start": {
      // Call sign selected or launch with a stored call sign (Req 22.1, 24.1, 24.4, 25.7).
      s = {
        ...s,
        beaconing: event.paused ? "PAUSED" : "ACTIVE",
        lastAttemptAt: null,
        lastAssembledAt: null,
        pending: null,
        emittingFrameId: null,
        suspendedFrom: null,
      };
      actions.push({ type: "START_WATCH" }, { type: "ACQUIRE_WAKE_LOCK" });
      break;
    }
    case "stop": {
      // Change Driver or logout (Req 25.8).
      if (s.emittingFrameId) actions.push({ type: "ABORT_BEACON_AUDIO" });
      s = discardPending({ ...s, beaconing: "STOPPED", emittingFrameId: null, suspendedFrom: null }, actions);
      actions.push({ type: "RELEASE_WAKE_LOCK" }, { type: "CLEAR_WATCH" });
      return { state: s, actions };
    }
    case "config":
      s = { ...s, config: event.config };
      break;
    case "fix":
      s = { ...s, lastFixAt: event.atMs, speedKmh: event.speedKmh };
      break;
    case "tick":
      break;
    case "assembled": {
      if (s.beaconing !== "ACTIVE") {
        // Paused (Req 25.2) or suspended (Req 24.7, 24.8) while the beacon was being built. Nothing may be sent
        // unless ACTIVE, and Req 24.9 assembles a fresh beacon on visible.
        // The frame is already in the slot, so the slot is cleared even when no pending beacon is tracked.
        actions.push({ type: "DISCARD_PENDING" });
        s = { ...s, pending: null };
        break;
      }
      const prev = s.pending;
      s = { ...s, lastAssembledAt: now };
      if (event.purpose === "eligible") {
        // Replaces the delayed beacon with one from the current fix (Req 23.9). It stays VHF and starts now only
        // if it is still eligible. A Status Transmission that began meanwhile keeps it waiting (Req 23.6).
        s = {
          ...s,
          pending: {
            frameId: event.frameId,
            assembledAt: now,
            transport: "VHF",
            jitterUntil: prev?.jitterUntil ?? now,
            phase: "waiting",
          },
        };
        const p = s.pending!;
        if (s.beaconing === "ACTIVE" && isEligible(s, p, now)) {
          s = { ...s, lastVhfStartAt: now, emittingFrameId: event.frameId, pending: { ...p, phase: "emitting" } };
          actions.push({ type: "EMIT_VHF", frameId: event.frameId });
        }
      } else {
        // The new beacon replaces the pending slot (Req 26.2) and goes to the Transport Selector (Req 22.7).
        s = {
          ...s,
          pending: { frameId: event.frameId, assembledAt: now, transport: null, jitterUntil: null, phase: "submitted" },
        };
        actions.push({ type: "SUBMIT", frameId: event.frameId });
      }
      break;
    }
    case "assembleFailed":
      // No usable fix. A delayed beacon cannot be replaced, so it is dropped (Req 24.2, 26.3).
      if (event.purpose === "eligible") s = discardPending(s, actions);
      break;
    case "transportChosen": {
      if (s.beaconing !== "ACTIVE") break; // Req 24.7: a late choice for a discarded beacon sends nothing.
      const p = s.pending;
      if (!p || p.frameId !== event.frameId || p.phase !== "submitted") break;
      if (event.transport === "INTERNET") {
        // Send at once: no floor, CAD check or jitter (Req 23.1).
        s = { ...s, pending: { ...p, transport: "INTERNET", phase: "sending" } };
        actions.push({ type: "SEND_INTERNET", frameId: p.frameId });
      } else {
        s = {
          ...s,
          pending: { ...p, transport: "VHF", jitterUntil: jitterEnd(s, now, event.jitterFraction), phase: "waiting" },
        };
      }
      break;
    }
    case "internetResult": {
      if (s.beaconing !== "ACTIVE") break; // Req 24.7: no fallback to VHF while suspended or paused.
      const p = s.pending;
      if (!p || p.frameId !== event.frameId || p.phase !== "sending") break;
      if (event.outcome === "failed") {
        // Falls back to VHF under the VHF rules (Req 23.2, 26.6).
        s = {
          ...s,
          pending: { ...p, transport: "VHF", jitterUntil: jitterEnd(s, now, event.jitterFraction), phase: "waiting" },
        };
      } else {
        actions.push({ type: "COMPLETE_BEACON", frameId: p.frameId });
        s = { ...s, pending: null };
      }
      break;
    }
    case "vhfFinished": {
      if (s.emittingFrameId !== event.frameId) break;
      s = { ...s, emittingFrameId: null };
      if (s.beaconing !== "ACTIVE") break; // Req 24.7: only the audio flag is released. No beacon is kept or sent.
      const p = s.pending;
      if (p && p.frameId === event.frameId) {
        if (event.completed) {
          actions.push({ type: "COMPLETE_BEACON", frameId: p.frameId }); // Req 26.5
          s = { ...s, pending: null };
        } else {
          s = { ...s, pending: { ...p, phase: "waiting" } };
        }
      }
      break;
    }
    case "statusTapped": {
      // The schedule stays as it is. Only the status carried by later beacons changes (Req 22.9).
      s = { ...s, lastStatus: event.status, statusTxInProgress: true };
      if (s.emittingFrameId) {
        // Abort the beacon audio so the status starts within 50 ms. The start already counted for the floor (Req 23.7).
        actions.push({ type: "ABORT_BEACON_AUDIO" });
        const p = s.pending;
        s = {
          ...s,
          emittingFrameId: null,
          pending: p && p.phase === "emitting" ? { ...p, phase: "waiting" } : p,
        };
      }
      break;
    }
    case "statusTxStarted":
      s = { ...s, statusTxInProgress: true };
      break;
    case "statusTxEnded":
      s = { ...s, statusTxInProgress: false };
      break;
    case "pause":
      if (s.beaconing !== "ACTIVE") break;
      // Req 25.2, 25.6
      s = discardPending({ ...s, beaconing: "PAUSED" }, actions);
      actions.push({ type: "PERSIST_PAUSED", paused: true });
      break;
    case "resume":
      if (s.beaconing !== "PAUSED") break;
      // Req 25.3, 25.6
      s = { ...s, beaconing: "ACTIVE" };
      actions.push({ type: "PERSIST_PAUSED", paused: false });
      s = assembleNow(s, "resume", now, actions);
      break;
    case "pageHidden":
      // Req 24.7, 24.8. A paused beacon stays paused. The pending beacon is discarded as `pause` does, and
      // Req 24.9 assembles a fresh one on visible, so late responses for it are ignored by frame ID.
      if (s.beaconing === "ACTIVE") {
        if (s.emittingFrameId) actions.push({ type: "ABORT_BEACON_AUDIO" });
        s = discardPending(
          { ...s, beaconing: "SUSPENDED", suspendedFrom: "ACTIVE", emittingFrameId: null },
          actions,
        );
      }
      break;
    case "pageVisible":
      // Req 24.9
      if (s.beaconing === "SUSPENDED") {
        s = { ...s, beaconing: "ACTIVE", suspendedFrom: null };
        if (intervalElapsed(s, now)) s = assembleNow(s, "visible", now, actions);
      }
      break;
  }

  s = settle(s, now, actions);
  return { state: s, actions };
}

/** Next time `step` needs a `tick`, or null when nothing is scheduled. */
export function nextWake(s: BeaconState, now: number): number | null {
  const times: number[] = [];
  const p = s.pending;
  if (p && (p.phase === "waiting" || p.phase === "submitted")) times.push(p.assembledAt + s.config.staleAgeSec * 1000 + 1);
  if (s.beaconing === "ACTIVE") {
    times.push(s.lastAttemptAt === null ? now : s.lastAttemptAt + intervalMs(s));
    if (p && p.transport === "VHF" && p.phase === "waiting" && !s.statusTxInProgress && s.emittingFrameId === null) {
      const floor = floorEndsAt(s);
      const channel = s.cad === "unavailable" ? (p.jitterUntil ?? now) : now + CAD_POLL_MS;
      times.push(Math.max(floor, channel));
    }
  }
  return times.length === 0 ? null : Math.max(now, Math.min(...times));
}

// ---------------------------------------------------------------------------------------------------------------
// Runtime

export interface TimerApi {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface BeaconFrameAssembler {
  buildBeacon(input: { lastStatus: number }): AssembledFrame | null;
}
export interface BeaconOutbox {
  put(frame: AssembledFrame): Promise<void>;
  pendingBeacon(): Promise<StoredFrame | null>;
  discardBeacon(): Promise<void>;
  completeBeacon(frameId: string): Promise<void>;
}
export interface BeaconSession {
  isBeaconPaused(): boolean;
  setBeaconPaused(paused: boolean): void;
}
/** The parts of `GeoService` the scheduler drives (Req 24.1, 24.4, 24.5, 24.10). */
export interface BeaconGeo {
  latestFix(): { speedKmh?: number; timestampMs: number } | null;
  subscribe(listener: () => void): () => void;
  start(): Promise<void>;
  stop(): Promise<void>;
  handleVisible(): Promise<void>;
}

export interface BeaconSchedulerDeps {
  settings: () => BeaconSettings;
  assembler: BeaconFrameAssembler;
  outbox: BeaconOutbox;
  session: BeaconSession;
  geo: BeaconGeo;
  transport: BeaconTransport;
  channel: ChannelSource;
  /** Clock in ms since the epoch. */
  now: () => number;
  timers: TimerApi;
  /** Random number in `[0, 1)` for the Beacon Jitter. */
  random: () => number;
}

export class BeaconScheduler {
  private state: BeaconState;
  private timer: unknown = null;
  private unsubscribe: Array<() => void> = [];
  private readonly listeners = new Set<() => void>();

  constructor(private readonly deps: BeaconSchedulerDeps) {
    this.state = initialBeaconState(deps.settings());
  }

  snapshot(): BeaconState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Call sign selected or launch with a stored call sign. Starts in the persisted state (Req 25.7). */
  start(): void {
    const { geo, transport } = this.deps;
    this.unsubscribe.push(
      geo.subscribe(() => this.onGeo()),
      transport.onStatusTransmission((e) => this.dispatch({ type: e === "started" ? "statusTxStarted" : "statusTxEnded" })),
    );
    this.onGeo(false);
    this.dispatch({ type: "start", paused: this.deps.session.isBeaconPaused() });
  }
  stop(): void {
    this.dispatch({ type: "stop" });
    for (const u of this.unsubscribe.splice(0)) u();
  }
  pause(): void {
    this.dispatch({ type: "pause" });
  }
  resume(): void {
    this.dispatch({ type: "resume" });
  }
  pageHidden(): void {
    this.dispatch({ type: "pageHidden" });
  }
  pageVisible(): void {
    void this.deps.geo.handleVisible();
    this.dispatch({ type: "pageVisible" });
  }
  /** A status button was tapped (Req 22.9, 23.5-23.7). */
  statusTapped(status: number): void {
    this.dispatch({ type: "statusTapped", status });
  }
  /** Re-reads the settings after a hot reload. */
  refreshSettings(): void {
    this.dispatch({ type: "config", config: this.deps.settings() });
  }

  dispatch(event: BeaconEvent): void {
    const now = this.deps.now();
    const cad = this.deps.channel.channelState(this.state.config.cadQuietPeriodMs);
    const result = step(this.state, { ...event, cad }, now);
    this.state = result.state;
    for (const a of result.actions) this.run(a);
    this.reschedule(now);
    for (const l of this.listeners) l();
  }

  private onGeo(emit = true): void {
    const fix = this.deps.geo.latestFix();
    if (!fix) return;
    const event: BeaconEvent = { type: "fix", atMs: fix.timestampMs, speedKmh: fix.speedKmh };
    if (emit) this.dispatch(event);
    else this.state = step(this.state, event, this.deps.now()).state;
  }

  private reschedule(now: number): void {
    if (this.timer !== null) this.deps.timers.clearTimeout(this.timer);
    this.timer = null;
    const at = nextWake(this.state, now);
    if (at === null) return;
    this.timer = this.deps.timers.setTimeout(() => {
      this.timer = null;
      this.dispatch({ type: "tick" });
    }, Math.max(0, at - now));
  }

  private run(a: BeaconAction): void {
    const { geo, outbox, transport, session } = this.deps;
    switch (a.type) {
      case "START_WATCH":
      case "ACQUIRE_WAKE_LOCK":
        // `GeoService.start` does both and ignores a second call.
        void geo.start();
        break;
      case "CLEAR_WATCH":
        void geo.stop();
        break;
      case "RELEASE_WAKE_LOCK":
        break;
      case "PERSIST_PAUSED":
        session.setBeaconPaused(a.paused);
        break;
      case "DISCARD_PENDING":
        void outbox.discardBeacon();
        break;
      case "COMPLETE_BEACON":
        void outbox.completeBeacon(a.frameId);
        break;
      case "ABORT_BEACON_AUDIO":
        transport.abortBeaconAudio();
        break;
      case "ASSEMBLE":
        void this.assemble(a.purpose, a.lastStatus);
        break;
      case "SUBMIT":
        void this.submit(a.frameId);
        break;
      case "SEND_INTERNET":
        void this.sendInternet(a.frameId);
        break;
      case "EMIT_VHF":
        void this.emitVhf(a.frameId);
        break;
    }
  }

  private async assemble(purpose: AssemblePurpose, lastStatus: number): Promise<void> {
    try {
      const frame = this.deps.assembler.buildBeacon({ lastStatus });
      if (!frame) return this.dispatch({ type: "assembleFailed", purpose });
      await this.deps.outbox.put(frame);
      this.dispatch({ type: "assembled", frameId: frame.frameId, purpose });
    } catch {
      this.dispatch({ type: "assembleFailed", purpose });
    }
  }

  private async submit(frameId: string): Promise<void> {
    let transport: TransportKind = "VHF";
    try {
      transport = await this.deps.transport.currentTransport();
    } catch {
      /* an unknown state is treated as offline */
    }
    this.dispatch({ type: "transportChosen", frameId, transport, jitterFraction: this.deps.random() });
  }

  private async sendInternet(frameId: string): Promise<void> {
    let outcome: SendOutcome = "failed";
    try {
      const frame = await this.deps.outbox.pendingBeacon();
      if (frame && frame.frameId === frameId) outcome = await this.deps.transport.sendInternet(frame);
    } catch {
      /* a failed send keeps the beacon pending */
    }
    this.dispatch({ type: "internetResult", frameId, outcome, jitterFraction: this.deps.random() });
  }

  private async emitVhf(frameId: string): Promise<void> {
    let completed = false;
    try {
      const frame = await this.deps.outbox.pendingBeacon();
      if (frame && frame.frameId === frameId) completed = (await this.deps.transport.sendVhf(frame)) === "completed";
    } catch {
      /* treated as not completed */
    }
    this.dispatch({ type: "vhfFinished", frameId, completed });
  }
}
