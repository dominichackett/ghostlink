import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { testPublicConfig, renderWithConfig } from "../fixtures/test-public-config";
import { FleetState } from "../../src/dashboard/fleet-state";
import { consoleSlots, type PanelSlotProps } from "../../src/dashboard/console/slots";
import "../../src/dashboard/panels/register";
import { newCorrectionId, UUID_V4 } from "../../src/dashboard/correction-id";
import { AlertsPanel } from "../../src/dashboard/panels/AlertsPanel";
import { BillingLog } from "../../src/dashboard/panels/BillingLog";
import { HydrationPanel } from "../../src/dashboard/panels/HydrationPanel";
import { InventoryPanel } from "../../src/dashboard/panels/InventoryPanel";
import { buildInventoryRows } from "../../src/dashboard/panels/inventory-model";
import { TonnageCorrectionForm } from "../../src/dashboard/panels/TonnageCorrectionDialog";
import { TonnageLog } from "../../src/dashboard/panels/TonnageLog";
import { TonnageCorrectionSession } from "../../src/dashboard/panels/tonnage-correction";
import { SyncClient } from "../../src/dashboard/sync-client";
import type { SnapshotMessage } from "../../src/server/sync/messages";

const T0 = Date.parse("2025-03-12T18:32:07.000Z"); // 14:32:07 in Port of Spain
const iso = (ms: number) => new Date(ms).toISOString();
const min = (n: number) => n * 60_000;

const COUNTS = {
  statusFrames: { RADIO: 0, INTERNET: 0 }, beacons: { RADIO: 0, INTERNET: 0 }, acks: { RADIO: 0, INTERNET: 0 },
  validStatusFrames: 0, discards: 0,
};

function seeded(): SnapshotMessage {
  return {
    type: "snapshot", configVersion: 0, fleet: [], counts: COUNTS, pours: [], returnedConcrete: [], demurrage: [], volumeSummaryToday: { pouredTenths: 0 },
    inventory: [
      { plantCode: "BLOCK_PLANT", aggregate: "QUARTZITE", levelTenths: 800, updatedAt: iso(T0) },
      { plantCode: "BLOCK_PLANT", aggregate: "LIMESTONE", levelTenths: 1500, updatedAt: iso(T0) },
    ],
    alerts: [
      { id: 1, type: "LOW_STOCK", status: "ACTIVE", plantCode: "BLOCK_PLANT", aggregate: "QUARTZITE", levelTenths: 800, thresholdTenths: 1000, createdAt: iso(T0 - min(30)) },
      {
        id: 2, type: "TONNAGE_REVIEW", status: "ACTIVE", callSign: "DUMP-01", tonnageLogId: 7, createdAt: iso(T0 - min(20)),
        detail: { reportedTenths: 350, minTenths: 50, maxTenths: 300 },
      },
      {
        id: 3, type: "VOLUME_REVIEW", status: "ACTIVE", callSign: "MIX-01", ticketId: 10482, createdAt: iso(T0 - min(5)),
        detail: { ticketVolumeTenths: 60, pouredTenths: 50, returnedTenths: 20, toleranceTenths: 5, conditions: ["OVER_TOLERANCE"] },
      },
      { id: 4, type: "HYDRATION_EXPIRY", status: "ACTIVE", callSign: "MIX-02", createdAt: iso(T0 - min(1)) },
      { id: 5, type: "LOW_STOCK", status: "ACKNOWLEDGED", plantCode: "CONCRETE_PLANT_2", aggregate: "LIMESTONE", levelTenths: 400, thresholdTenths: 1000, createdAt: iso(T0 - min(90)), acknowledgedAt: iso(T0 - min(60)) },
    ],
    tickets: [{ ticketId: 10470, revision: 1, callSign: "MIX-03", deliveryState: "UNDELIVERED", ticketStatus: "SENT", attemptCount: 5 }],
    hydration: [
      { callSign: "MIX-01", ticketId: 10482, startedAt: iso(T0 - min(40)), expiresAt: iso(T0 + min(50) + 30_000), warnAt: iso(T0 + min(20)), state: "ACTIVE" },
      { callSign: "MIX-02", ticketId: null, startedAt: iso(T0 - min(65)), expiresAt: iso(T0 + min(25)), warnAt: iso(T0 - min(5)), state: "ACTIVE" },
    ],
    tonnageToday: [
      { id: 7, callSign: "DUMP-01", sourceCode: 1, destCode: 0x10, aggregate: "QUARTZITE", tonnageTenths: 185, tonnageSource: "ENTERED", scaleTicket: "ST-0042", corrected: true, ts: iso(T0 - min(30)) },
      { id: 8, callSign: "DUMP-02", sourceCode: 1, destCode: 0x10, aggregate: "QUARTZITE", tonnageTenths: 200, tonnageSource: "ESTIMATED", scaleTicket: null, corrected: false, ts: iso(T0 - min(10)) },
    ],
  };
}

