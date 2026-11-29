import { expect, type Page, type TestInfo } from "@playwright/test";
import type { LoadStatusName } from "../../../src/design/status";
import { DestinationCode, SourceCode, StatusCode } from "../../../src/protocol/types";
import { validateConfig, type SystemConfig } from "../../../config/config-schema";
import { toPublicConfig, type PublicConfig } from "../../../config/public-config";
import { testConfig } from "../../fixtures/test-config";
import { blockExternalRequests, themeFor } from "./index";

// Dashboard e2e helpers (task 20.12; Req 7.3, 46.1, 46.2, 46.11, 50.9).
// The Dashboard needs no MySQL in e2e. The specs stub `/ws` with `routeWebSocket` and answer with the messages a SyncHub
// sends on attach, as the Driver specs stub their API paths with `page.route`. The server under test may still reach a
// database (Next.js loads `.env.local`), so every sync and configuration path the console reads is stubbed: `/ws`, the
// SSE fallback `/api/events` and `GET /api/config` (ghostlink-admin-maps Req 13.5, 13.13). None is answered by the server.

/** Validated public configuration body, as `GET /api/config` sends it, with its Configuration Version and Config Source. */
function publicBody(cfg: SystemConfig, version = 1): PublicConfig {
  const v = validateConfig(cfg);
  if (!v.valid) throw new Error(`e2e dashboard config is invalid: ${v.errors.join("; ")}`);
  return toPublicConfig(v.config, { version, source: "SEED_FILE" });
}

/** The Fixture Configuration with the call signs the Dashboard fixtures use, and no Saved Pour Sites (Req 14.7). */
function consoleConfig(): SystemConfig {
  return {
    ...(structuredClone(testConfig) as SystemConfig),
    callSigns: {
      "DUMP-01": { vehicleClass: "DUMP_TRUCK" },
      "DUMP-02": { vehicleClass: "DUMP_TRUCK" },
      "TEF-5690": { vehicleClass: "DUMP_TRUCK" },
      "MIX-01": { vehicleClass: "READY_MIX" },
      "MIX-02": { vehicleClass: "READY_MIX" },
    },
    savedSites: {},
  };
}

/**
 * `GET /api/config` of the console specs. The specs name its sites (Tapana Quarry, Concrete Plant 1, ...) and return
 * reasons in text, so it is fixed here instead of being read from the server, whose active configuration is whatever
 * its database holds.
 */
export const DASHBOARD_CONFIG_BODY: PublicConfig = publicBody(consoleConfig());

/** `GET /api/map/types` with no satellite tileset on the server (ghostlink-admin-maps Req 15.9, 18.8). */
export const MAP_TYPES_UNAVAILABLE = { satellite: { available: false, reason: "tileset file is missing" } } as const;

/** Fixed clock so every time on screen is stable. 14:32:07 in Port of Spain (UTC-4). */
export const FIXED_TIME = new Date("2025-03-12T18:32:07Z");

/** Snapshot of a database with no rows: every list is empty and every counter is zero (Req 7.3). */
export const EMPTY_SNAPSHOT = {
  type: "snapshot",
  fleet: [],
  inventory: [],
  alerts: [],
  tickets: [],
  counts: {
    statusFrames: { RADIO: 0, INTERNET: 0 },
    beacons: { RADIO: 0, INTERNET: 0 },
    acks: { RADIO: 0, INTERNET: 0 },
    validStatusFrames: 0,
    discards: 0,
  },
  hydration: [],
  tonnageToday: [],
  pours: [],
  returnedConcrete: [],
  demurrage: [],
  volumeSummaryToday: { pouredTenths: 0 },
} as const;

// ---------------------------------------------------------------------------------------------------------------
// Seeded fleet, positions and frames (task 20.2). The values are wire rows as a SyncHub sends them.

const minutesAgo = (min: number, sec = 0): string => new Date(FIXED_TIME.getTime() - min * 60_000 - sec * 1000).toISOString();

export interface FixtureTruck {
  callSign: string;
  vehicleClass: "DUMP_TRUCK" | "READY_MIX";
  /** Load status name, or null for a truck that has sent no status yet. */
  status: LoadStatusName | null;
  lat: number;
  lon: number;
  /** Minutes before FIXED_TIME of the last frame or beacon. */
  seenMinAgo: number;
  noContact?: boolean;
  /** Latest haul volume today in tenths of a cubic yard (the wire key keeps its name, Req 10.5). */
  tonnageTenths?: number;
}

/**
 * Ten trucks: one per load status, one `NO CONTACT` truck whose last status was EN_ROUTE, and one with no status.
 * DUMP-03, MIX-02 and MIX-04 sit within a few hundred metres of a configured plant, and MIX-01 beside its pour site,
 * so the label layout has overlapping labels to resolve.
 */
