import "fake-indexeddb/auto";import "fake-indexeddb/auto";

import { describe, expect, it } from "vitest";
import { FrameAssembler, type AssembledFrame } from "../../src/driver/frame-assembler";
import type { FixSource } from "../../src/driver/geo-service";
import { IndexedDbStorage, MemoryStorage, Outbox, type OutboxStorage } from "../../src/driver/outbox";
import { PourEntryStore, pourPrefill } from "../../src/driver/pour-entry-store";
import { SessionStore } from "../../src/driver/session-store";
import { TicketRefStore, pourTargetOf, ticketRefFor } from "../../src/driver/ticket-ref-store";
import { TicketReceiver, type DeliveryTicket } from "../../src/driver/ticket-receiver";
import { parseFrame } from "../../src/protocol/frame";
import { ReturnReason } from "../../src/protocol/return-reasons";
import { StatusCode } from "../../src/protocol/types";
import { memoryStorage } from "./memory-storage";

const NOW = 1_700_000_000_000;
const CS = "RM-07";
const SITES = { CONCRETE_PLANT_1: { name: "Plant 1", lat: 10.6, lon: -61.4 } };
const ROUTE = { source: 0x01, destination: 0x20 };

const row = (ticketId: number, revision: number, over: Partial<DeliveryTicket> = {}): DeliveryTicket => ({
  ticketId,
  revision,
  action: "ISSUE",
  callSign: CS,
  customer: "Acme Builders",
  jobSite: "Chaguanas Block 4",
  siteLat: 10.5,
  siteLon: -61.25,
  mixDesign: "C25",
  volumeTenths: 60,
  batchTime: "2023-11-14T22:13:20.000Z",
  notes: "",
  ...over,
});

function setup(storage: OutboxStorage = new MemoryStorage(), clock = { t: NOW }) {
  const outbox = new Outbox({ storage, now: () => clock.t, staleBeaconAgeSec: () => 60 });
  const session = new SessionStore(memoryStorage());
  session.setCallSign(CS);
  session.setRoute(ROUTE);
  const geo: FixSource = { getFix: async () => null, latestFix: () => null, isStale: () => true };
  const assembler = new FrameAssembler({ session, geo, now: () => clock.t });
  const sent: AssembledFrame[] = [];
  const selector = { send: async (f: AssembledFrame) => void sent.push(f), reachable: async () => false };
  // The store provides the receiver hooks, and the receiver provides the Active Ticket: bind late.
  let store!: TicketRefStore;
  const rx = new TicketReceiver({
    outbox,
    assembler,
    selector,
    callSign: () => CS,
    now: () => clock.t,
    timers: { setTimeout: () => 0, clearTimeout: () => undefined },
    isOnline: () => false,
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
    createEventSource: () => {
      throw new Error("no SSE in this test");
    },
    pollIntervalSec: () => 15,
    reassemblyTimeoutSec: () => 600,
    onDisplay: (t) => store.onDisplay(t),
    onCancel: (t, i) => store.onCancel(t, i),
  });
  const pourEntries = new PourEntryStore({ outbox });
  store = new TicketRefStore({ outbox, tickets: rx, pourEntries, assembler, selector });
  const deliver = async (t: DeliveryTicket) => {
    clock.t += 1000;
    rx.onInternetTicket(t);
    await rx.idle();
  };
  const entry = (ticketId: number, revision: number, over = {}) => ({
    ticketId,
    revision,
    pouredTenths: 60,
    returnedTenths: 0,
    reasonCode: ReturnReason.NONE,
    signee: "J. Ramkissoon",
    ...over,
  });
  return { storage, outbox, rx, store, pourEntries, assembler, sent, deliver, entry, clock };
}

const payloadOf = (f: AssembledFrame) => {
  const r = parseFrame(f.bytes, { mode: "ingest" });
  if (!r.ok) throw new Error("bad frame");
  return r.body.payload as { ticketId: number; revision: number };
};

