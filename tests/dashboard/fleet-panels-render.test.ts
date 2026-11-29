import type { ComponentType } from "react";
import { describe, expect, it } from "vitest";
import { testConfig } from "../fixtures/test-config";
import { renderWithConfig } from "../fixtures/test-public-config";
import { consoleSlots, type CounterSlotProps, type PanelSlotProps } from "../../src/dashboard/console/slots";
import "../../src/dashboard/panels/register";
import { ChannelDisplay } from "../../src/dashboard/panels/ChannelDisplay";
import { CountersBar } from "../../src/dashboard/panels/CountersBar";
import { FleetPanel } from "../../src/dashboard/panels/FleetPanel";
import { buildFleetRows } from "../../src/dashboard/panels/fleet-model";
import { channelSummary, buildFrameRows } from "../../src/dashboard/panels/frame-model";
import { FramesTab } from "../../src/dashboard/panels/FramesTab";
import { FrameList } from "../../src/dashboard/panels/FrameList";
import { FleetState, type FleetSnapshot } from "../../src/dashboard/fleet-state";
import { frameId } from "../../src/protocol/frame-id";
import { DestinationCode, SourceCode, StatusCode } from "../../src/protocol/types";
import type { SnapshotMessage, Wire } from "../../src/server/sync/messages";
import { SyncClient } from "../../src/dashboard/sync-client";

const T0 = Date.parse("2025-03-12T18:32:07.000Z"); // 14:32:07 in Port of Spain
const iso = (ms: number) => new Date(ms).toISOString();

function truck(callSign: string, lastStatus: number | null, minutesAgo = 1): Wire {
  return {
    callSign, vehicleClass: "DUMP", lastStatus, lastStatusTs: iso(T0 - minutesAgo * 60_000), lastSeenAt: iso(T0 - minutesAgo * 60_000),
    lastLat: 10.5, lastLon: -61.4, lastPositionTs: iso(T0 - minutesAgo * 60_000), loadingSite: null,
  };
}

function frame(callSign: string, seq: number, ts: number, status: number): Wire {
  return {
    frameId: frameId(callSign, seq, Math.floor(ts / 1000)), callSign, status, sourceCode: SourceCode.TAPANA_QTZ,
    destCode: DestinationCode.BLOCK_PLANT, lat: 10.6, lon: -61.3, frameTs: iso(ts), receivedAt: iso(ts + 500),
  };
}

function ready(): FleetSnapshot {
  const s = new FleetState({ now: () => T0 });
  const m: SnapshotMessage = {
    type: "snapshot",
    configVersion: 0,
    fleet: [truck("DT-03", StatusCode.EN_ROUTE), truck("DT-11", StatusCode.LOADED, 20), truck("RM-07", StatusCode.POUR_STARTED)],
    inventory: [], alerts: [], tickets: [],
    counts: { statusFrames: { RADIO: 311, INTERNET: 893 }, beacons: { RADIO: 1000, INTERNET: 1310 }, acks: { RADIO: 20, INTERNET: 21 }, validStatusFrames: 1204, discards: 7 },
    hydration: [], tonnageToday: [{ id: 1, callSign: "DT-03", tonnageTenths: 185 }], pours: [], returnedConcrete: [], demurrage: [], volumeSummaryToday: { pouredTenths: 0 },
  };
  s.applySnapshot(m);
  s.applyMessage({ type: "noContact", callSign: "DT-11", flag: true });
  s.applyMessage({ type: "frame", frame: frame("DT-03", 1, T0 - 10_000, StatusCode.EN_ROUTE), channel: "RADIO" });
  s.applyMessage({ type: "frame", frame: frame("RM-07", 1, T0 - 20_000, StatusCode.POUR_STARTED), channel: "INTERNET" });
  return s.getSnapshot();
}

// Rendered inside a Config Client that holds the Fixture Configuration, as the console does once the config is loaded.
const html = (c: ComponentType<never>, props: object) => renderWithConfig(c, props);

