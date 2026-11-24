import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { DestinationCode, StatusCode } from "../../src/protocol/types";
import { FrameAssembler, type AssembledFrame } from "../../src/driver/frame-assembler";
import type { FixSource } from "../../src/driver/geo-service";
import { MemoryStorage, Outbox } from "../../src/driver/outbox";
import { PourEntryStore } from "../../src/driver/pour-entry-store";
import { SessionStore } from "../../src/driver/session-store";
import { TicketReceiver, type DeliveryTicket } from "../../src/driver/ticket-receiver";
import { TicketRefStore } from "../../src/driver/ticket-ref-store";
import { resolveDestination } from "../../src/driver/directions";
import {
  DOCK_SIZE,
  buildDirectionsModel,
  dockButtons,
  resolveScreen,
  unwrapAngle,
} from "../../src/driver/ticket-screens";
import { READY_MIX_BUTTONS, DUMP_BUTTONS } from "../../src/driver/button-set";
import { formatBatchTime, formatBearing, formatDistance, formatEta } from "../../src/copy/format";
import { ReturnReason } from "../../src/protocol/return-reasons";
import { memoryStorage } from "./memory-storage";

const CS = "RM-07";
const NOW = 1_700_000_000_000;
const SITES = { CONCRETE_PLANT_1: { name: "Plant 1", lat: 10.6, lon: -61.4 } };
const ROUTE = { source: 0x01, destination: DestinationCode.CONCRETE_PLANT_1 };

const row = (ticketId: number, revision: number, over: Partial<DeliveryTicket> = {}): DeliveryTicket => ({
  ticketId,
  revision,
  action: "ISSUE",
  callSign: CS,
  customer: "Kamal Construction",
  jobSite: "Arima Block 4",
  siteLat: 10.64,
  siteLon: -61.28,
  mixDesign: "C25",
  volumeTenths: 60,
  batchTime: "2023-11-14T22:13:20.000Z",
  notes: "Gate on the north side",
  ...over,
});

/** Real receiver and ticket store over an in-memory Outbox; the screen state is derived like `DriverApp` does. */
function setup() {
  const clock = { t: NOW };
  const outbox = new Outbox({ storage: new MemoryStorage(), now: () => clock.t, staleBeaconAgeSec: () => 60 });
  const session = new SessionStore(memoryStorage());
  session.setCallSign(CS);
  session.setRoute(ROUTE);
  const geo: FixSource = { getFix: async () => null, latestFix: () => null, isStale: () => true };
  const assembler = new FrameAssembler({ session, geo, now: () => clock.t });
  const selector = { send: async (_f: AssembledFrame) => undefined, reachable: async () => false };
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
  store = new TicketRefStore({ outbox, tickets: rx, pourEntries: new PourEntryStore({ outbox }), assembler, selector });
  const deliver = async (t: DeliveryTicket) => {
    clock.t += 1000;
    rx.onInternetTicket(t);
    await rx.idle();
  };
  /** What the screens read: the Active Ticket and the pending notice, never the Last Poured Ticket. */
  const state = () => ({ activeTicket: store.activeTicket(), cancelNotice: store.cancelNotice() });
  return { store, deliver, state };
}

describe("resolveScreen (Req 15.2, 33.15, 33.17, 33.18, 33.25)", () => {
  const ticket = { ticketId: 1 };
  const notice = { ticketId: 1 };

  it("shows Main until the driver opens a screen: Directions never opens by itself", () => {
    expect(resolveScreen(null, { activeTicket: ticket, cancelNotice: null })).toBeNull();
    expect(resolveScreen("directions", { activeTicket: null, cancelNotice: null })).toBe("directions");
    expect(resolveScreen("ticketView", { activeTicket: ticket, cancelNotice: null })).toBe("ticketView");
  });

  it("closes the ticket view when there is no Active Ticket", () => {
    expect(resolveScreen("ticketView", { activeTicket: null, cancelNotice: null })).toBeNull();
  });

  it("shows the cancellation notice over Main, the ticket view and Directions, but not over an entry screen", () => {
    const s = { activeTicket: null, cancelNotice: notice };
    expect(resolveScreen(null, s)).toBe("cancelNotice");
    expect(resolveScreen("ticketView", s)).toBe("cancelNotice");
    expect(resolveScreen("directions", s)).toBe("cancelNotice");
    expect(resolveScreen("haulEntry", s)).toBe("haulEntry");
    expect(resolveScreen("pourEntry", s)).toBe("pourEntry");
  });

  it("drops a requested notice screen once the notice is dismissed", () => {
    expect(resolveScreen("cancelNotice", { activeTicket: null, cancelNotice: null })).toBeNull();
  });
});

