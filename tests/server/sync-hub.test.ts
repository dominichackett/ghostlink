import { describe, it, expect } from "vitest";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { initServices, resetServices } from "../../src/server/container";
import type { AgentEvent } from "../../src/server/agent/crew-agent";
import type { PourRecord } from "../../src/server/db/agent-repo";
import { SNAPSHOT_DEMURRAGE_LIMIT, SyncHub, type SyncClient } from "../../src/server/sync/sync-hub";
import type { ServerMessage } from "../../src/server/sync/messages";
import { VolumeReportService } from "../../src/server/reports/volume-report";
import { encodeTicketAckPayload } from "../../src/protocol/ticket-ack-payload";

import { encodeFrame } from "../../src/protocol/frame";
import { encodePourPayload } from "../../src/protocol/pour-payload";
import { encodeTicketRefPayload } from "../../src/protocol/ticket-ref-payload";
import { DestinationCode, SourceCode, StatusCode, type StatusCodeValue } from "../../src/protocol/types";
import { applyVolumeCorrection } from "../../src/server/agent/volume-corrections";
import { setDisposition } from "../../src/server/agent/returned-concrete";
const T = new Date("2024-03-10T15:00:00Z");
const OFFSET = -240;

function setup() {
  const repo = new InMemoryRepo();
  const listeners = new Set<(e: AgentEvent) => void>();
  const hub = new SyncHub({
    repo,
    volumeReport: new VolumeReportService(repo, () => OFFSET),
    subscribe: (l) => (listeners.add(l), () => void listeners.delete(l)),
    getOffsetMinutes: () => OFFSET,
    now: () => T,
  });
  const publish = async (...events: AgentEvent[]) => {
    for (const e of events) for (const l of [...listeners]) l(e);
    await hub.flush();
  };
  return { repo, hub, publish, listeners };
}

function client(opts: { failAfter?: number } = {}) {
  const messages: ServerMessage[] = [];
  let closed = 0;
  const c: SyncClient = {
    send(m) {
      if (m.type === "hello") return; // covered in sync-transport.test.ts
      if (opts.failAfter !== undefined && messages.length >= opts.failAfter) throw new Error("socket closed");
      messages.push(m);
    },
    close: () => void closed++,
  };
  return { c, messages, closes: () => closed };
}

const frame = (frameId: string, extra: object = {}) => ({
  frameId, callSign: "DUMP-01", status: 0xa1, sourceCode: 1, destCode: 2, lat: 10.5, lon: -61.4, seq: 1,
  frameTs: T, channel: "RADIO" as const, receivedAt: T, raw: Buffer.from([1, 2, 3]), ...extra,
});

describe("SyncHub snapshot (Req 7.3, 39.5)", () => {
  it("sends the snapshot first, then events that arrived while it was being built", async () => {
    const { repo, hub, publish } = setup();
    await repo.upsertTruck({ callSign: "DUMP-01", vehicleClass: "DUMP", lastSeenAt: T });
    await repo.addInventory("CONCRETE_PLANT_1", "LIMESTONE", 70, T);
    const a = await repo.insertAlert({ type: "LOW_STOCK", plantCode: "CONCRETE_PLANT_1", aggregate: "LIMESTONE", createdAt: T });
    const b = await repo.insertAlert({ type: "LOW_STOCK", plantCode: "CONCRETE_PLANT_1", aggregate: "QUARTZITE", createdAt: T });
    await repo.updateAlert(b, { status: "RESOLVED" });

    const x = client();
    const attaching = hub.attach(x.c);
    await publish({ type: "noContact", callSign: "DUMP-01", flag: true });
    await attaching;

    expect(x.messages.map((m) => m.type)).toEqual(["snapshot", "noContact"]);
    const s = x.messages[0] as Extract<ServerMessage, { type: "snapshot" }>;
    expect(s.fleet).toHaveLength(1);
    expect(s.fleet[0]).toMatchObject({ callSign: "DUMP-01", lastSeenAt: T.toISOString() });
    expect(s.inventory).toEqual([expect.objectContaining({ plantCode: "CONCRETE_PLANT_1", levelTenths: 70 })]);
    expect(s.alerts.map((r) => r.id)).toEqual([a]);
    expect(s.volumeSummaryToday).toMatchObject({ day: "2024-03-10", siteDemurrageCents: 0 });
    expect(s.counts.discards).toBe(0);
    expect(s.tickets).toEqual([]);
  });
});