export const FIXTURE_TRUCKS: readonly FixtureTruck[] = [
  { callSign: "DUMP-01", vehicleClass: "DUMP_TRUCK", status: "LOADED", lat: 10.69, lon: -61.3, seenMinAgo: 2, tonnageTenths: 185 },
  { callSign: "DUMP-02", vehicleClass: "DUMP_TRUCK", status: "EN_ROUTE", lat: 10.62, lon: -61.35, seenMinAgo: 3 },
  { callSign: "DUMP-03", vehicleClass: "DUMP_TRUCK", status: "DUMPED_AT_HOPPER", lat: 10.6509, lon: -61.4012, seenMinAgo: 1 },
  { callSign: "DUMP-04", vehicleClass: "DUMP_TRUCK", status: "RETURNING", lat: 10.68, lon: -61.38, seenMinAgo: 4 },
  { callSign: "DUMP-05", vehicleClass: "DUMP_TRUCK", status: "EN_ROUTE", lat: 10.55, lon: -61.36, seenMinAgo: 23, noContact: true },
  { callSign: "MIX-01", vehicleClass: "READY_MIX", status: "ARRIVED_ON_SITE", lat: 10.4205, lon: -61.4505, seenMinAgo: 5 },
  { callSign: "MIX-02", vehicleClass: "READY_MIX", status: "POUR_STARTED", lat: 10.5394, lon: -61.3004, seenMinAgo: 6 },
  { callSign: "MIX-03", vehicleClass: "READY_MIX", status: "POUR_COMPLETE", lat: 10.58, lon: -61.42, seenMinAgo: 7 },
  { callSign: "MIX-04", vehicleClass: "READY_MIX", status: "RETURNED_TO_PLANT", lat: 10.6612, lon: -61.5115, seenMinAgo: 8 },
  { callSign: "MIX-05", vehicleClass: "READY_MIX", status: null, lat: 10.5, lon: -61.4, seenMinAgo: 9 },
];

/** Fleet table order: urgency (NO CONTACT, then ARRIVED, POUR STARTED, POUR COMPLETE, LOADED, EN ROUTE, ...), then call sign. */
export const FIXTURE_URGENCY_ORDER = [
  "DUMP-05", "MIX-01", "MIX-02", "MIX-03", "DUMP-01", "DUMP-02", "DUMP-03", "DUMP-04", "MIX-04", "MIX-05",
] as const;

/** Open ticket of MIX-01. Its pour site is a marker and its volume is the LOAD of that truck. */
export const FIXTURE_TICKET = {
  ticketId: 10482, callSign: "MIX-01", jobSite: "Couva Pour Site", siteLat: 10.42, siteLon: -61.45,
  ticketStatus: "ARRIVED_POURING", volumeTenths: 60, revision: 1,
} as const;

/** A completed ticket: its pour site has no marker. */
const CLOSED_TICKET = {
  ticketId: 10470, callSign: "MIX-03", jobSite: "Arima Pour Site", siteLat: 10.63, siteLon: -61.28,
  ticketStatus: "COMPLETED", volumeTenths: 80, revision: 2,
} as const;

/** Beacon-time of the NO CONTACT truck: 23 minutes before 14:32:07 in Port of Spain. */
export const FIXTURE_NO_CONTACT_TIME = "14:09";

const STATUS_CODE_OF: Record<LoadStatusName, number> = StatusCode;

/** Session counters at the snapshot. The frame events of `fixtureFrames` add to them. */
export const FIXTURE_COUNTS = {
  statusFrames: { RADIO: 40, INTERNET: 12 },
  beacons: { RADIO: 7, INTERNET: 3 },
  acks: { RADIO: 5, INTERNET: 2 },
  validStatusFrames: 52,
  discards: 4,
} as const;

export function fixtureSnapshot() {
  return {
    ...EMPTY_SNAPSHOT,
    fleet: FIXTURE_TRUCKS.map((t) => ({
      callSign: t.callSign,
      vehicleClass: t.vehicleClass,
      lastStatus: t.status === null ? null : STATUS_CODE_OF[t.status],
      lastStatusTs: t.status === null ? null : minutesAgo(t.seenMinAgo + 1),
      lastSeenAt: minutesAgo(t.seenMinAgo, 7),
      lastLat: t.lat,
      lastLon: t.lon,
      lastPositionTs: minutesAgo(t.seenMinAgo, 7),
      loadingSite: null,
    })),
    tonnageToday: FIXTURE_TRUCKS.filter((t) => t.tonnageTenths !== undefined).map((t, i) => ({
      id: i + 1, callSign: t.callSign, tonnageTenths: t.tonnageTenths, source: "SCALE",
    })),
    tickets: [FIXTURE_TICKET, CLOSED_TICKET],
    counts: FIXTURE_COUNTS,
  };
}

/** `GET /api/fleet`: the `NO CONTACT` flags that the snapshot does not carry. */
export const fixtureFleetFlags = () => ({
  fleet: FIXTURE_TRUCKS.map((t) => ({ callSign: t.callSign, noContact: t.noContact === true })),
});