describe("pure rules", () => {
  const a = { ticketId: 5, revision: 2 };
  const l = { ticketId: 4, revision: 1 };
  it("0xD0 and 0xD1 carry the Active Ticket, 0xD3 the Last Poured Ticket", () => {
    expect(ticketRefFor(StatusCode.ARRIVED_ON_SITE, a, l)).toEqual(a);
    expect(ticketRefFor(StatusCode.POUR_STARTED, a, l)).toEqual(a);
    expect(ticketRefFor(StatusCode.RETURNED_TO_PLANT, a, l)).toEqual(l);
  });
  it("is null (0/0) when the corresponding ticket does not exist", () => {
    expect(ticketRefFor(StatusCode.ARRIVED_ON_SITE, null, l)).toBeNull();
    expect(ticketRefFor(StatusCode.POUR_STARTED, undefined, l)).toBeNull();
    expect(ticketRefFor(StatusCode.RETURNED_TO_PLANT, a, null)).toBeNull();
  });
  it("pour target is the Active Ticket, else the Last Poured Ticket", () => {
    expect(pourTargetOf(a, l)).toEqual(a);
    expect(pourTargetOf(null, l)).toEqual(l);
    expect(pourTargetOf(null, null)).toBeNull();
  });
  it("pourPrefill uses the persisted entry, else ticket volume with default returned", () => {
    expect(pourPrefill(null, 60)).toMatchObject({ pouredTenths: 60, returnedTenths: 0, signee: "", persisted: false });
    const e = { ticketId: 5, revision: 2, pouredTenths: 50, returnedTenths: 10, reasonCode: 2, signee: "A" };
    expect(pourPrefill(e, 60)).toEqual({ pouredTenths: 50, returnedTenths: 10, reasonCode: 2, signee: "A", persisted: true });
  });
});