function state(snapshot: SnapshotMessage | null): { fleet: FleetState; client: SyncClient } {
  const fleet = new FleetState({ now: () => T0 });
  if (snapshot) fleet.applySnapshot(snapshot);
  return { fleet, client: new SyncClient({ fleet }) };
}

function slotProps(s: { fleet: FleetState; client: SyncClient }, over: Partial<PanelSlotProps> = {}): PanelSlotProps {
  return {
    panel: "logs", client: s.client, snapshot: s.fleet.getSnapshot(), status: "ready", offline: false,
    lastUpdateMs: T0, nowMs: T0, ...over,
  };
}

// Rendered inside a Config Client that holds the Fixture Configuration, as the console does once the config is loaded.
const html = (c: ComponentType<never>, props: object) => renderWithConfig(c, props);
const text = (out: string) =>
  out.replace(/<[^>]+>/g, " ").replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&quot;/g, '"').replace(/&amp;/g, "&")
    .replace(/&nbsp;|\u00A0/g, " ").replace(/\s+/g, " ");

/** Every panel component, its name in the messages and the props that make it render. */
const PANELS = [
  { name: "AlertsPanel", c: AlertsPanel, panelText: "ALERTS", props: { panel: "alerts" as const } },
  { name: "InventorySlot", c: consoleSlots.get("inventory")!, panelText: "INVENTORY", props: { panel: "inventory" as const } },
  { name: "BillingLog", c: BillingLog, panelText: "BILLING", props: { tab: "BILLING" as const } },
  { name: "TonnageLog", c: TonnageLog, panelText: "HAULS", props: { tab: "TONNAGE" as const } },
  { name: "HydrationPanel", c: HydrationPanel, panelText: "HYDRATION", props: { tab: "HYDRATION" as const } },
];

describe("slot registration (task 20.3)", () => {
  it("registers alerts, inventory and the BILLING, TONNAGE, HYDRATION and RETURNED tabs (task 20.9), and volumes (task 20.10)", () => {
    for (const key of ["alerts", "inventory", "logs:BILLING", "logs:TONNAGE", "logs:HYDRATION", "logs:RETURNED"] as const) expect(consoleSlots.has(key)).toBe(true);
    expect(consoleSlots.has("volumes")).toBe(true);
    expect(consoleSlots.get("alerts")).toBe(AlertsPanel);
  });
});