describe("Active Ticket and Last Poured Ticket in the screens (Req 33.15, 33.17, 33.25)", () => {
  it("clears the Active Ticket on a cancellation, shows the notice and restores the route destination", async () => {
    const { store, deliver, state } = setup();
    await deliver(row(10482, 1));
    expect(resolveScreen("ticketView", state())).toBe("ticketView");
    expect(store.destination(ROUTE, SITES)).toMatchObject({ kind: "ACTIVE_TICKET", lat: 10.64, lon: -61.28 });

    await deliver(row(10482, 2, { action: "CANCEL" }));
    expect(state().activeTicket).toBeNull();
    expect(state().cancelNotice).toMatchObject({ customer: "Kamal Construction", jobSite: "Arima Block 4" });
    expect(resolveScreen("ticketView", state())).toBe("cancelNotice");
    expect(store.destination(ROUTE, SITES)).toMatchObject({ kind: "ROUTE", name: "Plant 1", lat: 10.6, lon: -61.4 });

    store.dismissCancelNotice();
    expect(resolveScreen(null, state())).toBeNull();
  });

  it("clears the Active Ticket when POUR_COMPLETE is confirmed and keeps the Last Poured Ticket out of the view", async () => {
    const { store, deliver, state } = setup();
    await deliver(row(10482, 1));
    await store.confirmPour({
      ticketId: 10482,
      revision: 1,
      pouredTenths: 60,
      returnedTenths: 0,
      reasonCode: ReturnReason.NONE,
      signee: "J. Ramkissoon",
    });
    expect(state().activeTicket).toBeNull();
    // The Last Poured Ticket exists for RETURNED_TO_PLANT only.
    expect(store.lastPouredTicket()).toEqual({ ticketId: 10482, revision: 1 });
    expect(store.refFor(StatusCode.RETURNED_TO_PLANT)).toEqual({ ticketId: 10482, revision: 1 });
    expect(resolveScreen("ticketView", state())).toBeNull();
    expect(store.destination(ROUTE, SITES)).toMatchObject({ kind: "ROUTE" });
  });
});

describe("dockButtons (Req 15.3, 15.12, 33.21: dump trucks 4 buttons, ready-mix 3 next + ALL STATUSES)", () => {
  const dump = DUMP_BUTTONS.map((code) => ({ code }));
  const mix = READY_MIX_BUTTONS.map((code) => ({ code }));
  const slots = (items: ReturnType<typeof dockButtons<{ code: number }>>) =>
    items.map((i) => (i.kind === "all" ? "ALL" : i.button.code));
  it("keeps all four buttons of a dump truck in order, with no ALL STATUSES slot", () => {
    expect(DOCK_SIZE).toBe(4);
    for (const c of [null, ...DUMP_BUTTONS]) expect(slots(dockButtons(dump, c))).toEqual([...DUMP_BUTTONS]);
  });
  it("shows the next three statuses after the current one and ALL STATUSES last, for every ready-mix status", () => {
    READY_MIX_BUTTONS.forEach((current, i) => {
      const next = [1, 2, 3].map((n) => READY_MIX_BUTTONS[(i + n) % READY_MIX_BUTTONS.length]);
      expect(slots(dockButtons(mix, current))).toEqual([...next, "ALL"]);
    });
    expect(slots(dockButtons(mix, StatusCode.EN_ROUTE))).toEqual([StatusCode.ARRIVED_ON_SITE, StatusCode.POUR_STARTED, StatusCode.POUR_COMPLETE, "ALL"]);
  });
  it("wraps to the start of the lifecycle at the end, so ALL STATUSES never moves", () => {
    expect(slots(dockButtons(mix, StatusCode.RETURNING))).toEqual([StatusCode.RETURNED_TO_PLANT, StatusCode.LOADED, StatusCode.EN_ROUTE, "ALL"]);
    expect(slots(dockButtons(mix, StatusCode.RETURNED_TO_PLANT))).toEqual([StatusCode.LOADED, StatusCode.EN_ROUTE, StatusCode.ARRIVED_ON_SITE, "ALL"]);
    for (const c of [null, undefined, 0x01, ...READY_MIX_BUTTONS]) {
      const s = dockButtons(mix, c);
      expect(s).toHaveLength(4);
      expect(s[3]).toEqual({ kind: "all" });
      expect(s.slice(0, 3).every((i) => i.kind === "status")).toBe(true);
    }
  });
  it("shows the first three statuses when there is no current status", () => {
    expect(slots(dockButtons(mix, null))).toEqual([StatusCode.LOADED, StatusCode.EN_ROUTE, StatusCode.ARRIVED_ON_SITE, "ALL"]);
  });
});describe("unwrapAngle", () => {
  it("takes the short way round 0 and 360", () => {
    expect(unwrapAngle(null, 350)).toBe(350);
    expect(unwrapAngle(359, 1)).toBe(361);
    expect(unwrapAngle(361, 359)).toBe(359);
    expect(unwrapAngle(10, 350)).toBe(-10);
  });

  it("is congruent to the target and never turns more than 180 degrees", () => {
    for (let prev = -720; prev <= 720; prev += 37) {
      for (let next = 0; next < 360; next += 29) {
        const r = unwrapAngle(prev, next);
        expect((((r - next) % 360) + 360) % 360).toBeCloseTo(0, 6);
        expect(Math.abs(r - prev)).toBeLessThanOrEqual(180);
      }
    }
  });
});