describe("SyncHub snapshot returned concrete list (Req 37.4, 37.5, 37.8)", () => {
  it("lists the Returned Concrete Records with their Disposition so the RETURNED tab survives a reload", async () => {
    const { repo, hub } = setup();
    expect((await hub.snapshot()).returnedConcrete).toEqual([]);
    const a = await repo.upsertReturnedConcrete({ ticketId: 31, plantCode: "CONCRETE_PLANT_2", volumeTenths: 10, reasonCode: 1, returnedAt: T });
    await repo.upsertReturnedConcrete({ ticketId: 32, plantCode: "UNASSIGNED", volumeTenths: 25, reasonCode: 2, returnedAt: T });
    await repo.upsertReturnedConcrete({ ticketId: 31, disposition: "WASTED", dispositionBy: "A. Ramdeen", dispositionAt: T });
    const s = await hub.snapshot();
    expect(s.returnedConcrete).toHaveLength(2);
    expect(s.returnedConcrete).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: a.id, ticketId: 31, plantCode: "CONCRETE_PLANT_2", volumeTenths: 10, reasonCode: 1, returnedAt: T.toISOString(),
        disposition: "WASTED", dispositionBy: "A. Ramdeen", dispositionAt: T.toISOString(),
      }),
      expect.objectContaining({ ticketId: 32, plantCode: "UNASSIGNED", volumeTenths: 25, disposition: "PENDING", dispositionBy: null }),
    ]));
  });
});

describe("SyncHub snapshot demurrage list (Req 9.6, 9.8)", () => {
  it("lists loading and Site Demurrage events so the billing log survives a reload", async () => {
    const { repo, hub } = setup();
    await repo.insertDemurrage({
      frameId: "E1", callSign: "DUMP-01", loadingSite: "Tapana Quarry", freeMinutes: 60, waitSeconds: 4530,
      excessMinutes: 16, chargeCents: 8000, createdAt: T,
    });
    await repo.upsertSiteDemurrage({
      ticketId: 10482, callSign: "MIX-01", loadingSite: "Couva Pour Site", freeMinutes: 30, waitSeconds: 2400,
      excessMinutes: 10, chargeCents: 5000, at: T,
    });
    const s = await hub.snapshot();
    expect(s.demurrage).toHaveLength(2);
    expect(s.demurrage[0]).toMatchObject({ kind: "LOADING", callSign: "DUMP-01", chargeCents: 8000, createdAt: T.toISOString() });
    expect(s.demurrage[1]).toMatchObject({ kind: "SITE", ticketId: 10482, loadingSite: "Couva Pour Site", chargeCents: 5000 });
  });

  it("sends an empty list when there are no events and keeps only the newest events", async () => {
    const { repo, hub } = setup();
    expect((await hub.snapshot()).demurrage).toEqual([]);
    for (let i = 0; i < SNAPSHOT_DEMURRAGE_LIMIT + 5; i++) {
      await repo.insertDemurrage({
        frameId: `E${i}`, callSign: "DUMP-01", loadingSite: "Tapana Quarry", freeMinutes: 60, waitSeconds: 3700,
        excessMinutes: 1, chargeCents: 100 + i, createdAt: T,
      });
    }
    const s = await hub.snapshot();
    expect(s.demurrage).toHaveLength(SNAPSHOT_DEMURRAGE_LIMIT);
    expect((s.demurrage[SNAPSHOT_DEMURRAGE_LIMIT - 1] as { chargeCents: number }).chargeCents).toBe(100 + SNAPSHOT_DEMURRAGE_LIMIT + 4);
  });
});