describe("AlertsPanel markup (Req 8.4, 8.5, 11.6, 30.18, 31.13, 36.7, 46.5-46.7)", () => {
  const s = state(seeded());
  s.fleet.applyMessage({ type: "noContact", callSign: "DUMP-05", flag: true });
  const out = html(AlertsPanel, slotProps(s, { panel: "alerts" }));
  const flat = text(out);

  it("is the Alert Area with a badge, ACK and OPEN per row and the ACKNOWLEDGED section", () => {
    expect(out).toContain('aria-label="Active alerts"');
    expect(out.match(/data-alert-id=/g)).toHaveLength(7); // six active rows and one acknowledged
    expect(flat).toContain("CRITICAL 3");
    expect(flat).toContain("WARNING 3");
    expect(out.match(/>OPEN</g)).toHaveLength(2); // Tonnage Review and Volume Review only
    expect(out.match(/>ACK</g)).toHaveLength(6); // active rows only
    expect(flat).toContain("ACKNOWLEDGED (1)");
    expect(out).toContain('role="alert"'); // assertive live region
    expect(out).toContain('role="status"'); // polite live region
    expect(out).toContain("data-wrap");
  });

  it("orders rows by severity then age", () => {
    const at = (needle: string) => out.indexOf(needle);
    expect(at("HYDRATION EXPIRY")).toBeLessThan(at("NO CONTACT"));
    expect(at("NO CONTACT")).toBeLessThan(at("UNDELIVERED"));
    expect(at("UNDELIVERED")).toBeLessThan(at("HAUL REVIEW"));
    expect(at("HAUL REVIEW")).toBeLessThan(at("VOLUME REVIEW"));
    expect(at("LOW STOCK")).toBeLessThan(at("HAUL REVIEW")); // 30 min old before 20 min old
  });

  it("shows the Tonnage Review and Volume Review facts and the UNDELIVERED message", () => {
    expect(flat).toContain("DUMP-01");
    expect(flat).toContain("Reported 35.0 yd³ is outside the vehicle class bounds. Bounds are 5.0 yd³ to 30.0 yd³.");
    expect(flat).toContain("Ticket 10482: ordered 6.0 m³, poured 5.0 m³, returned 2.0 m³, tolerance 0.5 m³.");
    expect(flat).toContain("Ticket 10470 is undelivered after 5 attempts. Resend the ticket or call the driver.");
    expect(flat).toContain("BLOCK_PLANT");
    expect(flat).toContain("Truck DUMP-05 has sent no frame");
  });

  it("renders the loading, error, empty and offline states with the design.md messages", () => {
    const none = state(null);
    const p = (over: Partial<PanelSlotProps>) => text(html(AlertsPanel, slotProps(none, { panel: "alerts", ...over })));
    expect(p({ status: "loading", lastUpdateMs: null })).toContain("ALERTS: loading the alert list.");
    expect(p({ status: "error", lastUpdateMs: null })).toContain("ALERTS: the alert list could not be read. Check the server. Alerts are not being shown.");
    expect(p({ status: "ready" })).toContain("ALERTS: no active alerts.");
    expect(p({ status: "ready", offline: true })).toContain("ALERTS: no connection to the server. New alerts will not appear until the connection returns.");
  });

  it("keeps the alerts and adds the offline line while offline", () => {
    const o = text(html(AlertsPanel, slotProps(s, { panel: "alerts", offline: true })));
    expect(o).toContain("no connection to the server");
    expect(o).toContain("HAUL REVIEW");
    expect(o).toContain("LAST UPDATE 14:32:07");
  });
});

