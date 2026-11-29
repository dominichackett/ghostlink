import { afterEach, describe, expect, it } from "vitest";
import { testConfig } from "../fixtures/test-config";
import { FleetState } from "../../src/dashboard/fleet-state";
import { buildBillingRows, formatWait } from "../../src/dashboard/panels/billing-model";
import { buildHydrationRows, formatRemaining, minuteOf } from "../../src/dashboard/panels/hydration-model";
import { buildInventoryRows } from "../../src/dashboard/panels/inventory-model";
import {
  currentVolumeCorrectionOpener, registerVolumeCorrectionOpener, resolveOpen,
} from "../../src/dashboard/panels/open-actions";
import { buildAuditRows, buildTonnageRows, cumulativeByRoute } from "../../src/dashboard/panels/tonnage-model";
import { DestinationCode, SourceCode } from "../../src/protocol/types";
import type { SnapshotMessage, Wire } from "../../src/server/sync/messages";
import { AlertStore, severityOf, type AlertItem } from "../../src/ui/alerts/severity";

const T0 = Date.parse("2025-03-12T18:32:07.000Z"); // 14:32:07 in Port of Spain
const iso = (ms: number) => new Date(ms).toISOString();
const min = (n: number) => n * 60_000;

const COUNTS = {
  statusFrames: { RADIO: 0, INTERNET: 0 }, beacons: { RADIO: 0, INTERNET: 0 }, acks: { RADIO: 0, INTERNET: 0 },
  validStatusFrames: 0, discards: 0,
};

function snapshot(over: Partial<SnapshotMessage> = {}): SnapshotMessage {
  return {
    type: "snapshot", configVersion: 0, fleet: [], inventory: [], alerts: [], tickets: [], counts: COUNTS, hydration: [],
    tonnageToday: [], pours: [], returnedConcrete: [], demurrage: [], volumeSummaryToday: { pouredTenths: 0 }, ...over,
  };
}

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

const lowStock: Wire = {
  id: 1, type: "LOW_STOCK", status: "ACTIVE", plantCode: "BLOCK_PLANT", aggregate: "QUARTZITE", levelTenths: 800,
  thresholdTenths: 1000, createdAt: iso(T0 - min(30)),
};
const tonnageReview: Wire = {
  id: 2, type: "TONNAGE_REVIEW", status: "ACTIVE", callSign: "DUMP-01", tonnageLogId: 7, createdAt: iso(T0 - min(20)),
  detail: { reportedTenths: 350, minTenths: 50, maxTenths: 300 },
};
const volumeReview: Wire = {
  id: 3, type: "VOLUME_REVIEW", status: "ACTIVE", callSign: "MIX-01", ticketId: 10482, createdAt: iso(T0 - min(5)),
  detail: { ticketVolumeTenths: 60, pouredTenths: 50, returnedTenths: 20, toleranceTenths: 5, conditions: ["OVER_TOLERANCE"] },
};
const hydrationExpiry: Wire = {
  id: 4, type: "HYDRATION_EXPIRY", status: "ACTIVE", callSign: "MIX-02", remainingSeconds: 0, createdAt: iso(T0 - min(1)),
};
const undelivered: Wire = {
  ticketId: 10470, revision: 1, callSign: "MIX-03", deliveryState: "UNDELIVERED", ticketStatus: "SENT", attemptCount: 5,
};

function loaded(over: Partial<SnapshotMessage> = {}): FleetState {
  const s = new FleetState({ now: () => T0 });
  s.applySnapshot(snapshot({ alerts: [lowStock, tonnageReview, volumeReview, hydrationExpiry], tickets: [undelivered], ...over }));
  return s;
}

