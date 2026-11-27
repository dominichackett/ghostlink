import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testConfig as systemConfig } from "../fixtures/test-config";
import type { AssembledFrame } from "../../src/driver/frame-assembler";
import { MemoryStorage, Outbox } from "../../src/driver/outbox";
import {
  chooseTransport,
  classifyResponse,
  TransportSelector,
  type FetchLike,
} from "../../src/driver/transport-selector";
import { pickNext, TxQueue, txPriorityOf, type AudioEmitter } from "../../src/driver/tx-queue";
import type { ChannelState } from "../../src/modem/channel-activity";
import { StatusCode } from "../../src/protocol/types";

const T0 = 1_700_000_000_000;
const TRANSPORT = systemConfig.transport;
const BEACON_CFG = systemConfig.beacon;

let seqCounter = 0;
function frame(status: number, over: Partial<AssembledFrame> = {}): AssembledFrame {
  const seq = ++seqCounter;
  return {
    bytes: new Uint8Array([0x02, status, seq & 0xff]),
    frameId: `F${seq}`,
    callSign: "RM-07",
    seq,
    timestamp: 1_700_000_000 + seq,
    status: status as AssembledFrame["status"],
    lat: 10.6,
    lon: -61.4,
    noFix: false,
    isBeacon: status === StatusCode.POSITION_BEACON,
    ...over,
  };
}

class FakeEmitter implements AudioEmitter {
  calls: { bytes: Uint8Array; at: number }[] = [];
  aborts = 0;
  private pending: Array<(o: "done" | "aborted") => void> = [];
  tx(bytes: Uint8Array) {
    this.calls.push({ bytes, at: Date.now() });
    return new Promise<"done" | "aborted">((r) => this.pending.push(r));
  }
  abort() {
    this.aborts++;
    this.pending.pop()?.("aborted");
  }
  finish() {
    this.pending.pop()?.("done");
  }
}

type Handler = (url: string, init: Parameters<FetchLike>[1]) => Promise<{ status: number }>;

function setup(over: { online?: boolean; autoResend?: boolean; channel?: ChannelState; fetch?: Handler } = {}) {
  const emitter = new FakeEmitter();
  const txQueue = new TxQueue(emitter);
  const outbox = new Outbox({ storage: new MemoryStorage(), now: () => Date.now(), staleBeaconAgeSec: () => 120 });
  const calls: { url: string; method: string; body?: Uint8Array }[] = [];
  let online = over.online ?? true;
  let channel: ChannelState = over.channel ?? "quiet";
  let handler: Handler = over.fetch ?? (async () => ({ status: 200 }));
  const fetch: FetchLike = (url, init) => {
    calls.push({ url, method: init.method, body: init.body });
    return handler(url, init);
  };
  const selector = new TransportSelector({
    settings: () => ({ ...TRANSPORT, autoResendOutbox: over.autoResend ?? false }),
    hold: () => BEACON_CFG,
    outbox,
    txQueue,
    fetch,
    isOnline: () => online,
    channel: { channelState: () => channel },
    timers: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as never) },
    random: () => 0.5,
  });
  return {
    emitter,
    txQueue,
    outbox,
    selector,
    calls,
    setHandler: (h: Handler) => (handler = h),
    setOnline: (o: boolean) => (online = o),
    setChannel: (c: ChannelState) => (channel = c),
  };
}

const byUrl = (h: ReturnType<typeof setup>, url: string) => h.calls.filter((c) => c.url === url);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => vi.useRealTimers());

describe("pure transport rules", () => {
  it("chooses INTERNET only when online and reachable (Req 16.1-16.3)", () => {
    expect(chooseTransport(true, true)).toBe("INTERNET");
    expect(chooseTransport(false, true)).toBe("VHF");
    expect(chooseTransport(true, false)).toBe("VHF");
    expect(chooseTransport(false, false)).toBe("VHF");
  });

  it("classifies responses: 200 delivered, 400 rejected, everything else failed", () => {
    expect(classifyResponse(200)).toBe("delivered");
    expect(classifyResponse(400)).toBe("rejected");
    for (const s of [500, 502, 503, 404, 413, null]) expect(classifyResponse(s)).toBe("failed");
  });

  it("orders TX priority STATUS > TICKET_ACK > BEACON, first in first out inside a priority (Req 23.7)", () => {
    expect(txPriorityOf(frame(StatusCode.LOADED))).toBe("STATUS");
    for (const s of [StatusCode.ARRIVED_ON_SITE, StatusCode.POUR_STARTED, StatusCode.POUR_COMPLETE, StatusCode.RETURNED_TO_PLANT]) {
      expect(txPriorityOf(frame(s))).toBe("STATUS");
    }
    expect(txPriorityOf(frame(StatusCode.TICKET_ACK))).toBe("TICKET_ACK");
    expect(txPriorityOf(frame(StatusCode.POSITION_BEACON))).toBe("BEACON");
    const items = [
      { priority: "BEACON" as const, order: 0 },
      { priority: "TICKET_ACK" as const, order: 1 },
      { priority: "STATUS" as const, order: 3 },
      { priority: "STATUS" as const, order: 2 },
    ];
    expect(pickNext(items)).toBe(items[3]);
  });
});