describe("SyncHub event mapping (Req 7.2, 7.7, 7.8, 36.14, 37.8)", () => {
  it("maps status, beacon and ack events with the Channel of first receipt and updates counts", async () => {
    const { repo, hub, publish } = setup();
    await repo.insertFrame(frame("F1", { channel: "INTERNET" }));
    await repo.insertPosition({
      frameId: "B1", callSign: "DUMP-01", lat: 10, lon: -61, speedKmh: 30, headingDeg: 90, lastStatus: 0xa1,
      sourceCode: 1, destCode: 2, frameTs: T, channel: "RADIO", receivedAt: T,
    });
    await repo.insertFrame(frame("A1", { status: 0xc1, payload: encodeTicketAckPayload({ ticketId: 7, revision: 2 }) }));
    const x = client();
    await hub.attach(x.c);

    await publish(
      { type: "status", callSign: "DUMP-01", frameId: "F1", status: 0xa1, channel: "INTERNET" },
      { type: "beacon", callSign: "DUMP-01", frameId: "B1", channel: "RADIO", positionUpdated: true },
      { type: "ack", callSign: "DUMP-01", frameId: "A1", channel: "RADIO" },
    );

    const got = x.messages.slice(1);
    expect(got.map((m) => m.type)).toEqual(["frame", "counts", "beacon", "counts", "ack", "counts"]);
    expect(got[0]).toMatchObject({ channel: "INTERNET", frame: { frameId: "F1", frameTs: T.toISOString() } });
    expect((got[0] as { frame: object }).frame).not.toHaveProperty("raw");
    expect(got[2]).toMatchObject({ channel: "RADIO", positionUpdated: true, position: { frameId: "B1" } });
    expect(got[4]).toMatchObject({ ticketId: 7, revision: 2, channel: "RADIO" });
    expect(hub.getCounts()).toMatchObject({
      statusFrames: { RADIO: 0, INTERNET: 1 }, beacons: { RADIO: 1, INTERNET: 0 }, acks: { RADIO: 1, INTERNET: 0 },
      validStatusFrames: 1, discards: 0,
    });
  });

  it("maps the remaining event types to their messages", async () => {
    const { repo, hub, publish } = setup();
    await repo.insertTicket({
      ticketId: 5, revision: 1, callSign: "MIX-01", customer: "Acme", jobSite: "Site", createdAt: T,
    } as never);
    const alertId = await repo.insertAlert({ type: "LOW_STOCK", plantCode: "CONCRETE_PLANT_1", aggregate: "LIMESTONE", createdAt: T });
    const tonnageLogId = await repo.insertTonnageLog({
      dumpFrameId: "D1", callSign: "DUMP-01", sourceCode: 1, destCode: 2, aggregate: "LIMESTONE", tonnageTenths: 185,
      tonnageSource: "ENTERED", lat: 0, lon: 0, ts: T,
    });
    const x = client();
    await hub.attach(x.c);

    await publish(
      { type: "ticket", ticketId: 5, ticketStatus: "SENT" },
      { type: "tonnage", callSign: "DUMP-01", tonnageLogId, tonnageTenths: 185, source: "ENTERED" },
      { type: "inventory", plantCode: "CONCRETE_PLANT_1", aggregate: "LIMESTONE", levelTenths: 70 },
      { type: "pour", pour: { ticketId: 5, callSign: "MIX-01", orderedTenths: 60, arrivedAt: T } as unknown as PourRecord },
      {
        type: "returned", id: 1, ticketId: 5, plantCode: "CONCRETE_PLANT_1", volumeTenths: 10, reasonCode: 1,
        returnedAt: T, disposition: "PENDING", dispositionBy: null, dispositionAt: null,
      },
      { type: "demurrage", callSign: "DUMP-01", loadingSite: "Q1", freeMinutes: 15, waitSeconds: 1200, excessMinutes: 5, chargeCents: 500 },
      { type: "demurrage", callSign: "MIX-01", loadingSite: "S", freeMinutes: 30, waitSeconds: 2400, excessMinutes: 10, chargeCents: 900, ticketId: 5 },
      { type: "alert", alertType: "LOW_STOCK", alertId },
      { type: "alertAck", alertType: "LOW_STOCK", alertId },
      { type: "noContact", callSign: "DUMP-01", flag: false },
    );

    const m = x.messages.slice(1) as Array<Record<string, any>>;
    expect(m.map((e) => e.type)).toEqual([
      "ticket", "tonnage", "inventory", "pour", "returned", "demurrage", "demurrage", "alert", "alert", "noContact",
    ]);
    expect(m[0].ticket).toMatchObject({ ticketId: 5 });
    expect(m[1].entry).toMatchObject({ id: tonnageLogId, tonnageTenths: 185, ts: T.toISOString() });
    expect(m[2]).toMatchObject({ plant: "CONCRETE_PLANT_1", aggregate: "LIMESTONE", level: 70 });
    expect(m[3]).toMatchObject({ pour: { ticketId: 5, arrivedAt: T.toISOString() }, ticket: { ticketId: 5 } });
    expect(m[4].record).toMatchObject({ ticketId: 5, volumeTenths: 10, disposition: "PENDING", returnedAt: T.toISOString() });
    expect(m[5].event).toMatchObject({ kind: "LOADING", chargeCents: 500 });
    expect(m[6].event).toMatchObject({ kind: "SITE", ticketId: 5, chargeCents: 900 });
    expect(m[7].alert).toMatchObject({ id: alertId });
    expect(m[9]).toMatchObject({ callSign: "DUMP-01", flag: false });
  });

  it("counts decoder discards from clients and broadcasts the counts (Req 6.6)", async () => {
    const { hub } = setup();
    const x = client();
    const y = client();
    const session = await hub.attach(x.c);
    await hub.attach(y.c);
    session.receive({ type: "decoder.discard", reason: "crc" });
    expect(hub.getCounts().discards).toBe(1);
    expect(y.messages.at(-1)).toMatchObject({ type: "counts", counts: { discards: 1 } });
  });
});

