import "fake-indexeddb/auto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { IndexedDbStorage, MemoryStorage, Outbox, OUTBOX_DB_NAME, type OutboxStorage } from "../../src/driver/outbox";
import type { AssembledFrame } from "../../src/driver/frame-assembler";
import { StatusCode } from "../../src/protocol/types";

// Feature: radio-kiro, Property 13: Pending beacon slot holds at most one fresh beacon
// **Validates: Requirements 12.16, 26.1, 26.2, 26.3, 26.4, 26.5, 26.7**

const START_MS = 1_700_000_000_000;

function mk(frameId: string, nowMs: number, isBeacon: boolean): AssembledFrame {
  return {
    bytes: new Uint8Array([1, 2, 3]),
    frameId,
    callSign: "T1",
    seq: 1,
    timestamp: Math.floor(nowMs / 1000),
    status: isBeacon ? StatusCode.LOADED : StatusCode.LOADED,
    lat: 10.5,
    lon: -61.4,
    noFix: false,
    isBeacon,
  };
}

type Op =
  | { k: "beacon" }
  | { k: "frame" }
  | { k: "advance"; ms: number }
  | { k: "complete"; which: "latest" | "older" | "unknown" }
  | { k: "resolve"; which: "latest" | "older"; outcome: "delivered" | "rejected" | "failed" }
  | { k: "discard" }
  | { k: "query" };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.constant<Op>({ k: "beacon" }),
  fc.constant<Op>({ k: "frame" }),
  fc.record({ k: fc.constant("advance" as const), ms: fc.integer({ min: 0, max: 90_000 }) }),
  fc.record({ k: fc.constant("complete" as const), which: fc.constantFrom("latest", "older", "unknown") as fc.Arbitrary<"latest" | "older" | "unknown"> }),
  fc.record({
    k: fc.constant("resolve" as const),
    which: fc.constantFrom("latest", "older") as fc.Arbitrary<"latest" | "older">,
    outcome: fc.constantFrom("delivered", "rejected", "failed") as fc.Arbitrary<"delivered" | "rejected" | "failed">,
  }),
  fc.constant<Op>({ k: "discard" }),
  fc.constant<Op>({ k: "query" }),
);

async function run(storage: OutboxStorage, staleSec: number, ops: Op[]): Promise<void> {
  const clock = { ms: START_MS };
  const ob = new Outbox({ storage, now: () => clock.ms, staleBeaconAgeSec: () => staleSec });
  let slot: { id: string; ts: number } | null = null; // model of the pending beacon
  let outboxIds: string[] = []; // model of the Outbox
  const beaconIds: string[] = [];
  let n = 0;
  const modelFresh = () => (slot && clock.ms - slot.ts * 1000 > staleSec * 1000 ? null : slot);

  const check = async () => {
    const expected = modelFresh();
    if (!expected) slot = null; // a stale beacon is discarded on read
    const got = await ob.pendingBeacon();
    expect(got?.frameId ?? null).toBe(expected?.id ?? null);
    if (got) expect(clock.ms - got.timestamp * 1000).toBeLessThanOrEqual(staleSec * 1000);
    const q = await ob.resendQueue();
    const beacons = q.filter((f) => f.isBeacon);
    expect(beacons.length).toBe(expected ? 1 : 0);
    expect(q.filter((f) => !f.isBeacon).map((f) => f.frameId).sort()).toEqual([...outboxIds].sort());
    expect((await ob.list()).every((f) => !f.isBeacon)).toBe(true);
    expect((await ob.list()).map((f) => f.frameId).sort()).toEqual([...outboxIds].sort());
  };

  for (const op of ops) {
    switch (op.k) {
      case "beacon": {
        const id = `b${n++}`;
        beaconIds.push(id);
        await ob.put(mk(id, clock.ms, true));
        slot = { id, ts: Math.floor(clock.ms / 1000) };
        break;
      }
      case "frame": {
        const id = `f${n++}`;
        await ob.put(mk(id, clock.ms, false));
        outboxIds.push(id);
        break;
      }
      case "advance":
        clock.ms += op.ms;
        break;
      case "complete": {
        const id =
          op.which === "unknown" ? "zzz" : op.which === "latest" ? beaconIds.at(-1) ?? "zzz" : beaconIds.at(-2) ?? "zzz";
        await ob.completeBeacon(id);
        if (slot && slot.id === id) slot = null;
        break;
      }
      case "resolve": {
        const id = op.which === "latest" ? beaconIds.at(-1) ?? "zzz" : beaconIds.at(-2) ?? "zzz";
        await ob.resolve({ frameId: id, isBeacon: true }, op.outcome);
        if (op.outcome !== "failed" && slot && slot.id === id) slot = null;
        break;
      }
      case "discard":
        await ob.discardBeacon();
        slot = null;
        break;
      case "query":
        break;
    }
    await check();
  }
  outboxIds = [];
}

describe("Property 13: Pending beacon slot holds at most one fresh beacon", () => {
  const args = fc.tuple(fc.integer({ min: 1, max: 300 }), fc.array(opArb, { minLength: 1, maxLength: 25 }));

  it("matches the model on MemoryStorage", async () => {
    await fc.assert(
      fc.asyncProperty(args, async ([staleSec, ops]) => run(new MemoryStorage(), staleSec, ops)),
      { numRuns: 200 },
    );
  });

  it("matches the model on IndexedDbStorage", async () => {
    let i = 0;
    await fc.assert(
      fc.asyncProperty(args, async ([staleSec, ops]) => {
        const s = await IndexedDbStorage.open(indexedDB, `${OUTBOX_DB_NAME}-p13-${i++}`);
        try {
          await run(s, staleSec, ops);
        } finally {
          s.close();
        }
      }),
      { numRuns: 100 },
    );
  }, 60_000);
});
