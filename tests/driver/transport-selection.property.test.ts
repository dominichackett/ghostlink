import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testConfig as systemConfig } from "../fixtures/test-config";
import type { AssembledFrame } from "../../src/driver/frame-assembler";
import { MemoryStorage, Outbox } from "../../src/driver/outbox";
import { TransportSelector, type FetchLike } from "../../src/driver/transport-selector";
import { TxQueue, type AudioEmitter } from "../../src/driver/tx-queue";
import { StatusCode } from "../../src/protocol/types";

// Feature: radio-kiro, Property 25: Transport selection
// **Validates: Requirements 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 16.7, 16.8, 16.9, 16.11, 17.2**

const T0 = 1_700_000_000_000;
const TRANSPORT = systemConfig.transport;

type Outcome = { kind: "status"; status: number } | { kind: "error" } | { kind: "timeout" };

const outcomeArb: fc.Arbitrary<Outcome> = fc.oneof(
  fc.constantFrom(200, 400, 404, 500, 502, 503, 204, 301).map((status): Outcome => ({ kind: "status", status })),
  fc.integer({ min: 100, max: 599 }).map((status): Outcome => ({ kind: "status", status })),
  fc.constant<Outcome>({ kind: "error" }),
  fc.constant<Outcome>({ kind: "timeout" }),
);

const frameArb = fc
  .record({
    status: fc.constantFrom(StatusCode.EN_ROUTE, StatusCode.LOADED, StatusCode.RETURNING, StatusCode.ARRIVED_ON_SITE),
    seq: fc.integer({ min: 1, max: 255 }),
    extra: fc.uint8Array({ minLength: 0, maxLength: 12 }),
  })
  .map(
    ({ status, seq, extra }): AssembledFrame => ({
      bytes: new Uint8Array([0x02, status, seq, ...extra]),
      frameId: `F${seq}-${status}`,
      callSign: "RM-07",
      seq,
      timestamp: 1_700_000_000 + seq,
      status: status as AssembledFrame["status"],
      lat: 10.6,
      lon: -61.4,
      noFix: false,
      isBeacon: false,
    }),
  );

class FakeEmitter implements AudioEmitter {
  calls: Uint8Array[] = [];
  private pending: Array<(o: "done" | "aborted") => void> = [];
  tx(bytes: Uint8Array) {
    this.calls.push(bytes);
    return new Promise<"done" | "aborted">((r) => this.pending.push(r));
  }
  abort() {
    this.pending.pop()?.("aborted");
  }
  finish() {
    this.pending.pop()?.("done");
  }
}

async function run(frame: AssembledFrame, online: boolean, health: Outcome, post: Outcome) {
  const emitter = new FakeEmitter();
  const outbox = new Outbox({ storage: new MemoryStorage(), now: () => Date.now(), staleBeaconAgeSec: () => 120 });
  const calls: { url: string; method: string; body?: Uint8Array }[] = [];
  const fetch: FetchLike = (url, init) => {
    calls.push({ url, method: init.method, body: init.body });
    const o = init.method === "GET" ? health : post;
    if (o.kind === "status") return Promise.resolve({ status: o.status });
    if (o.kind === "error") return Promise.reject(new Error("network"));
    return new Promise(() => {}); // never answers: the selector's timeout fires
  };
  const selector = new TransportSelector({
    settings: () => ({ ...TRANSPORT, autoResendOutbox: false }),
    hold: () => systemConfig.beacon,
    outbox,
    txQueue: new TxQueue(emitter),
    fetch,
    isOnline: () => online,
    channel: { channelState: () => "quiet" },
    timers: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as never) },
    random: () => 0.5,
  });
  const p = selector.send(frame);
  await vi.advanceTimersByTimeAsync(TRANSPORT.reachabilityTimeoutMs + TRANSPORT.internetSendTimeoutMs + 1000);
  emitter.finish();
  const result = await p;
  return { result, calls, emitter, stored: await outbox.list() };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => vi.useRealTimers());

describe("Property 25: Transport selection", () => {
  it("matches the Req 16.1-16.9 oracle for any online flag, reachability and send outcome", async () => {
    await fc.assert(
      fc.asyncProperty(frameArb, fc.boolean(), outcomeArb, outcomeArb, async (frame, online, health, post) => {
        const { result, calls, emitter, stored } = await run(frame, online, health, post);

        // Oracle. Any HTTP response to the health check counts as reachable (16.2, 16.3).
        const reachable = online && health.kind === "status";
        const internet = online && reachable;
        const gets = calls.filter((c) => c.method === "GET");
        const posts = calls.filter((c) => c.method === "POST");

        // Offline skips the check (16.1); online makes exactly one check.
        expect(gets).toHaveLength(online ? 1 : 0);
        expect(posts).toHaveLength(internet ? 1 : 0);

        if (!internet) {
          // 16.4, 16.5: VHF, frame kept.
          expect(result).toMatchObject({ transport: "VHF", delivered: false, rejected: false, emitted: true });
          expect(emitter.calls).toHaveLength(1);
          expect(stored.map((f) => f.frameId)).toEqual([frame.frameId]);
          return;
        }

        const status = post.kind === "status" ? post.status : null;
        if (status === 200) {
          // 16.7: delivered only on 200; no VHF; removed.
          expect(result).toMatchObject({ transport: "INTERNET", delivered: true, rejected: false, emitted: false });
          expect(emitter.calls).toHaveLength(0);
          expect(stored).toHaveLength(0);
        } else if (status === 400) {
          // 16.11: permanent rejection, removed, no VHF.
          expect(result).toMatchObject({ transport: "INTERNET", delivered: false, rejected: true, emitted: false });
          expect(emitter.calls).toHaveLength(0);
          expect(stored).toHaveLength(0);
        } else {
          // 16.8, 16.9: network error, timeout, 5xx and every other status fall back to VHF, frame kept (Req 19.3).
          expect(result).toMatchObject({ transport: "VHF", delivered: false, rejected: false, emitted: true });
          expect(emitter.calls).toHaveLength(1);
          expect(stored.map((f) => f.frameId)).toEqual([frame.frameId]);
        }

        // 16.6: identical bytes on each path. 17.2: the result names the transport actually used.
        for (const c of posts) expect(Array.from(c.body!)).toEqual(Array.from(frame.bytes));
        for (const b of emitter.calls) expect(Array.from(b)).toEqual(Array.from(frame.bytes));
      }),
      { numRuns: 150 },
    );
  });

  it("uses the VHF transport for the same frame when the send is delivered by neither path only if 200 (iff)", async () => {
    await fc.assert(
      fc.asyncProperty(frameArb, outcomeArb, async (frame, post) => {
        const { result } = await run(frame, true, { kind: "status", status: 200 }, post);
        const is200 = post.kind === "status" && post.status === 200;
        expect(result.delivered).toBe(is200);
      }),
      { numRuns: 100 },
    );
  });
});
