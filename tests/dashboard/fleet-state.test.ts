import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FleetState, PANEL_IDS } from "../../src/dashboard/fleet-state";
import type { Channel, SnapshotMessage, Wire } from "../../src/server/sync/messages";
import { frameId } from "../../src/protocol/frame-id";
import { StatusCode } from "../../src/protocol/types";

const T0 = Date.parse("2025-03-10T14:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

function snapshot(over: Partial<SnapshotMessage> = {}): SnapshotMessage {
  return {
    type: "snapshot",
    configVersion: 0,
    fleet: [{ callSign: "DT01", vehicleClass: "DUMP", lastStatus: StatusCode.EN_ROUTE, lastStatusTs: iso(T0 - 60_000), lastSeenAt: iso(T0 - 60_000), lastLat: 10.5, lastLon: -61.4, lastPositionTs: iso(T0 - 60_000), loadingSite: null }],
    inventory: [{ plantCode: "CONCRETE_PLANT_1", aggregate: "QUARTZITE", levelTenths: 1200, updatedAt: iso(T0) }],
    alerts: [],
    tickets: [],
    counts: { statusFrames: { RADIO: 2, INTERNET: 1 }, beacons: { RADIO: 0, INTERNET: 0 }, acks: { RADIO: 0, INTERNET: 0 }, validStatusFrames: 3, discards: 1 },
    hydration: [],
    tonnageToday: [],
    pours: [],
    returnedConcrete: [],
    demurrage: [],
    volumeSummaryToday: { pouredTenths: 0 },
    ...over,
  };
}

function frame(callSign: string, seq: number, ts: number, status: number = StatusCode.LOADED): Wire {
  return { frameId: frameId(callSign, seq, Math.floor(ts / 1000)), callSign, status, lat: 10.6, lon: -61.3, frameTs: iso(ts), receivedAt: iso(ts + 500) };
}

function ready(now = () => T0): FleetState {
  const s = new FleetState({ now });
  s.applySnapshot(snapshot());
  return s;
}

describe("FleetState snapshot (Req 7.3, 46.9, 46.11)", () => {
  it("starts loading and offline, then every panel is ready with its update time after the snapshot", () => {
    const s = new FleetState({ now: () => T0 });
    for (const p of PANEL_IDS) expect(s.getSnapshot().load[p]).toBe("loading");
    expect(s.connectionState).toBe("offline");
    expect(s.applySnapshot(snapshot())).toBe(true);
    for (const p of PANEL_IDS) {
      expect(s.getSnapshot().load[p]).toBe("ready");
      expect(s.getSnapshot().lastUpdateMs[p]).toBe(T0);
    }
    expect(s.getSnapshot().trucks.map((t) => t.callSign)).toEqual(["DT01"]);
    expect(s.getSnapshot().counts.validStatusFrames).toBe(3);
    expect(s.getSnapshot().volumeSummary).toEqual({ pouredTenths: 0 });
  });

  it("marks panels as error for a malformed snapshot and keeps loaded panels", () => {
    const s = new FleetState({ now: () => T0 });
    expect(s.applySnapshot({ type: "snapshot", fleet: [] })).toBe(false);
    expect(s.getSnapshot().load.fleet).toBe("error");
    const r = ready();
    r.markError();
    expect(r.getSnapshot().load.fleet).toBe("ready");
  });

  it("derives the panel view: loading, error, offline, empty, ready", () => {
    const s = new FleetState({ now: () => T0 });
    s.setConnection("online");
    expect(s.panelView("fleet", false)).toBe("loading");
    s.applySnapshot(snapshot());
    expect(s.panelView("fleet", true)).toBe("ready");
    expect(s.panelView("fleet", false)).toBe("empty");
    s.setConnection("offline");
    expect(s.panelView("fleet", true)).toBe("offline");
    expect(s.getSnapshot().lastUpdateMs.fleet).toBe(T0); // the offline line shows this time (Req 46.11)
    const e = new FleetState({ now: () => T0 });
    e.markError();
    expect(e.panelView("map", false)).toBe("error");
  });

  it("notifies subscribers and gives a new snapshot object on change only", () => {
    const s = ready();
    let calls = 0;
    s.subscribe(() => { calls += 1; });
    const before = s.getSnapshot();
    s.applyMessage({ type: "unknown" });
    expect(s.getSnapshot()).toBe(before);
    s.setConnection("online");
    expect(calls).toBe(1);
    expect(s.getSnapshot()).not.toBe(before);
  });
});

describe("FleetState frames and Channel counts (Req 6.1, 6.7, 6.8, 19.5)", () => {
  it("counts a Frame ID once, for the Channel of first receipt, and lists it once", () => {
    const s = ready();
    const f = frame("DT01", 1, T0);
    s.applyMessage({ type: "frame", frame: f, channel: "RADIO" });
    s.applyMessage({ type: "frame", frame: f, channel: "INTERNET" });
    const v = s.getSnapshot();
    expect(v.frames).toHaveLength(1);
    expect(v.frames[0].channel).toBe("RADIO");
    expect(v.counts.statusFrames).toEqual({ RADIO: 3, INTERNET: 1 });
    expect(v.counts.validStatusFrames).toBe(4);
  });

  it("sorts frames by frame time, newest first, and updates the truck status", () => {
    const s = ready();
    s.applyMessage({ type: "frame", frame: frame("DT01", 1, T0 + 1000, StatusCode.LOADED), channel: "INTERNET" });
    s.applyMessage({ type: "frame", frame: frame("DT01", 2, T0 + 5000, StatusCode.EN_ROUTE), channel: "RADIO" });
    s.applyMessage({ type: "frame", frame: frame("DT01", 3, T0 + 2000, StatusCode.DUMPED_AT_HOPPER), channel: "RADIO" });
    const v = s.getSnapshot();
    expect(v.frames.map((e) => e.frameMs)).toEqual([T0 + 5000, T0 + 2000, T0 + 1000]);
    expect(v.trucks[0].lastStatus).toBe(StatusCode.EN_ROUTE); // the late older frame does not roll the status back
    expect(v.lastUpdateMs.logs).toBe(T0);
  });

  it("uses the counts message of the server as the session counters", () => {
    const s = ready();
    const counts = { statusFrames: { RADIO: 9, INTERNET: 4 }, beacons: { RADIO: 1, INTERNET: 2 }, acks: { RADIO: 0, INTERNET: 3 }, validStatusFrames: 13, discards: 5 };
    s.applyMessage({ type: "counts", counts });
    expect(s.getSnapshot().counts).toEqual(counts);
    s.applyMessage({ type: "counts", counts: { nope: 1 } as never });
    expect(s.getSnapshot().counts).toEqual(counts);
  });

  it("counts an ACK Frame ID once", () => {
    const s = ready();
    const ack = { type: "ack", callSign: "RM01", frameId: "RM01:00001:1", ticketId: 5, revision: 1, channel: "RADIO" } as const;
    s.applyMessage(ack);
    s.applyMessage({ ...ack, channel: "INTERNET" });
    expect(s.getSnapshot().counts.acks).toEqual({ RADIO: 1, INTERNET: 0 });
  });

  // Feature: radio-kiro, Property 8: Ingest is idempotent across channels and orders (dashboard side)
  it("counts and lists each Frame ID once for any order of repeated events", () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ n: fc.integer({ min: 0, max: 7 }), channel: fc.constantFrom<Channel>("RADIO", "INTERNET") }), { maxLength: 40 }),
        (events) => {
          const s = new FleetState({ now: () => T0 });
          s.applySnapshot(snapshot({ counts: { statusFrames: { RADIO: 0, INTERNET: 0 }, beacons: { RADIO: 0, INTERNET: 0 }, acks: { RADIO: 0, INTERNET: 0 }, validStatusFrames: 0, discards: 0 } }));
          const first = new Map<number, Channel>();
          for (const e of events) {
            if (!first.has(e.n)) first.set(e.n, e.channel);
            s.applyMessage({ type: "frame", frame: frame("DT01", e.n, T0 + e.n * 1000), channel: e.channel });
          }
          const v = s.getSnapshot();
          const expected = { RADIO: 0, INTERNET: 0 };
          for (const c of first.values()) expected[c] += 1;
          expect(v.frames).toHaveLength(first.size);
          expect(new Set(v.frames.map((f) => f.frameId)).size).toBe(first.size);
          expect(v.counts.statusFrames).toEqual(expected);
          expect(v.counts.validStatusFrames).toBe(first.size);
          for (const f of v.frames) expect(f.channel).toBe(first.get(Number(f.frameId.split(":")[1]))); // frame ids use seq
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe("FleetState beacons (Req 27.1, 27.2)", () => {
  const beacon = (n: number, lat: number, updated = true) => ({
    type: "beacon" as const, channel: "RADIO" as const, positionUpdated: updated,
    position: { frameId: frameId("DT01", n, 1000 + n), callSign: "DT01", lat, lon: -61.2, frameTs: iso(T0 + n * 1000), receivedAt: iso(T0 + n * 1000 + 300), lastStatus: 0 },
  });

  it("moves the marker and refreshes last seen without changing the status", () => {
    const s = ready();
    s.applyMessage(beacon(1, 10.7));
    const t = s.getSnapshot().trucks[0];
    expect(t.lastLat).toBe(10.7);
    expect(t.lastStatus).toBe(StatusCode.EN_ROUTE);
    expect(t.lastSeenMs).toBe(T0 + 1300);
    expect(s.getSnapshot().counts.beacons.RADIO).toBe(1);
    s.applyMessage(beacon(1, 10.9)); // duplicate
    expect(s.getSnapshot().trucks[0].lastLat).toBe(10.7);
    expect(s.getSnapshot().counts.beacons.RADIO).toBe(1);
  });

  it("keeps the position when the server says it was not updated", () => {
    const s = ready();
    s.applyMessage(beacon(2, 11.5, false));
    expect(s.getSnapshot().trucks[0].lastLat).toBe(10.5);
  });

  // Feature: radio-kiro, Property 10: Beacons and Ticket ACKs do not change operational state (dashboard side)
  it("never changes the status of a truck for any beacons", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer({ min: 1, max: 30 }), fc.double({ min: 10, max: 11, noNaN: true })), { maxLength: 30 }), (list) => {
        const s = ready();
        for (const [n, lat] of list) s.applyMessage(beacon(n, lat));
        expect(s.getSnapshot().trucks[0].lastStatus).toBe(StatusCode.EN_ROUTE);
      }),
      { numRuns: 100 },
    );
  });
});

