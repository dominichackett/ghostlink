import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { BeaconScheduler, type BeaconSettings } from "../../src/driver/beacon-scheduler";
import { FrameAssembler } from "../../src/driver/frame-assembler";
import type { GpsFix } from "../../src/driver/geo-service";
import { MemoryStorage, Outbox } from "../../src/driver/outbox";
import { SessionStore } from "../../src/driver/session-store";
import { TransportSelector, type FetchLike } from "../../src/driver/transport-selector";
import { TxQueue, type AudioEmitter } from "../../src/driver/tx-queue";
import { memoryStorage } from "./memory-storage";

const T0 = 1_700_000_000_000;
const S = 1000;
const CFG: BeaconSettings = { ...systemConfig.beacon, maxGpsFixAgeSec: 100_000 };

function setup(reachable: boolean) {
  const session = new SessionStore(memoryStorage());
  session.setCallSign("RM-07");
  const outbox = new Outbox({ storage: new MemoryStorage(), now: () => Date.now(), staleBeaconAgeSec: () => CFG.staleAgeSec });
  const fix = (): GpsFix => ({ lat: 10.6, lon: -61.4, speedKmh: 40, headingDeg: 90, timestampMs: Date.now() });
  const listeners = new Set<() => void>();
  let latest = fix();
  const geo = {
    latestFix: () => latest,
    subscribe: (l: () => void) => (listeners.add(l), () => listeners.delete(l)),
    start: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    handleVisible: vi.fn(async () => {}),
    getFix: async () => latest,
    isStale: () => false,
  };
  const pushFix = () => {
    latest = fix();
    listeners.forEach((l) => l());
  };

  const emits: number[] = [];
  let done: ((o: "done" | "aborted") => void) | null = null;
  const emitter: AudioEmitter = {
    tx: () => new Promise((r) => (emits.push(Date.now()), (done = r))),
    abort: () => done?.("aborted"),
  };
  const posts: string[] = [];
  const fetch: FetchLike = async (url, init) => {
    if (!reachable) throw new TypeError("unreachable");
    if (init.method === "POST") posts.push(url);
    return { status: 200 };
  };
  const timers = { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (h: unknown) => clearTimeout(h as never) };
  const selector = new TransportSelector({
    settings: () => systemConfig.transport,
    hold: () => CFG,
    outbox,
    txQueue: new TxQueue(emitter),
    fetch,
    isOnline: () => true,
    channel: { channelState: () => "unavailable" },
    timers,
    random: () => 0.5,
  });
  const scheduler = new BeaconScheduler({
    settings: () => CFG,
    assembler: new FrameAssembler({ session, geo, now: () => Date.now() }),
    outbox,
    session,
    geo,
    transport: selector,
    channel: { channelState: () => "unavailable" },
    now: () => Date.now(),
    timers,
    random: () => 0.5,
  });
  return { scheduler, posts, emits, pushFix, finish: () => done?.("done") };
}

describe("BeaconScheduler wired to the TransportSelector", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });
  afterEach(() => vi.useRealTimers());

  it("sends the beacon over INTERNET at once when the server is reachable (Req 23.1)", async () => {
    const h = setup(true);
    h.scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.posts).toEqual(["/api/frames"]);
    expect(h.emits).toHaveLength(0);
    h.scheduler.stop();
  });

  it("sends over VHF after the jitter, then keeps the floor, when the server is not reachable (Req 23.2, 23.4)", async () => {
    const h = setup(false);
    h.scheduler.start();
    const jitterMs = 0.5 * CFG.maxJitterSec * S;
    await vi.advanceTimersByTimeAsync(jitterMs - 1);
    expect(h.emits).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2);
    expect(h.emits).toHaveLength(1);
    const first = h.emits[0]!;
    expect(first - T0).toBeGreaterThanOrEqual(jitterMs);
    expect(h.posts).toHaveLength(0);

    h.finish();
    h.pushFix();
    await vi.advanceTimersByTimeAsync(CFG.vhfFloorSec * S - jitterMs - 2 * S);
    expect(h.emits).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(CFG.maxJitterSec * S + 5 * S);
    expect(h.emits).toHaveLength(2);
    expect(h.emits[1]! - first).toBeGreaterThanOrEqual(CFG.vhfFloorSec * S);
    h.scheduler.stop();
  });

  it("a status tap aborts the beacon audio in flight and withholds beacons until it ends (Req 23.5-23.7)", async () => {
    const h = setup(false);
    h.scheduler.start();
    await vi.advanceTimersByTimeAsync(CFG.maxJitterSec * S);
    expect(h.emits).toHaveLength(1);
    h.scheduler.statusTapped(0xa1);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.scheduler.snapshot().emittingFrameId).toBeNull();
    h.scheduler.stop();
  });
});