describe("SyncHub fan-out and failures (Req 7.5)", () => {
  it("delivers each event to 12 clients", async () => {
    const { hub, publish } = setup();
    const xs = Array.from({ length: 12 }, client);
    for (const x of xs) await hub.attach(x.c);
    await publish({ type: "noContact", callSign: "DUMP-01", flag: true });
    expect(xs.every((x) => x.messages.map((m) => m.type).join() === "snapshot,noContact")).toBe(true);
  });

  it("removes and closes a failing client without affecting the others or the publisher", async () => {
    const { hub, publish } = setup();
    const bad = client({ failAfter: 1 });
    const good = client();
    await hub.attach(bad.c);
    await hub.attach(good.c);
    await publish({ type: "noContact", callSign: "A", flag: true }, { type: "noContact", callSign: "B", flag: true });
    expect(bad.closes()).toBe(1);
    expect(hub.clientCount).toBe(1);
    expect(good.messages.map((m) => m.type)).toEqual(["snapshot", "noContact", "noContact"]);
  });

  it("detach removes a client without calling its close hook", async () => {
    const { hub } = setup();
    const x = client();
    (await hub.attach(x.c)).detach();
    expect(hub.clientCount).toBe(0);
    expect(x.closes()).toBe(0);
  });
});

describe("SyncHub Transmit Station and Driver Presence (Req 32.8)", () => {
  it("keeps one station, disables the previous one with a notice, and routes tx messages to it only", async () => {
    const { hub } = setup();
    const a = client();
    const b = client();
    const sa = await hub.attach(a.c);
    const sb = await hub.attach(b.c);
    expect(hub.enableStation(sa.id)).toBe(true);
    sa.receive({ type: "station.state", audioGranted: true });
    expect(hub.getStation()).toEqual({ sessionId: sa.id, audioGranted: true });

    const reports: string[] = [];
    hub.onStationReport((r) => reports.push(r.type));
    hub.enableStation(sb.id);
    expect(a.messages.at(-1)).toMatchObject({ type: "notice", code: "STATION_DISABLED" });
    expect(hub.getStation()).toEqual({ sessionId: sb.id, audioGranted: false });

    expect(hub.sendToStation({ type: "tx.cmd", attemptId: 1, frames: [] })).toBe(true);
    expect(b.messages.at(-1)).toMatchObject({ type: "tx.cmd" });
    expect(a.messages.some((m) => m.type === "tx.cmd")).toBe(false);

    sa.receive({ type: "tx.done", attemptId: 1 }); // not the station
    sb.receive({ type: "tx.done", attemptId: 1 });
    expect(reports).toEqual(["tx.done"]);

    sb.detach();
    expect(hub.getStation()).toBeUndefined();
    expect(hub.sendToStation({ type: "tx.cmd", attemptId: 2, frames: [] })).toBe(false);
  });

  it("tells each client its own role toward the Transmit Station and never sends a session id (Req 32.8, 32.10)", async () => {
    const { hub } = setup();
    const a = client();
    const b = client();
    const sa = await hub.attach(a.c);
    const sb = await hub.attach(b.c);
    const roles = (c: ReturnType<typeof client>) => c.messages.filter((m) => m.type === "station").map((m) => (m as { role: string }).role);
    expect(roles(a)).toEqual([]); // no station yet: clients start as `none`
    hub.enableStation(sa.id);
    expect(roles(a)).toEqual(["this-browser"]);
    expect(roles(b)).toEqual(["other-browser"]);
    hub.enableStation(sb.id);
    expect(roles(a)).toEqual(["this-browser", "other-browser"]);
    expect(roles(b)).toEqual(["other-browser", "this-browser"]);
    expect(a.messages.at(-1)).toMatchObject({ type: "notice", code: "STATION_DISABLED" });
    expect(JSON.stringify([...a.messages, ...b.messages])).not.toContain(sa.id + `"`);
    hub.disableStation(sb.id);
    expect(roles(a).at(-1)).toBe("none");
    expect(roles(b).at(-1)).toBe("none");
    hub.enableStation(sa.id);
    sa.detach(); // the station closes its browser
    expect(roles(b).at(-1)).toBe("none");
  });

  it("sends the current role to a client that attaches while a station is enabled", async () => {
    const { hub } = setup();
    const a = client();
    const sa = await hub.attach(a.c);
    hub.enableStation(sa.id);
    const late = client();
    await hub.attach(late.c);
    expect(late.messages.map((m) => m.type)).toEqual(["snapshot", "station"]);
    expect(late.messages.at(-1)).toMatchObject({ role: "other-browser" });
  });

  it("reports presence for an open SSE stream or a recent poll", () => {
    const { hub } = setup();
    expect(hub.hasPresence("MIX-01")).toBe(false);
    const close = hub.openPresence("MIX-01");
    expect(hub.hasPresence("MIX-01")).toBe(true);
    close();
    expect(hub.hasPresence("MIX-01")).toBe(false);
    hub.recordPoll("MIX-01", new Date(T.getTime() - 29_000)); // default poll interval 15 s, window 30 s
    expect(hub.hasPresence("MIX-01", T)).toBe(true);
    expect(hub.hasPresence("MIX-01", new Date(T.getTime() + 2_000))).toBe(false);
  });
});

