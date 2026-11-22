import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  initialBeaconState,
  intervalMs,
  nextWake,
  step,
  type BeaconEvent,
  type BeaconSettings,
  type BeaconState,
} from "../../src/driver/beacon-scheduler";

// Feature: radio-kiro, Property 12: Beacon interval follows speed
// **Validates: Requirements 22.2, 22.3, 22.4**
// design.md lists the same requirements (22.2, 22.3, 22.4). No mismatch.

const T0 = 1_700_000_000_000;

const configArb: fc.Arbitrary<BeaconSettings> = fc.record({
  movingIntervalSec: fc.integer({ min: 1, max: 30 }),
  stationaryIntervalSec: fc.integer({ min: 1, max: 60 }),
  stationarySpeedKmh: fc.integer({ min: 1, max: 10 }),
  vhfFloorSec: fc.integer({ min: 1, max: 30 }),
  maxJitterSec: fc.integer({ min: 0, max: 10 }),
  cadQuietPeriodMs: fc.constant(2000),
  staleAgeSec: fc.integer({ min: 90, max: 120 }),
  maxGpsFixAgeSec: fc.integer({ min: 1, max: 60 }),
});

type Op = {
  dtMs: number;
  /** Offset from the threshold, or "none" for an unavailable speed. */
  speed: number | "none";
  fix: boolean;
  tap: boolean;
  ok: boolean;
  internet: boolean;
  j: number;
};

const opArb: fc.Arbitrary<Op> = fc.record({
  dtMs: fc.oneof({ weight: 1, arbitrary: fc.integer({ min: 0, max: 2_000 }) }, { weight: 3, arbitrary: fc.integer({ min: 1_000, max: 120_000 }) }),
  speed: fc.oneof(
    { weight: 1, arbitrary: fc.constant("none" as const) },
    { weight: 6, arbitrary: fc.constantFrom(-2, -1, 0, 0, 1, 2, 30) },
  ),
  fix: fc.integer({ min: 0, max: 9 }).map((n) => n < 7),
  tap: fc.integer({ min: 0, max: 9 }).map((n) => n === 0),
  ok: fc.boolean(),
  internet: fc.boolean(),
  j: fc.double({ min: 0, max: 0.999, noNaN: true }),
});

let runs = 0;
let multiRuns = 0;
let skipRuns = 0;
let crossRuns = 0;

