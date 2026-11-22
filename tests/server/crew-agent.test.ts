import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { systemConfig } from "../../config/system-config";
import { encodeFrame, parseFrame, type ParsedFrame } from "../../src/protocol/frame";
import { encodeBeaconPayload } from "../../src/protocol/beacon-payload";
import { encodeTicketAckPayload } from "../../src/protocol/ticket-ack-payload";
import { encodeTicketRefPayload } from "../../src/protocol/ticket-ref-payload";
import { StatusCode, type StatusCodeValue } from "../../src/protocol/types";
import { applyFrame, noContact, type AgentContext, type AgentEvent } from "../../src/server/agent/crew-agent";
import { InMemoryRepo } from "../../src/server/db/memory-repo";

const cfgResult = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!cfgResult.valid) throw new Error("default config invalid");
const config = { get: () => cfgResult.config };

const T0 = 1_700_000_000;
const at = (sec: number) => new Date(sec * 1000);

function build(
  header: { callSign?: string; status: StatusCodeValue; lat?: number; lon?: number; ts?: number; seq?: number },
  payload: Uint8Array = new Uint8Array(0),
): { raw: Uint8Array; parsed: ParsedFrame } {
  const raw = encodeFrame({
    callSign: header.callSign ?? "DUMP-01", source: 1, destination: 0x10, status: header.status,
    lat: header.lat ?? 10.5, lon: header.lon ?? -61.5, timestamp: header.ts ?? T0, seq: header.seq ?? 1,
  }, payload);
  const parsed = parseFrame(raw, { mode: "ingest" });
  if (!parsed.ok) throw new Error(`parse failed: ${parsed.reason}`);
  return { raw, parsed };
}

const beacon = (ts: number, seq: number, lat = 10.5, lon = -61.5) =>
  build({ status: StatusCode.POSITION_BEACON, ts, seq, lat, lon },
    encodeBeaconPayload({ speedKmh: 40, headingDeg: 90, lastStatus: StatusCode.LOADED }));

function ctxFor(repo: InMemoryRepo, raw: Uint8Array, receivedAt: Date, rules?: AgentContext["rules"]): AgentContext {
  return { repo, config, raw, channel: "RADIO", receivedAt, events: [], rules };
}

async function ingest(repo: InMemoryRepo, f: { raw: Uint8Array; parsed: ParsedFrame }, receivedAt: Date, rules?: AgentContext["rules"]) {
  const ctx = ctxFor(repo, f.raw, receivedAt, rules);
  const step = await repo.transaction((r) => applyFrame(f.parsed, { ...ctx, repo: r }));
  return { step, events: ctx.events as AgentEvent[] };
}