describe("FleetState NO CONTACT (Req 28.8, 28.9, 46.6)", () => {
  it("sets and clears the flag and its alert, even before the truck appears", () => {
    const s = ready();
    s.applyMessage({ type: "noContact", callSign: "DT01", flag: true });
    expect(s.getSnapshot().trucks[0].noContact).toBe(true);
    expect(s.alerts.getSnapshot().active.map((a) => a.type)).toEqual(["NO_CONTACT"]);
    expect(s.getSnapshot().lastUpdateMs.map).toBe(T0);
    s.applyMessage({ type: "noContact", callSign: "DT01", flag: false });
    expect(s.getSnapshot().trucks[0].noContact).toBe(false);
    expect(s.alerts.getSnapshot().active).toHaveLength(0);
    s.applyMessage({ type: "noContact", callSign: "DT09", flag: true });
    s.applyMessage({ type: "frame", frame: frame("DT09", 1, T0), channel: "RADIO" });
    expect(s.getSnapshot().trucks.find((t) => t.callSign === "DT09")?.noContact).toBe(true);
  });

  it("seeds flags from the fleet list but keeps a flag set by a message", () => {
    const s = ready();
    s.applyMessage({ type: "noContact", callSign: "DT01", flag: false });
    s.seedNoContact([{ callSign: "DT01", noContact: true }, { callSign: "DT02", noContact: true }]);
    expect(s.getSnapshot().trucks[0].noContact).toBe(false);
    const s2 = ready();
    s2.seedNoContact([{ callSign: "DT01", noContact: true }]);
    expect(s2.getSnapshot().trucks[0].noContact).toBe(true);
  });
});

