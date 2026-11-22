import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  initialBeaconState,
  step,
  type BeaconAction,
  type BeaconEvent,
  type BeaconSettings,
  type BeaconState,
} from "../../src/driver/beacon-scheduler";
import type { ChannelState } from "../../src/modem/channel-activity";

// Feature: radio-kiro, Property 11: Beacon scheduler protects the VHF channel
// **Validates: Requirements 12.13, 23.1, 23.2, 23.3, 23.4, 23.5, 23.6, 23.9**

const T0 = 1_700_000_000_000;

const configArb: fc.Arbitrary<BeaconSettings> = fc.record({
  movingIntervalSec: fc.integer({ min: 1, max: 30 }),
  stationaryIntervalSec: fc.integer({ min: 1, max: 60 }),
  stationarySpeedKmh: fc.integer({ min: 1, max: 10 }),
  vhfFloorSec: fc.integer({ min: 1, max: 30 }),
  maxJitterSec: fc.integer({ min: 0, max: 10 }),
  cadQuietPeriodMs: fc.constant(2000),
  staleAgeSec: fc.oneof({ weight: 1, arbitrary: fc.integer({ min: 3, max: 120 }) }, { weight: 4, arbitrary: fc.integer({ min: 90, max: 120 }) }),
  maxGpsFixAgeSec: fc.oneof({ weight: 1, arbitrary: fc.integer({ min: 5, max: 60 }) }, { weight: 4, arbitrary: fc.integer({ min: 55, max: 60 }) }),
});

type Op = {
  dt: number;
  kind:
    | "deliver" | "deliver" | "deliver" | "tick" | "tick" | "fix" | "statusTapped" | "statusTxStarted" | "statusTxEnded"
    | "pause" | "resume" | "pageHidden" | "pageVisible" | "config" | "stop" | "start";
  cad?: ChannelState;
  j: number;
  ok: boolean;
  internet: boolean;
  speed?: number;
  cfg: BeaconSettings;
};

const opArb = (cfgs: fc.Arbitrary<BeaconSettings>): fc.Arbitrary<Op> =>
  fc.record({
    dt: fc.oneof({ weight: 1, arbitrary: fc.integer({ min: 0, max: 500 }) }, { weight: 4, arbitrary: fc.integer({ min: 12_000, max: 60_000 }) }),
    kind: fc.constantFrom(
      ...Array(8).fill("deliver"), ...Array(6).fill("tick"), ...Array(3).fill("fix"), "statusTapped", "statusTxStarted", "statusTxEnded",
      "pause", "resume", "resume", "pageHidden", "pageVisible", "pageVisible", "config", "stop", "start", "start",
    ),
    cad: fc.option(fc.constantFrom<ChannelState>("quiet", "quiet", "quiet", "quiet", "quiet", "busy", "unavailable"), { nil: undefined }),
    j: fc.double({ min: 0, max: 0.999, noNaN: true }),
    ok: fc.integer({ min: 0, max: 9 }).map((n) => n !== 0),
    internet: fc.integer({ min: 0, max: 9 }).map((n) => n === 0),
    speed: fc.option(fc.integer({ min: 0, max: 80 }), { nil: undefined }),
    cfg: cfgs,
  }) as fc.Arbitrary<Op>;

let emitRuns = 0;
let runs = 0;