describe("Alert Area contents (Req 8.4, 11.6, 30.18, 31.13, 36.7, 46.6)", () => {
  it("orders alerts by severity then age, oldest first within a severity", () => {
    const s = loaded();
    s.applyMessage({ type: "noContact", callSign: "DUMP-05", flag: true });
    const order = s.alerts.getSnapshot().active.map((a) => a.type);
    // Critical first. HYDRATION_EXPIRY is 1 min old, so it precedes NO_CONTACT and UNDELIVERED, which were both raised
    // now and are then ordered by id.
    expect(order).toEqual(["HYDRATION_EXPIRY", "NO_CONTACT", "UNDELIVERED", "LOW_STOCK", "TONNAGE_REVIEW", "VOLUME_REVIEW"]);
    for (const a of s.alerts.getSnapshot().active.slice(0, 3)) expect(severityOf(a.type)).toBe("critical");
  });

  it("lists every alert kind the Alert Area names", () => {
    const types = new Set(loaded().alerts.getSnapshot().active.map((a) => a.type));
    for (const t of ["UNDELIVERED", "HYDRATION_EXPIRY", "LOW_STOCK", "TONNAGE_REVIEW", "VOLUME_REVIEW"]) expect(types.has(t as never)).toBe(true);
  });

  it("identifies an UNDELIVERED alert by Ticket ID and target call sign (Req 31.13)", () => {
    expect(loaded().alerts.get("undelivered-10470")!.subject).toBe("10470 MIX-03");
  });

  it("shows a Tonnage Review Alert with call sign, reported tonnage, bounds and the entry to correct", () => {
    const a = loaded().alerts.get("alert-2")!;
    expect(a.subject).toBe("DUMP-01");
    expect(a.detail).toContain("35.0\u00A0yd³");
    expect(a.detail).toContain("5.0\u00A0yd³ to 30.0\u00A0yd³");
    expect(a.ref).toMatchObject({ serverId: 2, tonnageLogId: 7, callSign: "DUMP-01" });
  });

  it("shows a pre-cutover Haul Review Alert with the frame number and the cutover text (haul-cubic-yards Req 4.8)", () => {
    const preCutover: Wire = {
      id: 5, type: "TONNAGE_REVIEW", status: "ACTIVE", callSign: "DUMP-01", frameId: "DUMP-01:10482:1741804327",
      detail: { preCutover: true }, createdAt: iso(T0),
    };
    const s = new FleetState({ now: () => T0 });
    s.applySnapshot(snapshot({ alerts: [preCutover] }));
    expect(s.alerts.get("alert-5")!.detail).toBe(
      "Frame 10482 from DUMP-01 was sent before the haul volume cutover and adds nothing to any stockpile. Book the load by hand if it was delivered.",
    );
  });

  it("shows an Unrouted Dump Alert at warning level, acknowledge only (haul-cubic-yards Req 12.5, 12.6)", () => {
    const unrouted: Wire = {
      id: 6, type: "DUMP_UNROUTED", status: "ACTIVE", callSign: "DUMP-01", frameId: "DUMP-01:00009:1741804327",
      detail: { sourceCode: 1, destCode: 0 }, createdAt: iso(T0),
    };
    const s = new FleetState({ now: () => T0 });
    s.applySnapshot(snapshot({ alerts: [unrouted] }));
    const a = s.alerts.get("alert-6")!;
    expect(a.type).toBe("DUMP_UNROUTED");
    expect(a.subject).toBe("DUMP-01");
    expect(a.detail).toBe("Dump from DUMP-01 at 14:32 has no destination plant. Call the driver and book the load by hand.");
    expect(severityOf(a.type)).toBe(severityOf("TONNAGE_REVIEW"));
    s.alerts.acknowledge("alert-6", T0);
    expect(s.alerts.getSnapshot().acknowledged.map((x) => x.id)).toEqual(["alert-6"]);
  });

  it("shows a Volume Review Alert with Ticket ID, volumes, tolerance and the raising condition", () => {
    const a = loaded().alerts.get("alert-3")!;
    expect(a.subject).toBe("MIX-01");
    for (const part of ["Ticket 10482", "ordered 6.0\u00A0m³", "poured 5.0\u00A0m³", "returned 2.0\u00A0m³", "tolerance 0.5\u00A0m³", "above the ticket volume"]) {
      expect(a.detail).toContain(part);
    }
    expect(a.ref).toMatchObject({ serverId: 3, ticketId: 10482 });
  });

  it("keeps an alert across a reload of the snapshot until it is acknowledged or resolved", () => {
    const s = loaded();
    s.applyMessage({ type: "noContact", callSign: "DUMP-05", flag: true });
    const ids = () => s.alerts.getSnapshot().active.map((a) => a.id);
    const before = ids();
    // A reload sends the snapshot again with the same alerts.
    s.applySnapshot(snapshot({ alerts: [lowStock, tonnageReview, volumeReview, hydrationExpiry], tickets: [undelivered] }));
    expect(ids().filter((i) => i !== "no-contact-DUMP-05").sort()).toEqual(before.filter((i) => i !== "no-contact-DUMP-05").sort());
    expect(ids()).toContain("undelivered-10470");

    // Acknowledge on the server: the alert moves to ACKNOWLEDGED and stays there after another snapshot.
    s.applyMessage({ type: "alert", alert: { ...lowStock, status: "ACKNOWLEDGED", acknowledgedAt: iso(T0 + 1000) } });
    expect(ids()).not.toContain("alert-1");
    expect(s.alerts.getSnapshot().acknowledged.map((a) => a.id)).toEqual(["alert-1"]);
    s.applySnapshot(snapshot({ alerts: [{ ...lowStock, status: "ACKNOWLEDGED", acknowledgedAt: iso(T0 + 1000) }, tonnageReview], tickets: [undelivered] }));
    expect(s.alerts.getSnapshot().acknowledged.map((a) => a.id)).toEqual(["alert-1"]);
    expect(ids()).toContain("alert-2");

    // Resolved by the server (a correction was applied): gone from both lists.
    s.applyMessage({ type: "alert", alert: { ...tonnageReview, status: "RESOLVED" } });
    expect(ids()).not.toContain("alert-2");
    // An undelivered ticket stays until the ticket changes state.
    expect(ids()).toContain("undelivered-10470");
    s.applyMessage({ type: "ticket", ticket: { ...undelivered, revision: 2, deliveryState: "DELIVERED" } });
    expect(ids()).not.toContain("undelivered-10470");
  });

  it("keeps an acknowledged UNDELIVERED or NO CONTACT alert acknowledged after a reload while the condition holds (Req 31.13, 46.7)", () => {
    const storage = memoryStorage();
    const page = () => new FleetState({ now: () => T0, alerts: new AlertStore({ storage }) });
    const first = page();
    first.applySnapshot(snapshot({ tickets: [undelivered] }));
    first.seedNoContact([{ callSign: "DUMP-05", noContact: true }]);
    expect(first.alerts.getSnapshot().active.map((a) => a.id).sort()).toEqual(["no-contact-DUMP-05", "undelivered-10470"]);
    first.alerts.acknowledge("undelivered-10470", T0 + 1000);
    first.alerts.acknowledge("no-contact-DUMP-05", T0 + 1000);

    const reloaded = page(); // a new page load reads the same browser storage
    reloaded.applySnapshot(snapshot({ tickets: [undelivered] }));
    reloaded.seedNoContact([{ callSign: "DUMP-05", noContact: true }]);
    expect(reloaded.alerts.getSnapshot().active).toEqual([]);
    expect(reloaded.alerts.getSnapshot().acknowledged.map((a) => a.id).sort()).toEqual(["no-contact-DUMP-05", "undelivered-10470"]);

    // The condition ends and then returns: that is a new alert and it is ACTIVE.
    reloaded.applyMessage({ type: "ticket", ticket: { ...undelivered, revision: 2, deliveryState: "PENDING" } });
    reloaded.applyMessage({ type: "ticket", ticket: { ...undelivered, revision: 2, deliveryState: "UNDELIVERED" } });
    expect(reloaded.alerts.get("undelivered-10470")!.status).toBe("ACTIVE");
    reloaded.applyMessage({ type: "noContact", callSign: "DUMP-05", flag: false });
    reloaded.applyMessage({ type: "noContact", callSign: "DUMP-05", flag: true });
    expect(reloaded.alerts.get("no-contact-DUMP-05")!.status).toBe("ACTIVE");
  });

  it("does not keep the acknowledgement of a delivery notice, which is an event and not a condition", () => {
    const storage = memoryStorage();
    const a = new FleetState({ now: () => T0, alerts: new AlertStore({ storage }) });
    a.applySnapshot(snapshot());
    a.applyMessage({ type: "notice", code: "NO_TRANSMIT_STATION", message: "No Transmit Station is enabled." });
    a.alerts.acknowledge("notice-NO_TRANSMIT_STATION", T0 + 1);
    const b = new FleetState({ now: () => T0, alerts: new AlertStore({ storage }) });
    b.applySnapshot(snapshot());
    b.applyMessage({ type: "notice", code: "NO_TRANSMIT_STATION", message: "No Transmit Station is enabled." });
    expect(b.alerts.get("notice-NO_TRANSMIT_STATION")!.status).toBe("ACTIVE");
  });

  it("does not drop a new alert event: it is held as ACTIVE", () => {
    const s = loaded();
    s.applyMessage({ type: "alert", alert: { id: 9, type: "HYDRATION_WARNING", status: "ACTIVE", callSign: "MIX-04", remainingSeconds: 1500, createdAt: iso(T0) } });
    const a = s.alerts.get("alert-9")!;
    expect(a.status).toBe("ACTIVE");
    expect(a.detail).toContain("25 min");
  });
});

