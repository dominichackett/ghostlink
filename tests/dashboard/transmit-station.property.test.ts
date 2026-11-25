import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  TransmitStation, TX_FAILURE,
  type ChannelBusySignal, type CourtesySettings, type StationAudio, type TransmitStationDeps,
} from "../../src/dashboard/transmit-station";
import type { TxOutcome } from "../../src/modem/modem-host";
import type { ClientMessage } from "../../src/server/sync/messages";

// Feature: radio-kiro, Property 33: Transmit Station channel courtesy
// **Validates: Requirements 32.10, 32.11, 13.24**

const START = 1_000_000;
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

/** Manual clock: timers fire in time order when `advance` moves the time. */
class FakeClock {
  t = START;
  private timers: { at: number; fn: () => void; id: number }[] = [];
  private next = 1;
  now = () => this.t;
  setTimeout = (fn: () => void, ms: number) => {
    const id = this.next++;
    this.timers.push({ at: this.t + ms, fn, id });
    return id;
  };
  clearTimeout = (h: unknown) => {
    this.timers = this.timers.filter((x) => x.id !== h);
  };
  async advance(ms: number): Promise<void> {
    const end = this.t + ms;
    await flush();
    for (;;) {
      const due = this.timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      this.timers = this.timers.filter((x) => x !== due);
      this.t = Math.max(this.t, due.at);
      due.fn();
      await flush();
    }
    this.t = end;
    await flush();
  }
}

class FakeBusy implements ChannelBusySignal {
  busy: boolean;
  /** Times at which activity ended (busy -> idle). */
  ends: number[] = [];
  private listeners = new Set<() => void>();
  constructor(private readonly clock: FakeClock, initial: boolean) {
    this.busy = initial;
  }
  isBusy = () => this.busy;
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  set(busy: boolean) {
    if (busy === this.busy) return;
    this.busy = busy;
    if (!busy) this.ends.push(this.clock.t);
    for (const l of [...this.listeners]) l();
  }
}

interface Scenario {
  initialBusy: boolean;
  events: { dt: number; busy: boolean }[];
  quietPeriodMs: number;
  maxBackoffMs: number;
  draws: number[];
  frameCount: number;
  /** Index of the frame whose playback is aborted, or -1. */
  abortAt: number;
}

const scenarioArb: fc.Arbitrary<Scenario> = fc.record({
  initialBusy: fc.boolean(),
  events: fc.array(fc.record({ dt: fc.integer({ min: 0, max: 2500 }), busy: fc.boolean() }), { maxLength: 14 }),
  quietPeriodMs: fc.integer({ min: 0, max: 3000 }),
  maxBackoffMs: fc.integer({ min: 0, max: 3000 }),
  draws: fc.array(fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }), { minLength: 1, maxLength: 8 }),
  frameCount: fc.integer({ min: 1, max: 4 }),
  abortAt: fc.integer({ min: -1, max: 3 }),
});

async function run(sc: Scenario) {
  const clock = new FakeClock();
  const busy = new FakeBusy(clock, sc.initialBusy);
  const settings: CourtesySettings = { quietPeriodMs: sc.quietPeriodMs, maxBackoffMs: sc.maxBackoffMs };
  const sent: ClientMessage[] = [];
  const drawLog: number[] = [];
  const starts: { index: number; at: number; busyAtStart: boolean; draws: number; bytes: number[]; endsBefore: number }[] = [];
  const frameWaitStart: number[] = []; // when the wait for frame i began
  let played = 0;
  const audio: StationAudio = {
    init: async () => ({ ok: true }),
    tx: async (bytes) => {
      const index = played++;
      starts.push({ index, at: clock.t, busyAtStart: busy.busy, draws: drawLog.length, bytes: [...bytes], endsBefore: busy.ends.length });
      frameWaitStart.push(-1);
      const out: TxOutcome = index === sc.abortAt ? "aborted" : "done";
      return out;
    },
    abort: () => {},
  };
  const deps: TransmitStationDeps = {
    clock,
    random: () => {
      const r = sc.draws[drawLog.length % sc.draws.length];
      drawLog.push(r);
      return r;
    },
    audio,
    busy,
    audioGranted: () => true,
    settings: () => settings,
    send: (m) => { sent.push(m); return true; },
  };
  const station = new TransmitStation(deps);
  station.onServerMessage({ type: "station", role: "this-browser" });
  const frames = Array.from({ length: sc.frameCount }, (_, i) => Buffer.from([i + 1, 0xaa]).toString("base64"));
  const cmdAt = clock.t;
  station.onServerMessage({ type: "tx.cmd", attemptId: 7, frames } as never);
  await flush();
  for (const e of sc.events) {
    await clock.advance(e.dt);
    busy.set(e.busy);
    await flush();
  }
  busy.set(false);
  await clock.advance(sc.frameCount * (sc.quietPeriodMs + sc.maxBackoffMs + 1) + 100);
  station.dispose();
  return { sent, starts, busy, cmdAt, settings, drawLog };
}

