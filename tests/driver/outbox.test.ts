import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import {
  IndexedDbStorage,
  MemoryStorage,
  Outbox,
  OUTBOX_DB_NAME,
  STORE,
  type OutboxStorage,
} from "../../src/driver/outbox";
import type { AssembledFrame } from "../../src/driver/frame-assembler";
import { StatusCode } from "../../src/protocol/types";

const NOW_MS = 1_700_000_000_000;
const STALE_SEC = 120;

function frame(over: Partial<AssembledFrame> & { frameId: string }): AssembledFrame {
  return {
    bytes: new Uint8Array([1, 2, 3]),
    callSign: "T1",
    seq: 1,
    timestamp: NOW_MS / 1000,
    status: StatusCode.LOADED,
    lat: 10.5,
    lon: -61.4,
    noFix: false,
    isBeacon: false,
    ...over,
  };
}

function make(storage: OutboxStorage, clock: { ms: number }) {
  return new Outbox({ storage, now: () => clock.ms, staleBeaconAgeSec: () => STALE_SEC });
}

describe.each([
  ["memory", async () => new MemoryStorage() as OutboxStorage],
  ["indexeddb", async () => (await IndexedDbStorage.open(indexedDB, `${OUTBOX_DB_NAME}-${Math.random()}`)) as OutboxStorage],
])("Outbox on %s storage", (_name, open) => {
  it("lists frames in ascending timestamp order and keeps beacons out (Req 18.1, 18.4, 26.7)", async () => {
    const ob = make(await open(), { ms: NOW_MS });
    await ob.put(frame({ frameId: "b", timestamp: 300, seq: 3 }));
    await ob.put(frame({ frameId: "a", timestamp: 100, seq: 1 }));
    await ob.put(frame({ frameId: "c", timestamp: 200, seq: 2 }));
    await ob.put(frame({ frameId: "beacon", timestamp: 50, seq: 4, isBeacon: true }));
    expect((await ob.list()).map((f) => f.frameId)).toEqual(["a", "c", "b"]);
  });

  it("stores the same Frame ID once and round-trips bytes (Req 18.1)", async () => {
    const ob = make(await open(), { ms: NOW_MS });
    await ob.put(frame({ frameId: "x" }));
    await ob.put(frame({ frameId: "x" }));
    const all = await ob.list();
    expect(all).toHaveLength(1);
    expect(Array.from(all[0].bytes)).toEqual([1, 2, 3]);
  });

  it("removes on 200 and 400 and keeps on failure (Req 18.2, 18.3, 18.8)", async () => {
    const ob = make(await open(), { ms: NOW_MS });
    const [a, b, c] = ["a", "b", "c"].map((frameId, i) => frame({ frameId, timestamp: i }));
    for (const f of [a, b, c]) await ob.put(f);
    await ob.resolve(a, "delivered");
    await ob.resolve(b, "rejected");
    await ob.resolve(c, "failed");
    expect((await ob.list()).map((f) => f.frameId)).toEqual(["c"]);
  });

  it("holds one pending beacon and replaces it with a newer one (Req 26.1, 26.2)", async () => {
    const ob = make(await open(), { ms: NOW_MS });
    await ob.put(frame({ frameId: "b1", isBeacon: true }));
    await ob.put(frame({ frameId: "b2", isBeacon: true }));
    expect((await ob.pendingBeacon())?.frameId).toBe("b2");
  });

  it("discards a beacon older than the Stale Beacon Age, keeps one at the limit (Req 26.3)", async () => {
    const clock = { ms: NOW_MS };
    const ob = make(await open(), clock);
    await ob.put(frame({ frameId: "b1", isBeacon: true, timestamp: NOW_MS / 1000 }));
    clock.ms = NOW_MS + STALE_SEC * 1000;
    expect((await ob.pendingBeacon())?.frameId).toBe("b1");
    clock.ms += 1;
    expect(await ob.pendingBeacon()).toBeNull();
    clock.ms = NOW_MS;
    expect(await ob.pendingBeacon()).toBeNull();
  });

  it("clears the slot on delivery but not when a newer beacon replaced it (Req 26.4, 26.5)", async () => {
    const ob = make(await open(), { ms: NOW_MS });
    const b1 = frame({ frameId: "b1", isBeacon: true });
    await ob.put(b1);
    await ob.put(frame({ frameId: "b2", isBeacon: true }));
    await ob.resolve(b1, "delivered");
    expect((await ob.pendingBeacon())?.frameId).toBe("b2");
    await ob.completeBeacon("b2");
    expect(await ob.pendingBeacon()).toBeNull();
  });

  it("re-send queue is Outbox in order then a fresh beacon; stale beacon dropped (Req 18.4, 26.6)", async () => {
    const clock = { ms: NOW_MS };
    const ob = make(await open(), clock);
    await ob.put(frame({ frameId: "late", timestamp: 20 }));
    await ob.put(frame({ frameId: "early", timestamp: 10 }));
    await ob.put(frame({ frameId: "bc", isBeacon: true, timestamp: NOW_MS / 1000 }));
    expect((await ob.resendQueue()).map((f) => f.frameId)).toEqual(["early", "late", "bc"]);
    clock.ms += (STALE_SEC + 1) * 1000;
    expect((await ob.resendQueue()).map((f) => f.frameId)).toEqual(["early", "late"]);
  });

  it("stores pour entries and the last poured ticket, and Change Driver clears them (Req 33.22, 35.13)", async () => {
    const ob = make(await open(), { ms: NOW_MS });
    await ob.putTicket(7, { id: 7 });
    await ob.putPartial("7:1", { n: 1 });
    await ob.putPourEntry(7, { poured: 60 });
    await ob.setLastPoured({ ticketId: 7, revision: 1 });
    await ob.put(frame({ frameId: "keep" }));
    await ob.put(frame({ frameId: "bc", isBeacon: true }));
    expect(await ob.getPourEntry(7)).toEqual({ poured: 60 });
    expect(await ob.getLastPoured()).toEqual({ ticketId: 7, revision: 1 });
    await ob.clearDriverData();
    expect(await ob.getTicket(7)).toBeUndefined();
    expect(await ob.allPartials()).toEqual([]);
    expect(await ob.getPourEntry(7)).toBeUndefined();
    expect(await ob.getLastPoured()).toBeNull();
    expect(await ob.pendingBeacon()).toBeNull();
    expect((await ob.list()).map((f) => f.frameId)).toEqual(["keep"]);
  });
});

describe("IndexedDbStorage persistence", () => {
  it("keeps the Outbox across a close and reopen and creates the named stores (Req 18.6)", async () => {
    const name = `${OUTBOX_DB_NAME}-persist`;
    const first = await IndexedDbStorage.open(indexedDB, name);
    await make(first, { ms: NOW_MS }).put(frame({ frameId: "p1" }));
    first.close();
    const second = await IndexedDbStorage.open(indexedDB, name);
    expect((await make(second, { ms: NOW_MS }).list()).map((f) => f.frameId)).toEqual(["p1"]);
    second.close();
    const db = await new Promise<IDBDatabase>((res) => {
      const r = indexedDB.open(name);
      r.onsuccess = () => res(r.result);
    });
    expect([...db.objectStoreNames].sort()).toEqual(Object.values(STORE).sort());
    db.close();
  });
});