// ---------------------------------------------------------------------------------------------------------------
// Operations fixture (task 20.3): alerts of every type, inventory, hydration timers, demurrage and tonnage entries.
// It is opt-in (`ops: true`), so the fleet and map specs keep their data. Rows are wire rows as a SyncHub sends them.

const minutesAhead = (min: number, sec = 0): string => new Date(FIXED_TIME.getTime() + min * 60_000 + sec * 1000).toISOString();

/** Alerts the server lists, oldest first within a severity. `NO CONTACT` and `UNDELIVERED` are derived by the client. */
export const OPS_ALERTS = [
  {
    id: 1, type: "LOW_STOCK", status: "ACTIVE", plantCode: "BLOCK_PLANT", aggregate: "QUARTZITE", levelTenths: 800,
    thresholdTenths: 1000, createdAt: minutesAgo(30),
  },
  {
    id: 2, type: "TONNAGE_REVIEW", status: "ACTIVE", callSign: "DUMP-01", tonnageLogId: 2, createdAt: minutesAgo(20),
    detail: { reportedTenths: 350, minTenths: 50, maxTenths: 300 },
  },
  {
    id: 3, type: "VOLUME_REVIEW", status: "ACTIVE", callSign: "MIX-01", ticketId: 10482, createdAt: minutesAgo(5),
    detail: { ticketVolumeTenths: 60, pouredTenths: 50, returnedTenths: 20, toleranceTenths: 5, conditions: ["OVER_TOLERANCE"] },
  },
  { id: 4, type: "HYDRATION_EXPIRY", status: "ACTIVE", callSign: "MIX-02", remainingSeconds: 0, createdAt: minutesAgo(2) },
  { id: 5, type: "HYDRATION_WARNING", status: "ACTIVE", callSign: "MIX-03", remainingSeconds: 1530, createdAt: minutesAgo(8) },
] as const;

/**
 * Alerts of the haul-cubic-yards change, sent with `handle.send` so that the other specs keep their counts and baselines:
 * a Haul Review Alert for a `LOADED` frame sent before the cutover (no entry to correct) and an Unrouted Dump Alert whose
 * `createdAt` is the frame time of the dump (Req 4.8, 12.2, 12.6).
 */
export const OPS_HAUL_ALERTS = {
  preCutover: {
    id: 9, type: "TONNAGE_REVIEW", status: "ACTIVE", callSign: "DUMP-03", frameId: "DUMP-03:10482:1741804327",
    createdAt: minutesAgo(15), detail: { preCutover: true },
  },
  unrouted: {
    id: 10, type: "DUMP_UNROUTED", status: "ACTIVE", callSign: "DUMP-02", frameId: "DUMP-02:00009:1741804327",
    createdAt: minutesAgo(10), detail: { sourceCode: 1, destCode: 0 },
  },
} as const;

/** Alert Area order at FIXED_TIME: critical first (oldest first), then warnings (oldest first). */
export const OPS_ALERT_ORDER = [
  "alert-4", "no-contact-DUMP-05", "undelivered-10471", "alert-1", "alert-2", "alert-5", "alert-3",
] as const;

export const OPS_UNDELIVERED_TICKET = {
  ticketId: 10471, callSign: "MIX-02", jobSite: "Chaguanas Pour Site", ticketStatus: "SENT", deliveryState: "UNDELIVERED",
  attemptCount: 5, volumeTenths: 70, revision: 1,
} as const;

export const OPS_INVENTORY = [
  { plantCode: "BLOCK_PLANT", aggregate: "QUARTZITE", levelTenths: 800, updatedAt: minutesAgo(30) },
  { plantCode: "BLOCK_PLANT", aggregate: "LIMESTONE", levelTenths: 1500, updatedAt: minutesAgo(90) },
  { plantCode: "CONCRETE_PLANT_1", aggregate: "QUARTZITE", levelTenths: 2400, updatedAt: minutesAgo(45) },
  { plantCode: "CONCRETE_PLANT_1", aggregate: "LIMESTONE", levelTenths: 3100, updatedAt: minutesAgo(45) },
  { plantCode: "CONCRETE_PLANT_2", aggregate: "LIMESTONE", levelTenths: 1800, updatedAt: minutesAgo(12) },
] as const;

/** Active hydration timers. MIX-02 has expired, MIX-03 is inside its warning threshold, MIX-04 is not. */
export const OPS_HYDRATION = [
  { callSign: "MIX-02", ticketId: 10471, startedAt: minutesAgo(91), expiresAt: minutesAgo(1), warnAt: minutesAgo(31), state: "ACTIVE" },
  { callSign: "MIX-03", ticketId: 10470, startedAt: minutesAgo(64), expiresAt: minutesAhead(25, 30), warnAt: minutesAgo(5), state: "ACTIVE" },
  { callSign: "MIX-04", ticketId: null, startedAt: minutesAgo(28), expiresAt: minutesAhead(62), warnAt: minutesAhead(32), state: "ACTIVE" },
] as const;