describe("noContact (Req 28.8, 28.9)", () => {
  it("flags only when elapsed time strictly exceeds the timeout", () => {
    const seen = at(T0);
    expect(noContact(seen, at(T0 + 600), 600)).toBe(false);
    expect(noContact(seen, at(T0 + 601), 600)).toBe(true);
    expect(noContact(undefined, at(T0 + 9999), 600)).toBe(false);
    expect(noContact(null, at(T0 + 9999), 600)).toBe(false);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("Feature: radio-kiro, Property: any elapsed time over the timeout flags, otherwise not", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 100_000 }), fc.integer({ min: 0, max: 200_000 }), (timeout, elapsed) => {
        expect(noContact(at(T0), at(T0 + elapsed), timeout)).toBe(elapsed > timeout);
      }),
      { numRuns: 200 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

describe("applyFrame common step", () => {
  it("stores a status frame, sets last status, last-seen and position (Req 28.1)", async () => {
    const repo = new InMemoryRepo();
    const f = build({ status: StatusCode.EN_ROUTE, ts: T0 });
    const { step, events } = await ingest(repo, f, at(T0 + 5));
    expect(step.duplicate).toBe(false);
    const t = await repo.getTruck("DUMP-01");
    expect(t?.vehicleClass).toBe("DUMP_TRUCK");
    expect(t?.lastStatus).toBe(StatusCode.EN_ROUTE);
    expect(t?.lastSeenAt).toEqual(at(T0 + 5));
    expect(t?.lastLat).toBe(10.5);
    expect(t?.lastPositionTs).toEqual(at(T0));
    expect(await repo.getFrameByFrameId(step.frameId)).toBeDefined();
    expect(events.map((e) => e.type)).toEqual(["status"]);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("does not update the position when lat and lon are both 0.0", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, build({ status: StatusCode.EN_ROUTE, ts: T0, seq: 1 }), at(T0));
    await ingest(repo, build({ status: StatusCode.RETURNING, ts: T0 + 10, seq: 2, lat: 0, lon: 0 }), at(T0 + 10));
    const t = await repo.getTruck("DUMP-01");
    expect(t?.lastStatus).toBe(StatusCode.RETURNING);
    expect(t?.lastLat).toBe(10.5);
    expect(t?.lastPositionTs).toEqual(at(T0));
    expect(t?.lastSeenAt).toEqual(at(T0 + 10));
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("treats a repeated Frame ID as a duplicate and changes nothing (Req 27.6)", async () => {
    const repo = new InMemoryRepo();
    const f = build({ status: StatusCode.EN_ROUTE });
    await ingest(repo, f, at(T0));
    const again = await ingest(repo, f, at(T0 + 50));
    expect(again.step.duplicate).toBe(true);
    expect(again.events).toEqual([]);
    expect((await repo.getTruck("DUMP-01"))?.lastSeenAt).toEqual(at(T0));
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("creates a truck of an unlisted call sign so last-seen still works", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, build({ callSign: "ZZ-9", status: StatusCode.EN_ROUTE }), at(T0));
    expect((await repo.getTruck("ZZ-9"))?.vehicleClass).toBe("UNKNOWN");
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

describe("Position Beacons (Req 27.1, 27.2, 27.3, 27.7, 28.1)", () => {
  it("moves the truck and last-seen but leaves status and all other state untouched", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, build({ status: StatusCode.LOADED, ts: T0, seq: 1 }), at(T0));
    const before = await repo.getTruck("DUMP-01");
    const { events } = await ingest(repo, beacon(T0 + 30, 2, 11.5, -60.5), at(T0 + 31));
    const t = await repo.getTruck("DUMP-01");
    expect(t?.lastStatus).toBe(StatusCode.LOADED);
    expect(t?.lastStatusTs).toEqual(before?.lastStatusTs);
    expect(t?.loadedAt).toBe(before?.loadedAt);
    expect(t?.lastLat).toBe(11.5);
    expect(t?.lastSeenAt).toEqual(at(T0 + 31));
    expect(events).toEqual([{ type: "beacon", callSign: "DUMP-01", frameId: "DUMP-01:00002:" + (T0 + 30), channel: "RADIO", positionUpdated: true }]);
    expect(await repo.getInventory("CONCRETE_PLANT_1", "QUARTZITE")).toBeUndefined();
    expect(await repo.listDemurrage()).toEqual([]);
    expect(await repo.getHydration("DUMP-01")).toBeUndefined();
    expect(await repo.findAlerts({})).toEqual([]);
    // the beacon is a positions row, not a frames row
    expect(await repo.getFrameByFrameId("DUMP-01:00002:" + (T0 + 30))).toBeUndefined();
    expect((await repo.getLatestPosition("DUMP-01"))?.lat).toBe(11.5);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("stores a beacon older than the stored position without moving the displayed position (Req 27.7)", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, beacon(T0 + 100, 1, 11.5, -60.5), at(T0 + 100));
    const { events } = await ingest(repo, beacon(T0 + 50, 2, 9.5, -62.5), at(T0 + 101));
    const t = await repo.getTruck("DUMP-01");
    expect(t?.lastLat).toBe(11.5);
    expect(t?.lastPositionTs).toEqual(at(T0 + 100));
    expect(t?.lastSeenAt).toEqual(at(T0 + 101));
    expect(events[0]).toMatchObject({ type: "beacon", positionUpdated: false });
    expect(await repo.getTruck("DUMP-01")).toBeDefined();
    // the older row is stored
    expect((await repo.getLatestPosition("DUMP-01"))?.frameTs).toEqual(at(T0 + 100));
    const stored = await repo.insertPosition({
      frameId: "DUMP-01:00002:" + (T0 + 50), callSign: "DUMP-01", lat: 0, lon: 0, speedKmh: 0, headingDeg: 0,
      lastStatus: 0, sourceCode: 1, destCode: 1, frameTs: at(T0 + 50), channel: "RADIO", receivedAt: at(T0),
    });
    expect(stored.inserted).toBe(false); // the row already existed
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("discards a duplicate beacon without updating position or last-seen (Req 27.6)", async () => {
    const repo = new InMemoryRepo();
    const b = beacon(T0, 1);
    await ingest(repo, b, at(T0));
    const again = await ingest(repo, b, at(T0 + 40));
    expect(again.step.duplicate).toBe(true);
    expect((await repo.getTruck("DUMP-01"))?.lastSeenAt).toEqual(at(T0));
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

describe("Ticket ACK frames (Req 32.20, 32.21)", () => {
  it("updates last-seen only and calls the ack hook", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, build({ status: StatusCode.EN_ROUTE, ts: T0, seq: 1 }), at(T0));
    const before = await repo.getTruck("DUMP-01");
    let called = 0;
    const ack = build({ status: StatusCode.TICKET_ACK, ts: T0 + 20, seq: 2, lat: 12.5, lon: -63.5 }, encodeTicketAckPayload({ ticketId: 7, revision: 1 }));
    const { events } = await ingest(repo, ack, at(T0 + 21), { applyTicketAck: async () => { called++; } });
    const t = await repo.getTruck("DUMP-01");
    expect(called).toBe(1);
    expect(t?.lastStatus).toBe(StatusCode.EN_ROUTE);
    expect(t?.lastStatusTs).toEqual(before?.lastStatusTs);
    expect(t?.lastLat).toBe(10.5);
    expect(t?.lastSeenAt).toEqual(at(T0 + 21));
    expect(events.map((e) => e.type)).toEqual(["ack"]);
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

describe("Ready-mix frames 0xD0-0xD3 (Req 36.13)", () => {
  it.each([StatusCode.ARRIVED_ON_SITE, StatusCode.POUR_STARTED, StatusCode.RETURNED_TO_PLANT] as const)(
    "status 0x%s runs the common step, calls the pour hook and leaves inventory and tonnage alone",
    async (status) => {
      const repo = new InMemoryRepo();
      const seen: number[] = [];
      const f = build({ callSign: "MIX-02", status, ts: T0 }, encodeTicketRefPayload({ ticketId: 5, revision: 1 }));
      await ingest(repo, f, at(T0 + 2), { applyPourFrame: async (p) => { seen.push(p.header.status); } });
      const t = await repo.getTruck("MIX-02");
      expect(seen).toEqual([status]);
      expect(t?.lastStatus).toBe(status);
      expect(t?.lastSeenAt).toEqual(at(T0 + 2));
      expect(t?.lastLat).toBe(10.5);
      expect(await repo.getInventory("CONCRETE_PLANT_1", "QUARTZITE")).toBeUndefined();
      expect(await repo.getInventory("CONCRETE_PLANT_1", "LIMESTONE")).toBeUndefined();
    },
  );

  it("does not call the pour hook for non-pour statuses", async () => {
    const repo = new InMemoryRepo();
    let called = 0;
    await ingest(repo, build({ callSign: "MIX-02", status: StatusCode.RETURNING }), at(T0), { applyPourFrame: async () => { called++; } });
    expect(called).toBe(0);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("keeps the newer status when an older frame arrives late", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, build({ status: StatusCode.RETURNING, ts: T0 + 100, seq: 2 }), at(T0 + 100));
    await ingest(repo, build({ status: StatusCode.EN_ROUTE, ts: T0 + 50, seq: 1 }), at(T0 + 101));
    expect((await repo.getTruck("DUMP-01"))?.lastStatus).toBe(StatusCode.RETURNING);
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

describe("no-contact clearing (Req 28.9)", () => {
  it("emits a clear event only when the truck was flagged, for any frame type", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, build({ status: StatusCode.EN_ROUTE, ts: T0, seq: 1 }), at(T0));
    const quiet = await ingest(repo, build({ status: StatusCode.EN_ROUTE, ts: T0 + 100, seq: 2 }), at(T0 + 100));
    expect(quiet.events.some((e) => e.type === "noContact")).toBe(false);

    const timeout = cfgResult.config.beacon.noContactTimeoutSec;
    const late = at(T0 + 100 + timeout + 1);
    const t = await repo.getTruck("DUMP-01");
    expect(noContact(t?.lastSeenAt, late, timeout)).toBe(true);
    const { events } = await ingest(repo, beacon(T0 + 100 + timeout + 1, 3), late);
    expect(events).toContainEqual({ type: "noContact", callSign: "DUMP-01", flag: false });
    expect(noContact((await repo.getTruck("DUMP-01"))?.lastSeenAt, late, timeout)).toBe(false);
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

describe("config per frame (Req 13.6)", () => {
  it("reads the config for every frame", async () => {
    const repo = new InMemoryRepo();
    let reads = 0;
    const counting = { get: () => { reads++; return cfgResult.config; } };
    for (let i = 1; i <= 3; i++) {
      const f = build({ status: StatusCode.EN_ROUTE, ts: T0 + i, seq: i });
      const ctx: AgentContext = { ...ctxFor(repo, f.raw, at(T0 + i)), config: counting };
      await applyFrame(f.parsed, ctx);
    }
    expect(reads).toBe(3);
  }, 30_000); // property run; parallel load can exceed the 5 s default
});