describe("buildDirectionsModel (Req 15.6-15.11)", () => {
  const destination = resolveDestination({ siteLat: 10.7, siteLon: -61.4, jobSite: "Arima" }, null, {})!;
  const position = { lat: 10.6, lon: -61.4, speedMs: 10, headingDeg: 90 };
  const HOSTS = ["www.google.com", "maps.apple.com", "waze.com"];

  it("online with a position offers three deep links and no offline data", () => {
    const m = buildDirectionsModel({ destination, position, online: true });
    if (m.kind !== "READY") throw new Error("expected READY");
    expect(m.offline).toBeNull();
    expect(m.links.map((l) => l.app)).toEqual(["google", "apple", "waze"]);
    expect(m.links.map((l) => new URL(l.url).hostname)).toEqual(HOSTS);
    for (const l of m.links) {
      expect(l.url.startsWith("https://")).toBe(true);
      expect(l.url).toContain("10.7,-61.4");
    }
  });

  it("offline gives distance, bearing arrow (bearing minus heading, 0 to 360) and ETA, with no links", () => {
    const m = buildDirectionsModel({ destination, position, online: false });
    if (m.kind !== "READY" || !m.offline) throw new Error("expected offline data");
    expect(m.links).toEqual([]);
    // Due north of the truck: bearing 0, heading 90, so the arrow points 270.
    expect(m.offline.arrowDeg).toBeCloseTo(270, 3);
    expect(m.offline.distance).toBe(formatDistance(11119.5));
    expect(m.offline.bearing).toBe(formatBearing(0));
    expect(m.offline.eta).toBe(formatEta(1111.95));
    expect(m.offline.eta).toMatch(/^19\u00A0min$/);
  });

  it("without speed or heading the ETA is unavailable and the arrow equals the bearing (Req 15.10)", () => {
    const m = buildDirectionsModel({ destination, position: { lat: 10.6, lon: -61.4 }, online: false });
    if (m.kind !== "READY" || !m.offline) throw new Error("expected offline data");
    expect(m.offline.eta).toBe("UNAVAILABLE");
    expect(m.offline.arrowDeg).toBeCloseTo(0, 3);
    const still = buildDirectionsModel({ destination, position: { lat: 10.6, lon: -61.4, speedMs: 0 }, online: false });
    expect(still.kind === "READY" && still.offline?.eta).toBe("UNAVAILABLE");
  });

  it("normalises a heading above the bearing into 0 to 360", () => {
    const m = buildDirectionsModel({ destination, position: { ...position, headingDeg: 350 }, online: false });
    if (m.kind !== "READY" || !m.offline) throw new Error("expected offline data");
    expect(m.offline.arrowDeg).toBeCloseTo(10, 3);
  });

  it("withholds links and offline data when there is no GPS position", () => {
    for (const online of [true, false]) {
      const m = buildDirectionsModel({ destination, position: null, online });
      expect(m).toMatchObject({ kind: "READY", links: [], offline: null, noPosition: true });
    }
  });

  it("gives only the no-coordinates message when the destination has none (Req 15.11)", () => {
    for (const online of [true, false]) {
      const m = buildDirectionsModel({ destination: null, position, online });
      expect(m.kind).toBe("NO_COORDINATES");
      expect(m).not.toHaveProperty("links");
      expect(m).not.toHaveProperty("offline");
      expect(m.kind === "NO_COORDINATES" && m.message).toMatch(/no coordinates/);
    }
  });
});

describe("format helpers for the ticket and directions screens (Req 15.8, 33.15, 48.4, 48.5)", () => {
  it("shows the batch time in 24-hour America/Port_of_Spain time", () => {
    // 2023-11-14T22:13:20Z is 18:13 at UTC-4.
    expect(formatBatchTime(Date.UTC(2023, 10, 14, 22, 13, 20) / 1000)).toBe("18:13");
    expect(formatBatchTime(Date.UTC(2023, 10, 15, 4, 5, 0) / 1000)).toBe("00:05");
  });

  it("gives every quantity a unit", () => {
    expect(formatDistance(850)).toBe("850\u00A0m");
    expect(formatDistance(12_400)).toBe("12.4\u00A0km");
    expect(formatEta(7 * 60)).toBe("7\u00A0min");
    expect(formatEta(65 * 60)).toBe("1\u00A0h 05\u00A0min");
    expect(formatBearing(359.6)).toBe("0\u00A0deg");
  });
});