describe("event table", () => {
  it("ticket displayed: Active Ticket replaced, Last Poured unchanged", async () => {
    const t = setup();
    await t.store.init();
    await t.deliver(row(1, 1));
    expect(t.store.activeTicket()?.ticketId).toBe(1);
    await t.store.confirmPour(t.entry(1, 1));
    await t.deliver(row(2, 1));
    expect(t.store.activeTicket()?.ticketId).toBe(2);
    expect(t.store.lastPouredTicket()).toEqual({ ticketId: 1, revision: 1 });
    await t.deliver(row(2, 2));
    expect(t.store.refFor(StatusCode.POUR_STARTED)).toEqual({ ticketId: 2, revision: 2 });
    expect(t.store.lastPouredTicket()).toEqual({ ticketId: 1, revision: 1 });
  });

  it("cancellation of the Active Ticket: cleared, destination restored, notice data, Last Poured unchanged", async () => {
    const t = setup();
    await t.store.init();
    await t.deliver(row(1, 1));
    await t.store.confirmPour(t.entry(1, 1));
    await t.deliver(row(2, 1));
    expect(t.store.destination(ROUTE, SITES)?.kind).toBe("ACTIVE_TICKET");
    await t.deliver(row(2, 2, { action: "CANCEL" }));
    expect(t.store.activeTicket()).toBeNull();
    expect(t.store.refFor(StatusCode.ARRIVED_ON_SITE)).toBeNull();
    expect(t.store.destination(ROUTE, SITES)).toMatchObject({ kind: "ROUTE", name: "Plant 1" });
    expect(t.store.cancelNotice()).toMatchObject({ ticketId: 2, customer: "Acme Builders", jobSite: "Chaguanas Block 4" });
    expect(t.store.lastPouredTicket()).toEqual({ ticketId: 1, revision: 1 });
    t.store.dismissCancelNotice();
    expect(t.store.cancelNotice()).toBeNull();
  });

  it("cancellation of a ticket that is not active leaves the Active Ticket and gives no notice", async () => {
    const t = setup();
    await t.store.init();
    await t.deliver(row(1, 1));
    await t.deliver(row(2, 1));
    await t.deliver(row(1, 2, { action: "CANCEL" }));
    expect(t.store.activeTicket()?.ticketId).toBe(2);
    expect(t.store.cancelNotice()).toBeNull();
  });

  it("Pour Complete confirmed: entry stored, Active cleared, destination restored, Last Poured set", async () => {
    const t = setup();
    await t.store.init();
    await t.deliver(row(7, 3));
    await t.store.confirmPour(t.entry(7, 3, { pouredTenths: 55, returnedTenths: 5, reasonCode: 2 }));
    expect(t.store.activeTicket()).toBeNull();
    expect(t.store.destination(ROUTE, SITES)?.kind).toBe("ROUTE");
    expect(t.store.lastPouredTicket()).toEqual({ ticketId: 7, revision: 3 });
    expect(await t.outbox.getLastPoured()).toEqual({ ticketId: 7, revision: 3 });
    expect(await t.pourEntries.get(7)).toMatchObject({ pouredTenths: 55, returnedTenths: 5, reasonCode: 2 });
    expect(t.store.refFor(StatusCode.RETURNED_TO_PLANT)).toEqual({ ticketId: 7, revision: 3 });
    expect(t.store.refFor(StatusCode.ARRIVED_ON_SITE)).toBeNull();
  });

  it("a duplicate of the poured revision does not make it the Active Ticket again", async () => {
    const t = setup();
    await t.store.init();
    await t.deliver(row(7, 3));
    await t.store.confirmPour(t.entry(7, 3));
    await t.deliver(row(7, 3));
    expect(t.store.activeTicket()).toBeNull();
  });

  it("confirm with no ticket (0/0) stores nothing and changes nothing", async () => {
    const t = setup();
    await t.store.init();
    await t.store.confirmPour(t.entry(0, 0, { pouredTenths: 0, signee: "" }));
    expect(t.store.lastPouredTicket()).toBeNull();
    expect(await t.pourEntries.get(0)).toBeNull();
  });

  it("RETURNED_TO_PLANT passed to the Transport Selector: Last Poured cleared, Active unchanged", async () => {
    const t = setup();
    await t.store.init();
    await t.deliver(row(1, 1));
    await t.store.confirmPour(t.entry(1, 1));
    await t.deliver(row(2, 1));
    const f = await t.store.sendTicketRef(StatusCode.RETURNED_TO_PLANT);
    expect(payloadOf(f)).toMatchObject({ ticketId: 1, revision: 1 });
    expect(t.sent.at(-1)).toEqual(f);
    expect(t.store.lastPouredTicket()).toBeNull();
    expect(await t.outbox.getLastPoured()).toBeNull();
    expect(t.store.activeTicket()?.ticketId).toBe(2);
    const again = await t.store.sendTicketRef(StatusCode.RETURNED_TO_PLANT);
    expect(payloadOf(again)).toMatchObject({ ticketId: 0, revision: 0 });
  });

  it("0xD0 and 0xD1 carry the Active Ticket and do not clear anything", async () => {
    const t = setup();
    await t.store.init();
    expect(payloadOf(await t.store.sendTicketRef(StatusCode.ARRIVED_ON_SITE))).toMatchObject({ ticketId: 0, revision: 0 });
    await t.deliver(row(9, 2));
    expect(payloadOf(await t.store.sendTicketRef(StatusCode.POUR_STARTED))).toMatchObject({ ticketId: 9, revision: 2 });
    expect(t.store.activeTicket()?.ticketId).toBe(9);
  });

  it("Last Poured is kept when the Transport Selector rejects the 0xD3 frame", async () => {
    const t = setup();
    await t.store.init();
    await t.deliver(row(1, 1));
    await t.store.confirmPour(t.entry(1, 1));
    const failing = new TicketRefStore({
      outbox: t.outbox,
      tickets: t.rx,
      pourEntries: t.pourEntries,
      assembler: { buildTicketRef: async () => ({}) as AssembledFrame },
      selector: {
        send: async () => {
          throw new Error("down");
        },
      },
    });
    await failing.init();
    await expect(failing.sendTicketRef(StatusCode.RETURNED_TO_PLANT)).rejects.toThrow("down");
    expect(await t.outbox.getLastPoured()).toEqual({ ticketId: 1, revision: 1 });
  });

  it("Change Driver: tickets, partials, Last Poured and pour entries deleted", async () => {
    const t = setup();
    await t.store.init();
    await t.deliver(row(1, 1));
    await t.store.confirmPour(t.entry(1, 1));
    await t.deliver(row(2, 1));
    await t.outbox.putPartial("3:1", { key: "3:1" });
    await t.rx.reset();
    await t.store.reset();
    expect(t.store.activeTicket()).toBeNull();
    expect(t.store.lastPouredTicket()).toBeNull();
    expect(await t.outbox.allTickets()).toEqual([]);
    expect(await t.outbox.allPartials()).toEqual([]);
    expect(await t.outbox.getPourEntry(1)).toBeUndefined();
    expect(await t.outbox.getLastPoured()).toBeNull();
  });
});