function simulate(cfg: BeaconSettings, ops: Op[]): void {
  let state: BeaconState = initialBeaconState(cfg);
  let now = T0;
  let lastEmitAt: number | null = null;
  let emitted = false;
  let n = 0;
  const queue: BeaconEvent[] = [];

  const apply = (event: BeaconEvent, extra?: (prev: BeaconState, next: BeaconState, a: BeaconAction[]) => void) => {
    const prev = state;
    const r = step(prev, event, now);
    state = r.state;
    // The Transport Selector always reports the end of a status send (Req 23.5).
    if (event.type === "statusTapped" || event.type === "statusTxStarted") queue.push({ type: "statusTxEnded" });
    const emits = r.actions.filter((a) => a.type === "EMIT_VHF");
    const sends = r.actions.filter((a) => a.type === "SEND_INTERNET");
    expect(emits.length).toBeLessThanOrEqual(1);

    for (const a of r.actions) {
      if (a.type === "ASSEMBLE") queue.push({ type: "assembled", frameId: `F${++n}`, purpose: a.purpose });
      if (a.type === "SUBMIT") queue.push({ type: "transportChosen", frameId: a.frameId, transport: "VHF", jitterFraction: 0 });
      if (a.type === "SEND_INTERNET") queue.push({ type: "internetResult", frameId: a.frameId, outcome: "failed", jitterFraction: 0 });
      if (a.type === "EMIT_VHF") queue.push({ type: "vhfFinished", frameId: a.frameId, completed: true });
    }

    if (emits.length) {
      emitted = true;
      const p = state.pending!;
      // Floor between consecutive VHF starts (Req 23.2).
      if (lastEmitAt !== null) expect(now - lastEmitAt).toBeGreaterThanOrEqual(state.config.vhfFloorSec * 1000);
      lastEmitAt = now;
      expect(state.lastVhfStartAt).toBe(now);
      // No Status Transmission and no other beacon emitting (Req 23.5, 23.6).
      expect(state.statusTxInProgress).toBe(false);
      expect(prev.emittingFrameId).toBeNull();
      // Channel OK: quiet, or unavailable with the jitter elapsed (Req 23.3, 23.4).
      if (state.cad === "unavailable") expect(now).toBeGreaterThanOrEqual(p.jitterUntil!);
      else expect(state.cad).toBe("quiet");
      // Jitter bounded by the maximum (Req 23.4).
      expect(p.jitterUntil! - p.assembledAt).toBeLessThanOrEqual(state.config.maxJitterSec * 1000);
      // Re-assembled from the current fix, never stale (Req 23.9, 26.3).
      expect(p.assembledAt).toBe(now);
      expect(now - p.assembledAt).toBeLessThanOrEqual(state.config.staleAgeSec * 1000);
      expect(p.frameId).toBe((emits[0] as { frameId: string }).frameId);
    }
    // Never emit or send while not ACTIVE.
    if (emits.length || sends.length) expect(state.beaconing).toBe("ACTIVE");

    // Jitter drawn on choosing VHF lies in [0, maxJitter] (Req 23.4).
    // Checked only where the jitter is drawn: transportChosen with VHF, and a failed internetResult
    // that falls back to VHF. An aborted emission (vhfFinished completed: false) or an eligible
    // reassembly returns to waiting and keeps the earlier draw by design, so the difference can be
    // negative there. The VHF floor still protects the channel.
    const drawsJitter =
      (event.type === "transportChosen" && event.transport === "VHF") ||
      (event.type === "internetResult" && event.outcome === "failed");
    if (drawsJitter && state.pending?.phase === "waiting" && prev.pending?.phase !== "waiting" && state.pending.jitterUntil !== null) {
      const d = state.pending.jitterUntil - now;
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThanOrEqual(state.config.maxJitterSec * 1000);
    }
    // Status tap during emission aborts the audio in the same step (Req 23.7).
    if (event.type === "statusTapped" && prev.emittingFrameId !== null) {
      expect(r.actions.some((a) => a.type === "ABORT_BEACON_AUDIO")).toBe(true);
      expect(state.emittingFrameId).toBeNull();
    }
    // INTERNET path ignores floor, CAD, jitter and Status Transmission (Req 23.1).
    if (event.type === "transportChosen" && event.transport === "INTERNET") {
      const p = prev.pending;
      if (p && p.frameId === event.frameId && p.phase === "submitted" && state.beaconing === "ACTIVE") {
        expect(sends).toHaveLength(1);
        expect(state.lastVhfStartAt).toBe(prev.lastVhfStartAt);
      }
    }
    extra?.(prev, state, r.actions);
  };

  apply({ type: "start", paused: false });
  apply({ type: "fix", atMs: now, speedKmh: 30 });

  for (const op of ops) {
    now += op.dt;
    const cad = op.cad;
    // The GPS watch keeps delivering fixes between the other events, so the fix is usually fresh.
    if (op.kind !== "fix" && op.kind !== "stop" && op.j < 0.85) apply({ type: "fix", atMs: now, speedKmh: op.speed ?? 30 });
    switch (op.kind) {
      case "deliver": {
        // Deliver the outstanding runtime responses in order (the real runtime answers each action promptly),
        // resolving the transport choice at random. Bounded so a feedback loop cannot spin.
        if (queue.length === 0) apply({ type: "tick", cad });
        for (let i = 0; i < 12 && queue.length > 0; i++) {
          const ev = queue.shift()!;
          if (ev.type === "assembled" && !op.ok && ev.purpose !== "interval") {
            apply({ type: "assembleFailed", purpose: ev.purpose, cad });
          } else if (ev.type === "transportChosen") {
            apply({ ...ev, transport: op.internet ? "INTERNET" : "VHF", jitterFraction: op.j, cad });
          } else if (ev.type === "internetResult") {
            apply({ ...ev, outcome: op.ok ? "delivered" : "failed", jitterFraction: op.j, cad });
          } else if (ev.type === "vhfFinished") {
            apply({ ...ev, completed: op.ok, cad });
          } else apply({ ...ev, cad });
        }
        break;
      }
      case "tick": apply({ type: "tick", cad }); break;
      case "fix": apply({ type: "fix", atMs: now, speedKmh: op.speed, cad }); break;
      case "statusTapped": apply({ type: "statusTapped", status: 1, cad }); break;
      case "config": apply({ type: "config", config: op.cfg, cad }); break;
      case "start": apply({ type: "start", paused: false, cad }); break;
      default: apply({ type: op.kind, cad } as BeaconEvent);
    }
  }
  runs++;
  if (emitted) emitRuns++;
}

describe("Property 11: Beacon scheduler protects the VHF channel", () => {
  it("Feature: radio-kiro, Property 11: Beacon scheduler protects the VHF channel", () => {
    runs = 0;
    emitRuns = 0;
    fc.assert(
      fc.property(configArb, fc.array(opArb(configArb), { minLength: 20, maxLength: 120 }), (cfg, ops) => {
        // Bias toward eligibility: the config events keep the floor and intervals within the same small ranges.
        simulate(cfg, ops);
      }),
      { numRuns: 300 },
    );
    const fraction = emitRuns / runs;
    console.log(`EMIT_VHF coverage: ${emitRuns}/${runs} = ${fraction.toFixed(3)}`);
    expect(fraction).toBeGreaterThan(0.5);
  });
});
