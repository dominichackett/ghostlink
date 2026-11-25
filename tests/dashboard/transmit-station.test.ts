import { describe, expect, it } from "vitest";
import {
  CourtesyGate, decodeTxFrames, TransmitStation, TX_FAILURE,
  type ChannelBusySignal, type CourtesySettings, type StationAudio, type TransmitStationDeps,
} from "../../src/dashboard/transmit-station";
import type { ModemResult, TxOutcome } from "../../src/modem/modem-host";
import type { ClientMessage } from "../../src/server/sync/messages";

const SETTINGS: CourtesySettings = { quietPeriodMs: 2000, maxBackoffMs: 5000 };
const b64 = (...bytes: number[]) => Buffer.from(bytes).toString("base64");

/** Manual clock: timers fire in time order when `advance` moves the time. */
class FakeClock {
  t = 1_000_000;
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

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

class FakeBusy implements ChannelBusySignal {
  busy = false;
  private listeners = new Set<() => void>();
  isBusy = () => this.busy;
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  set(busy: boolean) {
    this.busy = busy;
    for (const l of [...this.listeners]) l();
  }
}

function setup(opts: { randoms?: number[]; audioGranted?: boolean; txOutcome?: TxOutcome; init?: ModemResult } = {}) {
  const clock = new FakeClock();
  const busy = new FakeBusy();
  const sent: ClientMessage[] = [];
  const played: { bytes: number[]; at: number }[] = [];
  const randoms = [...(opts.randoms ?? [])];
  let aborted = 0;
  let granted = opts.audioGranted ?? true;
  const audio: StationAudio = {
    init: async () => opts.init ?? { ok: true },
    tx: async (bytes) => {
      played.push({ bytes: [...bytes], at: clock.t });
      return opts.txOutcome ?? "done";
    },
    abort: () => { aborted += 1; },
  };
  const deps: TransmitStationDeps = {
    clock,
    random: () => (randoms.length ? (randoms.shift() as number) : 0),
    audio,
    busy,
    audioGranted: () => granted,
    settings: () => SETTINGS,
    send: (m) => { sent.push(m); return true; },
  };
  const station = new TransmitStation(deps);
  station.onServerMessage({ type: "station", role: "this-browser" });
  return { clock, busy, sent, played, station, setGranted: (g: boolean) => { granted = g; }, aborts: () => aborted };
}

const cmd = (attemptId: number, ...frames: string[]) => ({ type: "tx.cmd" as const, attemptId, frames });

describe("CourtesyGate (Req 32.10, 32.11)", () => {
  const gate = (r: number, busy = false, start = 0) => new CourtesyGate(SETTINGS, () => r, start, busy);

  it("transmits after the quiet period plus the backoff on a clear channel", () => {
    const g = gate(0.5);
    expect(g.decide(0)).toEqual({ kind: "wait", until: 2000 });
    expect(g.decide(2000)).toEqual({ kind: "wait", until: 2000 + 2500 });
    expect(g.decide(4499).kind).toBe("wait");
    expect(g.decide(4500).kind).toBe("transmit");
  });

  it("withholds while busy and starts the quiet period at the end of the activity", () => {
    const g = gate(0, true);
    expect(g.decide(50_000).kind).toBe("busy");
    g.observe(false, 50_000);
    expect(g.decide(51_999)).toEqual({ kind: "wait", until: 52_000 });
    expect(g.decide(52_000).kind).toBe("transmit"); // backoff drew 0
  });

  it("restarts the wait from the end of activity that arrives during the backoff", () => {
    const draws = [0.2, 0.4];
    const g = new CourtesyGate(SETTINGS, () => draws.shift() as number, 0);
    expect(g.decide(2000)).toEqual({ kind: "wait", until: 2000 + 1000 });
    g.observe(true, 2500); // activity during the backoff
    expect(g.decide(2600).kind).toBe("busy");
    g.observe(false, 3000); // activity ends
    expect(g.decide(4999)).toEqual({ kind: "wait", until: 5000 });
    expect(g.decide(5000)).toEqual({ kind: "wait", until: 5000 + 2000 });
    expect(g.decide(7000).kind).toBe("transmit");
  });

  it("draws backoff inside [0, max], including both ends", () => {
    expect(gate(0).decide(2000).kind).toBe("transmit");
    const top = gate(0.999999999);
    top.decide(2000);
    expect(top.decide(2000 + 5000).kind).toBe("transmit");
    expect(top.decide(2000 + 4999).kind).toBe("wait");
  });
});

describe("decodeTxFrames", () => {
  it("decodes base64 frames in order and rejects anything else", () => {
    expect(decodeTxFrames([b64(1, 2), b64(3)])).toEqual([Uint8Array.of(1, 2), Uint8Array.of(3)]);
    expect(decodeTxFrames([])).toBeNull();
    expect(decodeTxFrames([b64(1), 7])).toBeNull();
    expect(decodeTxFrames([""])).toBeNull();
    expect(decodeTxFrames(["***"])).toBeNull();
  });
});

describe("TransmitStation playback (Req 32.6, 32.10, 32.11)", () => {
  it("plays the frames in order, then reports tx.done with the end time", async () => {
    const s = setup({ randoms: [0, 0, 0] });
    s.station.onServerMessage(cmd(7, b64(1), b64(2), b64(3)));
    await s.clock.advance(2000);
    await s.clock.advance(2000);
    await s.clock.advance(2000);
    expect(s.played.map((p) => p.bytes)).toEqual([[1], [2], [3]]);
    const done = s.sent.filter((m) => m.type === "tx.done");
    expect(done).toEqual([{ type: "tx.done", attemptId: 7, endedAt: new Date(s.clock.t).toISOString() }]);
    expect(s.sent.some((m) => m.type === "tx.failed")).toBe(false);
  });

  it("waits the quiet period and then the backoff before each frame", async () => {
    const s = setup({ randoms: [0.5, 0.5] }); // 2500 ms backoff
    s.station.onServerMessage(cmd(1, b64(1), b64(2)));
    await s.clock.advance(4499);
    expect(s.played).toHaveLength(0);
    await s.clock.advance(1);
    expect(s.played).toHaveLength(1);
    const first = s.played[0].at;
    await s.clock.advance(4499); // the second frame waits the full protocol again
    expect(s.played).toHaveLength(1);
    await s.clock.advance(1);
    expect(s.played).toHaveLength(2);
    expect(s.played[1].at - first).toBe(4500);
  });

  it("withholds every frame while the radio input is busy", async () => {
    const s = setup({ randoms: [0] });
    s.busy.set(true);
    s.station.onServerMessage(cmd(1, b64(9)));
    await s.clock.advance(60_000);
    expect(s.played).toHaveLength(0);
    s.busy.set(false);
    const endOfActivity = s.clock.t;
    await s.clock.advance(1999);
    expect(s.played).toHaveLength(0);
    await s.clock.advance(1);
    expect(s.played).toHaveLength(1);
    expect(s.played[0].at).toBe(endOfActivity + 2000);
  });

  it("restarts the wait from the end of activity heard during the backoff", async () => {
    const s = setup({ randoms: [0.6, 0] }); // first backoff 3000 ms, second 0
    s.station.onServerMessage(cmd(1, b64(9)));
    await s.clock.advance(3000); // 1000 ms into the first backoff
    s.busy.set(true);
    await s.clock.advance(1500);
    s.busy.set(false);
    const end = s.clock.t;
    await s.clock.advance(1999);
    expect(s.played).toHaveLength(0); // the first backoff would have ended by now
    await s.clock.advance(1);
    expect(s.played).toHaveLength(1);
    expect(s.played[0].at).toBe(end + 2000);
  });

  it("queues a second tx.cmd behind the first", async () => {
    const s = setup({ randoms: [0, 0] });
    s.station.onServerMessage(cmd(1, b64(1)));
    s.station.onServerMessage(cmd(2, b64(2)));
    await s.clock.advance(2000);
    await s.clock.advance(2000);
    expect(s.played.map((p) => p.bytes)).toEqual([[1], [2]]);
    expect(s.sent.filter((m) => m.type === "tx.done").map((m) => (m as { attemptId: number }).attemptId)).toEqual([1, 2]);
  });
});

describe("TransmitStation reports (Req 32.9)", () => {
  it("reports tx.failed without audio permission and plays nothing", async () => {
    const s = setup({ audioGranted: false });
    s.station.onServerMessage(cmd(4, b64(1)));
    await s.clock.advance(10_000);
    expect(s.sent).toContainEqual({ type: "tx.failed", attemptId: 4, reason: TX_FAILURE.noAudio });
    expect(s.played).toHaveLength(0);
  });

  it("reports tx.failed for invalid frames", async () => {
    const s = setup();
    s.station.onServerMessage({ type: "tx.cmd", attemptId: 5, frames: [42] });
    await s.clock.advance(10);
    expect(s.sent).toContainEqual({ type: "tx.failed", attemptId: 5, reason: TX_FAILURE.invalidFrames });
  });

  it("reports tx.failed when the encoder cannot start", async () => {
    const s = setup({ init: { ok: false, reason: "AUDIO_FAULT", detail: "no worklet" } });
    s.station.onServerMessage(cmd(6, b64(1)));
    await s.clock.advance(10);
    expect(s.sent).toContainEqual({ type: "tx.failed", attemptId: 6, reason: TX_FAILURE.audioFault });
  });

  it("reports tx.failed when a transmission is aborted", async () => {
    const s = setup({ txOutcome: "aborted" });
    s.station.onServerMessage(cmd(8, b64(1), b64(2)));
    await s.clock.advance(7000);
    expect(s.sent).toContainEqual({ type: "tx.failed", attemptId: 8, reason: TX_FAILURE.aborted });
    expect(s.sent.some((m) => m.type === "tx.done")).toBe(false);
    expect(s.played).toHaveLength(1); // the second frame is not sent
  });

  it("stops and reports tx.failed when another browser takes over the station", async () => {
    const s = setup();
    s.station.onServerMessage(cmd(9, b64(1)));
    await s.clock.advance(500);
    s.station.onServerMessage({ type: "station", role: "other-browser" });
    await s.clock.advance(20_000);
    expect(s.played).toHaveLength(0);
    expect(s.sent).toContainEqual({ type: "tx.failed", attemptId: 9, reason: TX_FAILURE.disabled });
  });

  it("ignores tx.cmd when this browser is not the station", async () => {
    const s = setup();
    s.station.onServerMessage({ type: "station", role: "other-browser" });
    s.station.onServerMessage(cmd(3, b64(1)));
    await s.clock.advance(20_000);
    expect(s.played).toHaveLength(0);
    expect(s.sent.filter((m) => m.type === "tx.done" || m.type === "tx.failed")).toEqual([]);
  });
});

describe("TransmitStation station.state (Req 32.8, 32.9)", () => {
  it("sends station.state when it becomes the station, and again only when the audio permission changes", () => {
    const s = setup({ audioGranted: false });
    const states = () => s.sent.filter((m) => m.type === "station.state");
    expect(states()).toEqual([{ type: "station.state", audioGranted: false }]);
    s.station.refreshAudio();
    expect(states()).toHaveLength(1);
    s.setGranted(true);
    s.station.refreshAudio();
    expect(states()).toEqual([
      { type: "station.state", audioGranted: false },
      { type: "station.state", audioGranted: true },
    ]);
  });

  it("sends nothing while this browser is not the station, and starts over on a new connection", () => {
    const s = setup();
    s.station.onServerMessage({ type: "station", role: "other-browser" });
    s.station.refreshAudio();
    expect(s.sent.filter((m) => m.type === "station.state")).toHaveLength(1); // only the first claim
    s.station.onServerMessage({ type: "hello", sessionId: "c2" });
    expect(s.station.stationRole).toBe("none");
    s.station.onServerMessage({ type: "station", role: "this-browser" });
    expect(s.sent.filter((m) => m.type === "station.state")).toHaveLength(2);
  });
});