/** Billing events: one loading, one Site Demurrage, and a Site Demurrage whose excess is zero (not shown). */
export const OPS_DEMURRAGE = [
  {
    id: 1, kind: "LOADING", frameId: "e-0001", ticketId: null, callSign: "DUMP-01", loadingSite: "Tapana Quarry", freeMinutes: 60,
    waitSeconds: 4530, excessMinutes: 16, chargeCents: 8000, createdAt: minutesAgo(10),
  },
  {
    id: 2, kind: "SITE", frameId: null, ticketId: 10482, callSign: "MIX-01", loadingSite: "Couva Pour Site", freeMinutes: 30,
    waitSeconds: 2400, excessMinutes: 10, chargeCents: 5000, createdAt: minutesAgo(2),
  },
  {
    id: 3, kind: "SITE", frameId: null, ticketId: 10470, callSign: "MIX-03", loadingSite: "Arima Pour Site", freeMinutes: 30,
    waitSeconds: 1500, excessMinutes: 0, chargeCents: 0, createdAt: minutesAgo(40),
  },
] as const;

/** Haul entries of DUMP-01 (highest id is the latest, so the fleet Load column shows 18.5 yd³). */
export const OPS_TONNAGE = [
  {
    id: 1, callSign: "DUMP-01", sourceCode: SourceCode.MARACAS_LMS, destCode: DestinationCode.CONCRETE_PLANT_2, aggregate: "LIMESTONE",
    tonnageTenths: 120, tonnageSource: "ENTERED", scaleTicket: "ST-4408", corrected: false, ts: minutesAgo(82),
  },
  {
    id: 2, callSign: "DUMP-01", sourceCode: SourceCode.TAPANA_QTZ, destCode: DestinationCode.BLOCK_PLANT, aggregate: "QUARTZITE",
    tonnageTenths: 200, tonnageSource: "ESTIMATED", scaleTicket: null, corrected: false, ts: minutesAgo(42),
  },
  {
    id: 3, callSign: "DUMP-01", sourceCode: SourceCode.TAPANA_QTZ, destCode: DestinationCode.BLOCK_PLANT, aggregate: "QUARTZITE",
    tonnageTenths: 185, tonnageSource: "ENTERED", scaleTicket: "ST-4471", corrected: true, ts: minutesAgo(12),
  },
] as const;

/** Audit rows of tonnage entry 3, newest first as a server may send them. The panel shows them oldest first. */
export const OPS_AUDIT = [
  { id: 12, correctionId: "c-0003", dispatcher: "A. Ramdeen", correctedAt: minutesAgo(12), oldTenths: 190, newTenths: 185 },
  { id: 10, correctionId: "c-0001", dispatcher: "K. Baptiste", correctedAt: minutesAgo(35), oldTenths: 200, newTenths: 195 },
  { id: 11, correctionId: "c-0002", dispatcher: "A. Ramdeen", correctedAt: minutesAgo(20), oldTenths: 195, newTenths: 190 },
] as const;

/** The seeded snapshot plus the operations data. */
export function opsSnapshot() {
  const base = fixtureSnapshot();
  return {
    ...base,
    alerts: [...OPS_ALERTS],
    inventory: [...OPS_INVENTORY],
    hydration: [...OPS_HYDRATION],
    demurrage: [...OPS_DEMURRAGE],
    tonnageToday: [...OPS_TONNAGE],
    tickets: [...base.tickets, OPS_UNDELIVERED_TICKET],
  };
}

type Mutable = { [k: string]: unknown } & { returnedConcrete: Record<string, unknown>[]; alerts: Record<string, unknown>[]; demurrage: Record<string, unknown>[]; tonnageToday: Record<string, unknown>[]; inventory: Record<string, unknown>[] };

/** Applies a broadcast message to the stub's snapshot, as a database would, so a reload sends the new state. */
function applyToServerState(state: Mutable, m: { type?: string; [k: string]: unknown }): void {
  const upsert = (list: Record<string, unknown>[], row: Record<string, unknown>, same: (a: Record<string, unknown>) => boolean) => {
    const i = list.findIndex(same);
    if (i >= 0) list[i] = row;
    else list.push(row);
  };
  switch (m.type) {
    case "demurrage": {
      const e = m.event as Record<string, unknown>;
      upsert(state.demurrage, e, (a) => (e.ticketId != null ? a.ticketId === e.ticketId : false));
      break;
    }
    case "alert": {
      const a = m.alert as Record<string, unknown>;
      if (a.status === "RESOLVED") state.alerts = state.alerts.filter((x) => x.id !== a.id);
      else upsert(state.alerts, a, (x) => x.id === a.id);
      break;
    }
    case "tonnage": {
      const e = m.entry as Record<string, unknown>;
      upsert(state.tonnageToday, e, (x) => x.id === e.id);
      break;
    }
    case "returned": {
      const r = m.record as Record<string, unknown>;
      upsert(state.returnedConcrete, r, (x) => x.id === r.id);
      break;
    }
    case "inventory": {
      const row = { plantCode: m.plant, aggregate: m.aggregate, levelTenths: m.level, updatedAt: FIXED_TIME.toISOString() };
      upsert(state.inventory, row, (x) => x.plantCode === m.plant && x.aggregate === m.aggregate);
      break;
    }
  }
}