describe("TransportSelector.send server outcomes", () => {
  it("HTTP 200 delivers over INTERNET, removes the frame and sends the unmodified bytes to relative URLs (Req 16.4, 16.11, 18.2)", async () => {
    const h = setup();
    const f = frame(StatusCode.EN_ROUTE);
    const r = await h.selector.send(f);
    expect(r).toMatchObject({ transport: "INTERNET", delivered: true });
    expect(await h.outbox.list()).toHaveLength(0);
    expect(h.emitter.calls).toHaveLength(0);
    expect(h.calls.map((c) => `${c.method} ${c.url}`)).toEqual(["GET /api/health", "POST /api/frames"]);
    expect(h.calls[1]!.body).toEqual(f.bytes);
    expect(h.selector.transportIndicator).toEqual({ transport: "INTERNET", inProgress: false });
  });

  it("HTTP 400 removes the frame and does not use VHF (Req 18.7)", async () => {
    const h = setup({ fetch: async (url) => ({ status: url === "/api/frames" ? 400 : 200 }) });
    const r = await h.selector.send(frame(StatusCode.EN_ROUTE));
    expect(r).toMatchObject({ delivered: false, rejected: true });
    expect(await h.outbox.list()).toHaveLength(0);
    expect(h.emitter.calls).toHaveLength(0);
  });

  it.each([500, 503])("HTTP %i falls back to VHF and keeps the frame (Req 16.7, 14.16, 18.3)", async (code) => {
    const h = setup({ fetch: async (url) => ({ status: url === "/api/frames" ? code : 200 }) });
    const p = h.selector.send(frame(StatusCode.EN_ROUTE));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.emitter.calls).toHaveLength(1);
    expect(h.selector.transportIndicator).toEqual({ transport: "VHF", inProgress: true });
    h.emitter.finish();
    expect(await p).toMatchObject({ transport: "VHF", delivered: false, emitted: true });
    expect(await h.outbox.list()).toHaveLength(1);
    expect(h.selector.transportIndicator).toEqual({ transport: "VHF", inProgress: false });
  });

  it("a network error falls back to VHF and keeps the frame (Req 16.8)", async () => {
    const h = setup({
      fetch: async (url) => {
        if (url === "/api/frames") throw new TypeError("fetch failed");
        return { status: 200 };
      },
    });
    const p = h.selector.send(frame(StatusCode.EN_ROUTE));
    await vi.advanceTimersByTimeAsync(0);
    h.emitter.finish();
    expect(await p).toMatchObject({ transport: "VHF" });
    expect(await h.outbox.list()).toHaveLength(1);
  });

  it("a POST that exceeds the send timeout falls back to VHF (Req 16.6, 16.9)", async () => {
    const h = setup({ fetch: (url) => (url === "/api/frames" ? new Promise(() => {}) : Promise.resolve({ status: 200 })) });
    const p = h.selector.send(frame(StatusCode.EN_ROUTE));
    await vi.advanceTimersByTimeAsync(TRANSPORT.internetSendTimeoutMs - 1);
    expect(h.emitter.calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2);
    expect(h.emitter.calls).toHaveLength(1);
    h.emitter.finish();
    expect((await p).transport).toBe("VHF");
  });
});

