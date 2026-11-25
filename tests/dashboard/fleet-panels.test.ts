import { describe, expect, it } from "vitest";
import { FleetState } from "../../src/dashboard/fleet-state";
import {
  buildFleetRows, filterFleet, isFilterShortcut, loadParts, loadStatusOf, sortFleet, URGENCY_ORDER, urgencyRank,
  type FleetRow,
} from "../../src/dashboard/panels/fleet-model";
import {
  buildFrameRows, channelSummary, counterView, destinationName, formatCoordinates, sourceName,
} from "../../src/dashboard/panels/frame-model";
import { panelStatusFor, tabViewFor } from "../../src/dashboard/panels/panel-view";
import { ChannelStatusStore, radioBusyState } from "../../src/dashboard/panels/channel-status";
import { formatCount } from "../../src/copy/format";
import { LOAD_STATUSES } from "../../src/design/status";
import { frameId } from "../../src/protocol/frame-id";
import { DestinationCode, SourceCode, StatusCode } from "../../src/protocol/types";
import type { Channel, SnapshotMessage, Wire } from "../../src/server/sync/messages";

const T0 = Date.parse("2025-03-12T18:32:07.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

function truck(callSign: string, lastStatus: number | null, over: Record<string, unknown> = {}): Wire {
  return {
    callSign, vehicleClass: "DUMP", lastStatus, lastStatusTs: iso(T0 - 60_000), lastSeenAt: iso(T0 - 5 * 60_000),
    lastLat: 10.5, lastLon: -61.4, lastPositionTs: iso(T0 - 60_000), loadingSite: null, ...over,
  };
}

function snapshot(fleet: Wire[], over: Partial<SnapshotMessage> = {}): SnapshotMessage {
  return {
    type: "snapshot", fleet, inventory: [], alerts: [], tickets: [],
    counts: { statusFrames: { RADIO: 0, INTERNET: 0 }, beacons: { RADIO: 0, INTERNET: 0 }, acks: { RADIO: 0, INTERNET: 0 }, validStatusFrames: 0, discards: 0 },
    hydration: [], tonnageToday: [], pours: [], returnedConcrete: [], demurrage: [], volumeSummaryToday: { pouredTenths: 0 }, ...over,
  };
}

function frame(callSign: string, seq: number, ts: number, status: number = StatusCode.EN_ROUTE): Wire {
  return {
    frameId: frameId(callSign, seq, Math.floor(ts / 1000)), callSign, status, sourceCode: SourceCode.TAPANA_QTZ,
    destCode: DestinationCode.BLOCK_PLANT, lat: 10.6, lon: -61.3, frameTs: iso(ts), receivedAt: iso(ts + 500),
  };
}

function stateOf(fleet: Wire[], over: Partial<SnapshotMessage> = {}): FleetState {
  const s = new FleetState({ now: () => T0 });
  s.applySnapshot(snapshot(fleet, over));
  return s;
}

describe("fleet rows: urgency sort (Req 46.4)", () => {
  it("orders NO CONTACT first, then status urgency, then call sign", () => {
    const s = stateOf([
      truck("DT-09", StatusCode.RETURNING),
      truck("DT-02", StatusCode.ARRIVED_ON_SITE),
      truck("DT-05", StatusCode.EN_ROUTE),
      truck("DT-01", StatusCode.EN_ROUTE),
      truck("DT-11", StatusCode.LOADED),
      truck("DT-12", null),
    ]);
    s.applyMessage({ type: "noContact", callSign: "DT-11", flag: true });
    const rows = buildFleetRows(s.getSnapshot(), T0);
    expect(rows.map((r) => r.callSign)).toEqual(["DT-11", "DT-02", "DT-01", "DT-05", "DT-09", "DT-12"]);
  });

  it("ranks a NO CONTACT truck above every status and a truck without status last", () => {
    for (const st of LOAD_STATUSES) expect(urgencyRank(st, true)).toBe(0);
    expect(urgencyRank(null, false)).toBe(URGENCY_ORDER.length);
    for (const st of LOAD_STATUSES) expect(urgencyRank(st, false)).toBeLessThan(urgencyRank(null, false));
  });

  it("sorts every status by urgency then call sign, whatever the input order", () => {
    const rows: FleetRow[] = [null, ...LOAD_STATUSES].flatMap((status, i) => ["Z-1", "A-1"].map((callSign) => ({
      callSign: `${callSign}${i}`, status, noContact: false, urgency: urgencyRank(status, false),
      lastSeenMs: null, ageMin: null, loadTenths: null, loadUnit: null,
    })));
    const sorted = sortFleet([...rows].reverse());
    expect(sorted).toHaveLength(rows.length);
    for (let i = 1; i < sorted.length; i++) {
      const a = sorted[i - 1]!;
      const b = sorted[i]!;
      expect(a.urgency < b.urgency || (a.urgency === b.urgency && a.callSign <= b.callSign)).toBe(true);
    }
    expect(sorted.map((r) => r.status).filter((s, i, all) => all.indexOf(s) === i)).toEqual([...URGENCY_ORDER.slice(1), null]);
  });

  it("maps status codes to load statuses and not beacons or ACKs", () => {
    expect(loadStatusOf(StatusCode.POUR_STARTED)).toBe("POUR_STARTED");
    expect(loadStatusOf(StatusCode.POSITION_BEACON)).toBeNull();
    expect(loadStatusOf(StatusCode.TICKET_ACK)).toBeNull();
    expect(loadStatusOf(null)).toBeNull();
  });
});

describe("fleet rows: NO CONTACT, age and load (Req 28.8, 28.9, 48.4)", () => {
  it("flags NO CONTACT and clears it when a frame arrives", () => {
    const s = stateOf([truck("DT-01", StatusCode.EN_ROUTE)]);
    s.applyMessage({ type: "noContact", callSign: "DT-01", flag: true });
    expect(buildFleetRows(s.getSnapshot(), T0)[0]!.noContact).toBe(true);
    s.applyMessage({ type: "noContact", callSign: "DT-01", flag: false });
    expect(buildFleetRows(s.getSnapshot(), T0)[0]!.noContact).toBe(false);
  });

  it("shows the age in whole minutes since the last frame or beacon", () => {
    const s = stateOf([truck("DT-01", StatusCode.EN_ROUTE)]);
    expect(buildFleetRows(s.getSnapshot(), T0)[0]!.ageMin).toBe(5);
    expect(buildFleetRows(s.getSnapshot(), T0 - 10 * 60_000)[0]!.ageMin).toBe(0);
  });

  it("takes the load from today's tonnage, else from the open ticket, with units", () => {
    const s = stateOf(
      [truck("DT-01", StatusCode.LOADED), truck("RM-07", StatusCode.EN_ROUTE, { vehicleClass: "MIXER" }), truck("DT-02", null)],
      {
        tonnageToday: [{ id: 1, callSign: "DT-01", tonnageTenths: 180 }, { id: 2, callSign: "DT-01", tonnageTenths: 185 }],
        tickets: [
          { ticketId: 1, callSign: "RM-07", volumeTenths: 45, ticketStatus: "COMPLETED" },
          { ticketId: 2, callSign: "RM-07", volumeTenths: 60, ticketStatus: "SENT" },
        ],
      },
    );
    const rows = new Map(buildFleetRows(s.getSnapshot(), T0).map((r) => [r.callSign, r]));
    expect(loadParts(rows.get("DT-01")!)).toEqual({ value: "18.5", unit: "t" });
    expect(loadParts(rows.get("RM-07")!)).toEqual({ value: "6.0", unit: "m³" });
    expect(loadParts(rows.get("DT-02")!)).toBeNull();
  });

  it("filters by call sign and by status text, ignoring case", () => {
    const s = stateOf([truck("DT-01", StatusCode.EN_ROUTE), truck("RM-07", StatusCode.POUR_STARTED), truck("DT-03", StatusCode.LOADED)]);
    s.applyMessage({ type: "noContact", callSign: "DT-03", flag: true });
    const rows = buildFleetRows(s.getSnapshot(), T0);
    const label = (x: string) => x.replace(/_/g, " ");
    expect(filterFleet(rows, "rm-", label).map((r) => r.callSign)).toEqual(["RM-07"]);
    expect(filterFleet(rows, "pour", label).map((r) => r.callSign)).toEqual(["RM-07"]);
    expect(filterFleet(rows, "no contact", label).map((r) => r.callSign)).toEqual(["DT-03"]);
    expect(filterFleet(rows, "  ", label)).toHaveLength(3);
    expect(filterFleet(rows, "zzz", label)).toEqual([]);
  });
});

describe("fleet filter shortcut (Req 46.8)", () => {
  it("focuses on / unless typing in a field or a dialog is open", () => {
    expect(isFilterShortcut({ key: "/", targetTag: "BODY" })).toBe(true);
    expect(isFilterShortcut({ key: "/", targetTag: "INPUT" })).toBe(false);
    expect(isFilterShortcut({ key: "/", targetTag: "DIV", targetEditable: true })).toBe(false);
    expect(isFilterShortcut({ key: "/", targetTag: "BODY", dialogOpen: true })).toBe(false);
    expect(isFilterShortcut({ key: "/", targetTag: "BODY", ctrlKey: true })).toBe(false);
    expect(isFilterShortcut({ key: "a", targetTag: "BODY" })).toBe(false);
  });
});

describe("frame rows (Req 6.1, 6.8)", () => {
  it("lists frames newest first with the first-arrival Channel and named codes", () => {
    const s = stateOf([truck("DT-01", null)]);
    s.applyMessage({ type: "frame", frame: frame("DT-01", 1, T0 - 30_000), channel: "RADIO" });
    s.applyMessage({ type: "frame", frame: frame("DT-01", 2, T0 - 10_000, StatusCode.RETURNING), channel: "INTERNET" });
    s.applyMessage({ type: "frame", frame: frame("DT-02", 1, T0 - 20_000, StatusCode.LOADED), channel: "RADIO" });
    const rows = buildFrameRows(s.getSnapshot().frames);
    expect(rows.map((r) => r.frameMs)).toEqual([T0 - 10_000, T0 - 20_000, T0 - 30_000]);
    expect(rows.map((r) => r.channel)).toEqual(["INTERNET", "RADIO", "RADIO"]);
    expect(rows[0]).toMatchObject({ callSign: "DT-01", source: "TAPANA_QTZ", destination: "BLOCK_PLANT", coordinates: "10.6000, -61.3000", kind: { kind: "load", status: "RETURNING" } });
  });

  it("shows a Frame ID once, on the Channel it first arrived on", () => {
    const s = stateOf([]);
    const f = frame("DT-01", 1, T0 - 5_000);
    s.applyMessage({ type: "frame", frame: f, channel: "RADIO" });
    s.applyMessage({ type: "frame", frame: f, channel: "INTERNET" });
    const rows = buildFrameRows(s.getSnapshot().frames);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.channel).toBe("RADIO");
    expect(s.getSnapshot().counts.statusFrames).toEqual({ RADIO: 1, INTERNET: 0 });
    // A caller that did not de-duplicate still gets one row, from the first entry.
    const entry = s.getSnapshot().frames[0]!;
    expect(buildFrameRows([entry, { ...entry, channel: "INTERNET" }])).toHaveLength(1);
  });

  it("is sorted descending whatever the arrival order", () => {
    const s = stateOf([]);
    const channels: Channel[] = ["RADIO", "INTERNET"];
    [40, 5, 300, 12, 90, 7].forEach((offset, i) => s.applyMessage({ type: "frame", frame: frame(`DT-${i}`, i, T0 - offset * 1000), channel: channels[i % 2]! }));
    const times = buildFrameRows(s.getSnapshot().frames).map((r) => r.frameMs);
    expect(times).toHaveLength(6);
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });

  it("names protocol codes and falls back to hex for others", () => {
    expect(sourceName(SourceCode.MARACAS_LMS)).toBe("MARACAS_LMS");
    expect(destinationName(DestinationCode.CONCRETE_PLANT_2)).toBe("CONCRETE_PLANT_2");
    expect(sourceName(0x99)).toBe("0x0099");
    expect(sourceName(null)).toBe("");
    expect(formatCoordinates(null, 1)).toBe("");
  });

  it("summarises the first-arrival Channel of the listed frames", () => {
    const s = stateOf([]);
    s.applyMessage({ type: "frame", frame: frame("DT-01", 1, T0 - 30_000), channel: "RADIO" });
    s.applyMessage({ type: "frame", frame: frame("DT-02", 1, T0 - 10_000), channel: "RADIO" });
    s.applyMessage({ type: "frame", frame: frame("RM-07", 1, T0 - 20_000), channel: "INTERNET" });
    const sum = channelSummary(buildFrameRows(s.getSnapshot().frames));
    expect(sum).toEqual([
      { channel: "RADIO", frames: 2, lastCallSign: "DT-02", lastMs: T0 - 10_000 },
      { channel: "INTERNET", frames: 1, lastCallSign: "RM-07", lastMs: T0 - 20_000 },
    ]);
    expect(channelSummary([]).every((r) => r.frames === 0 && r.lastMs === null)).toBe(true);
  });
});

