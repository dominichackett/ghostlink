import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testConfig as systemConfig } from "../fixtures/test-config";
import {
  BeaconScheduler,
  initialBeaconState,
  nextWake,
  step,
  type BeaconAction,
  type BeaconEvent,
  type BeaconSettings,
  type BeaconState,
} from "../../src/driver/beacon-scheduler";
import { FrameAssembler } from "../../src/driver/frame-assembler";
import type { GpsFix } from "../../src/driver/geo-service";
import { MemoryStorage, Outbox, STORE, BEACON_SLOT_KEY } from "../../src/driver/outbox";
import { BEACON_PAUSED_KEY, SessionStore } from "../../src/driver/session-store";
import type { BeaconTransport, TransportKind, VhfSendResult } from "../../src/driver/transport-types";
import type { ChannelState } from "../../src/modem/channel-activity";
import { StatusCode } from "../../src/protocol/types";
import { memoryStorage } from "./memory-storage";

const T0 = 1_700_000_000_000;
const S = 1000;
const CFG: BeaconSettings = systemConfig.beacon;

/** Seeded random source (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Pure step

function run(state: BeaconState, event: BeaconEvent, now: number) {
  return step(state, event, now);
}
const types = (a: BeaconAction[]) => a.map((x) => x.type);

/** ACTIVE scheduler that started at T0 with a fresh fix at the given speed. */
function started(speedKmh: number | undefined = 40, over: Partial<BeaconState> = {}) {
  let r = run(initialBeaconState(CFG), { type: "fix", atMs: T0, speedKmh }, T0);
  r = run(r.state, { type: "start", paused: false, cad: "quiet" }, T0);
  return { ...r, state: { ...r.state, ...over } };
}

/** ACTIVE with one VHF beacon waiting. `vhfAt` is the previous VHF start. */
function waitingVhf(cad: ChannelState, vhfAt: number | null, jitterFraction = 0.5) {
  const s0 = started().state;
  let r = run({ ...s0, lastVhfStartAt: vhfAt }, { type: "assembled", frameId: "F1", purpose: "interval", cad }, T0);
  r = run(r.state, { type: "transportChosen", frameId: "F1", transport: "VHF", jitterFraction, cad }, T0);
  return r;
}