describe("Property 33: Transmit Station channel courtesy (Req 32.10, 32.11, 13.24)", () => {
  it("Feature: radio-kiro, Property 33: Transmit Station channel courtesy", async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (sc) => {
        const { sent, starts, busy, cmdAt, settings, drawLog } = await run(sc);
        const max = Math.floor(settings.maxBackoffMs);

        // Frames are played in order, with no gaps or repeats.
        starts.forEach((s, i) => {
          expect(s.index).toBe(i);
          expect(s.bytes).toEqual([i + 1, 0xaa]);
        });

        let waitStart = cmdAt; // wait for the first frame begins at the tx.cmd
        let prevDraws = 0;
        for (const s of starts) {
          // No transmission starts while the channel is busy or receiving.
          expect(s.busyAtStart).toBe(false);
          // A backoff was drawn for this frame, from the configured range.
          expect(s.draws).toBeGreaterThan(prevDraws);
          const r = drawLog[s.draws - 1];
          const backoff = Math.min(max, Math.floor(r * (max + 1)));
          expect(backoff).toBeGreaterThanOrEqual(0);
          expect(backoff).toBeLessThanOrEqual(max);
          // Continuous idle since the end of the last activity (or since the wait began) covers quiet + backoff.
          // Only activity that ended before the transmission began counts. Activity that starts (and is later reported
          // to end) at the same instant as the transmission came after it, so it cannot shorten the wait.
          const lastEnd = busy.ends.slice(0, s.endsBefore).reduce((a, b) => Math.max(a, b), -Infinity);
          const clearSince = Math.max(waitStart, lastEnd);
          expect(s.at - clearSince).toBeGreaterThanOrEqual(settings.quietPeriodMs + backoff);
          // No activity ended or began between clearSince and the start (idle was continuous).
          prevDraws = s.draws;
          waitStart = s.at;
        }

        // The result: tx.done after every frame, or tx.failed when playback was aborted.
        const results = sent.filter((m) => m.type === "tx.done" || m.type === "tx.failed");
        expect(results).toHaveLength(1);
        const res = results[0] as { type: string; attemptId: number; reason?: string; endedAt?: string };
        expect(res.attemptId).toBe(7);
        if (sc.abortAt >= 0 && sc.abortAt < sc.frameCount) {
          expect(res.type).toBe("tx.failed");
          expect(res.reason).toBe(TX_FAILURE.aborted);
          expect(starts).toHaveLength(sc.abortAt + 1); // nothing played after the aborted frame
        } else {
          expect(res.type).toBe("tx.done");
          expect(starts).toHaveLength(sc.frameCount);
          const last = starts[starts.length - 1];
          expect(new Date(res.endedAt as string).getTime()).toBeGreaterThanOrEqual(last.at);
        }
      }),
      { numRuns: 200 },
    );
  });

  it("transmits at exactly quiet + backoff when activity starts at that same instant (seed 1007544096)", async () => {
    // Shrunk counterexample: the channel was clear for the whole quiet period, so the frame goes out at t = quiet.
    // Activity beginning at t = quiet is simultaneous with, not before, the transmission.
    const { starts, busy } = await run({
      initialBusy: false,
      events: [{ dt: 510, busy: false }, { dt: 2269, busy: true }],
      quietPeriodMs: 2779,
      maxBackoffMs: 0,
      draws: [0],
      frameCount: 1,
      abortAt: 0,
    });
    expect(starts).toHaveLength(1);
    expect(starts[0].at).toBe(START + 2779);
    expect(starts[0].busyAtStart).toBe(false);
    expect(starts[0].endsBefore).toBe(0);
    expect(busy.ends).toEqual([START + 2779]);
  });

  it("restarts the wait from the end of activity that interrupts the backoff", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 2000 }),
        fc.integer({ min: 100, max: 2000 }),
        fc.integer({ min: 1, max: 1500 }),
        async (quiet, max, burst) => {
          // draw 0.999... gives backoff == max, so the interruption lands inside the backoff window.
          const sc: Scenario = {
            initialBusy: false,
            events: [
              { dt: quiet + 1, busy: true }, // quiet period over, backoff running
              { dt: burst, busy: false },
            ],
            quietPeriodMs: quiet,
            maxBackoffMs: max,
            draws: [0.9999999],
            frameCount: 1,
            abortAt: -1,
          };
          const { starts, busy } = await run(sc);
          expect(starts).toHaveLength(1);
          expect(busy.ends).toHaveLength(1);
          const burstEnd = START + quiet + 1 + burst;
          expect(starts[0].at).toBeGreaterThanOrEqual(burstEnd + quiet);
        },
      ),
      { numRuns: 100 },
    );
  });
});