describe("pour entry store", () => {
  it("forces reason NONE when nothing was returned", async () => {
    const t = setup();
    const s = await t.pourEntries.save(t.entry(4, 1, { reasonCode: 3 }));
    expect(s.reasonCode).toBe(ReturnReason.NONE);
  });

  it("prefills the persisted entry and resends it as a new frame with a new sequence and timestamp", async () => {
    const t = setup();
    await t.store.init();
    await t.deliver(row(4, 1));
    await t.store.confirmPour(t.entry(4, 1, { pouredTenths: 50, returnedTenths: 10, reasonCode: 2 }));
    const pre = await t.pourEntries.prefill(4, 60);
    expect(pre).toMatchObject({ pouredTenths: 50, returnedTenths: 10, reasonCode: 2, signee: "J. Ramkissoon", persisted: true });
    const entry = (await t.pourEntries.get(4))!;
    const first = await t.assembler.buildPourComplete(entry);
    t.clock.t += 60_000;
    const second = await t.assembler.buildPourComplete(entry);
    expect(second.seq).toBe(first.seq + 1);
    expect(second.timestamp).toBeGreaterThan(first.timestamp);
    expect(second.frameId).not.toBe(first.frameId);
    expect(payloadOf(second)).toMatchObject({ ticketId: 4, revision: 1 });
  });
});

describe("reload persistence", () => {
  it.each([
    ["MemoryStorage", () => new MemoryStorage()],
    ["IndexedDB", () => IndexedDbStorage.open(indexedDB, `ghostlink-test-${Math.random()}`)],
  ])("%s keeps Active, Last Poured and pour entries across a restart", async (_n, make) => {
    const storage = await make();
    const first = setup(storage);
    await first.store.init();
    await first.deliver(row(1, 1));
    await first.store.confirmPour(first.entry(1, 1, { pouredTenths: 40, returnedTenths: 20, reasonCode: 1 }));
    await first.deliver(row(2, 4));

    const second = setup(storage);
    await second.rx.init();
    await second.store.init();
    expect(second.store.activeTicket()).toMatchObject({ ticketId: 2, revision: 4 });
    expect(second.store.lastPouredTicket()).toEqual({ ticketId: 1, revision: 1 });
    expect(second.store.refFor(StatusCode.RETURNED_TO_PLANT)).toEqual({ ticketId: 1, revision: 1 });
    expect(await second.pourEntries.get(1)).toMatchObject({ pouredTenths: 40, returnedTenths: 20, reasonCode: 1 });
  });

  it("a poured ticket stays cleared after a restart", async () => {
    const storage = new MemoryStorage();
    const first = setup(storage);
    await first.store.init();
    await first.deliver(row(1, 1));
    await first.store.confirmPour(first.entry(1, 1));
    const second = setup(storage);
    await second.rx.init();
    expect(second.store.activeTicket()).toBeNull();
  });
});
