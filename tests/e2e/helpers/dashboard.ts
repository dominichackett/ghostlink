import { expect, type Page, type TestInfo } from "@playwright/test";
import type { LoadStatusName } from "../../../src/design/status";
import { DestinationCode, SourceCode, StatusCode } from "../../../src/protocol/types";
import { blockExternalRequests, themeFor } from "./index";

// Dashboard e2e helpers (task 20.12; Req 7.3, 46.1, 46.2, 46.11, 50.9).
// The Dashboard needs no MySQL in e2e. Without a database the server has no SyncHub, so `/ws` upgrades and is then
// closed with code 1013 and every panel shows OFFLINE (Req 14.15, 46.11). The specs stub `/ws` with `routeWebSocket`
// and answer with the messages a SyncHub sends on attach, as the Driver specs stub their API paths with `page.route`.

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
  /** Latest tonnage today in tenths of a tonne. */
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
  /** Viewport override. Default: the project viewport. */
  viewport?: { width: number; height: number };
  /** Runs after the origin guard is installed and before the page loads, for example to abort one request. */
  before?: (page: Page) => Promise<void>;
}

export interface ConsoleHandle {
  assertNone: () => void;
  /** Hosts of every HTTP and WebSocket request the page made. */
  hosts: () => string[];
  /** Sends one message over the stubbed `/ws`, as the server would. */
  send: (message: unknown) => void;
  /** URLs of every request of the page, in order. */
  urls: () => string[];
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

  await page.route(/\/api\/fleet$/, (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(state === "ready" ? fixtureFleetFlags() : { fleet: [] }),
    }),
  );
  let socket: { send: (data: string) => void } | null = null;
  await page.routeWebSocket(/\/ws$/, (ws) => {
    if (state === "offline") {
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
    ws.send(JSON.stringify(fixtureSnapshot()));
    for (const f of fixtureFrames(opts.frames ?? 12)) ws.send(JSON.stringify(frameMessage(f)));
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
  await page.clock.setFixedTime(FIXED_TIME);
  await expect(page.locator("header time")).toHaveText("14:32:07 AST (UTC-4)", { timeout: 10_000 });
  return {
    assertNone: () => external.assertNone(),
    hosts: () => [...seen],
    urls: () => [...urls],
    send: (message) => {
      if (!socket) throw new Error("The stubbed /ws is not connected.");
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