function simulate(cfg: BeaconSettings, ops: Op[]): void {
  let state: BeaconState = initialBeaconState(cfg);
  let now = T0;
  let n = 0;
  let attempts = 0;
  let skips = 0;
  let crossed = false;
  let deferred = false;
  let lastAttemptTime: number | null = null;
  // Interval values seen since the previous attempt. One value means the speed class did not change.
  let seen = new Set<number>();
  const queue: BeaconEvent[] = [];
  let respond = { ok: true, internet: false, j: 0 };

  const apply = (event: BeaconEvent) => {
    const prev = state;
    const r = step(prev, event, now);
    state = r.state;
    if (event.type === "statusTapped") queue.push({ type: "statusTxEnded" });
    for (const a of r.actions) {
      if (a.type === "ASSEMBLE") queue.push({ type: "assembled", frameId: `F${++n}`, purpose: a.purpose });
      if (a.type === "SUBMIT") queue.push({ type: "transportChosen", frameId: a.frameId, transport: "VHF", jitterFraction: 0 });
      if (a.type === "SEND_INTERNET") queue.push({ type: "internetResult", frameId: a.frameId, outcome: "failed", jitterFraction: 0 });
      if (a.type === "EMIT_VHF") queue.push({ type: "vhfFinished", frameId: a.frameId, completed: true });
    }
    if (state.beaconing !== "ACTIVE") return;

    const interval = intervalMs(state);
    seen.add(interval);
    if (prev.lastAttemptAt !== null && state.lastAttemptAt !== prev.lastAttemptAt) {
      // An interval attempt happened (assembled or skipped for a stale fix) (Req 22.2-22.4, 24.2).
      const gap = now - prev.lastAttemptAt;
      // No attempt before the interval for the speed in effect has elapsed.
      expect(gap).toBeGreaterThanOrEqual(interval);
      // nextWake reported the interval time as due when the speed class did not change in this event.
      if (intervalMs(prev) === interval) expect(prev.lastAttemptAt + interval).toBeLessThanOrEqual(now);
      // Consecutive attempts are exactly one interval apart when the speed class stayed the same.
      if (seen.size === 1 && !deferred) expect(gap).toBe(interval);
      else crossed = true;
      const wasSkip = !r.actions.some((a) => a.type === "ASSEMBLE" && a.purpose === "interval");
      if (wasSkip) skips++;
      attempts++;
      lastAttemptTime = now;
      seen = new Set([interval]);
      deferred = false;
    } else if (prev.lastAttemptAt === null && state.lastAttemptAt !== null) {
      attempts++;
      lastAttemptTime = now;
      seen = new Set([interval]);
    } else if (prev.lastAttemptAt !== null) {
      // No attempt: the interval must not have elapsed for the speed in effect.
      // Exception: a beacon whose audio is playing or being rebuilt blocks a new assembly, so the attempt waits.
      if (state.emittingFrameId !== null || state.pending?.phase === "reassembling") {
        if (now - prev.lastAttemptAt >= interval) deferred = true;
      } else if (r.actions.some((a) => a.type === "DISCARD_PENDING") && prev.pending?.phase === "waiting") {
        // A delayed beacon dropped for a stale fix returns early from settle. The runtime re-ticks at nextWake (== now).
        if (now - prev.lastAttemptAt >= interval) deferred = true;
      } else expect(now - prev.lastAttemptAt).toBeLessThan(interval);
    }
  };

  const drain = () => {
    // The runtime reschedules at nextWake after every dispatch, so a wake that is already due runs at once.
    const retick = () => {
      for (let k = 0; k < 5 && nextWake(state, now) === now; k++) apply({ type: "tick", cad: "quiet" });
    };
    retick();    for (let i = 0; i < 12 && queue.length > 0; i++) {
      const ev = queue.shift()!;
      if (ev.type === "transportChosen") apply({ ...ev, transport: respond.internet ? "INTERNET" : "VHF", jitterFraction: respond.j, cad: "quiet" });
      else if (ev.type === "internetResult") apply({ ...ev, outcome: respond.ok ? "delivered" : "failed", jitterFraction: respond.j, cad: "quiet" });
      else if (ev.type === "vhfFinished") apply({ ...ev, completed: respond.ok, cad: "quiet" });
      else apply({ ...ev, cad: "quiet" });
      retick();
    }
  };

  apply({ type: "start", paused: false, cad: "quiet" });

  for (const op of ops) {
    respond = { ok: op.ok, internet: op.internet, j: op.j };
    const target = now + op.dtMs;
    // The runtime ticks at nextWake, so honour every wake that falls before the next event.
    for (let i = 0; i < 200; i++) {
      const w = nextWake(state, now);
      if (w === null || w > target) break;
      if (w === now && i > 0 && queue.length === 0 && w === lastWakeSeen) break;
      lastWakeSeen = w;
      now = w;
      apply({ type: "tick", cad: "quiet" });
      drain();
    }
    now = target;
    const speed = op.speed === "none" ? undefined : Math.max(0, state.config.stationarySpeedKmh + op.speed);
    if (op.fix) apply({ type: "fix", atMs: now, speedKmh: speed, cad: "quiet" });
    else apply({ type: "tick", cad: "quiet" });
    if (op.tap) apply({ type: "statusTapped", status: 1, cad: "quiet" });
    drain();
  }
  void lastAttemptTime;
  runs++;
  if (attempts >= 2) multiRuns++;
  if (skips > 0) skipRuns++;
  if (crossed) crossRuns++;
}
let lastWakeSeen = -1;

describe("Property 12: Beacon interval follows speed", () => {
  it("Feature: radio-kiro, Property 12: Beacon interval follows speed", () => {
    runs = multiRuns = skipRuns = crossRuns = 0;
    fc.assert(
      fc.property(configArb, fc.array(opArb, { minLength: 10, maxLength: 60 }), (cfg, ops) => {
        simulate(cfg, ops);
      }),
      { numRuns: 300 },
    );
    console.log(
      `>=2 interval attempts: ${multiRuns}/${runs} = ${(multiRuns / runs).toFixed(3)}; with stale skip: ${skipRuns}; with speed-class change: ${crossRuns}`,
    );
    expect(multiRuns / runs).toBeGreaterThan(0.5);
  });

  it("uses the stationary interval below the threshold and the moving interval at or above it or unavailable", () => {
    fc.assert(
      fc.property(configArb, fc.integer({ min: -3, max: 40 }), (cfg, delta) => {
        const base = initialBeaconState(cfg);
        const speed = Math.max(0, cfg.stationarySpeedKmh + delta);
        const withSpeed = step({ ...base, beaconing: "ACTIVE" }, { type: "fix", atMs: T0, speedKmh: speed }, T0).state;
        const expected = (speed < cfg.stationarySpeedKmh ? cfg.stationaryIntervalSec : cfg.movingIntervalSec) * 1000;
        expect(intervalMs(withSpeed)).toBe(expected);
        const unknown = step({ ...base, beaconing: "ACTIVE" }, { type: "fix", atMs: T0 }, T0).state;
        expect(intervalMs(unknown)).toBe(cfg.movingIntervalSec * 1000);
      }),
      { numRuns: 200 },
    );
  });
});