export interface FixtureFrame {
  frameId: string;
  channel: "RADIO" | "INTERNET";
  callSign: string;
  /** ISO time of the frame. */
  frameTs: string;
}

/**
 * `count` status frames from the fixture trucks, newest first by index, 20 s apart and all older than the last
 * status of every truck, so they fill the frame list and the counters without moving a truck. Every third frame
 * arrives over INTERNET.
 */
export function fixtureFrames(count: number): FixtureFrame[] {
  return Array.from({ length: count }, (_, i) => ({
    frameId: `f-${String(i).padStart(4, "0")}`,
    channel: i % 3 === 0 ? "INTERNET" : "RADIO",
    callSign: FIXTURE_TRUCKS[i % 9]!.callSign,
    frameTs: new Date(FIXED_TIME.getTime() - 30 * 60_000 - i * 20_000).toISOString(),
  }));
}

function frameMessage(f: FixtureFrame, channel: "RADIO" | "INTERNET" = f.channel) {
  const truck = FIXTURE_TRUCKS.find((t) => t.callSign === f.callSign)!;
  return {
    type: "frame",
    channel,
    frame: {
      frameId: f.frameId,
      callSign: f.callSign,
      sourceCode: truck.vehicleClass === "DUMP_TRUCK" ? SourceCode.TAPANA_QTZ : SourceCode.MARACAS_LMS,
      destCode: truck.vehicleClass === "DUMP_TRUCK" ? DestinationCode.BLOCK_PLANT : DestinationCode.CONCRETE_PLANT_2,
      status: truck.status === null ? StatusCode.EN_ROUTE : STATUS_CODE_OF[truck.status],
      lat: truck.lat,
      lon: truck.lon,
      frameTs: f.frameTs,
      receivedAt: f.frameTs,
    },
  };
}

/** Beacon of a truck: moves its marker, never its status. */
export function beaconMessage(callSign: string, lat: number, lon: number, frameId = `b-${callSign}`) {
  return {
    type: "beacon",
    channel: "RADIO",
    positionUpdated: true,
    position: { frameId, callSign, lat, lon, frameTs: FIXED_TIME.toISOString(), receivedAt: FIXED_TIME.toISOString() },
  };
}

export type PanelStateName = "ready" | "empty" | "loading" | "error" | "offline";

export interface ConsoleOptions {
  /**
   * Server state. `ready` answers hello and the empty snapshot. `unavailable` closes with 1013, as server.ts does
   * without MySQL. Superseded by `state`.
   */
  server?: "ready" | "unavailable";
  /**
   * State the panels are in:
   * - `empty`: the snapshot has no rows (default).
   * - `ready`: the seeded fleet, tickets and counters, then `frames` status frames.
   * - `loading`: connected, snapshot not yet sent.
   * - `error`: the snapshot is malformed, so the panels show their error state.
   * - `offline`: the server closes the socket with 1013.
   */
  state?: PanelStateName;
  /** Number of frame events sent after the seeded snapshot. Default 12. */
  frames?: number;
  /**
   * With `state: "ready"`: seed the operations data of `opsSnapshot` (alerts of every type, inventory, hydration, billing and
   * tonnage) and let the stub act as the server for `POST /api/alerts/{id}/ack`. Messages sent with `send` also change the
   * stub's state, so a reload receives them in its snapshot. Default false.
   */
  ops?: boolean;
  /**
   * With `state: "ready"`: replaces the tickets, Pour Records and billing events of the snapshot (task 20.4). Rows are wire
   * rows as a SyncHub sends them (see `TICKET_FIXTURE`).
   */
  ticketData?: { tickets: readonly unknown[]; pours?: readonly unknown[]; demurrage?: readonly unknown[] };
  /** With `state: "ready"`: Returned Concrete Records of the snapshot (task 20.9), as wire rows (see `RETURNED_FIXTURE`). */
  returnedData?: readonly unknown[];
  /** Viewport override. Default: the project viewport. */
  viewport?: { width: number; height: number };
  /** Runs after the origin guard is installed and before the page loads, for example to abort one request. */
  before?: (page: Page) => Promise<void>;
}

export interface ConsoleHandle {
  assertNone: () => void;
  /** Hosts of every HTTP and WebSocket request the page made. */
  hosts: () => string[];
  /** Sends one message over the stubbed `/ws`, as the server would, and records its effect for the next snapshot. */
  send: (message: unknown) => void;
  /** Alert ids the stub received `POST /api/alerts/{id}/ack` for. */
  acked: () => number[];
  /** URLs of every request of the page, in order. */
  urls: () => string[];
  /** Closes the stubbed `/ws` with 1013 and refuses every reconnect, as a server that lost its database does (task 20.8). */
  disconnect: () => void;
}