describe("FleetState pour, returned, demurrage, tickets and alerts (Req 36.14, 37.8, 38.9, 46.7)", () => {
  it("applies pour with its ticket, returned and demurrage messages", () => {
    const s = ready();
    s.applyMessage({ type: "pour", pour: { ticketId: 10482, pouredTenths: 60 }, ticket: { ticketId: 10482, revision: 1, deliveryState: "DELIVERED" } });
    s.applyMessage({ type: "pour", pour: { ticketId: 10482, pouredTenths: 55 }, ticket: { ticketId: 10482, revision: 1, deliveryState: "DELIVERED" } });
    s.applyMessage({ type: "returned", record: { ticketId: 10482, volumeTenths: 5 } });
    s.applyMessage({ type: "demurrage", event: { kind: "SITE", ticketId: 10482, chargeCents: 100 } });
    s.applyMessage({ type: "demurrage", event: { kind: "SITE", ticketId: 10482, chargeCents: 250 } });
    s.applyMessage({ type: "demurrage", event: { kind: "LOADING", callSign: "DT01", chargeCents: 400 } });
    const v = s.getSnapshot();
    expect(v.pours).toEqual([{ ticketId: 10482, pouredTenths: 55 }]);
    expect(v.tickets).toHaveLength(1);
    expect(v.returnedConcrete).toHaveLength(1);
    expect(v.demurrage.map((e) => e.chargeCents)).toEqual([250, 400]);
    expect(v.lastUpdateMs.volumes).toBe(T0);
  });

  it("keeps the highest ticket revision and raises UNDELIVERED until the state changes", () => {
    const s = ready();
    const t = (revision: number, deliveryState: string) => ({ ticketId: 77, revision, deliveryState, attemptCount: 5, ticketStatus: "SENT" });
    s.applyMessage({ type: "ticket", ticket: t(2, "UNDELIVERED") });
    s.applyMessage({ type: "ticket", ticket: t(1, "PENDING") });
    expect(s.getSnapshot().tickets[0].revision).toBe(2);
    const a = s.alerts.getSnapshot().active;
    expect(a).toHaveLength(1);
    expect(a[0].detail).toBe("Ticket 77 is undelivered after 5 attempts. Resend the ticket or call the driver.");
    s.applyMessage({ type: "ticket", ticket: t(2, "DELIVERED") });
    expect(s.alerts.getSnapshot().active).toHaveLength(0);
  });

  it("maps server alerts, acknowledged and resolved, and drops alerts missing from a new snapshot", () => {
    const s = ready();
    const alert = (status: string) => ({ id: 4, type: "LOW_STOCK", status, plantCode: "CONCRETE_PLANT_1", aggregate: "QUARTZITE", levelTenths: 80, thresholdTenths: 100, createdAt: iso(T0 - 1000) });
    s.applyMessage({ type: "alert", alert: alert("ACTIVE") });
    expect(s.alerts.getSnapshot().active[0].type).toBe("LOW_STOCK");
    s.applyMessage({ type: "alert", alert: alert("ACKNOWLEDGED") });
    expect(s.alerts.getSnapshot().acknowledged).toHaveLength(1);
    s.applyMessage({ type: "alert", alert: { ...alert("ACTIVE"), id: 5, type: "TONNAGE_REVIEW", callSign: "DT01" } });
    s.applyMessage({ type: "alert", alert: alert("RESOLVED") });
    expect(s.alerts.getSnapshot().acknowledged).toHaveLength(0);
    expect(s.alerts.getSnapshot().active).toHaveLength(1);
    s.applySnapshot(snapshot());
    expect(s.alerts.getSnapshot().active).toHaveLength(0);
  });

  it("raises NO_TX_STATION from the broadcast notice", () => {
    const s = ready();
    s.applyMessage({ type: "notice", code: "NO_TRANSMIT_STATION", message: "No Transmit Station is enabled. Enable one dashboard." });
    expect(s.alerts.getSnapshot().active.map((a) => a.type)).toEqual(["NO_TX_STATION"]);
    s.applyMessage({ type: "notice", code: "OTHER", message: "x" });
    expect(s.alerts.getSnapshot().active).toHaveLength(1);
  });

  it("applies inventory and tonnage messages", () => {
    const s = ready();
    s.applyMessage({ type: "inventory", plant: "CONCRETE_PLANT_1", aggregate: "QUARTZITE", level: 900 });
    s.applyMessage({ type: "tonnage", entry: { id: 1, tonnageTenths: 180 } });
    s.applyMessage({ type: "tonnage", entry: { id: 1, tonnageTenths: 190, corrected: true } });
    expect(s.getSnapshot().inventory).toHaveLength(1);
    expect(s.getSnapshot().inventory[0].levelTenths).toBe(900);
    expect(s.getSnapshot().tonnageToday).toEqual([{ id: 1, tonnageTenths: 190, corrected: true }]);
  });
});