describe("SyncHub shutdown", () => {
  it("unsubscribes from events and closes every client", async () => {
    const { hub, listeners, publish } = setup();
    const x = client();
    await hub.attach(x.c);
    hub.close();
    expect(listeners.size).toBe(0);
    expect(x.closes()).toBe(1);
    await publish({ type: "noContact", callSign: "A", flag: true });
    expect(x.messages.map((m) => m.type)).toEqual(["snapshot"]);
  });

  it("is registered in the container, receives published events, and closes on shutdown", async () => {
    resetServices();
    const services = await initServices({ configOptions: { snapshotPath: null } });
    try {
      services.registerIngest({ repo: new InMemoryRepo(), probe: async () => {} });
      services.registerSync({ log: () => {} });
      const x = client();
      await services.sync!.attach(x.c);
      services.publishEvents([{ type: "noContact", callSign: "A", flag: true }]);
      await services.sync!.flush();
      expect(x.messages.map((m) => m.type)).toEqual(["snapshot", "noContact"]);
      services.shutdown();
      expect(x.closes()).toBe(1);
    } finally {
      resetServices();
    }
  });
});

describe("SyncHub broadcast latency (Req 7.5)", () => {
  it("delivers one event to 10 clients within 150 ms of publish", async () => {
    const { hub, publish } = setup();
    const arrivals: number[] = [];
    const clients = Array.from({ length: 10 }, () => {
      const c: SyncClient = {
        send(m) {
          if (m.type === "noContact") arrivals.push(performance.now());
        },
      };
      return c;
    });
    for (const c of clients) await hub.attach(c);
    const start = performance.now();
    await publish({ type: "noContact", callSign: "DUMP-01", flag: true });
    expect(arrivals).toHaveLength(10);
    expect(Math.max(...arrivals) - start).toBeLessThan(150);
  });
});
describe("SyncHub with the real container wiring (Req 7.2, 7.3, 7.6, 32.8, 36.14, 37.8, 38.9)", () => {
  const TS = Math.floor(Date.now() / 1000);
  let seq = 0;
  const mixFrame = (status: StatusCodeValue, payload: Uint8Array) =>
    encodeFrame({
      callSign: "MIX-01", source: SourceCode.TAPANA_QTZ, destination: DestinationCode.CONCRETE_PLANT_1,
      status, lat: 10.5, lon: -61.5, timestamp: TS, seq: ++seq,
    }, payload);
  const ticketInput = {
    callSign: "MIX-01", customer: "Acme Builders", jobSite: "Chaguanas Site", siteLat: 10.5, siteLon: -61.4,
    mixDesign: "M25", volumeM3: 6, batchTime: "2025-01-01T08:30:00Z", notes: "Gate B",
  };
  async function wire() {
    resetServices();
    const services = await initServices({ configOptions: { snapshotPath: null } });
    const repo = new InMemoryRepo();
    services.registerIngest({ repo, probe: async () => {}, log: () => {} });
    services.registerSync({ log: () => {} });
    const sync = services.sync!;
    const createTicket = async () => {
      const r = await services.tickets!.create(ticketInput);
      if (!r.ok) throw new Error(JSON.stringify(r));
      return r.value.ticketId;
    };
    const ingest = async (bytes: Uint8Array, channel: "RADIO" | "INTERNET") => {
      const r = await services.ingest!.ingest(bytes, channel, new Date());
      await sync.flush();
      return r;
    };
    return { services, repo, sync, createTicket, ingest };
  }
  const types = (xs: ServerMessage[], from = 0) => xs.slice(from).map((m) => m.type);
  it("sends the snapshot first, tags the first-receipt Channel and emits nothing for a duplicate", async () => {
    const { sync, createTicket, ingest } = await wire();
    try {
      const id = await createTicket();
      const x = client();
      await sync.attach(x.c);
      const bytes = mixFrame(StatusCode.ARRIVED_ON_SITE, encodeTicketRefPayload({ ticketId: id, revision: 1 }));
      expect(await ingest(bytes, "INTERNET")).toMatchObject({ ok: true, outcome: "accepted" });
      const n = x.messages.length;
      expect(x.messages[0]!.type).toBe("snapshot");
      const first = x.messages.filter((m) => m.type === "frame");
      expect(first).toHaveLength(1);
      expect(first[0]).toMatchObject({ channel: "INTERNET" });
      expect(await ingest(bytes, "RADIO")).toMatchObject({ ok: true, outcome: "duplicate" });
      expect(x.messages).toHaveLength(n);
    } finally {
      resetServices();
    }
  });
  it("snapshot carries a created ticket, pours, returned concrete and the daily volume summary", async () => {
    const { services, sync, createTicket, ingest } = await wire();
    try {
      const a = await createTicket();
      const b = await createTicket();
      await ingest(mixFrame(StatusCode.POUR_COMPLETE, encodePourPayload({ ticketId: a, revision: 1, pouredTenths: 60, returnedTenths: 0, reasonCode: 0, signee: "Sam" })), "RADIO");
      await ingest(mixFrame(StatusCode.POUR_COMPLETE, encodePourPayload({ ticketId: b, revision: 1, pouredTenths: 50, returnedTenths: 10, reasonCode: 1, signee: "Sam" })), "RADIO");
      await ingest(mixFrame(StatusCode.RETURNED_TO_PLANT, encodeTicketRefPayload({ ticketId: b, revision: 1 })), "RADIO");
      const x = client();
      await sync.attach(x.c);
      const s = x.messages[0] as Extract<ServerMessage, { type: "snapshot" }>;
      expect(s.tickets.map((t) => (t as { ticketId: number }).ticketId).sort()).toEqual([a, b].sort());
      expect(s.pours.map((p) => (p as { ticketId: number }).ticketId).sort()).toEqual([a, b].sort());
      expect(s.returnedConcrete).toEqual([expect.objectContaining({ ticketId: b, volumeTenths: 10, disposition: "PENDING" })]);
      expect(s.volumeSummaryToday).toEqual(JSON.parse(JSON.stringify(await services.volumeReport!.summaryForDay(new Date()))));
      expect(s.volumeSummaryToday).toMatchObject({ totals: { pours: 2, pouredTenths: 110, returnedTenths: 10 } });
    } finally {
      resetServices();
    }
  });
  it("a 0xD2 frame, a Volume Correction and a Disposition each produce one pour or returned message", async () => {
    const { services, repo, sync, createTicket, ingest } = await wire();
    try {
      const a = await createTicket();
      const b = await createTicket();
      const x = client();
      await sync.attach(x.c);
      // 0xD2 with nothing returned: one pour message. A repeat on the other Channel adds none.
      const d2a = mixFrame(StatusCode.POUR_COMPLETE, encodePourPayload({ ticketId: a, revision: 1, pouredTenths: 60, returnedTenths: 0, reasonCode: 0, signee: "Sam" }));
      await ingest(d2a, "RADIO");
      expect(x.messages.filter((m) => m.type === "pour")).toHaveLength(1);
      expect(x.messages.filter((m) => m.type === "returned")).toHaveLength(0);
      await ingest(d2a, "INTERNET");
      expect(x.messages.filter((m) => m.type === "pour")).toHaveLength(1);
      // 0xD2 with returned concrete: one more pour message.
      await ingest(mixFrame(StatusCode.POUR_COMPLETE, encodePourPayload({ ticketId: b, revision: 1, pouredTenths: 50, returnedTenths: 10, reasonCode: 1, signee: "Sam" })), "RADIO");
      expect(x.messages.filter((m) => m.type === "pour")).toHaveLength(2);
      expect(x.messages.filter((m) => m.type === "returned")).toHaveLength(0);
      // 0xD3 return to plant: one returned message.
      await ingest(mixFrame(StatusCode.RETURNED_TO_PLANT, encodeTicketRefPayload({ ticketId: b, revision: 1 })), "RADIO");
      expect(x.messages.filter((m) => m.type === "returned")).toHaveLength(1);
      // Volume Correction: one pour message, none for an unchanged repeat of the same Correction ID.
      const mark = x.messages.length;
      const r = await applyVolumeCorrection({ repo, config: services.config }, {
        correctionId: "c-sync-1", ticketId: a, newPouredTenths: 55, newReturnedTenths: 0, dispatcher: "Dee",
      });
      if (!r.ok) throw new Error(JSON.stringify(r));
      services.publishEvents(r.events);
      await sync.flush();
      expect(types(x.messages, mark)).toEqual(["pour"]);
      expect(x.messages.at(-1)).toMatchObject({ type: "pour", pour: { ticketId: a, pouredTenths: 55 } });
      // Disposition: one returned message.
      const [rec] = await repo.listReturnedConcrete({ limit: 10 });
      const mark2 = x.messages.length;
      const d = await setDisposition({ repo }, { id: rec!.id, disposition: "WASTED", dispatcher: "Dee" });
      if (!d.ok) throw new Error(JSON.stringify(d));
      services.publishEvents(d.events);
      await sync.flush();
      expect(types(x.messages, mark2)).toEqual(["returned"]);
      expect(x.messages.at(-1)).toMatchObject({ type: "returned", record: { id: rec!.id, disposition: "WASTED" } });
    } finally {
      resetServices();
    }
  });
});