/** Opens `/dashboard` with the server stubbed, in the project theme, and waits until the shell is online. */
export async function openConsole(page: Page, testInfo: TestInfo, opts: ConsoleOptions = {}): Promise<ConsoleHandle> {
  const theme = themeFor(testInfo);
  const state: PanelStateName = opts.state ?? (opts.server === "unavailable" ? "offline" : "empty");
  const external = await blockExternalRequests(page);
  const seen = new Set<string>();
  const urls: string[] = [];
  page.on("request", (r) => {
    seen.add(new URL(r.url()).host);
    urls.push(r.url());
  });
  page.on("websocket", (ws) => seen.add(new URL(ws.url()).host));

  // Registered before `opts.before`, so a spec's own `/api/config` route takes precedence.
  await page.route(/\/api\/config$/, (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(DASHBOARD_CONFIG_BODY) }));
  // The stub serves sync over `/ws` only. A WebSocket that never opens makes the client try the SSE fallback, which
  // answers 503 as the route does without a SyncHub, so an offline console stays offline (Req 7.4, 46.11).
  await page.route(/\/api\/events$/, (r) =>
    r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Sync is not ready." }) }));
  await page.route(/\/api\/fleet$/, (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(state === "ready" ? fixtureFleetFlags() : { fleet: [] }),
    }),
  );
  // The satellite tileset is not part of the repository, so the Map Types answer is stubbed as unavailable: baselines then
  // do not depend on a file on the machine that runs them. A spec's own `/api/map/types` route (in `before`) takes precedence.
  await page.route(/\/api\/map\/types$/, (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(MAP_TYPES_UNAVAILABLE) }));
  let socket: { send: (data: string) => void; close: (options?: { code?: number; reason?: string }) => void } | null = null;
  const live = structuredClone(opts.ops ? opsSnapshot() : fixtureSnapshot()) as unknown as Mutable;
  if (opts.ticketData) {
    live.tickets = structuredClone([...opts.ticketData.tickets]);
    live.pours = structuredClone([...(opts.ticketData.pours ?? [])]);
    live.demurrage = structuredClone([...(opts.ticketData.demurrage ?? [])]) as Record<string, unknown>[];
  }
  if (opts.returnedData) live.returnedConcrete = structuredClone([...opts.returnedData]) as Record<string, unknown>[];
  const acked: number[] = [];
  if (opts.ops && state === "ready") {
    await page.route(/\/api\/alerts\/\d+\/ack$/, (r) => {
      const id = Number(/alerts\/(\d+)\/ack/.exec(r.request().url())![1]);
      const alert = live.alerts.find((a) => a.id === id);
      if (!alert) return r.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: `Alert ${id} was not found.` }) });
      acked.push(id);
      const next = { ...alert, status: "ACKNOWLEDGED", acknowledgedAt: FIXED_TIME.toISOString() };
      applyToServerState(live, { type: "alert", alert: next });
      socket?.send(JSON.stringify({ type: "alert", alert: next }));
      return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(next) });
    });
  }
  let refuse = false;
  // Connection attempts of the page. The Sync client opens `/ws` from an effect, so the first attempt proves the page is hydrated.
  let wsAttempts = 0;
  await page.routeWebSocket(/\/ws$/, (ws) => {
    wsAttempts += 1;
    if (state === "offline" || refuse) {
      ws.close({ code: 1013, reason: "Sync is not ready." });
      return;
    }
    socket = ws;
    ws.send(JSON.stringify({ type: "hello", sessionId: "c1" }));
    if (state === "loading") return; // connected, no snapshot yet
    if (state === "error") {
      ws.send(JSON.stringify({ type: "snapshot" })); // malformed: the lists are missing
      return;
    }
    if (state === "empty") {
      ws.send(JSON.stringify(EMPTY_SNAPSHOT));
      return;
    }
    ws.send(JSON.stringify(live));
    for (const f of fixtureFrames(opts.frames ?? (opts.ops ? 0 : 12))) ws.send(JSON.stringify(frameMessage(f)));
  });

  if (opts.before) await opts.before(page);
  if (opts.viewport) await page.setViewportSize(opts.viewport);
  // Frozen first, one minute early. React keeps the server-rendered clock text when the client text differs and the
  // client time never changes, so the clock is moved to FIXED_TIME after hydration (see below).
  await page.clock.setFixedTime(new Date(FIXED_TIME.getTime() - 60_000));
  // The stored theme is seeded once per tab, so a reload keeps what the app stored (Req 46.3).
  await page.addInitScript((t) => {
    try {
      if (!sessionStorage.getItem("e2e-theme-seeded")) {
        sessionStorage.setItem("e2e-theme-seeded", "1");
        localStorage.setItem("ghostlink_dash_theme", t);
      }
    } catch {
      /* storage unavailable */
    }
  }, theme);
  // The Next.js dev indicator is a fixed badge that axe counts as an obscuring element. Hide it (dev tooling only).
  // Passed as a string: tsx wraps named functions in a `__name` helper that does not exist in the page.
  await page.addInitScript({
    content: `(function () {
      function hide() {
        if (!document.documentElement || document.getElementById("e2e-hide-dev-overlay")) return;
        var s = document.createElement("style");
        s.id = "e2e-hide-dev-overlay";
        s.textContent = "nextjs-portal { display: none !important; }";
        (document.head || document.documentElement).appendChild(s);
      }
      hide();
      new MutationObserver(hide).observe(document, { childList: true, subtree: true });
    })();`,
  });
  await page.goto("/dashboard");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState("load");
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await waitForConsole(page, state === "offline" ? "unavailable" : "ready");
  // `OFFLINE` is also the server-rendered text, so unlike `ONLINE` it does not show that the page is hydrated. Under load
  // the hydration could then outlast the 10 s clock check below, and a disabled control was asserted before it existed
  // in its final form. The first `/ws` attempt comes from an effect, so wait for it.
  await expect.poll(() => wsAttempts, { message: "the page opens /ws once hydrated", timeout: 60_000 }).toBeGreaterThan(0);
  await page.clock.setFixedTime(FIXED_TIME);
  await expect(page.locator("header time")).toHaveText("14:32:07 AST (UTC-4)", { timeout: 10_000 });
  return {
    assertNone: () => external.assertNone(),
    hosts: () => [...seen],
    urls: () => [...urls],
    acked: () => [...acked],
    disconnect: () => {
      refuse = true;
      socket?.close({ code: 1013, reason: "Sync is not ready." });
    },
    send: (message) => {
      if (!socket) throw new Error("The stubbed /ws is not connected.");
      applyToServerState(live, message as { type?: string });
      socket.send(JSON.stringify(message));
    },
  };
}

