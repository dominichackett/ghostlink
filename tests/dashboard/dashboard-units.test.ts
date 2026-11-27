// Task 20.6 gap tests: load status colours (Req 6.3) and the alert acknowledgement as seen in the Alert Area (Req 8.5).
//
// The other items of task 20.6 are covered by existing tests:
//  - disconnected indicator and 5 s reconnect (Req 7.4): sync-client.test.ts "goes offline when the stream fails, keeps the
//    data and reconnects every 5 s"; fleet-state.test.ts connectionState/panelView; the offline lines in *-render tests.
//  - 0xC0 frames not submitted (Req 32.22): radio-receiver.test.ts "RadioReceiver 0xC0".
//  - correction dialog reuses its Correction ID (Req 30.7): tonnage-correction.test.ts "reuses the Correction ID...".
//  - ticket form validation messages (Req 31.2): tickets.test.ts "ticket form validation mirrors the server".
//  - legal-transition-only status actions: tickets.test.ts "legal ticket actions".
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { testConfig } from "../fixtures/test-config";
import { FleetState } from "../../src/dashboard/fleet-state";
import { AlertsPanel } from "../../src/dashboard/panels/AlertsPanel";
import { FleetPanel } from "../../src/dashboard/panels/FleetPanel";
import { buildFleetRows } from "../../src/dashboard/panels/fleet-model";
import type { PanelSlotProps } from "../../src/dashboard/console/slots";
import { SyncClient } from "../../src/dashboard/sync-client";
import { LOAD_STATUS_VISUALS, LOAD_STATUSES, type LoadStatusName } from "../../src/design/status";
import { DASHBOARD_THEMES, LOAD_STATUS_COLOR_TOKENS, parseColor, resolveToken, themes, THEME_NAMES } from "../../src/design/tokens";
import { StatusCode } from "../../src/protocol/types";
import type { SnapshotMessage, Wire } from "../../src/server/sync/messages";

const T0 = Date.parse("2025-03-12T18:32:07.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
const html = (c: ComponentType<never>, props: object) => renderToStaticMarkup(createElement(c as ComponentType<object>, props));
const text = (out: string) => out.replace(/<[^>]+>/g, " ").replace(/&nbsp;|\u00A0/g, " ").replace(/\s+/g, " ");

const REQUIRED_TOKEN: Record<LoadStatusName, string> = {
  LOADED: "status-loaded", // green
  EN_ROUTE: "status-en-route", // blue
  DUMPED_AT_HOPPER: "status-dumped", // yellow
  RETURNING: "status-returning", // grey
  ARRIVED_ON_SITE: "status-arrived", // orange
  POUR_STARTED: "status-pour-started", // purple
  POUR_COMPLETE: "status-pour-complete", // teal
  RETURNED_TO_PLANT: "status-returned", // brown
};

function hueAndSat(color: string): { h: number; s: number } {
  const { r, g, b } = parseColor(color);
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const d = max - min;
  const l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d !== 0) {
    if (max === R) h = ((G - B) / d) % 6;
    else if (max === G) h = (B - R) / d + 2;
    else h = (R - G) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s };
}