describe("AlertsPanel rows of the haul-cubic-yards alerts (Req 4.6, 4.8, 10.3, 12.5, 12.6)", () => {
  const snap: SnapshotMessage = {
    ...seeded(),
    alerts: [
      { id: 2, type: "TONNAGE_REVIEW", status: "ACTIVE", callSign: "DUMP-01", tonnageLogId: 7, createdAt: iso(T0 - min(20)), detail: { reportedTenths: 350, minTenths: 50, maxTenths: 300 } },
      { id: 5, type: "TONNAGE_REVIEW", status: "ACTIVE", callSign: "DUMP-03", frameId: "DUMP-03:10482:1741804327", createdAt: iso(T0 - min(15)), detail: { preCutover: true } },
      { id: 6, type: "DUMP_UNROUTED", status: "ACTIVE", callSign: "DUMP-02", frameId: "DUMP-02:00009:1741804327", createdAt: iso(T0 - min(10)), detail: { sourceCode: 1, destCode: 0 } },
      { id: 3, type: "VOLUME_REVIEW", status: "ACTIVE", callSign: "MIX-01", ticketId: 10482, createdAt: iso(T0 - min(5)), detail: { ticketVolumeTenths: 60, pouredTenths: 50, returnedTenths: 20, toleranceTenths: 5, conditions: ["OVER_TOLERANCE"] } },
    ],
  };
  const s = state(snap);
  const out = html(AlertsPanel, slotProps(s, { panel: "alerts" }));
  const flat = text(out);
  const row = (id: string) => out.split("<li").find((r) => r.includes(`data-alert-id="${id}"`)) ?? "";

  it("labels the types HAUL REVIEW, UNROUTED DUMP and VOLUME REVIEW, never the type ids", () => {
    expect(flat).toContain("HAUL REVIEW");
    expect(flat).toContain("UNROUTED DUMP");
    expect(flat).toContain("VOLUME REVIEW");
    expect(flat).not.toContain("DUMP UNROUTED");
    expect(flat).not.toContain("TONNAGE REVIEW");
  });

  it("shows the Unrouted Dump row at warning level with ACK and no OPEN (Req 12.5, 12.6)", () => {
    const r = row("alert-6");
    expect(r).toContain('data-severity="warning"');
    expect(r).toContain(">ACK<");
    expect(r).not.toContain(">OPEN<");
    expect(text(r)).toContain("Dump from DUMP-02 at 14:22 has no destination plant. Call the driver and book the load by hand.");
  });

  it("shows the out-of-bounds Haul Review with call sign, volume, bounds and OPEN, and the pre-cutover one with the cutover text (Req 4.6, 4.8)", () => {
    const r = row("alert-2");
    expect(text(r)).toContain("DUMP-01");
    expect(text(r)).toContain("Reported 35.0 yd³ is outside the vehicle class bounds. Bounds are 5.0 yd³ to 30.0 yd³.");
    expect(r).toContain(">OPEN<");
    expect(text(row("alert-5"))).toContain(
      "Frame 10482 from DUMP-03 was sent before the haul volume cutover and adds nothing to any stockpile. Book the load by hand if it was delivered.",
    );
  });
});

describe("InventoryPanel markup (Req 8.2, 8.3, 8.4)", () => {
  const rows = buildInventoryRows(testPublicConfig, seeded().inventory);
  const base = { rows, status: "ready" as const, offline: false, lastUpdateMs: T0 };

  it("lists the plant with both aggregates in tonnes and marks a low level with text", () => {
    const out = html(InventoryPanel, base);
    const flat = text(out);
    expect(out).toContain('aria-label="Inventory"');
    expect(flat).toContain("Block Plant");
    expect(flat).toContain("80.0 yd³");
    expect(flat).toContain("150.0 yd³");
    expect(flat).toContain("LOW");
    // The low mark carries its warning icon, one in the whole table because only one level is low (Req 44.1).
    expect(out.match(/<svg\b/g) ?? []).toHaveLength(1);
    expect(out).toMatch(/<span class="[^"]*low[^"]*"><svg\b/);
  });

  it("renders the loading, error, empty and offline states", () => {
    const p = (over: object) => text(html(InventoryPanel, { ...base, rows: [], ...over }));
    expect(p({ status: "loading", lastUpdateMs: null })).toContain("INVENTORY: loading inventory levels.");
    expect(p({ status: "error", lastUpdateMs: null })).toContain("INVENTORY: levels could not be read. Retry in 5 s.");
    expect(p({})).toContain("INVENTORY: no haul has been recorded today.");
    expect(p({ offline: true })).toContain("INVENTORY: no connection to the server. Showing levels from 14:32:07.");
  });
});