/** Waits for hydration and for the connection state the stub produces. */
export async function waitForConsole(page: Page, server: "ready" | "unavailable" = "ready"): Promise<void> {
  await expect(page.getByRole("banner")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(server === "ready" ? /^ONLINE/ : /^OFFLINE/).first()).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  right: number;
  bottom: number;
}

/** Bounding box of the first element matching `selector`, or null. */
export async function boxOf(page: Page, selector: string): Promise<Box | null> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom };
  }, selector);
}

// ---------------------------------------------------------------------------------------------------------------
// Ticket fixture (task 20.4): the public config body the form reads from `GET /api/config`, and ticket rows in every
// status and delivery state, with Pour Records and a Site Demurrage event. Rows are wire rows as a SyncHub sends them.

/** `GET /api/config` as the ticket form needs it: five ready-mix call signs, one dump truck and the ticket limits. */
// The full public shape, with `version` and `source`: the Config Client rejects a partial body, and every panel then
// stays in its configuration error state (ghostlink-admin-maps Req 13.13, 13.14).
const ticketBase = consoleConfig();
export const TICKET_CONFIG_BODY: PublicConfig = publicBody({
  ...ticketBase,
  callSigns: {
    "DUMP-01": { vehicleClass: "DUMP_TRUCK" },
    "MIX-01": { vehicleClass: "READY_MIX" },
    "MIX-02": { vehicleClass: "READY_MIX" },
    "MIX-03": { vehicleClass: "READY_MIX" },
    "MIX-04": { vehicleClass: "READY_MIX" },
    "MIX-05": { vehicleClass: "READY_MIX" },
  },
  tickets: { ...ticketBase.tickets, maxVolumeM3: 12, notesMaxBytes: 120, fragmentSizeBytes: 100 },
  pour: {
    ...ticketBase.pour,
    returnReasons: [{ code: 1, name: "EXCESS_ORDERED", label: "Excess ordered" }, { code: 2, name: "SITE_NOT_READY", label: "Site not ready" }],
  },
});

const ticketRow = (r: Record<string, unknown>) => ({
  siteLat: 10.42, siteLon: -61.45, notes: "", batchingPlant: null, revision: 1, attemptCount: 0, lastAttempt: null, ...r,
});