describe("counters (Req 6.6, 6.7, 27.4, 32.21)", () => {
  it("keeps status frames, beacons and ACKs apart per Channel", () => {
    const s = stateOf([], { counts: { statusFrames: { RADIO: 3, INTERNET: 4 }, beacons: { RADIO: 50, INTERNET: 60 }, acks: { RADIO: 1, INTERNET: 2 }, validStatusFrames: 7, discards: 5 } });
    const v = counterView(s.getSnapshot().counts);
    expect(v.valid).toBe(7);
    expect(v.discarded).toBe(5);
    expect(v.groups).toEqual([
      { id: "status", radio: 3, internet: 4 },
      { id: "beacons", radio: 50, internet: 60 },
      { id: "acks", radio: 1, internet: 2 },
    ]);
  });

  it("counts a beacon and an ACK in their own group only, and a duplicate once", () => {
    const s = stateOf([truck("DT-01", null)]);
    s.applyMessage({ type: "frame", frame: frame("DT-01", 1, T0), channel: "RADIO" });
    const beacon = { frameId: "b-1", callSign: "DT-01", lat: 10.5, lon: -61.4, frameTs: iso(T0), receivedAt: iso(T0) };
    s.applyMessage({ type: "beacon", position: beacon, channel: "INTERNET", positionUpdated: true });
    s.applyMessage({ type: "beacon", position: beacon, channel: "RADIO", positionUpdated: true });
    s.applyMessage({ type: "ack", callSign: "DT-01", frameId: "a-1", ticketId: 1, revision: 1, channel: "RADIO" });
    const v = counterView(s.getSnapshot().counts);
    expect(v.groups.map((g) => [g.radio, g.internet])).toEqual([[1, 0], [0, 1], [1, 0]]);
    expect(v.valid).toBe(1);
  });

  it("formats counts with thousands separators", () => {
    expect(formatCount(1204)).toBe("1,204");
    expect(formatCount(7)).toBe("7");
    expect(formatCount(1234567)).toBe("1,234,567");
    expect(formatCount(-3)).toBe("0");
  });
});