describe("BillingLog markup (Req 9.5, 9.8, 39.6)", () => {
  const s = state(seeded());
  s.fleet.applyMessage({
    type: "demurrage",
    event: { kind: "LOADING", callSign: "DUMP-01", loadingSite: "Tapana Quarry", freeMinutes: 60, waitSeconds: 4530, excessMinutes: 16, chargeCents: 8000 },
  });
  s.fleet.applyMessage({
    type: "demurrage",
    event: { kind: "SITE", ticketId: 10482, callSign: "MIX-01", loadingSite: "Couva Pour Site", freeMinutes: 30, waitSeconds: 2400, excessMinutes: 10, chargeCents: 5000 },
  });
  s.fleet.applyMessage({
    type: "demurrage",
    event: { kind: "SITE", ticketId: 10499, callSign: "MIX-09", loadingSite: "Hidden Site", freeMinutes: 30, waitSeconds: 1800, excessMinutes: 0, chargeCents: 0 },
  });

  it("shows all demurrage fields in money and minutes, and hides the zero-charge row", () => {
    const flat = text(html(BillingLog, slotProps(s, { tab: "BILLING" })));
    for (const part of ["Tapana Quarry", "60 min", "75 min 30 s", "16 min", "TTD 80.00"]) expect(flat).toContain(part);
    for (const part of ["10482", "Couva Pour Site", "30 min", "40 min", "10 min", "TTD 50.00"]) expect(flat).toContain(part);
    expect(flat).toContain("LOADING");
    expect(flat).toContain("SITE");
    expect(flat).not.toContain("Hidden Site");
    expect(flat).not.toContain("TTD 0.00");
    expect(flat).not.toMatch(/\b(AM|PM)\b/);
  });

  it("renders the tab states", () => {
    const none = state(seeded());
    const p = (over: Partial<PanelSlotProps>) => text(html(BillingLog, slotProps(none, { tab: "BILLING", ...over })));
    expect(p({})).toContain("BILLING: no billing has been received in this session.");
    expect(p({ status: "loading", lastUpdateMs: null })).toContain("BILLING: loading the log.");
    expect(p({ status: "error", lastUpdateMs: null })).toContain("BILLING: the log could not be read. Retry in 5 s.");
    expect(p({ offline: true })).toContain("BILLING: no connection to the server. Showing data from 14:32:07.");
  });
});

describe("HydrationPanel markup (Req 11.2)", () => {
  const s = state(seeded());

  it("shows the remaining time and refreshes it each minute from the injected clock", () => {
    const at = (nowMs: number) => text(html(HydrationPanel, slotProps(s, { tab: "HYDRATION", nowMs })));
    const base = T0 - 7_000; // 14:32:00
    const a = at(base);
    expect(a).toContain("MIX-01");
    expect(a).toContain("51 min");
    expect(a).toContain("WARNING"); // MIX-02 is past its warning time
    expect(at(base + 59_000)).toBe(a);
    const b = at(base + 60_000);
    expect(b).not.toBe(a);
    expect(b).toContain("50 min");
    expect(b).not.toContain("51 min");
  });

  it("renders the tab states", () => {
    const none = state(null);
    const p = (over: Partial<PanelSlotProps>) => text(html(HydrationPanel, slotProps(none, { tab: "HYDRATION", ...over })));
    expect(p({ status: "ready" })).toContain("HYDRATION: no hydration has been received in this session.");
    expect(p({ status: "loading", lastUpdateMs: null })).toContain("HYDRATION: loading the log.");
    expect(p({ status: "error", lastUpdateMs: null })).toContain("HYDRATION: the log could not be read. Retry in 5 s.");
    expect(p({ status: "ready", offline: true })).toContain("HYDRATION: no connection to the server. Showing data from 14:32:07.");
  });
});