describe("OPEN action (Req 30.18, 36.7)", () => {
  afterEach(() => { registerVolumeCorrectionOpener(() => undefined)(); });
  const tonnageRows = buildTonnageRows(testConfig, [{ id: 7, callSign: "TD-01", tonnageTenths: 185, tonnageSource: "ESTIMATED", sourceCode: 1, destCode: 0x10, ts: iso(T0) }]);
  const alert = (id: string, over: Partial<AlertItem>): AlertItem => ({
    id, type: "TONNAGE_REVIEW", createdMs: T0, subject: "TD-01", detail: "", status: "ACTIVE", ...over,
  });

  it("opens the tonnage correction of the linked entry with the Vehicle Class bounds", () => {
    const r = resolveOpen(testConfig, alert("alert-2", { ref: { serverId: 2, tonnageLogId: 7, callSign: "TD-01" } }), tonnageRows);
    expect(r).toEqual({ kind: "tonnage", target: { id: 7, callSign: "TD-01", currentTenths: 185, bounds: { minTenths: 80, maxTenths: 240 } } });
  });

  it("says so when the tonnage entry does not exist yet", () => {
    const r = resolveOpen(testConfig, alert("alert-2", { ref: { serverId: 2, tonnageLogId: null } }), tonnageRows);
    expect(r).toMatchObject({ kind: "notice" });
    expect((r as { text: string }).text).toContain("TD-01 has no haul entry yet");
  });

  it("says so when the pour names no ticket, because there is no ticket volume to correct against", () => {
    const a = alert("alert-3", { type: "VOLUME_REVIEW", subject: "MIX-01", ref: { serverId: 3, ticketId: null, callSign: "MIX-01" } });
    expect(resolveOpen(testConfig, a, tonnageRows)).toEqual({
      kind: "notice",
      text: "The pour of MIX-01 names no ticket, so its volumes cannot be corrected here. Check the pour with the driver, then acknowledge the alert.",
    });
  });
  it("hands a Volume Review Alert to the control once it is registered", () => {
    const seen: unknown[] = [];
    const unregister = registerVolumeCorrectionOpener((t) => seen.push(t));
    const a = alert("alert-3", { type: "VOLUME_REVIEW", subject: "MIX-01", ref: { serverId: 3, ticketId: 10482, callSign: "MIX-01" } });
    const r = resolveOpen(testConfig, a, tonnageRows);
    expect(r).toEqual({ kind: "volume", target: { alertId: "alert-3", ticketId: 10482, callSign: "MIX-01" } });
    if (r?.kind === "volume") currentVolumeCorrectionOpener()?.(r.target);
    expect(seen).toEqual([{ alertId: "alert-3", ticketId: 10482, callSign: "MIX-01" }]);
    unregister();
    expect(currentVolumeCorrectionOpener()).toBeNull();
  });

  it("has no OPEN result for other alert types", () => {
    expect(resolveOpen(testConfig, alert("x", { type: "LOW_STOCK" }), tonnageRows)).toBeNull();
  });
});