/** Newest batch time first: 10490, 10475, 10471, 10482, 10470, 10460. Batch times are UTC, so 12:00Z is 08:00 in Port of Spain. */
export const TICKET_FIXTURE = {
  tickets: [
    ticketRow({
      ticketId: 10460, callSign: "MIX-05", customer: "Ramdeen Builders", jobSite: "Sangre Grande Pour Site", mixDesign: "C25",
      volumeTenths: 50, batchTime: "2025-03-10T13:00:00.000Z", ticketStatus: "CANCELLED", deliveryState: "DELIVERED", revision: 2, attemptCount: 2,
      lastAttempt: { transport: "INTERNET", startedAt: "2025-03-10T13:10:00.000Z" },
    }),
    ticketRow({
      ticketId: 10470, callSign: "MIX-03", customer: "Baptiste Contracting", jobSite: "Arima Pour Site", mixDesign: "C30",
      volumeTenths: 80, batchTime: "2025-03-11T13:00:00.000Z", ticketStatus: "COMPLETED", deliveryState: "DELIVERED", revision: 2, attemptCount: 1,
      lastAttempt: { transport: "VHF", startedAt: "2025-03-11T13:05:00.000Z" },
    }),
    ticketRow({
      ticketId: 10482, callSign: "MIX-01", customer: "Maharaj Homes", jobSite: "Couva Pour Site", mixDesign: "C25",
      volumeTenths: 60, batchTime: "2025-03-12T12:00:00.000Z", ticketStatus: "ARRIVED_POURING", deliveryState: "DELIVERED", attemptCount: 1,
      lastAttempt: { transport: "INTERNET", startedAt: "2025-03-12T12:05:00.000Z" }, batchingPlant: "CONCRETE_PLANT_2",
    }),
    ticketRow({
      ticketId: 10471, callSign: "MIX-02", customer: "Chaguanas Concrete Works", jobSite: "Chaguanas Pour Site", mixDesign: "C35",
      volumeTenths: 70, batchTime: "2025-03-12T14:00:00.000Z", ticketStatus: "SENT", deliveryState: "UNDELIVERED", attemptCount: 5,
      lastAttempt: { transport: "VHF", startedAt: "2025-03-12T14:20:00.000Z" },
    }),
    ticketRow({
      ticketId: 10475, callSign: "MIX-01", customer: "Ali & Sons", jobSite: "Freeport Pour Site", mixDesign: "C25",
      volumeTenths: 45, batchTime: "2025-03-12T16:00:00.000Z", ticketStatus: "ACKNOWLEDGED", deliveryState: "DELIVERED", attemptCount: 1,
      lastAttempt: { transport: "INTERNET", startedAt: "2025-03-12T16:02:00.000Z" },
    }),
    ticketRow({
      ticketId: 10490, callSign: "MIX-04", customer: "Singh Developments", jobSite: "Debe Pour Site", mixDesign: "C30",
      volumeTenths: 40, batchTime: "2025-03-12T20:00:00.000Z", ticketStatus: "CREATED", deliveryState: "PENDING",
    }),
  ],
  pours: [
    { ticketId: 10482, orderedTenths: 60, pouredTenths: 50, returnedTenths: 10, reasonCode: 1, onSiteWaitSec: 1500, pourDurationSec: 2400, corrected: false },
    { ticketId: 10470, orderedTenths: 80, pouredTenths: 80, returnedTenths: 0, reasonCode: 0, onSiteWaitSec: 600, pourDurationSec: 1800, corrected: true },
  ],
  demurrage: [
    { id: 1, kind: "SITE", frameId: null, ticketId: 10470, callSign: "MIX-03", loadingSite: "Arima Pour Site", freeMinutes: 30, waitSeconds: 2400, excessMinutes: 10, chargeCents: 5000, createdAt: "2025-03-11T14:00:00.000Z" },
  ],
} as const;

/** Ticket ids in the default list order: batch time descending. */
export const TICKET_ORDER = [10490, 10475, 10471, 10482, 10470, 10460] as const;

// ---------------------------------------------------------------------------------------------------------------
// Returned concrete fixture (task 20.9): wire rows as a SyncHub sends them. Two records are PENDING and two are settled,
// and the settled ones have the newest return times, so a sort by time alone would not put PENDING first.

export const RETURNED_FIXTURE = [
  {
    id: 11, ticketId: 10482, plantCode: "CONCRETE_PLANT_2", volumeTenths: 10, reasonCode: 1, returnedAt: minutesAgo(40),
    disposition: "PENDING", dispositionBy: null, dispositionAt: null,
  },
  {
    id: 12, ticketId: 10470, plantCode: "CONCRETE_PLANT_1", volumeTenths: 25, reasonCode: 2, returnedAt: minutesAgo(3),
    disposition: "REUSED", dispositionBy: "K. Baptiste", dispositionAt: minutesAgo(1),
  },
  {
    id: 13, ticketId: 10475, plantCode: "UNASSIGNED", volumeTenths: 5, reasonCode: 1, returnedAt: minutesAgo(90),
    disposition: "PENDING", dispositionBy: null, dispositionAt: null,
  },
  {
    id: 14, ticketId: 10460, plantCode: "CONCRETE_PLANT_2", volumeTenths: 30, reasonCode: 2, returnedAt: minutesAgo(10),
    disposition: "WASTED", dispositionBy: "A. Ramdeen", dispositionAt: minutesAgo(5),
  },
] as const;

/** Row order of the tab: PENDING first (newest return first), then the settled records (newest return first). */
export const RETURNED_ORDER = [10482, 10475, 10470, 10460] as const;