describe("load status colours (Req 6.3)", () => {
  it("maps every load status to its required colour token", () => {
    expect([...LOAD_STATUSES].sort()).toEqual(Object.keys(REQUIRED_TOKEN).sort());
    for (const status of LOAD_STATUSES) expect(LOAD_STATUS_VISUALS[status].colorToken, status).toBe(REQUIRED_TOKEN[status]);
    expect(new Set(LOAD_STATUSES.map((s) => LOAD_STATUS_VISUALS[s].colorToken)).size).toBe(8);
    expect([...LOAD_STATUS_COLOR_TOKENS].sort()).toEqual(Object.values(REQUIRED_TOKEN).sort());
  });

  it("gives each status token the named hue in every theme", () => {
    const hue: Record<LoadStatusName, (h: number, s: number) => boolean> = {
      LOADED: (h) => h >= 120 && h <= 160, // green
      EN_ROUTE: (h) => h >= 195 && h <= 225, // blue
      DUMPED_AT_HOPPER: (h) => h >= 40 && h <= 65, // yellow
      RETURNING: (_h, s) => s < 0.2, // grey
      ARRIVED_ON_SITE: (h) => h >= 20 && h <= 38, // orange
      POUR_STARTED: (h) => h >= 255 && h <= 280, // purple
      POUR_COMPLETE: (h) => h >= 165 && h <= 185, // teal
      RETURNED_TO_PLANT: (h) => h >= 15 && h <= 35, // brown
    };
    for (const theme of THEME_NAMES) {
      for (const status of LOAD_STATUSES) {
        const value = resolveToken(theme, REQUIRED_TOKEN[status]);
        expect(value, `${theme} ${status}`).toBeDefined();
        const { h, s } = hueAndSat(value!);
        expect(hue[status](h, s), `${theme} ${status} ${value} h=${h.toFixed(0)} s=${s.toFixed(2)}`).toBe(true);
      }
      expect(themes[theme].color["status-arrived"]).not.toBe(themes[theme].color["status-returned"]);
    }
  });

  describe("FleetPanel", () => {
    const wire = (callSign: string, status: number): Wire => ({
      callSign, vehicleClass: "DUMP", lastStatus: status, lastStatusTs: iso(T0 - 60_000), lastSeenAt: iso(T0 - 60_000),
      lastLat: 10.5, lastLon: -61.4, lastPositionTs: iso(T0 - 60_000), loadingSite: null,
    });
    const codes = [
      ["LOADED", StatusCode.LOADED], ["EN_ROUTE", StatusCode.EN_ROUTE], ["DUMPED_AT_HOPPER", StatusCode.DUMPED_AT_HOPPER],
      ["RETURNING", StatusCode.RETURNING], ["ARRIVED_ON_SITE", StatusCode.ARRIVED_ON_SITE], ["POUR_STARTED", StatusCode.POUR_STARTED],
      ["POUR_COMPLETE", StatusCode.POUR_COMPLETE], ["RETURNED_TO_PLANT", StatusCode.RETURNED_TO_PLANT],
    ] as const;
    const fleet = new FleetState({ now: () => T0 });
    const snap: SnapshotMessage = {
      type: "snapshot", configVersion: 0, fleet: codes.map(([name, code]) => wire(`T-${name}`, code)), inventory: [], alerts: [], tickets: [],
      counts: { statusFrames: { RADIO: 0, INTERNET: 0 }, beacons: { RADIO: 0, INTERNET: 0 }, acks: { RADIO: 0, INTERNET: 0 }, validStatusFrames: 0, discards: 0 },
      hydration: [], tonnageToday: [], pours: [], returnedConcrete: [], demurrage: [], volumeSummaryToday: { pouredTenths: 0 },
    };
    fleet.applySnapshot(snap);
    const rows = buildFleetRows(fleet.getSnapshot(), T0);
    const out = html(FleetPanel, { rows, ui: testConfig.ui, status: "ready", offline: false, lastUpdateMs: T0 });

    it("renders each status through StatusBadge with its colour token", () => {
      expect(rows).toHaveLength(8);
      for (const row of rows) expect(row.status, row.callSign).not.toBeNull();
      const tones = [...out.matchAll(/data-tone="([^"]+)"/g)].map((m) => m[1]).sort();
      expect(tones).toEqual(Object.values(REQUIRED_TOKEN).sort());
    });

    it("never carries a literal colour in the markup", () => {
      expect(out).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(out).not.toMatch(/\b(rgb|rgba|hsl|hsla)\(/i);
      expect(out).not.toMatch(/style="/);
    });
  });

  it("uses dashboard themes that define every status token", () => {
    for (const t of DASHBOARD_THEMES) for (const tok of LOAD_STATUS_COLOR_TOKENS) expect(resolveToken(t, tok), `${t} ${tok}`).toMatch(/^#[0-9a-f]{6}$/i);
  });
});

describe("alert acknowledgement in the Alert Area (Req 8.5)", () => {
  const snapshot = (): SnapshotMessage => ({
    type: "snapshot", configVersion: 0, fleet: [], inventory: [], tickets: [], hydration: [], tonnageToday: [], pours: [], returnedConcrete: [], demurrage: [],
    counts: { statusFrames: { RADIO: 0, INTERNET: 0 }, beacons: { RADIO: 0, INTERNET: 0 }, acks: { RADIO: 0, INTERNET: 0 }, validStatusFrames: 0, discards: 0 },
    volumeSummaryToday: { pouredTenths: 0 },
    alerts: [
      { id: 1, type: "LOW_STOCK", status: "ACTIVE", plantCode: "BLOCK_PLANT", aggregate: "QUARTZITE", levelTenths: 800, thresholdTenths: 1000, createdAt: iso(T0 - 60_000) },
      { id: 4, type: "HYDRATION_EXPIRY", status: "ACTIVE", callSign: "MIX-02", createdAt: iso(T0 - 30_000) },
    ],
  });

  it("removes an acknowledged alert from the active list and keeps it under ACKNOWLEDGED", () => {
    const fleet = new FleetState({ now: () => T0 });
    fleet.applySnapshot(snapshot());
    const client = new SyncClient({ fleet });
    const props = (): PanelSlotProps => ({
      panel: "alerts", client, snapshot: fleet.getSnapshot(), status: "ready", offline: false, lastUpdateMs: T0, nowMs: T0,
    });
    const beforeHtml = html(AlertsPanel, props());
    const before = text(beforeHtml);
    expect(before).toContain("CRITICAL 1");
    expect(before).toContain("WARNING 1");
    expect(before).toContain("HYDRATION EXPIRY");
    expect(beforeHtml.match(/>ACK</g)).toHaveLength(2);

    const hydration = fleet.alerts.getSnapshot().active.find((a) => a.type === "HYDRATION_EXPIRY")!;
    fleet.alerts.acknowledge(hydration.id, T0 + 1000);

    const afterHtml = html(AlertsPanel, props());
    const after = text(afterHtml);
    expect(after).not.toContain("CRITICAL 1");
    expect(after).toContain("WARNING 1");
    expect(afterHtml.match(/>ACK</g)).toHaveLength(1);
    expect(after).toContain("ACKNOWLEDGED (1)");
    expect(fleet.alerts.getSnapshot().active.map((a) => a.type)).toEqual(["LOW_STOCK"]);
  });
});