describe("TonnageLog markup (Req 10.3, 10.5, 10.6, 30.4)", () => {
  const s = state(seeded());
  const out = html(TonnageLog, slotProps(s, { tab: "TONNAGE" }));
  const flat = text(out);

  it("shows haul volume, source, Load Ticket Number, the corrected indicator and a CORRECT control per entry", () => {
    for (const header of ["HAUL VOLUME", "LOAD TICKET"]) expect(flat).toContain(header);
    for (const gone of ["TONNAGE", "SCALE TICKET"]) expect(flat).not.toContain(gone);
    for (const part of ["18.5 yd³", "20.0 yd³", "ENTERED", "ESTIMATED", "ST-0042", "CORRECTED", "DUMP-01", "DUMP-02"]) expect(flat).toContain(part);
    expect(out.match(/>CORRECT</g)).toHaveLength(2);
    expect(out).toContain('aria-label="CORRECT entry 7 of DUMP-01"');
  });

  it("shows the cumulative haul volume per source-destination pair with the ESTIMATED portion", () => {
    expect(out).toContain('aria-label="Cumulative haul volume"');
    expect(flat).toContain("Tapana Quarry > Block Plant");
    expect(flat).toContain("38.5 yd³"); // 18.5 yd³ + 20.0 yd³
    expect(out.indexOf('aria-label="Cumulative haul volume"')).toBeLessThan(out.indexOf('aria-label="Haul log"'));
  });

  it("invites a selection before any audit is listed", () => {
    expect(flat).toContain("Select a haul entry to list its corrections.");
  });

  it("renders the tab states", () => {
    const none = state(null);
    const p = (over: Partial<PanelSlotProps>) => text(html(TonnageLog, slotProps(none, { tab: "TONNAGE", ...over })));
    expect(p({ status: "ready" })).toContain("HAULS: no haul has been recorded in this session.");
    expect(p({ status: "loading", lastUpdateMs: null })).toContain("HAULS: loading the log.");
    expect(p({ status: "error", lastUpdateMs: null })).toContain("HAULS: the log could not be read. Retry in 5 s.");
    expect(p({ status: "ready", offline: true })).toContain("HAULS: no connection to the server. Showing data from 14:32:07.");
  });
});

describe("TonnageCorrectionForm markup (Req 30.4, 30.7)", () => {
  const api = { acknowledgeAlert: async () => ({ ok: true as const, status: 200, body: {} }), correctTonnage: async () => ({ ok: true as const, status: 200, body: {} }), tonnageAudit: async () => ({ ok: true as const, status: 200, body: { audit: [] } }) };
  const target = { id: 7, callSign: "DUMP-01", currentTenths: 185, bounds: { minTenths: 50, maxTenths: 300 } };

  it("has a 0.1 yd³ input with its unit, a dispatcher name field, APPLY and CANCEL, and carries the Correction ID of its session", () => {
    const session = new TonnageCorrectionSession(target, api, newCorrectionId);
    const out = html(TonnageCorrectionForm, { session, onApplied: () => undefined, onCancel: () => undefined });
    const flat = text(out);
    expect(out).toMatch(/data-correction-id="[0-9a-f-]{36}"/);
    expect(out).toContain(`data-correction-id="${session.correctionId}"`);
    expect(session.correctionId).toMatch(UUID_V4);
    expect(flat).toContain("NEW HAUL VOLUME");
    expect(flat).toContain("DISPATCHER NAME");
    expect(flat).toContain("5.0 yd³ to 30.0 yd³ in steps of 0.1 yd³.");
    expect(out).toContain('value="18.5"');
    expect(out).toMatch(/<label[^>]*for="[^"]+">NEW HAUL VOLUME<\/label>/);
    expect(out).toContain(">APPLY<");
    expect(out).toContain(">CANCEL<");
  });

  it("keeps the same Correction ID in the markup of a second render of one session", () => {
    const session = new TonnageCorrectionSession(target, api, newCorrectionId);
    const props = { session, onApplied: () => undefined, onCancel: () => undefined };
    expect(html(TonnageCorrectionForm, props)).toContain(session.correctionId);
    expect(html(TonnageCorrectionForm, props)).toContain(session.correctionId);
  });
});

describe("every panel renders the four designed states with text", () => {
  for (const p of PANELS) {
    it(`${p.name}: loading and error name the panel`, () => {
      const none = state(null);
      const props = (over: Partial<PanelSlotProps>) => text(html(p.c as ComponentType<never>, slotProps(none, { ...p.props, ...over } as Partial<PanelSlotProps>)));
      expect(props({ status: "loading", lastUpdateMs: null })).toContain(`${p.panelText}:`);
      expect(props({ status: "error", lastUpdateMs: null })).toContain(`${p.panelText}:`);
      expect(props({ status: "ready", offline: true })).toContain(`${p.panelText}: no connection to the server`);
    });
  }
});