function slotProps(snapshot: FleetSnapshot, over: Partial<PanelSlotProps> = {}): PanelSlotProps {
  return {
    panel: "fleet", client: new SyncClient(), snapshot, status: "ready", offline: false,
    lastUpdateMs: T0, nowMs: T0, ...over,
  };
}

describe("FleetPanel markup (Req 6.3, 28.8, 44.2, 46.4)", () => {
  const snap = ready();
  const rows = buildFleetRows(snap, T0);
  const base = { rows, ui: testConfig.ui, status: "ready" as const, offline: false, lastUpdateMs: T0 };

  it("renders a grid of call signs with configured status labels, 24-hour times and units", () => {
    const out = html(FleetPanel, base);
    expect(out).toContain('aria-label="Fleet"');
    for (const cs of ["DT-03", "DT-11", "RM-07"]) expect(out).toContain(cs);
    expect(out).toContain("EN ROUTE");
    expect(out).toContain("POUR STARTED");
    expect(out).toContain("14:31:57"); // DT-03: received time of its latest frame
    expect(out).toContain("14:12:07"); // DT-11: 20 minutes earlier, the snapshot value
    expect(out).toContain("18.5");
    expect(out).toContain("\u00A0yd³</span>");
    expect(out).toContain("min");
    expect(out).not.toMatch(/\b(AM|PM)\b/);
    expect(out).toContain("UPDATED 14:32:07");
  });

  it("shows NO CONTACT as the dashed pattern and lists it first", () => {
    const out = html(FleetPanel, base);
    expect(out).toContain('data-pattern="dashed"');
    expect(out).toContain("NO CONTACT");
    expect(out.indexOf("DT-11")).toBeLessThan(out.indexOf("DT-03"));
    expect(out).toContain('data-tone="no-contact"');
    expect(out).toContain('data-tone="status-en-route"');
  });

  it("has a filter field with a label", () => {
    const out = html(FleetPanel, base);
    expect(out).toContain('data-focus-target="fleet-filter"');
    expect(out).toMatch(/<label[^>]*for="[^"]+">FILTER \/<\/label>/);
  });

  it("says when the filter matches nothing", () => {
    const out = html(FleetPanel, { ...base, initialFilter: "zzz" });
    expect(out).toContain('No call sign or status matches &quot;zzz&quot;. Clear the filter to see the whole fleet.');
  });

  it("renders the loading, error, empty and offline states with the design.md messages", () => {
    expect(html(FleetPanel, { ...base, rows: [], status: "loading", lastUpdateMs: null })).toContain("FLEET: loading the fleet list.");
    expect(html(FleetPanel, { ...base, rows: [], status: "error", lastUpdateMs: null })).toContain("FLEET: the fleet list could not be read. Retry in 5 s.");
    expect(html(FleetPanel, { ...base, rows: [], status: "ready" })).toContain("FLEET: no call signs are provisioned. Add call signs to the System Configuration.");
    expect(html(FleetPanel, { ...base, rows: [], status: "ready", offline: true })).toContain("FLEET: no connection to the server. Showing data from 14:32:07.");
  });

  it("keeps the rows and adds the offline line when offline with data", () => {
    const out = html(FleetPanel, { ...base, offline: true });
    expect(out).toContain("FLEET: no connection to the server. Showing data from 14:32:07.");
    expect(out).toContain("DT-03");
    expect(out).toContain("LAST UPDATE 14:32:07");
  });
});

