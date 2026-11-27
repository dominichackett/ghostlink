// Daily volume summaries of the Dispatch Dashboard (task 20.10; Req 39.2, 39.3, 39.4, 39.5, 43.6, 46.9-46.11, 48.4). The
// client model that reuses the server's aggregation, the operational day boundary, live `pour` and `returned` updates
// with an injected clock, and the panel markup, driven in Node.
import type { ComponentType } from "react";
import { describe, expect, it } from "vitest";
import { testConfig } from "../fixtures/test-config";
import { renderWithConfig } from "../fixtures/test-public-config";
import { consoleSlots, type PanelSlotProps } from "../../src/dashboard/console/slots";
import { FleetState, operationalDayOffset } from "../../src/dashboard/fleet-state";
import "../../src/dashboard/panels/register";
import { buildVolumeView, volumeEntries } from "../../src/dashboard/panels/volume-model";
import { VolumeSummaryPanel } from "../../src/dashboard/panels/VolumeSummaryPanel";
import { VolumesSlot } from "../../src/dashboard/panels/slots";
import { SyncClient } from "../../src/dashboard/sync-client";
import { operationalDayBounds, operationalDayKey } from "../../src/server/reports/operational-day";
import { summarizeVolumes } from "../../src/server/reports/volume-report";
import { UNASSIGNED_PLANT } from "../../src/server/reports/volume-summary";
import type { SnapshotMessage } from "../../src/server/sync/messages";

const T0 = Date.parse("2025-03-12T18:32:07.000Z"); // 14:32:07 in Port of Spain
const OFFSET = -240;
const iso = (ms: number) => new Date(ms).toISOString();

const COUNTS = {
  statusFrames: { RADIO: 0, INTERNET: 0 }, beacons: { RADIO: 0, INTERNET: 0 }, acks: { RADIO: 0, INTERNET: 0 },
  validStatusFrames: 0, discards: 0,
};

const ticket = (ticketId: number, batchingPlant: string | null, customer: string) => ({ ticketId, batchingPlant, customer, revision: 1 });
const pour = (ticketId: number, ordered: number, poured: number | null, returned: number | null, completeAt: string | null) => ({
  ticketId, orderedTenths: ordered, pouredTenths: poured, returnedTenths: returned, pourCompleteAt: completeAt,
});

const TICKETS = [
  ticket(1, "CONCRETE_PLANT_2", "Maharaj Homes"),
  ticket(2, null, "Ali & Sons"),
  ticket(3, "CONCRETE_PLANT_2", "Maharaj Homes"),
  ticket(4, "CONCRETE_PLANT_2", "Maharaj Homes"),
  ticket(5, "CONCRETE_PLANT_2", "Maharaj Homes"),
  ticket(6, "CONCRETE_PLANT_2", "Maharaj Homes"),
  ticket(7, "BLOCK_PLANT", "Ali & Sons"),
];

/**
 * The operational day 2025-03-12 runs from 2025-03-12T04:00:00.000Z to 2025-03-13T04:00:00.000Z (UTC-4).
 * Ticket 6 completes at the first instant of the day, ticket 3 at the last millisecond, ticket 4 at the first instant of the
 * next day and ticket 5 at the last millisecond of the previous day. Ticket 7 has no pour complete time.
 */
const POURS = [
  pour(1, 60, 50, 10, "2025-03-12T12:00:00.000Z"),
  pour(2, 45, 45, 0, "2025-03-12T15:00:00.000Z"),
  pour(3, 70, 65, 5, "2025-03-13T03:59:59.999Z"),
  pour(4, 80, 80, 0, "2025-03-13T04:00:00.000Z"),
  pour(5, 90, 90, 0, "2025-03-12T03:59:59.999Z"),
  pour(6, 20, 20, 0, "2025-03-12T04:00:00.000Z"),
  pour(7, 30, null, null, null),
];

function snapshotOf(over: Partial<SnapshotMessage> = {}): SnapshotMessage {
  return {
    type: "snapshot", configVersion: 0, operationalDayOffsetMinutes: testConfig.server.operationalDayOffsetMinutes, fleet: [], counts: COUNTS, pours: POURS, returnedConcrete: [], demurrage: [],
    volumeSummaryToday: { pouredTenths: 0 }, inventory: [], alerts: [], tickets: TICKETS, hydration: [], tonnageToday: [],
    ...over,
  };
}