describe("billing rows (Req 9.5, 9.8, 39.6)", () => {
  const loading: Wire = {
    id: 7, kind: "LOADING", callSign: "DUMP-01", loadingSite: "Tapana Quarry", freeMinutes: 60, waitSeconds: 4530, excessMinutes: 16,
    chargeCents: 8000, createdAt: iso(T0 - min(10)),
  };
  const site: Wire = {
    kind: "SITE", ticketId: 10482, callSign: "MIX-01", loadingSite: "Couva Pour Site", freeMinutes: 30, waitSeconds: 2400,
    excessMinutes: 10, chargeCents: 5000, createdAt: iso(T0 - min(2)),
  };

  it("keeps all fields of loading and Site Demurrage rows, newest first", () => {
    const rows = buildBillingRows([loading, site]);
    expect(rows.map((r) => r.kind)).toEqual(["SITE", "LOADING"]);
    expect(rows[0]).toMatchObject({ ticketId: 10482, site: "Couva Pour Site", freeMinutes: 30, waitSeconds: 2400, excessMinutes: 10, chargeCents: 5000 });
    expect(rows[1]).toMatchObject({ ticketId: null, site: "Tapana Quarry", freeMinutes: 60, excessMinutes: 16, chargeCents: 8000 });
  });

  it("hides zero-charge rows, including a Site Demurrage row whose excess came back to zero", () => {
    const zero: Wire = { ...site, excessMinutes: 0, chargeCents: 0 };
    expect(buildBillingRows([loading, zero])).toHaveLength(1);
    expect(buildBillingRows([zero])).toEqual([]);
  });

  it("replaces a Site Demurrage row by Ticket ID in the fleet state and hides it when the charge drops to zero", () => {
    const s = new FleetState({ now: () => T0 });
    s.applySnapshot(snapshot());
    s.applyMessage({ type: "demurrage", event: site });
    s.applyMessage({ type: "demurrage", event: { ...site, excessMinutes: 12, chargeCents: 6000 } });
    expect(buildBillingRows(s.getSnapshot().demurrage).map((r) => r.chargeCents)).toEqual([6000]);
    s.applyMessage({ type: "demurrage", event: { ...site, excessMinutes: 0, chargeCents: 0 } });
    expect(buildBillingRows(s.getSnapshot().demurrage)).toEqual([]);
  });

  it("stamps an event that carries no time with the time it arrived", () => {
    const s = new FleetState({ now: () => T0 });
    s.applySnapshot(snapshot());
    const bare = Object.fromEntries(Object.entries(loading).filter(([k]) => k !== "createdAt"));
    s.applyMessage({ type: "demurrage", event: bare });
    expect(buildBillingRows(s.getSnapshot().demurrage)[0]!.atMs).toBe(T0);
  });

  it("fills the billing log from the snapshot, so it survives a reload (Req 9.6)", () => {
    const s = new FleetState({ now: () => T0 });
    s.applySnapshot(snapshot({ demurrage: [loading, site, { ...site, ticketId: 10483, excessMinutes: 0, chargeCents: 0 }] }));
    expect(buildBillingRows(s.getSnapshot().demurrage).map((r) => r.kind)).toEqual(["SITE", "LOADING"]);
    // A second snapshot replaces the list, and a later event is added to it.
    s.applySnapshot(snapshot({ demurrage: [loading] }));
    expect(s.getSnapshot().demurrage).toHaveLength(1);
    s.applyMessage({ type: "demurrage", event: site });
    expect(s.getSnapshot().demurrage).toHaveLength(2);
  });

  it("shows a row once when an event repeats a row of the snapshot (Req 9.5, 9.6)", () => {
    const s = new FleetState({ now: () => T0 });
    s.applySnapshot(snapshot({ demurrage: [loading, site] }));
    s.applyMessage({ type: "demurrage", event: loading });
    s.applyMessage({ type: "demurrage", event: { ...site, excessMinutes: 11, chargeCents: 5500 } });
    expect(s.getSnapshot().demurrage).toHaveLength(2);
    expect(buildBillingRows(s.getSnapshot().demurrage).map((r) => r.chargeCents)).toEqual([5500, 8000]);
  });

  it("formats the wait", () => {
    expect(formatWait(4530)).toBe("75 min 30 s");
    expect(formatWait(2400)).toBe("40 min");
  });
});

