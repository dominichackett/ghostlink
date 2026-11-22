import { describe, expect, it } from "vitest";
import { FrameAssembler } from "../../src/driver/frame-assembler";
import type { FixSource, GpsFix } from "../../src/driver/geo-service";
import { SessionStore } from "../../src/driver/session-store";
import { parseFrame } from "../../src/protocol/frame";
import { StatusCode } from "../../src/protocol/types";
import { memoryStorage } from "./memory-storage";

const NOW = 1_700_000_000_000;

function setup(fix: GpsFix | null, stale = false) {
  const storage = memoryStorage();
  const session = new SessionStore(storage);
  session.setCallSign("RM-07");
  session.setRoute({ source: 0x01, destination: 0x20 });
  const geo: FixSource = {
    getFix: async () => fix,
    latestFix: () => fix,
    isStale: () => stale || fix === null,
  };
  const asm = new FrameAssembler({ session, geo, now: () => NOW });
  return { storage, session, asm };
}

const FIX: GpsFix = { lat: 10.65, lon: -61.5, speedKmh: 42.4, headingDeg: 181, timestampMs: NOW };

describe("FrameAssembler", () => {
  it("builds a status frame that the server parser accepts", async () => {
    const { asm } = setup(FIX);
    const f = await asm.buildStatus(StatusCode.EN_ROUTE);
    const r = parseFrame(f.bytes, { mode: "ingest" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.header).toMatchObject({
      callSign: "RM-07",
      source: 1,
      destination: 0x20,
      status: StatusCode.EN_ROUTE,
      seq: 1,
      timestamp: NOW / 1000,
    });
    expect(r.header.lat).toBeCloseTo(10.65, 4);
    expect(f.frameId).toBe(`RM-07:00001:${NOW / 1000}`);
    expect(f.noFix).toBe(false);
  });

  it("sends 0.0, 0.0 and flags noFix when the fix fails (Req 5.4)", async () => {
    const { asm } = setup(null);
    const f = await asm.buildStatus(StatusCode.RETURNING);
    expect(f.noFix).toBe(true);
    const r = parseFrame(f.bytes, { mode: "ingest" });
    expect(r.ok && r.header.lat === 0 && r.header.lon === 0).toBe(true);
  });

  it("persists a new Sequence Number for every frame, shared across frame kinds", async () => {
    const { asm, storage } = setup(FIX);
    const a = await asm.buildStatus(StatusCode.EN_ROUTE);
    const b = asm.buildBeacon({ lastStatus: StatusCode.EN_ROUTE })!;
    const c = await asm.buildTicketAck({ ticketId: 5, revision: 1 });
    expect([a.seq, b.seq, c.seq]).toEqual([1, 2, 3]);
    expect(storage.data.get("ghostlink_seq_RM-07")).toBe("3");
  });

  it("builds LOADED with and without a tonnage payload and a source override", async () => {
    const { asm } = setup(FIX);
    const dump = await asm.buildLoaded({ tonnageTenths: 185, scaleTicket: "ST-9" }, 0x02);
    const r = parseFrame(dump.bytes, { mode: "ingest" });
    expect(r.ok && r.header.source).toBe(2);
    expect(r.ok && r.body).toMatchObject({ payload: { tonnageTenths: 185, scaleTicket: "ST-9" } });
    const mixer = await asm.buildLoaded();
    const m = parseFrame(mixer.bytes, { mode: "ingest" });
    expect(m.ok && m.body).toMatchObject({ status: StatusCode.LOADED, payload: null });
  });

  it("builds ready-mix frames with a ticket reference, 0/0 when none", async () => {
    const { asm } = setup(FIX);
    for (const status of [StatusCode.ARRIVED_ON_SITE, StatusCode.POUR_STARTED, StatusCode.RETURNED_TO_PLANT] as const) {
      const withRef = parseFrame((await asm.buildTicketRef(status, { ticketId: 10482, revision: 2 })).bytes, {
        mode: "ingest",
      });
      expect(withRef.ok && withRef.body.payload).toEqual({ ticketId: 10482, revision: 2 });
      const none = parseFrame((await asm.buildTicketRef(status, null)).bytes, { mode: "ingest" });
      expect(none.ok && none.body.payload).toEqual({ ticketId: 0, revision: 0 });
    }
  });

  it("builds POUR_COMPLETE from a confirmed entry", async () => {
    const { asm } = setup(FIX);
    const entry = { ticketId: 10482, revision: 1, pouredTenths: 60, returnedTenths: 10, reasonCode: 3, signee: "A. Ramkissoon" };
    const r = parseFrame((await asm.buildPourComplete(entry)).bytes, { mode: "ingest" });
    expect(r.ok && r.body).toMatchObject({ status: StatusCode.POUR_COMPLETE, payload: entry });
  });

  it("builds a beacon from the latest fix and skips it when the fix is stale or missing (Req 24.2)", () => {
    const ok = setup(FIX).asm.buildBeacon({ lastStatus: StatusCode.EN_ROUTE })!;
    const r = parseFrame(ok.bytes, { mode: "ingest" });
    expect(ok.isBeacon).toBe(true);
    expect(r.ok && r.body.payload).toEqual({ speedKmh: 42, headingDeg: 181, lastStatus: StatusCode.EN_ROUTE });
    const stale = setup(FIX, true);
    expect(stale.asm.buildBeacon({ lastStatus: 0 })).toBeNull();
    expect(stale.storage.data.has("ghostlink_seq_RM-07")).toBe(false);
    expect(setup(null).asm.buildBeacon({ lastStatus: 0 })).toBeNull();
  });

  it("builds identical bytes for the same inputs regardless of transport", async () => {
    const entry = { ticketId: 1, revision: 1, pouredTenths: 5, returnedTenths: 0, reasonCode: 0, signee: "X" };
    const a = await setup(FIX).asm.buildPourComplete(entry);
    const b = await setup(FIX).asm.buildPourComplete(entry);
    expect(Array.from(a.bytes)).toEqual(Array.from(b.bytes));
  });

  it("throws when no call sign is selected", async () => {
    const { asm, session } = setup(FIX);
    session.clearCallSign();
    await expect(asm.buildStatus(StatusCode.EN_ROUTE)).rejects.toThrow(/call sign/);
  });
});