describe("reachability check", () => {
  it("offline skips every request and uses VHF (Req 16.1)", async () => {
    const h = setup({ online: false });
    const p = h.selector.send(frame(StatusCode.EN_ROUTE));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.calls).toHaveLength(0);
    h.emitter.finish();
    expect((await p).transport).toBe("VHF");
  });

  it("a health check that times out skips the POST (Req 16.2, 16.3)", async () => {
    const h = setup({ fetch: () => new Promise(() => {}) });
    const p = h.selector.send(frame(StatusCode.EN_ROUTE));
    await vi.advanceTimersByTimeAsync(TRANSPORT.reachabilityTimeoutMs - 1);
    expect(h.emitter.calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2);
    expect(h.emitter.calls).toHaveLength(1);
    expect(byUrl(h, "/api/frames")).toHaveLength(0);
    h.emitter.finish();
    await p;
  });

  it("a health check that fails with a network error skips the POST", async () => {
    const h = setup({ fetch: async () => Promise.reject(new TypeError("down")) });
    const p = h.selector.send(frame(StatusCode.EN_ROUTE));
    await vi.advanceTimersByTimeAsync(0);
    expect(byUrl(h, "/api/frames")).toHaveLength(0);
    h.emitter.finish();
    expect((await p).transport).toBe("VHF");
  });

  it("any HTTP response to the health check counts as reachable, even 503", async () => {
    const h = setup({ fetch: async (url) => ({ status: url === "/api/health" ? 503 : 200 }) });
    expect(await h.selector.reachable()).toBe(true);
    expect((await h.selector.send(frame(StatusCode.EN_ROUTE))).transport).toBe("INTERNET");
  });
});

describe("Outbox re-send (Req 18.4-18.8)", () => {
  async function seed(h: ReturnType<typeof setup>) {
    const late = frame(StatusCode.EN_ROUTE, { timestamp: 1_700_000_500 });
    const early = frame(StatusCode.RETURNING, { timestamp: 1_700_000_100 });
    await h.outbox.put(late);
    await h.outbox.put(early);
    return { late, early };
  }

  it("does nothing while autoResend is off", async () => {
    const h = setup();
    await seed(h);
    expect(await h.selector.resendOutbox()).toBe(0);
    expect(h.calls).toHaveLength(0);
  });

  it("sends in ascending timestamp order, removes on 200 and keeps on failure", async () => {
    const h = setup({ autoResend: true });
    const { late, early } = await seed(h);
    h.setHandler(async (url, init) => {
      if (url === "/api/health") return { status: 200 };
      return { status: init.body![1] === late.bytes[1] ? 503 : 200 };
    });
    expect(await h.selector.resendOutbox()).toBe(1);
    const posted = byUrl(h, "/api/frames").map((c) => c.body![1]);
    expect(posted).toEqual([early.bytes[1], late.bytes[1]]);
    expect((await h.outbox.list()).map((f) => f.frameId)).toEqual([late.frameId]);
  });

  it("does nothing offline or when the reachability check fails", async () => {
    const h = setup({ autoResend: true, online: false });
    await seed(h);
    expect(await h.selector.resendOutbox()).toBe(0);
    h.setOnline(true);
    h.setHandler(async () => Promise.reject(new Error("down")));
    expect(await h.selector.resendOutbox()).toBe(0);
    expect(await h.outbox.list()).toHaveLength(2);
  });

  it("two concurrent resends POST each frame once and the second returns 0 (Req 18.4)", async () => {
    const h = setup({ autoResend: true });
    await seed(h);
    let releaseHealth!: () => void;
    const gate = new Promise<void>((r) => (releaseHealth = r));
    h.setHandler(async (url) => {
      if (url === "/api/health") await gate;
      return { status: 200 };
    });
    const first = h.selector.resendOutbox();
    const second = h.selector.resendOutbox();
    releaseHealth();
    const results = await Promise.all([first, second]);
    expect(results).toEqual([2, 0]);
    expect(byUrl(h, "/api/frames")).toHaveLength(2);
  });

  it("releases the guard after an unreachable early return (Req 18.4)", async () => {
    const h = setup({ autoResend: true });
    await seed(h);
    h.setHandler(async () => Promise.reject(new Error("down")));
    expect(await h.selector.resendOutbox()).toBe(0);
    h.setHandler(async () => ({ status: 200 }));
    expect(await h.selector.resendOutbox()).toBe(2);
    expect(byUrl(h, "/api/frames")).toHaveLength(2);
  });
});