describe("FramesTab and FrameList markup (Req 6.1, 6.8)", () => {
  const snap = ready();

  it("lists frames newest first with Channel, source, destination, coordinates and times", () => {
    const out = html(FrameList, { rows: buildFrameRows(snap.frames), ui: testConfig.ui });
    expect(out).toContain('aria-label="Frames"');
    expect(out.indexOf("DT-03")).toBeLessThan(out.indexOf("RM-07"));
    for (const t of ["TAPANA_QTZ", "BLOCK_PLANT", "10.6000, -61.3000", "14:31:57", "14:31:47", "RADIO", "INTERNET", "EN ROUTE"]) expect(out).toContain(t);
  });

  it("renders the channel display with a row per Channel and the two states", () => {
    const out = html(ChannelDisplay, { rows: channelSummary(buildFrameRows(snap.frames)), txStation: "this-browser", radio: "listening", radioBusy: true });
    expect(out).toContain('aria-label="Channels"');
    expect(out).toContain("THIS BROWSER");
    expect(out).toContain("BUSY");
    expect(out).toContain("1");
    const off = html(ChannelDisplay, { rows: channelSummary([]), txStation: "none", radio: "off", radioBusy: false });
    expect(off).toContain("NONE");
    expect(off).toContain("NOT LISTENING");
  });

  it("renders the tab with the channel display above the list", () => {
    const out = html(FramesTab, slotProps(snap, { panel: "logs", tab: "FRAMES" }));
    expect(out.indexOf('aria-label="Channels"')).toBeLessThan(out.indexOf('aria-label="Frames"'));
  });

  it("renders the tab states with the logs messages", () => {
    const empty = new FleetState({ now: () => T0 });
    empty.applySnapshot({ type: "snapshot", fleet: [], inventory: [], alerts: [], tickets: [], counts: snap.counts, hydration: [], tonnageToday: [], pours: [], returnedConcrete: [], demurrage: [], volumeSummaryToday: {} });
    const e = empty.getSnapshot();
    const p = (over: Partial<PanelSlotProps>) => html(FramesTab, slotProps(e, { panel: "logs", tab: "FRAMES", ...over }));
    expect(p({})).toContain("FRAMES: no frame has been received in this session.");
    expect(p({ status: "loading", lastUpdateMs: null })).toContain("FRAMES: loading the log.");
    expect(p({ status: "error", lastUpdateMs: null })).toContain("FRAMES: the log could not be read. Retry in 5 s.");
    expect(p({ offline: true })).toContain("FRAMES: no connection to the server. Showing data from 14:32:07.");
  });

  it("keeps the frames and adds the offline line when offline with data", () => {
    const out = html(FramesTab, slotProps(snap, { panel: "logs", tab: "FRAMES", offline: true }));
    expect(out).toContain("no connection to the server");
    expect(out).toContain("DT-03");
  });
});

describe("CountersBar markup (Req 6.6, 6.7, 27.4, 32.21)", () => {
  it("shows valid and discarded frames and the Channel counts of each kind apart", () => {
    const out = html(CountersBar, { counts: ready().counts });
    expect(out).toContain('aria-label="Session counters"');
    const text = out.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    // The snapshot counts plus the two frames applied in `ready()`, one per Channel.
    expect(text).toContain("FRAMES OK 1,206 DISCARDED 7");
    expect(text).toContain("STATUS RADIO 312 INTERNET 894");
    expect(text).toContain("BEACONS RADIO 1,000 INTERNET 1,310");
    expect(text).toContain("ACKS RADIO 20 INTERNET 21");
  });
});

describe("console slot registration (task 20.2)", () => {
  it("registers fleet, map, logs:FRAMES and counters", () => {
    expect(consoleSlots.has("fleet")).toBe(true);
    expect(consoleSlots.has("logs:FRAMES")).toBe(true);
    expect(consoleSlots.has("counters")).toBe(true);
    expect(consoleSlots.has("map")).toBe(true);
  });

  it("renders the registered fleet and counters slots from a snapshot", () => {
    const snap = ready();
    const Fleet = consoleSlots.get("fleet")!;
    const Counters = consoleSlots.get("counters")!;
    expect(html(Fleet as ComponentType<never>, slotProps(snap))).toContain("RM-07");
    const props: CounterSlotProps = { client: new SyncClient(), snapshot: snap, offline: false, nowMs: T0 };
    expect(html(Counters as ComponentType<never>, props)).toContain("DISCARDED");
  });
});