describe("hydration rows refresh every minute (Req 11.2)", () => {
  const timer = (callSign: string, expiresInMs: number, warnInMs: number): Wire => ({
    callSign, ticketId: null, startedAt: iso(T0 - min(60)), expiresAt: iso(T0 + expiresInMs), warnAt: iso(T0 + warnInMs), state: "ACTIVE",
  });
  const timers = [timer("MIX-01", min(50) + 30_000, min(20)), timer("MIX-02", min(25), -min(5)), timer("MIX-03", min(90), min(60))];
  const clockAt = (offsetMs: number) => T0 - 7_000 + offsetMs; // 14:32:00 plus the offset

  it("gives the same figures anywhere inside one minute and changes at the minute boundary", () => {
    const a = buildHydrationRows(timers, clockAt(0));
    const b = buildHydrationRows(timers, clockAt(59_999));
    const c = buildHydrationRows(timers, clockAt(60_000));
    expect(b).toEqual(a);
    expect(a.find((r) => r.callSign === "MIX-01")!.remainingMin).toBe(51);
    expect(c.find((r) => r.callSign === "MIX-01")!.remainingMin).toBe(50);
    expect(minuteOf(clockAt(59_999))).toBe(minuteOf(clockAt(0)));
    expect(minuteOf(clockAt(60_000))).toBe(minuteOf(clockAt(0)) + 60_000);
  });

  it("lists the least time left first and marks warning and expiry by text-bearing severity", () => {
    const rows = buildHydrationRows(timers, clockAt(0));
    expect(rows.map((r) => r.callSign)).toEqual(["MIX-02", "MIX-01", "MIX-03"]);
    expect(rows[0]!.severity).toBe("warning"); // past its warning time
    expect(rows[1]!.severity).toBeNull();
    const expired = buildHydrationRows([timer("MIX-09", -min(2), -min(30))], clockAt(0));
    expect(expired[0]!.remainingMin).toBeLessThanOrEqual(0);
    expect(expired[0]!.severity).toBe("critical");
    expect(formatRemaining(0)).toBe("EXPIRED");
    expect(formatRemaining(47)).toBe("47 min");
    expect(formatRemaining(65)).toBe("1 h 05 min");
  });
});