describe("TX queue and status handling", () => {
  it("transmits STATUS, then TICKET_ACK, then BEACON, and a status aborts the beacon in flight (Req 23.7)", async () => {
    const h = setup({ online: false });
    const beaconA = h.txQueue.enqueue(new Uint8Array([0xb0, 1]), "BEACON");
    const beaconB = h.txQueue.enqueue(new Uint8Array([0xb0, 2]), "BEACON");
    const ack = h.txQueue.enqueue(new Uint8Array([0xc1]), "TICKET_ACK");
    expect(h.emitter.calls).toHaveLength(1);
    // An ACK does not abort the beacon.
    expect(h.emitter.aborts).toBe(0);

    const status = h.txQueue.enqueue(new Uint8Array([0x02, StatusCode.LOADED]), "STATUS");
    expect(h.emitter.aborts).toBe(1);
    expect(await beaconA).toBe("aborted");
    await vi.advanceTimersByTimeAsync(0);
    expect(h.emitter.calls[1]!.bytes[1]).toBe(StatusCode.LOADED);
    h.emitter.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.emitter.calls[2]!.bytes[0]).toBe(0xc1);
    h.emitter.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.emitter.calls[3]!.bytes).toEqual(new Uint8Array([0xb0, 2]));
    h.emitter.finish();
    expect(await status).toBe("done");
    expect(await ack).toBe("done");
    expect(await beaconB).toBe("done");
  });

  it("a status tap aborts a beacon within 50 ms and the status audio starts (Req 23.7)", async () => {
    const h = setup({ online: false });
    const beacon = frame(StatusCode.POSITION_BEACON);
    const bp = h.selector.sendVhf(beacon);
    expect(h.emitter.calls).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1000);
    const tap = Date.now();
    void h.selector.send(frame(StatusCode.EN_ROUTE));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.emitter.aborts).toBe(1);
    expect(await bp).toBe("aborted");
    expect(h.emitter.calls).toHaveLength(2);
    expect(h.emitter.calls[1]!.at - tap).toBeLessThanOrEqual(50);
  });

  it("only a status aborts: an ACK sent over VHF waits behind the beacon", async () => {
    const h = setup({ online: false });
    void h.selector.sendVhf(frame(StatusCode.POSITION_BEACON));
    void h.selector.send(frame(StatusCode.TICKET_ACK));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.emitter.aborts).toBe(0);
    expect(h.emitter.calls).toHaveLength(1);
  });

  it("reports Status Transmission start and end, including concurrent statuses (Req 23.5, 23.6)", async () => {
    const h = setup({ online: false });
    const events: string[] = [];
    const off = h.selector.onStatusTransmission((e) => events.push(e));
    const a = h.selector.send(frame(StatusCode.EN_ROUTE));
    const b = h.selector.send(frame(StatusCode.RETURNING));
    expect(h.selector.statusTransmissionInProgress()).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    h.emitter.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(events).toEqual(["started"]);
    h.emitter.finish();
    await Promise.all([a, b]);
    expect(events).toEqual(["started", "ended"]);
    expect(h.selector.statusTransmissionInProgress()).toBe(false);
    off();
  });

  it("an INTERNET status that is delivered still reports a Status Transmission window", async () => {
    const h = setup();
    const events: string[] = [];
    h.selector.onStatusTransmission((e) => events.push(e));
    await h.selector.send(frame(StatusCode.EN_ROUTE));
    expect(events).toEqual(["started", "ended"]);
  });

  it("a VHF ACK applies CAD and jitter but not the VHF floor (Req 33.19)", async () => {
    const h = setup({ online: false, channel: "unavailable" });
    const p = h.selector.send(frame(StatusCode.TICKET_ACK));
    const jitterMs = 0.5 * BEACON_CFG.maxJitterSec * 1000;
    await vi.advanceTimersByTimeAsync(jitterMs - 1);
    expect(h.emitter.calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2);
    expect(h.emitter.calls).toHaveLength(1);
    h.emitter.finish();
    await p;

    // A busy channel holds the next ACK until it is quiet; there is no floor.
    h.setChannel("busy");
    const q = h.selector.send(frame(StatusCode.TICKET_ACK));
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.emitter.calls).toHaveLength(1);
    h.setChannel("quiet");
    await vi.advanceTimersByTimeAsync(300);
    expect(h.emitter.calls).toHaveLength(2);
    h.emitter.finish();
    await q;
  });

  it("abortBeaconAudio stops only a beacon in flight", async () => {
    // (a status that is playing is not aborted)
    const h = setup({ online: false });
    void h.txQueue.enqueue(new Uint8Array([1]), "STATUS");
    h.selector.abortBeaconAudio();
    expect(h.emitter.aborts).toBe(0);
    h.emitter.finish();
    await vi.advanceTimersByTimeAsync(0);
    void h.txQueue.enqueue(new Uint8Array([2]), "BEACON");
    h.selector.abortBeaconAudio();
    expect(h.emitter.aborts).toBe(1);
  });
});