describe("beacon step", () => {
  it("call sign selected: ACTIVE, starts the watch and Wake Lock, assembles at once (Req 22.1, 24.1, 24.4)", () => {
    const r = started();
    expect(r.state.beaconing).toBe("ACTIVE");
    expect(types(r.actions)).toEqual(["START_WATCH", "ACQUIRE_WAKE_LOCK", "ASSEMBLE"]);
  });

  it("starts PAUSED without assembling when the persisted state is paused (Req 25.7)", () => {
    const r = run(initialBeaconState(CFG), { type: "start", paused: true }, T0);
    expect(r.state.beaconing).toBe("PAUSED");
    expect(types(r.actions)).toEqual(["START_WATCH", "ACQUIRE_WAKE_LOCK"]);
  });

  describe("interval due", () => {
    const dueAfter = (speed: number | undefined, sec: number) => {
      const s = started(speed).state;
      const before = run(s, { type: "tick" }, T0 + sec * S - 1);
      const at = run(before.state, { type: "tick", cad: "quiet" }, T0 + sec * S);
      return { before: types(before.actions), at: types(at.actions) };
    };
    // The fix must stay fresh across the interval.
    const cfgLongFix = { ...CFG, maxGpsFixAgeSec: 10_000 };
    const startedLong = (speed: number | undefined) => {
      const r = run(initialBeaconState(cfgLongFix), { type: "fix", atMs: T0, speedKmh: speed }, T0);
      return run(r.state, { type: "start", paused: false }, T0).state;
    };

    it.each([
      ["moving (at the threshold)", 5, CFG.movingIntervalSec],
      ["moving", 40, CFG.movingIntervalSec],
      ["unavailable counts as moving", undefined, CFG.movingIntervalSec],
      ["stationary", 4.9, CFG.stationaryIntervalSec],
    ])("%s", (_n, speed, sec) => {
      const s = startedLong(speed);
      expect(types(run(s, { type: "tick" }, T0 + sec * S - 1).actions)).not.toContain("ASSEMBLE");
      expect(types(run(s, { type: "tick" }, T0 + sec * S).actions)).toContain("ASSEMBLE");
    });

    it("skips the beacon when the fix is older than the maximum GPS fix age and retries next interval (Req 24.2)", () => {
      const s = started(40).state; // fix at T0, max age 30 s
      const r = run(s, { type: "tick" }, T0 + 60 * S);
      expect(types(r.actions)).not.toContain("ASSEMBLE");
      expect(r.state.lastAttemptAt).toBe(T0 + 60 * S);
      const fresh = run(r.state, { type: "fix", atMs: T0 + 119 * S, speedKmh: 40 }, T0 + 119 * S);
      expect(types(run(fresh.state, { type: "tick" }, T0 + 120 * S).actions)).toContain("ASSEMBLE");
    });

    it("reports the next wake time from the interval", () => {
      expect(nextWake(startedLong(40), T0 + 1)).toBe(T0 + CFG.movingIntervalSec * S);
    });
    void dueAfter;
  });

  it("assembled beacon replaces the pending one and goes to the selector (Req 22.7, 26.2)", () => {
    const first = run(started().state, { type: "assembled", frameId: "A", purpose: "interval" }, T0);
    expect(first.actions).toContainEqual({ type: "SUBMIT", frameId: "A" });
    const second = run(first.state, { type: "assembled", frameId: "B", purpose: "interval" }, T0 + 1);
    expect(second.state.pending?.frameId).toBe("B");
  });

  describe("selector chooses INTERNET", () => {
    it("sends at once, ignoring floor, CAD, jitter and a Status Transmission (Req 23.1)", () => {
      const s0 = started().state;
      let r = run(
        { ...s0, lastVhfStartAt: T0 - 1, statusTxInProgress: true },
        { type: "assembled", frameId: "F1", purpose: "interval", cad: "busy" },
        T0,
      );
      r = run(r.state, { type: "transportChosen", frameId: "F1", transport: "INTERNET", jitterFraction: 0.9, cad: "busy" }, T0);
      expect(r.actions).toContainEqual({ type: "SEND_INTERNET", frameId: "F1" });
    });
    it("HTTP 200 completes the beacon, a failure moves it to VHF with a new jitter (Req 26.4, 23.2)", () => {
      let r = run(started().state, { type: "assembled", frameId: "F1", purpose: "interval" }, T0);
      r = run(r.state, { type: "transportChosen", frameId: "F1", transport: "INTERNET", jitterFraction: 0 }, T0);
      const ok = run(r.state, { type: "internetResult", frameId: "F1", outcome: "delivered", jitterFraction: 0 }, T0);
      expect(ok.actions).toContainEqual({ type: "COMPLETE_BEACON", frameId: "F1" });
      expect(ok.state.pending).toBeNull();
      const bad = run(
        { ...r.state, lastVhfStartAt: T0 },
        { type: "internetResult", frameId: "F1", outcome: "failed", jitterFraction: 0.5, cad: "unavailable" },
        T0 + S,
      );
      expect(bad.state.pending).toMatchObject({ transport: "VHF", phase: "waiting", jitterUntil: T0 + S + 7500 });
    });
  });

  describe("selector chooses VHF", () => {
    it("is eligible at once when nothing holds it back and CAD is quiet", () => {
      const r = waitingVhf("quiet", null);
      expect(r.actions).toContainEqual({ type: "ASSEMBLE", purpose: "eligible", lastStatus: 0 });
      expect(r.state.pending?.phase).toBe("reassembling");
    });

    it("waits for the VHF floor since the previous VHF start (Req 23.2)", () => {
      const r = waitingVhf("quiet", T0 - 60 * S); // floor 120 s
      expect(types(r.actions)).not.toContain("ASSEMBLE");
      expect(nextWake(r.state, T0)).toBe(T0 + 60 * S);
      expect(types(run(r.state, { type: "tick", cad: "quiet" }, T0 + 60 * S - 1).actions)).not.toContain("ASSEMBLE");
      const fresh = run(r.state, { type: "fix", atMs: T0 + 59 * S, speedKmh: 40, cad: "quiet" }, T0 + 59 * S);
      expect(run(fresh.state, { type: "tick", cad: "quiet" }, T0 + 60 * S).actions).toContainEqual({
        type: "ASSEMBLE",
        purpose: "eligible",
        lastStatus: 0,
      });
    });

    it("with CAD available waits while the channel is busy and ignores jitter (Req 23.3)", () => {
      const r = waitingVhf("busy", null, 0);
      expect(types(r.actions)).not.toContain("ASSEMBLE");
      expect(types(run(r.state, { type: "tick", cad: "busy" }, T0 + 5 * S).actions)).not.toContain("ASSEMBLE");
      expect(types(run(r.state, { type: "tick", cad: "quiet" }, T0 + 5 * S).actions)).toContain("ASSEMBLE");
    });

    it("with CAD unavailable waits for the random jitter between 0 and the maximum (Req 23.4)", () => {
      const r = waitingVhf("unavailable", null, 0.5);
      const jitterEnd = T0 + 0.5 * CFG.maxJitterSec * S;
      expect(r.state.pending?.jitterUntil).toBe(jitterEnd);
      expect(types(run(r.state, { type: "tick", cad: "unavailable" }, jitterEnd - 1).actions)).not.toContain("ASSEMBLE");
      expect(types(run(r.state, { type: "tick", cad: "unavailable" }, jitterEnd).actions)).toContain("ASSEMBLE");
      const max = waitingVhf("unavailable", null, 0.999999);
      expect(max.state.pending!.jitterUntil! - T0).toBeLessThanOrEqual(CFG.maxJitterSec * S);
    });

    it("withholds during a Status Transmission and sends after it ends (Req 23.5, 23.6)", () => {
      const w = waitingVhf("busy", null).state;
      const held = run({ ...w, statusTxInProgress: true }, { type: "tick", cad: "quiet" }, T0 + S);
      expect(types(held.actions)).not.toContain("ASSEMBLE");
      const done = run(held.state, { type: "statusTxEnded", cad: "quiet" }, T0 + 2 * S);
      expect(types(done.actions)).toContain("ASSEMBLE");
    });

    it("replaces the delayed beacon with one from the current fix and emits it (Req 23.9)", () => {
      const w = run(waitingVhf("quiet", null).state, { type: "assembled", frameId: "F2", purpose: "eligible", cad: "quiet" }, T0 + 1);
      expect(w.actions).toContainEqual({ type: "EMIT_VHF", frameId: "F2" });
      expect(w.state.pending).toMatchObject({ frameId: "F2", phase: "emitting" });
      expect(w.state.lastVhfStartAt).toBe(T0 + 1);
      expect(w.state.emittingFrameId).toBe("F2");
    });

    it("keeps the replacement waiting if a Status Transmission began while it was built (Req 23.6)", () => {
      const r = waitingVhf("quiet", null).state;
      const busy = run({ ...r, statusTxInProgress: true }, { type: "assembled", frameId: "F2", purpose: "eligible", cad: "quiet" }, T0 + 1);
      expect(types(busy.actions)).not.toContain("EMIT_VHF");
      expect(busy.state.pending).toMatchObject({ frameId: "F2", phase: "waiting" });
    });

    it("drops the delayed beacon when no usable fix can replace it (Req 24.2, 26.3)", () => {
      const r = waitingVhf("quiet", null).state;
      const failed = run(r, { type: "assembleFailed", purpose: "eligible" }, T0 + 1);
      expect(failed.state.pending).toBeNull();
      expect(types(failed.actions)).toContain("DISCARD_PENDING");
    });

    it("completes the beacon when the audio finishes (Req 26.5)", () => {
      const e = run(waitingVhf("quiet", null).state, { type: "assembled", frameId: "F2", purpose: "eligible", cad: "quiet" }, T0 + 1);
      const f = run(e.state, { type: "vhfFinished", frameId: "F2", completed: true }, T0 + 2 * S);
      expect(f.actions).toContainEqual({ type: "COMPLETE_BEACON", frameId: "F2" });
      expect(f.state.pending).toBeNull();
      expect(f.state.emittingFrameId).toBeNull();
    });
  });

  describe("Stale Beacon Age", () => {
    it("discards a pending beacon older than the age (Req 26.3)", () => {
      const w = waitingVhf("busy", null).state;
      const at = T0 + CFG.staleAgeSec * S;
      expect(types(run(w, { type: "tick", cad: "busy" }, at).actions)).not.toContain("DISCARD_PENDING");
      const r = run(w, { type: "tick", cad: "busy" }, at + 1);
      expect(r.actions).toContainEqual({ type: "DISCARD_PENDING" });
      expect(r.state.pending).toBeNull();
    });
  });

  describe("status tapped", () => {
    it("updates the last status and leaves the schedule alone (Req 22.9)", () => {
      const s = started().state;
      const r = run(s, { type: "statusTapped", status: StatusCode.EN_ROUTE }, T0 + 5 * S);
      expect(r.state.lastStatus).toBe(StatusCode.EN_ROUTE);
      expect(r.state.lastAttemptAt).toBe(s.lastAttemptAt);
      expect(types(r.actions)).toEqual([]);
      const b = run(r.state, { type: "assembled", frameId: "F1", purpose: "interval" }, T0 + 6 * S);
      expect(types(b.actions)).toEqual(["SUBMIT"]);
      const fresh = run(r.state, { type: "fix", atMs: T0 + 59 * S, speedKmh: 40 }, T0 + 59 * S);
      expect(run(fresh.state, { type: "tick" }, T0 + 60 * S).actions).toContainEqual(
        expect.objectContaining({ type: "ASSEMBLE", lastStatus: StatusCode.EN_ROUTE }),
      );
    });

    it("holds a pending beacon until the Status Transmission ends (Req 23.6)", () => {
      const w = waitingVhf("busy", null).state;
      const t = run(w, { type: "statusTapped", status: 1, cad: "quiet" }, T0 + S);
      expect(t.state.statusTxInProgress).toBe(true);
      expect(types(run(t.state, { type: "tick", cad: "quiet" }, T0 + 2 * S).actions)).not.toContain("ASSEMBLE");
    });

    it("aborts a beacon being emitted and counts it as a VHF start (Req 23.7)", () => {
      const e = run(waitingVhf("quiet", null).state, { type: "assembled", frameId: "F2", purpose: "eligible", cad: "quiet" }, T0 + 1);
      const t = run(e.state, { type: "statusTapped", status: 1, cad: "busy" }, T0 + 500);
      expect(types(t.actions)).toContain("ABORT_BEACON_AUDIO");
      expect(t.state.lastVhfStartAt).toBe(T0 + 1);
      expect(t.state.emittingFrameId).toBeNull();
      expect(t.state.pending?.phase).toBe("waiting");
      // The floor now holds the aborted beacon back even after the status ends.
      const end = run(t.state, { type: "statusTxEnded", cad: "quiet" }, T0 + 5 * S);
      expect(types(end.actions)).not.toContain("ASSEMBLE");
    });
  });

  describe("pause, resume, page visibility, stop", () => {
    it("pause: PAUSED, discards the pending beacon, persists (Req 25.2, 25.6)", () => {
      const w = waitingVhf("busy", null).state;
      const r = run(w, { type: "pause" }, T0 + S);
      expect(r.state.beaconing).toBe("PAUSED");
      expect(r.state.pending).toBeNull();
      expect(r.actions).toContainEqual({ type: "DISCARD_PENDING" });
      expect(r.actions).toContainEqual({ type: "PERSIST_PAUSED", paused: true });
      // No beacons while paused.
      expect(types(run(r.state, { type: "tick" }, T0 + 600 * S).actions)).toEqual([]);
    });

    it("pause discards a beacon that finishes assembling afterwards (Req 25.2)", () => {
      const p = run(started().state, { type: "pause" }, T0 + 1).state;
      const r = run(p, { type: "assembled", frameId: "F1", purpose: "interval" }, T0 + 2);
      expect(r.state.pending).toBeNull();
      expect(types(r.actions)).toContain("DISCARD_PENDING");
    });

    it("resume: ACTIVE, assembles at once, persists (Req 25.3, 25.6)", () => {
      const p = run(started().state, { type: "pause" }, T0 + 1).state;
      const r = run({ ...p, lastFixAt: T0 + 2 * S }, { type: "resume" }, T0 + 3 * S);
      expect(r.state.beaconing).toBe("ACTIVE");
      expect(types(r.actions)).toEqual(["PERSIST_PAUSED", "ASSEMBLE"]);
      expect(r.actions[0]).toEqual({ type: "PERSIST_PAUSED", paused: false });
    });

    it("page hidden: SUSPENDED and no beacons; visible: ACTIVE and assembles once an interval elapsed (Req 24.8, 24.9)", () => {
      const s = started().state;
      const h = run(s, { type: "pageHidden" }, T0 + S);
      expect(h.state.beaconing).toBe("SUSPENDED");
      expect(types(run(h.state, { type: "tick" }, T0 + 600 * S).actions)).toEqual([]);
      const early = run({ ...h.state, lastFixAt: T0 + 20 * S }, { type: "pageVisible" }, T0 + 30 * S);
      expect(early.state.beaconing).toBe("ACTIVE");
      expect(types(early.actions)).not.toContain("ASSEMBLE");
      const due = run({ ...h.state, lastFixAt: T0 + 89 * S }, { type: "pageVisible" }, T0 + 90 * S);
      expect(types(due.actions)).toContain("ASSEMBLE");
    });

    describe("page hidden with a pending beacon (Req 24.7-24.9)", () => {
      const start = () => started().state;
      const phases: Record<string, () => { state: BeaconState; frameId: string }> = {
        submitted: () => {
          const r = run(start(), { type: "assembled", frameId: "F1", purpose: "interval", cad: "quiet" }, T0);
          return { state: r.state, frameId: "F1" };
        },
        sending: () => {
          const r = run(phases.submitted().state, { type: "transportChosen", frameId: "F1", transport: "INTERNET", jitterFraction: 0.5 }, T0);
          return { state: r.state, frameId: "F1" };
        },
        waiting: () => ({ state: waitingVhf("busy", null).state, frameId: "F1" }),
        reassembling: () => ({ state: waitingVhf("quiet", null).state, frameId: "F1" }),
        emitting: () => {
          const r = run(waitingVhf("quiet", null).state, { type: "assembled", frameId: "F2", purpose: "eligible", cad: "quiet" }, T0 + 1);
          return { state: r.state, frameId: "F2" };
        },
      };
      const sends = (a: BeaconAction[]) => a.filter((x) => x.type === "SEND_INTERNET" || x.type === "EMIT_VHF");

      for (const [phase, make] of Object.entries(phases)) {
        it(`${phase}: discards the beacon and late responses send nothing`, () => {
          const { state, frameId } = make();
          expect(state.pending?.phase).toBe(phase);
          const h = run(state, { type: "pageHidden", cad: "quiet" }, T0 + 2 * S);
          expect(h.state.beaconing).toBe("SUSPENDED");
          expect(h.state.pending).toBeNull();
          expect(h.state.emittingFrameId).toBeNull();
          expect(types(h.actions)).toContain("DISCARD_PENDING");
          expect(types(h.actions).includes("ABORT_BEACON_AUDIO")).toBe(phase === "emitting");

          let s = h.state;
          const late: BeaconEvent[] = [
            { type: "transportChosen", frameId, transport: "INTERNET", jitterFraction: 0.1, cad: "quiet" },
            { type: "transportChosen", frameId, transport: "VHF", jitterFraction: 0, cad: "quiet" },
            { type: "internetResult", frameId, outcome: "failed", jitterFraction: 0, cad: "quiet" },
            { type: "assembled", frameId, purpose: "eligible", cad: "quiet" },
            { type: "vhfFinished", frameId, completed: false, cad: "quiet" },
            { type: "tick", cad: "quiet" },
          ];
          late.forEach((e, i) => {
            const r = run(s, e, T0 + (3 + i) * S);
            expect(sends(r.actions)).toEqual([]);
            expect(r.state.beaconing).toBe("SUSPENDED");
            expect(r.state.pending).toBeNull();
            s = r.state;
          });
        });
      }

      it("visible after an interval assembles at once, and a late response for the old beacon is ignored", () => {
        const { state } = phases.submitted();
        const h = run(state, { type: "pageHidden" }, T0 + S);
        const v = run({ ...h.state, lastFixAt: T0 + 89 * S }, { type: "pageVisible" }, T0 + 90 * S);
        expect(v.state.beaconing).toBe("ACTIVE");
        expect(types(v.actions)).toContain("ASSEMBLE");
        const late = run(v.state, { type: "transportChosen", frameId: "F1", transport: "INTERNET", jitterFraction: 0 }, T0 + 91 * S);
        expect(sends(late.actions)).toEqual([]);
      });

      it("regression: submitted, hidden, then INTERNET chosen never emits SEND_INTERNET (seed 1825927526)", () => {
        const { state } = phases.submitted();
        const h = run(state, { type: "pageHidden" }, T0 + S);
        const r = run(h.state, { type: "transportChosen", frameId: "F1", transport: "INTERNET", jitterFraction: 0 }, T0 + 2 * S);
        expect(types(r.actions)).not.toContain("SEND_INTERNET");
        expect(r.state.beaconing).toBe("SUSPENDED");
      });
    });

    it("a paused scheduler stays paused when the page is hidden and shown", () => {
      const p = run(started().state, { type: "pause" }, T0 + 1).state;
      const h = run(p, { type: "pageHidden" }, T0 + 2);
      expect(run(h.state, { type: "pageVisible" }, T0 + 3).state.beaconing).toBe("PAUSED");
    });

    it("Change Driver: STOPPED, discards, aborts audio, releases the lock and watch (Req 25.8)", () => {
      const e = run(waitingVhf("quiet", null).state, { type: "assembled", frameId: "F2", purpose: "eligible", cad: "quiet" }, T0 + 1);
      const r = run(e.state, { type: "stop" }, T0 + 2);
      expect(r.state.beaconing).toBe("STOPPED");
      expect(r.state.pending).toBeNull();
      expect(types(r.actions)).toEqual(["ABORT_BEACON_AUDIO", "DISCARD_PENDING", "RELEASE_WAKE_LOCK", "CLEAR_WATCH"]);
      expect(types(run(r.state, { type: "tick" }, T0 + 900 * S).actions)).toEqual([]);
      expect(nextWake(r.state, T0 + 3)).toBeNull();
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Runtime with fake timers and a seeded random

const RUNTIME_CFG: BeaconSettings = { ...CFG, maxGpsFixAgeSec: 100_000 };

function setup(opts: { transport?: TransportKind; cad?: ChannelState; paused?: boolean } = {}) {
  const session = new SessionStore(memoryStorage());
  session.setCallSign("RM-07");
  if (opts.paused) session.setBeaconPaused(true);
  const outbox = new Outbox({
    storage: new MemoryStorage(),
    now: () => Date.now(),
    staleBeaconAgeSec: () => RUNTIME_CFG.staleAgeSec,
  });
  const fix = (): GpsFix => ({ lat: 10.6, lon: -61.4, speedKmh: 40, headingDeg: 90, timestampMs: Date.now() });
  const geoListeners = new Set<() => void>();
  let latest: GpsFix | null = fix();
  const geo = {
    latestFix: () => latest,
    subscribe: (l: () => void) => (geoListeners.add(l), () => geoListeners.delete(l)),
    start: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    handleVisible: vi.fn(async () => {}),
    getFix: async () => latest,
    isStale: () => latest === null,
  };
  const pushFix = () => {
    latest = fix();
    geoListeners.forEach((l) => l());
  };
  const assembler = new FrameAssembler({ session, geo, now: () => Date.now() });
  let channel: ChannelState = opts.cad ?? "unavailable";
  let kind: TransportKind = opts.transport ?? "VHF";
  const statusListeners = new Set<(e: "started" | "ended") => void>();
  let vhfDone: ((r: VhfSendResult) => void) | null = null;
  const sentInternet: string[] = [];
  const sentVhf: Array<{ frameId: string; at: number }> = [];
  const transport: BeaconTransport = {
    currentTransport: async () => kind,
    sendInternet: async (f) => (sentInternet.push(f.frameId), "delivered"),
    sendVhf: (f) =>
      new Promise<VhfSendResult>((resolve) => {
        sentVhf.push({ frameId: f.frameId, at: Date.now() });
        vhfDone = resolve;
      }),
    abortBeaconAudio: vi.fn(() => vhfDone?.("aborted")),
    statusTransmissionInProgress: () => false,
    onStatusTransmission: (l) => (statusListeners.add(l), () => statusListeners.delete(l)),
  };
  const scheduler = new BeaconScheduler({
    settings: () => RUNTIME_CFG,
    assembler,
    outbox,
    session,
    geo,
    transport,
    channel: { channelState: () => channel },
    now: () => Date.now(),
    timers: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as never) },
    random: seeded(42),
  });
  return {
    scheduler,
    session,
    outbox,
    geo,
    pushFix,
    sentInternet,
    sentVhf,
    transport,
    finishVhf: () => vhfDone?.("completed"),
    setChannel: (c: ChannelState) => (channel = c),
    setTransport: (k: TransportKind) => (kind = k),
    statusTx: (e: "started" | "ended") => statusListeners.forEach((l) => l(e)),
    slot: () => (outbox as unknown as { deps: { storage: MemoryStorage } }).deps.storage.get(STORE.beaconSlot, BEACON_SLOT_KEY),
  };
}

describe("BeaconScheduler runtime", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });
  afterEach(() => vi.useRealTimers());

  it("sends over the internet at once and again every Moving Beacon Interval", async () => {
    const h = setup({ transport: "INTERNET" });
    h.scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.sentInternet).toHaveLength(1);
    expect(await h.slot()).toBeUndefined();
    h.pushFix();
    await vi.advanceTimersByTimeAsync(CFG.movingIntervalSec * S);
    expect(h.sentInternet).toHaveLength(2);
  });

  it("applies the seeded jitter before a VHF beacon when CAD is unavailable (Req 23.4)", async () => {
    const h = setup({ transport: "VHF", cad: "unavailable" });
    const expectedMs = seeded(42)() * CFG.maxJitterSec * S;
    h.scheduler.start();
    await vi.advanceTimersByTimeAsync(Math.floor(expectedMs) - 1);
    expect(h.sentVhf).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2);
    expect(h.sentVhf).toHaveLength(1);
    expect(h.sentVhf[0]!.at - T0).toBeGreaterThanOrEqual(Math.floor(expectedMs));
  });

  it("waits for a quiet channel and keeps the VHF floor between beacons (Req 23.2, 23.3)", async () => {
    const h = setup({ transport: "VHF", cad: "busy" });
    h.scheduler.start();
    await vi.advanceTimersByTimeAsync(10 * S);
    expect(h.sentVhf).toHaveLength(0);
    h.setChannel("quiet");
    await vi.advanceTimersByTimeAsync(CAD_WAIT);
    expect(h.sentVhf).toHaveLength(1);
    const first = h.sentVhf[0]!.at;
    h.finishVhf();
    h.pushFix();
    // Next interval is due at 60 s but the floor is 120 s after the first start.
    await vi.advanceTimersByTimeAsync(65 * S);
    h.pushFix();
    await vi.advanceTimersByTimeAsync(CFG.vhfFloorSec * S);
    expect(h.sentVhf).toHaveLength(2);
    expect(h.sentVhf[1]!.at - first).toBeGreaterThanOrEqual(CFG.vhfFloorSec * S);
    expect(await h.slot()).toBeDefined();
  });

  it("aborts the beacon audio when a status is tapped and withholds beacons until the status ends (Req 23.5-23.7)", async () => {
    const h = setup({ transport: "VHF", cad: "quiet" });
    h.scheduler.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(h.sentVhf).toHaveLength(1);
    h.scheduler.statusTapped(StatusCode.EN_ROUTE);
    expect(h.transport.abortBeaconAudio).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(CFG.vhfFloorSec * S + 1000);
    expect(h.sentVhf).toHaveLength(1);
    h.statusTx("ended");
    await vi.advanceTimersByTimeAsync(10);
    expect(h.sentVhf).toHaveLength(2);
  });

  it("pause persists and discards the pending beacon, resume assembles at once (Req 25.2, 25.3, 25.6)", async () => {
    const h = setup({ transport: "VHF", cad: "busy" });
    h.scheduler.start();
    await vi.advanceTimersByTimeAsync(5 * S);
    expect(await h.slot()).toBeDefined();
    h.scheduler.pause();
    await vi.advanceTimersByTimeAsync(0);
    expect(await h.slot()).toBeUndefined();
    expect(h.session.isBeaconPaused()).toBe(true);
    h.scheduler.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.session.isBeaconPaused()).toBe(false);
    expect(await h.slot()).toBeDefined();
  });

  it("starts PAUSED from the persisted key and does not beacon (Req 25.7)", async () => {
    const h = setup({ transport: "INTERNET", paused: true });
    h.scheduler.start();
    await vi.advanceTimersByTimeAsync(10 * 60 * S);
    expect(h.scheduler.snapshot().beaconing).toBe("PAUSED");
    expect(h.sentInternet).toHaveLength(0);
    expect(BEACON_PAUSED_KEY).toBe("ghostlink_beacon_paused");
  });

  it("Change Driver stops the watch, discards the beacon and ignores later timers (Req 25.8)", async () => {
    const h = setup({ transport: "VHF", cad: "busy" });
    h.scheduler.start();
    await vi.advanceTimersByTimeAsync(5 * S);
    h.scheduler.stop();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.geo.stop).toHaveBeenCalled();
    expect(await h.slot()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(10 * 60 * S);
    expect(h.sentVhf).toHaveLength(0);
    expect(h.scheduler.snapshot().beaconing).toBe("STOPPED");
  });
});

/** Slack for the 250 ms CAD poll. */
const CAD_WAIT = 300;
