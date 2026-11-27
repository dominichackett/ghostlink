import "fake-indexeddb/auto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { testConfig as systemConfig } from "../fixtures/test-config";
import type { AssembledFrame } from "../../src/driver/frame-assembler";
import {
  IndexedDbStorage,
  MemoryStorage,
  Outbox,
  OUTBOX_DB_NAME,
  type OutboxStorage,
  type SendOutcome,
} from "../../src/driver/outbox";
import { TransportSelector, type FetchLike } from "../../src/driver/transport-selector";
import { TxQueue, type AudioEmitter } from "../../src/driver/tx-queue";

// Feature: radio-kiro, Property 26: Outbox retains frames until HTTP 200
// **Validates: Requirements 18.1, 18.2, 18.3, 18.4, 18.7, 18.8, 18.9**
// Note: design.md says "removed iff HTTP 200"; the product (and the error table, Req 20.5) also removes on a 400.

const STATUSES = [0x01, 0x02, 0x03, 0x10, 0x20, 0xd0, 0xd1, 0xd2, 0xd3, 0xe0]; // status, LOADED, 0xD0-0xD3, ACK-like

function frameFor(id: number): AssembledFrame {
  return {
    bytes: new Uint8Array([0x02, id]),
    frameId: `F${String(id).padStart(2, "0")}`,
    callSign: "RM-07",
    seq: (id * 5) % 3, // ties on timestamp are broken by seq, then Frame ID
    timestamp: 1_700_000_000 + ((id * 7) % 4),
    status: STATUSES[id % STATUSES.length] as AssembledFrame["status"],
    lat: 10.6,
    lon: -61.4,
    noFix: false,
    isBeacon: false,
  };
}

type Result = "200" | "400" | "5xx" | "error" | "timeout";
const resultArb = fc.constantFrom<Result>("200", "400", "5xx", "error", "timeout");
const toOutcome = (r: Result): SendOutcome => (r === "200" ? "delivered" : r === "400" ? "rejected" : "failed");

type Op =
  | { op: "put"; id: number }
  | { op: "send"; id: number; result: Result } // internet send result for a stored frame; a VHF send never resolves
  | { op: "reload" }
  | { op: "changeDriver" }
  | { op: "resend"; flag: boolean; online: boolean; reachable: boolean; results: Result[] };

const idArb = fc.integer({ min: 0, max: 11 });
const opArb: fc.Arbitrary<Op> = fc.oneof(
  idArb.map((id): Op => ({ op: "put", id })),
  idArb.map((id): Op => ({ op: "put", id })),
  fc.record({ op: fc.constant("send" as const), id: idArb, result: resultArb }),
  fc.constant<Op>({ op: "reload" }),
  fc.constant<Op>({ op: "changeDriver" }),
  fc.record({
    op: fc.constant("resend" as const),
    flag: fc.boolean(),
    online: fc.boolean(),
    reachable: fc.boolean(),
    results: fc.array(resultArb, { minLength: 12, maxLength: 12 }),
  }),
);

const noEmitter: AudioEmitter = { tx: () => new Promise(() => {}), abort: () => {} };

function cmp(a: AssembledFrame, b: AssembledFrame): number {
  return a.timestamp - b.timestamp || a.seq - b.seq || (a.frameId < b.frameId ? -1 : a.frameId > b.frameId ? 1 : 0);
}

async function runModel(storage: OutboxStorage, ops: Op[]): Promise<void> {
  const make = () => new Outbox({ storage, now: () => 1_700_000_000_000, staleBeaconAgeSec: () => 120 });
  let outbox = make();
  const model = new Map<number, AssembledFrame>();

  const check = async () => {
    const listed = (await outbox.list()).map((f) => f.frameId);
    const expected = [...model.values()].sort(cmp).map((f) => f.frameId);
    expect(listed).toEqual(expected); // exact membership (18.1-18.3, 18.6) and sorted order (18.4)
  };

  for (const o of ops) {
    if (o.op === "put") {
      await outbox.put(frameFor(o.id));
      model.set(o.id, frameFor(o.id)); // a repeated put keeps one record (18.9)
    } else if (o.op === "send") {
      await outbox.resolve(frameFor(o.id), toOutcome(o.result));
      if (o.result === "200" || o.result === "400") model.delete(o.id);
    } else if (o.op === "reload") {
      outbox = make();
    } else if (o.op === "changeDriver") {
      await outbox.clearDriverData();
    } else {
      const posted: number[] = [];
      let gets = 0;
      const fetch: FetchLike = (url, init) => {
        if (init.method === "GET") {
          gets++;
          return o.reachable ? Promise.resolve({ status: 200 }) : Promise.reject(new Error("unreachable"));
        }
        const id = init.body![1];
        posted.push(id);
        const r = o.results[id];
        if (r === "200") return Promise.resolve({ status: 200 });
        if (r === "400") return Promise.resolve({ status: 400 });
        if (r === "5xx") return Promise.resolve({ status: 503 });
        return Promise.reject(new Error(r)); // network error / timeout surface as a failed request
      };
      const selector = new TransportSelector({
        settings: () => ({ ...systemConfig.transport, autoResendOutbox: o.flag }),
        hold: () => systemConfig.beacon,
        outbox,
        txQueue: new TxQueue(noEmitter),
        fetch,
        isOnline: () => o.online,
        channel: { channelState: () => "quiet" },
        timers: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as never) },
        random: () => 0.5,
      });
      const sent = await selector.resendOutbox();
      const runs = o.flag && o.online && o.reachable;
      const order = runs ? [...model.values()].sort(cmp).map((f) => Number(f.frameId.slice(1))) : [];
      expect(posted).toEqual(order); // 19.4 ascending order; 19.5 nothing when the flag is off
      expect(gets).toBe(o.flag && o.online ? 1 : 0);
      for (const id of order) if (o.results[id] === "200" || o.results[id] === "400") model.delete(id);
      expect(sent).toBe(order.filter((id) => o.results[id] === "200" || o.results[id] === "400").length);
    }
    await check();
  }
}

describe("Property 26: Outbox retains frames until HTTP 200", () => {
  const ops = fc.array(opArb, { minLength: 1, maxLength: 25 });

  it("matches the model on MemoryStorage", async () => {
    await fc.assert(fc.asyncProperty(ops, (seq) => runModel(new MemoryStorage(), seq)), { numRuns: 200 });
  });

  it("matches the model on IndexedDbStorage", async () => {
    await fc.assert(
      fc.asyncProperty(ops, async (seq) => {
        const storage = await IndexedDbStorage.open(indexedDB, `${OUTBOX_DB_NAME}-p26-${Math.random()}`);
        try {
          await runModel(storage, seq);
        } finally {
          storage.close();
        }
      }),
      { numRuns: 100 },
    );
  });
});