describe("tonnage rows (Req 10.3, 10.5, 10.6, 30.12)", () => {
  const entry = (id: number, tenths: number, source: string, dest: number, extra: Wire = {}): Wire => ({
    id, callSign: "DUMP-01", sourceCode: SourceCode.TAPANA_QTZ, destCode: dest, aggregate: "QUARTZITE", tonnageTenths: tenths,
    tonnageSource: source, scaleTicket: null, corrected: false, ts: iso(T0 - id * 1000), ...extra,
  });

  it("totals per source-destination pair with the ESTIMATED portion", () => {
    const rows = buildTonnageRows(testConfig, [
      entry(1, 185, "ENTERED", DestinationCode.BLOCK_PLANT, { scaleTicket: "ST-1" }),
      entry(2, 200, "ESTIMATED", DestinationCode.BLOCK_PLANT),
      entry(3, 120, "ESTIMATED", DestinationCode.CONCRETE_PLANT_2),
      entry(4, 150, "ENTERED", DestinationCode.BLOCK_PLANT, { corrected: true }),
    ]);
    const totals = cumulativeByRoute(rows);
    expect(totals).toEqual([
      { key: "1>16", route: "Tapana Quarry > Block Plant", totalTenths: 535, estimatedTenths: 200, count: 3 },
      { key: "1>33", route: "Tapana Quarry > Concrete Plant 2", totalTenths: 120, estimatedTenths: 120, count: 1 },
    ]);
    expect(rows.find((r) => r.id === 1)).toMatchObject({ source: "ENTERED", scaleTicket: "ST-1", corrected: false });
    expect(rows.find((r) => r.id === 4)!.corrected).toBe(true);
  });

  it("counts an entry with no recognised source in the total but not in the ESTIMATED portion", () => {
    const rows = buildTonnageRows(testConfig, [entry(1, 100, "SCALE", DestinationCode.BLOCK_PLANT)]);
    expect(rows[0]!.source).toBeNull();
    expect(cumulativeByRoute(rows)[0]).toMatchObject({ totalTenths: 100, estimatedTenths: 0 });
  });

  it("returns the audit entries in ascending time order whatever order the server sends", () => {
    const audit: Wire[] = [
      { id: 3, correctionId: "c3", dispatcher: "Ann", correctedAt: iso(T0 - min(1)), oldTenths: 190, newTenths: 200 },
      { id: 1, correctionId: "c1", dispatcher: "Bob", correctedAt: iso(T0 - min(30)), oldTenths: 185, newTenths: 190 },
      { id: 2, correctionId: "c2", dispatcher: "Ann", correctedAt: iso(T0 - min(10)), oldTenths: 190, newTenths: 190 },
    ];
    const rows = buildAuditRows(audit);
    expect(rows.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(rows.every((r, i) => i === 0 || rows[i - 1]!.atMs! <= r.atMs!)).toBe(true);
  });
});

describe("inventory rows (Req 8.2, 8.3, 8.4)", () => {
  it("makes one row per plant with both aggregates and marks a level below its threshold", () => {
    const rows = buildInventoryRows(testConfig, [
      { plantCode: "BLOCK_PLANT", aggregate: "QUARTZITE", levelTenths: 800, updatedAt: iso(T0) },
      { plantCode: "BLOCK_PLANT", aggregate: "LIMESTONE", levelTenths: 1500, updatedAt: iso(T0 - 5000) },
      { plantCode: "CONCRETE_PLANT_2", aggregate: "LIMESTONE", levelTenths: -20, updatedAt: iso(T0) },
    ]);
    expect(rows.map((r) => r.plantName)).toEqual(["Block Plant", "Concrete Plant 2"]);
    expect(rows[0]!.QUARTZITE).toEqual({ levelTenths: 800, thresholdTenths: 1000, low: true });
    expect(rows[0]!.LIMESTONE).toMatchObject({ low: false });
    expect(rows[1]!.QUARTZITE).toBeNull();
    expect(rows[1]!.LIMESTONE!.low).toBe(true); // a negative level is below the threshold
  });
});