describe("panel view precedence (Req 46.9, 46.10, 46.11)", () => {
  it("shows empty only for a loaded panel with no data", () => {
    expect(panelStatusFor("ready", false)).toBe("empty");
    expect(panelStatusFor("ready", true)).toBe("ready");
    expect(panelStatusFor("loading", false)).toBe("loading");
    expect(panelStatusFor("error", false)).toBe("error");
  });

  it("puts offline over error, loading and empty, and keeps data with an offline line", () => {
    expect(tabViewFor("ready", false, true)).toEqual({ state: null, offlineLine: false });
    expect(tabViewFor("ready", true, true)).toEqual({ state: null, offlineLine: true });
    expect(tabViewFor("ready", true, false)).toEqual({ state: "offline", offlineLine: false });
    expect(tabViewFor("loading", true, false)).toEqual({ state: "offline", offlineLine: false });
    expect(tabViewFor("error", true, false)).toEqual({ state: "offline", offlineLine: false });
    expect(tabViewFor("loading", false, false)).toEqual({ state: "loading", offlineLine: false });
    expect(tabViewFor("error", false, false)).toEqual({ state: "error", offlineLine: false });
    expect(tabViewFor("ready", false, false)).toEqual({ state: "empty", offlineLine: false });
  });
});

describe("channel status store", () => {
  it("reports the dispatch radio as busy, clear or not listening", () => {
    expect(radioBusyState({ radio: "listening", radioBusy: true })).toBe("busy");
    expect(radioBusyState({ radio: "listening", radioBusy: false })).toBe("clear");
    for (const radio of ["off", "starting", "denied", "fault"] as const) expect(radioBusyState({ radio, radioBusy: true })).toBe("off");
  });

  it("notifies only when a field changes", () => {
    const store = new ChannelStatusStore();
    let n = 0;
    store.subscribe(() => { n += 1; });
    store.set({ radio: "listening" });
    store.set({ radio: "listening" });
    store.set({ txStation: "this-browser", radioBusy: true });
    expect(n).toBe(2);
    expect(store.getSnapshot()).toEqual({ radio: "listening", txStation: "this-browser", radioBusy: true });
  });
});