function state(snapshot: SnapshotMessage | null, clock: { now: number } = { now: T0 }) {
  const fleet = new FleetState({ now: () => clock.now });
  if (snapshot) fleet.applySnapshot(snapshot);
  return { fleet, client: new SyncClient({ fleet }), clock };
}

const viewOf = (s: ReturnType<typeof state>, nowMs = T0) => {
  const snap = s.fleet.getSnapshot();
  const offsetMinutes = operationalDayOffset(snap, { operationalDayOffsetMinutes: testConfig.server.operationalDayOffsetMinutes });
  return buildVolumeView(testConfig, { pours: snap.pours, tickets: snap.tickets, offsetMinutes }, nowMs);
};
const sums = (r: { orderedTenths: number; pouredTenths: number; returnedTenths: number }) =>
  [r.orderedTenths, r.pouredTenths, r.returnedTenths];

function slotProps(s: ReturnType<typeof state>, over: Partial<PanelSlotProps> = {}): PanelSlotProps {
  return {
    panel: "volumes", client: s.client, snapshot: s.fleet.getSnapshot(), status: "ready", offline: false,
    lastUpdateMs: T0, nowMs: T0, ...over,
  };
}
const html = (c: ComponentType<never>, props: object) => renderWithConfig(c, props);
const text = (out: string) =>
  out.replace(/<[^>]+>/g, " ").replace(/&nbsp;|\u00A0/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("slot registration (task 20.10)", () => {
  it("registers the volumes slot", () => {
    expect(consoleSlots.has("volumes")).toBe(true);
    expect(consoleSlots.get("volumes")).toBe(VolumesSlot);
  });
});

describe("volume summary model (Req 39.2, 39.3)", () => {
  it("groups tickets with no Batching Plant as UNASSIGNED and keeps the others by plant", () => {
    const v = viewOf(state(snapshotOf()));
    expect(v.byPlant.map((r) => r.key)).toEqual(["CONCRETE_PLANT_2", UNASSIGNED_PLANT]);
    expect(v.byPlant.map((r) => r.label)).toEqual(["Concrete Plant 2", "UNASSIGNED"]);
  });

  it("sums ordered volume, Volume Poured and Volume Returned per plant and per customer name", () => {
    const v = viewOf(state(snapshotOf()));
    // Tickets 1, 3 and 6 are in the day for Concrete Plant 2: 60+70+20, 50+65+20, 10+5+0.
    expect(v.byPlant.map((r) => [r.key, ...sums(r), r.pours])).toEqual([
      ["CONCRETE_PLANT_2", 150, 135, 15, 3],
      ["UNASSIGNED", 45, 45, 0, 1],
    ]);
    expect(v.byCustomer.map((r) => [r.key, ...sums(r)])).toEqual([["Ali & Sons", 45, 45, 0], ["Maharaj Homes", 150, 135, 15]]);
    expect(sums(v.totals)).toEqual([195, 180, 15]);
    // The two breakdowns total the same (design Property 53).
    const total = (rows: readonly { pouredTenths: number }[]) => rows.reduce((a, r) => a + r.pouredTenths, 0);
    expect(total(v.byPlant)).toBe(total(v.byCustomer));
  });

  it("counts a pour completing in the last millisecond of the day and the first instant, not the neighbours (Req 39.2)", () => {
    const { start, end } = operationalDayBounds(new Date(T0), OFFSET);
    expect(iso(start.getTime())).toBe("2025-03-12T04:00:00.000Z");
    expect(iso(end.getTime())).toBe("2025-03-13T04:00:00.000Z");
    const inDay = viewOf(state(snapshotOf()));
    // Ticket 6 (first instant) and ticket 3 (last millisecond) are in. Ticket 5 (just before) and 4 (just after) are not.
    expect(inDay.totals.pours).toBe(4);
    const next = viewOf(state(snapshotOf()), Date.parse("2025-03-13T04:00:00.000Z"));
    expect(next.day).toBe("2025-03-13");
    expect(next.byPlant.map((r) => [r.key, ...sums(r)])).toEqual([["CONCRETE_PLANT_2", 80, 80, 0]]);
    const before = viewOf(state(snapshotOf()), Date.parse("2025-03-12T03:59:59.999Z"));
    expect(before.day).toBe("2025-03-11");
    expect(before.byPlant.map((r) => [r.key, ...sums(r)])).toEqual([["CONCRETE_PLANT_2", 90, 90, 0]]);
  });

  it("skips a pour with no complete time and one with a malformed time", () => {
    const rows = volumeEntries([pour(1, 10, 10, 0, null), { ticketId: 2, pourCompleteAt: "not a time", orderedTenths: 5 }], TICKETS);
    expect(rows).toEqual([]);
  });

  it("uses the offset of the snapshot for the day boundary", () => {
    // At offset 0 the day is the UTC date, so 2025-03-12T03:59:59.999Z and 12:00Z are one day and 04:00Z is not a boundary.
    const s = state(snapshotOf({ operationalDayOffsetMinutes: 0 }));
    const v = viewOf(s);
    expect(v.day).toBe("2025-03-12");
    expect(v.totals.pours).toBe(4); // tickets 1, 2, 5 and 6
    expect(sums(v.totals)).toEqual([60 + 45 + 90 + 20, 50 + 45 + 90 + 20, 10]);
    // An older server sends no offset: the configured -240 applies.
    expect(viewOf(state(snapshotOf())).totals.pours).toBe(4);
    expect(s.fleet.getSnapshot().operationalDayOffsetMinutes).toBe(0);
  });

  it("gives the same totals as the server aggregation for the same Pour Records", () => {
    const s = state(snapshotOf());
    const snap = s.fleet.getSnapshot();
    const server = summarizeVolumes(volumeEntries(snap.pours, snap.tickets), OFFSET, [operationalDayKey(new Date(T0), OFFSET)]);
    const day = server.days.find((d) => d.day === "2025-03-12")!;
    const v = viewOf(s);
    expect(v.byPlant.map(({ label: _l, ...r }) => r)).toEqual(day.byPlant);
    expect(v.byCustomer.map(({ label: _l, ...r }) => r)).toEqual(day.byCustomer);
    expect(v.totals).toEqual(day.totals);
  });

  it("reports an empty day and a ticket with no known customer", () => {
    const empty = viewOf(state(snapshotOf({ pours: [], tickets: [] })));
    expect(empty.hasData).toBe(false);
    expect(empty.byPlant).toEqual([]);
    const lone = viewOf(state(snapshotOf({ pours: [pour(9, 10, 10, 0, "2025-03-12T12:00:00.000Z")], tickets: [] })));
    expect(lone.byPlant.map((r) => r.key)).toEqual([UNASSIGNED_PLANT]);
    expect(lone.byCustomer.map((r) => r.key)).toEqual(["UNKNOWN"]);
  });
});

describe("live updates (Req 39.5)", () => {
  const poured = (ticketId: number, p: ReturnType<typeof pour>, t: ReturnType<typeof ticket> | null) => ({ type: "pour", pour: p, ticket: t }) as never;

  it("follows a `pour` message in the same step, within 200 ms of the injected clock", () => {
    const clock = { now: T0 };
    const s = state(snapshotOf({ pours: [POURS[0]!, POURS[1]!] }), clock);
    expect(sums(viewOf(s).totals)).toEqual([105, 95, 10]);

    clock.now = T0 + 5_000;
    const sentAt = clock.now;
    const started = performance.now();
    s.fleet.applyMessage(poured(3, pour(3, 70, 65, 5, iso(T0 + 4_000)), ticket(3, "CONCRETE_PLANT_2", "Maharaj Homes")));
    const view = viewOf(s, clock.now);
    expect(performance.now() - started).toBeLessThan(200);
    expect(clock.now - sentAt).toBeLessThanOrEqual(200);
    expect(s.fleet.getSnapshot().lastUpdateMs.volumes).toBe(sentAt);
    expect(sums(view.totals)).toEqual([175, 160, 15]);
    expect(view.byPlant.find((r) => r.key === "CONCRETE_PLANT_2")).toMatchObject({ orderedTenths: 130, pouredTenths: 115, returnedTenths: 15, pours: 2 });
  });

  it("replaces a corrected Pour Record instead of adding it again", () => {
    const s = state(snapshotOf({ pours: [POURS[0]!] }));
    s.fleet.applyMessage(poured(1, pour(1, 60, 40, 20, "2025-03-12T12:00:00.000Z"), TICKETS[0]!));
    expect(sums(viewOf(s).totals)).toEqual([60, 40, 20]);
    expect(viewOf(s).totals.pours).toBe(1);
  });

  it("puts a new ticket without a Batching Plant in UNASSIGNED at once", () => {
    const s = state(snapshotOf({ pours: [], tickets: [] }));
    expect(viewOf(s).hasData).toBe(false);
    s.fleet.applyMessage(poured(8, pour(8, 40, 40, 0, iso(T0 - 1000)), ticket(8, null, "Singh Developments")));
    const v = viewOf(s);
    expect(v.byPlant.map((r) => [r.key, ...sums(r)])).toEqual([[UNASSIGNED_PLANT, 40, 40, 0]]);
    expect(v.byCustomer.map((r) => r.key)).toEqual(["Singh Developments"]);
  });

  it("refreshes the volumes panel on a `returned` message and keeps the sums of the Pour Record", () => {
    const clock = { now: T0 };
    const s = state(snapshotOf({ pours: [POURS[0]!] }), clock);
    clock.now = T0 + 1_000;
    const before = s.fleet.getSnapshot();
    s.fleet.applyMessage({
      type: "returned",
      record: { id: 1, ticketId: 1, plantCode: "CONCRETE_PLANT_2", volumeTenths: 10, reasonCode: 1, returnedAt: iso(T0), disposition: "PENDING" },
    });
    const after = s.fleet.getSnapshot();
    expect(after.lastUpdateMs.volumes).toBe(T0 + 1_000);
    expect(after).not.toBe(before);
    expect(sums(viewOf(s).totals)).toEqual([60, 50, 10]);
  });

  it("moves to the next operational day when the clock passes the boundary", () => {
    const s = state(snapshotOf());
    expect(viewOf(s, Date.parse("2025-03-13T03:59:59.999Z")).day).toBe("2025-03-12");
    expect(viewOf(s, Date.parse("2025-03-13T04:00:00.000Z")).day).toBe("2025-03-13");
  });
});

describe("VolumeSummaryPanel markup (Req 39.4, 43.6, 46.9-46.11, 48.4)", () => {
  const panel = (s: ReturnType<typeof state>, over: Partial<PanelSlotProps> = {}) => html(VolumesSlot, slotProps(s, over));

  it("renders the plant table with names, UNASSIGNED and volumes in m³ with one decimal", () => {
    const out = panel(state(snapshotOf()));
    const t = text(out);
    expect(out).toContain('data-status="ready"');
    expect(t).toContain("VOLUMES");
    for (const header of ["PLANT", "ORDERED", "POURED", "RETURNED"]) expect(t).toContain(header);
    expect(t).toContain("Concrete Plant 2");
    expect(t).toContain("UNASSIGNED");
    // Concrete Plant 2: 15.0 ordered, 13.5 poured and 1.5 returned. UNASSIGNED: 4.5, 4.5 and 0.0.
    for (const v of ["15.0 m³", "13.5 m³", "1.5 m³", "4.5 m³", "0.0 m³"]) expect(t).toContain(v);
    // The three volume columns are number columns, which the table right-aligns.
    expect(out.match(/data-kind="number"/g)?.length).toBeGreaterThanOrEqual(3 * 3);
    expect(out).toContain('aria-label="Volumes by plant"');
  });

  it("offers the PLANT and CUSTOMER tabs", () => {
    const out = panel(state(snapshotOf()));
    expect(out).toContain('aria-label="Volume grouping"');
    expect(text(out)).toContain("CUSTOMER");
  });

  it("renders empty, loading, error and offline through PanelState", () => {
    const empty = state(snapshotOf({ pours: [], tickets: [] }));
    expect(panel(empty)).toContain('data-status="empty"');
    expect(text(panel(empty))).toContain("no pour has been completed today.");
    const loading = state(null);
    expect(panel(loading, { status: "loading" })).toContain('data-status="loading"');
    expect(text(panel(loading, { status: "loading" }))).toContain("loading the daily summary.");
    expect(text(panel(loading, { status: "error" }))).toContain("the daily summary could not be read.");
    const off = panel(loading, { status: "loading", offline: true });
    expect(off).toContain('data-offline="true"');
    expect(text(off)).toMatch(/no connection/i);
  });

  it("keeps the rows and puts the offline line above them while offline", () => {
    const out = panel(state(snapshotOf()), { offline: true });
    expect(out).toContain('data-status="ready"');
    expect(text(out)).toMatch(/no connection/i);
    expect(text(out)).toContain("Concrete Plant 2");
  });

  it("renders the panel component directly", () => {
    const v = viewOf(state(snapshotOf()));
    expect(html(VolumeSummaryPanel, { view: v, status: "ready", offline: false, lastUpdateMs: T0 })).toContain("Concrete Plant 2");
  });
});
