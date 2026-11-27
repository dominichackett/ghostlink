import { expect, type BrowserContext, type Page, type TestInfo } from "@playwright/test";
import { parseFrame } from "../../../src/protocol/frame";
import { DestinationCode, SourceCode, StatusCode, type PourCompletePayload } from "../../../src/protocol/types";
import { validateConfig, type SystemConfig } from "../../../config/config-schema";
import { testConfig } from "../../fixtures/test-config";
import { toPublicConfig } from "../../../src/server/http/query-handlers";
import { blockExternalRequests, themeFor } from "./index";

// Driver App e2e helpers (task 18.1; Req 5.1-5.14, 33.3, 42.2, 42.4, 45.1, 45.2, 45.8, 50.8, 50.9).
// The Driver App needs no MySQL: every server path it uses is stubbed with `page.route` on the relative path.

export const MIN_STATUS_PX = 64;
export const MIN_OTHER_PX = 48;
export const MIN_GAP_PX = 12;

/** Fixed clock so every time on screen is stable. 14:32:07 in Port of Spain (UTC-4). */
export const FIXED_TIME = new Date("2025-03-12T18:32:07Z");

export type MicMode = "granted" | "denied";

export interface DriverOptions {
  /** Stored call sign (`localStorage`), or null for a first launch. */
  callSign: "DUMP-01" | "MIX-01" | null;
  /** Active Ticket delivered by the stream and the poll. */
  ticket?: boolean;
  /** Microphone permission outcome. Default: granted. */
  mic?: MicMode;
  /** Fake GPS fix. Default: true. */
  gps?: boolean;
  /** The AudioContext constructor throws, so transmitter start-up fails (Req 1.6). */
  audioFault?: boolean;
  /** Wake Lock request outcome. Default: granted. `rejected` raises the "screen may lock" warning (Req 24.6). */
  wakeLock?: "granted" | "rejected";
  /**
   * Stored theme mode. `project` (default) forces the project theme on every load. `auto`, `day` and `night` seed the
   * mode once per tab (sessionStorage guard), so a reload keeps what the app stored (Req 45.5).
   */
  themeMode?: "project" | "auto" | "day" | "night";
  /** Clock. Default `FIXED_TIME`, frozen. */
  time?: Date;
  /** `running` sets the system time and lets it advance, so the ambient light hold time can elapse (Req 45.4). */
  clock?: "fixed" | "running";
  /** Installs a stub `AmbientLightSensor` whose reading is `window.__lux` (Req 45.4). */
  lightSensor?: boolean;
  /** Fields of the Active Ticket fixture to replace, for example `notes` or a site without coordinates (task 18.3). */
  ticketOverrides?: Partial<TicketFixture>;
  /** Stored route (`ghostlink_route`), as the Route dialog saves it. Default: none. */
  route?: { source: number; destination: number };
  /** Takes the browser offline once the screen is open (`navigator.onLine` is false). `openDriverScreen` only. */
  offline?: boolean;
  /** Moving Beacon Interval in seconds served by the stubbed `/api/config`, so a test sees beacons without a 60 s wait. */
  beaconIntervalSec?: number;
}

export interface TicketFixture {
  ticketId: number;
  revision: number;
  action: "ISSUE" | "CANCEL";
  customer: string;
  jobSite: string;
  siteLat: number;
  siteLon: number;
  mixDesign: string;
  volumeTenths: number;
  batchTime: string;
  notes: string | null;
}

export const TICKET_FIXTURE: TicketFixture = {
  ticketId: 10482,
  revision: 2,
  action: "ISSUE",
  customer: "Kamal Construction",
  jobSite: "Arima",
  siteLat: 10.6373,
  siteLon: -61.2819,
  mixDesign: "C25",
  volumeTenths: 60,
  batchTime: "2025-03-12T17:50:00Z",
  notes: null,
};

/** The public config the server would send: `toPublicConfig` of the validated system config. */
export function publicConfigFixture(): unknown {
  // The Fixture Configuration with the call signs the driver specs and their screenshots use. The specs name these
  // call signs in text, so they are fixed here instead of being read from the live Seed File (Req 14.7).
  const cfg: SystemConfig = {
    ...structuredClone(testConfig),
    callSigns: {
      "DUMP-01": { vehicleClass: "DUMP_TRUCK" },
      "DUMP-02": { vehicleClass: "DUMP_TRUCK" },
      "TEF-5690": { vehicleClass: "DUMP_TRUCK" },
      "MIX-01": { vehicleClass: "READY_MIX" },
      "MIX-02": { vehicleClass: "READY_MIX" },
    },
  };
  const v = validateConfig(cfg);
  if (!v.valid) throw new Error(`e2e driver config is invalid: ${v.errors.join("; ")}`);
  return toPublicConfig(v.config);
}

/**
 * Opens `/driver` with the server stubbed. Returns the external-request recorder: call `assertNone()` at the end.
 * No stub points at an external host; only relative GhostLink paths are fulfilled.
 */
export async function openDriver(
  page: Page,
  context: BrowserContext,
  testInfo: TestInfo,
  opts: DriverOptions,
): Promise<{ assertNone: () => void }> {
  const theme = themeFor(testInfo);
  const external = await blockExternalRequests(page);
  const config = publicConfigFixture() as { beacon: { movingIntervalSec: number } };
  if (opts.beaconIntervalSec !== undefined) config.beacon.movingIntervalSec = opts.beaconIntervalSec;
  const json = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

  // Registered after the blocker, so these run first. Unmatched local requests fall through to `continue`.
  await page.route(/\/api\/config$/, (r) => r.fulfill(json(config)));
  await page.route(/\/api\/health$/, (r) => r.fulfill(json({ status: "ok" })));
  // 200 is the accepted-frame response (Req 16.7). Any other status counts as failed and sends the beacon over VHF
  // under the floor and jitter rules, which leaves the TX indicator in a timing-dependent state.
  await page.route(/\/api\/frames$/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
  await page.route(/\/api\/tickets\/pending/, (r) =>
    r.fulfill(json({ tickets: opts.ticket ? [{ ...TICKET_FIXTURE, ...opts.ticketOverrides, callSign: opts.callSign }] : [] })),
  );
  await page.route(/\/api\/tickets\/stream/, (r) =>
    r.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: opts.ticket ? `data: ${JSON.stringify({ ...TICKET_FIXTURE, ...opts.ticketOverrides, callSign: opts.callSign })}\n\n` : ": open\n\n",
    }),
  );

  if (opts.clock === "running") await page.clock.setSystemTime(opts.time ?? FIXED_TIME);
  else await page.clock.setFixedTime(opts.time ?? FIXED_TIME);
  if (opts.gps === false) {
    await context.clearPermissions();
  } else {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 10.4, longitude: -61.4, accuracy: 10 });
  }

  await page.addInitScript(
    ({ callSign, themeMode, mic, audioFault, wakeLock, lightSensor, route }) => {
      try {
        if (callSign) localStorage.setItem("ghostlink_call_sign", callSign);
        if (route && !sessionStorage.getItem("e2e-route-seeded")) {
          sessionStorage.setItem("e2e-route-seeded", "1");
          localStorage.setItem("ghostlink_route", JSON.stringify(route));
        }
        if (themeMode.startsWith("project:")) {
          localStorage.setItem("ghostlink_theme_mode", themeMode.slice(8));
        } else if (!sessionStorage.getItem("e2e-theme-seeded")) {
          sessionStorage.setItem("e2e-theme-seeded", "1");
          if (themeMode === "auto") localStorage.removeItem("ghostlink_theme_mode");
          else localStorage.setItem("ghostlink_theme_mode", themeMode);
        }
      } catch {
        /* storage unavailable */
      }
      // Records every vibration request (Req 45.12). Chromium headless may not implement it.
      const w = window as unknown as { __vibrations: unknown[]; __lux?: number; AmbientLightSensor?: unknown };
      w.__vibrations = [];
      Object.defineProperty(navigator, "vibrate", {
        configurable: true,
        value: (p: unknown) => {
          w.__vibrations.push(p);
          return true;
        },
      });
      if (lightSensor) {
        w.AmbientLightSensor = class {
          get illuminance() {
            return w.__lux;
          }
          start() {}
          stop() {}
          addEventListener() {}
        };
      }
      const md = navigator.mediaDevices;
      if (md) {
        md.getUserMedia = async () => {
          if (mic === "denied") throw new DOMException("Permission denied", "NotAllowedError");
          const ctx = new AudioContext();
          return ctx.createMediaStreamDestination().stream;
        };
      }
      // Headless Chromium has no Wake Lock. A fake keeps the "screen may lock" warning (Req 24.6) out of the cases
      // that do not test it.
      Object.defineProperty(navigator, "wakeLock", {
        configurable: true,
        value: {
          request: async () => {
            if (wakeLock === "rejected") throw new DOMException("Wake Lock rejected", "NotAllowedError");
            return { released: false, release: async () => undefined, addEventListener: () => undefined };
          },
        },
      });
      // Headless Chromium never finishes an AFSK emission (no audio sink pulls the worklet), so a status send
      // would stay in "SENDING OVER VHF" and keep the buttons locked. Fake only the encoder node, below the
      // ModemHost: it answers `tx` with `started` then `done`, as the real encoder worklet does. The decoder
      // and everything else use the real AudioWorkletNode.
      const RealNode = (window as unknown as { AudioWorkletNode?: new (...a: unknown[]) => unknown }).AudioWorkletNode;
      if (RealNode) {
        (window as unknown as { AudioWorkletNode: unknown }).AudioWorkletNode = function (
          this: unknown,
          ctx: unknown,
          name: string,
          options: unknown,
        ) {
          if (name !== "afsk-encoder") return new RealNode(ctx, name, options);
          const port: { onmessage: ((e: { data: unknown }) => void) | null; postMessage: (m: { type: string }) => void } = {
            onmessage: null,
            postMessage: (m) => {
              if (m.type === "tx") {
                setTimeout(() => port.onmessage?.({ data: { type: "started" } }), 5);
                setTimeout(() => port.onmessage?.({ data: { type: "done" } }), 60);
              } else if (m.type === "abort") {
                setTimeout(() => port.onmessage?.({ data: { type: "aborted" } }), 0);
              }
            },
          };
          return { port, connect: () => undefined, disconnect: () => undefined };
        };
      }
      if (audioFault) {
        (window as unknown as { AudioContext: unknown }).AudioContext = function AudioContext() {
          throw new Error("Audio output is not available.");
        };
      }
    },
    {
      callSign: opts.callSign,
      themeMode:
        (opts.themeMode ?? "project") === "project"
          ? `project:${theme === "driver-day" ? "day" : "night"}`
          : (opts.themeMode as string),
      lightSensor: opts.lightSensor === true,
      mic: opts.mic ?? "granted",
      audioFault: opts.audioFault === true,
      wakeLock: opts.wakeLock ?? "granted",
      route: opts.route ?? null,
    },
  );

  // The Next.js dev indicator is a fixed badge that axe counts as an obscuring element. Hide it (dev tooling only).
  // An init script survives the dev server reloading the page during the first compile (addStyleTag does not).
  // React hydration can drop nodes it did not render, so a MutationObserver re-adds the style when it goes missing.
  // Passed as a string: tsx wraps named functions in a `__name` helper that does not exist in the page.
  await page.addInitScript({
    content: `(function () {
      function hide() {
        // The script runs before <html> exists; the observer calls it again once the parser adds nodes.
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
  await page.goto("/driver");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState("load");
  if ((opts.themeMode ?? "project") === "project") await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  return { assertNone: () => external.assertNone() };
}

/** Waits for a screen and for hydration: the controller has built its view and the screen marker is present. */
export async function waitForScreen(page: Page, screen: string): Promise<void> {
  await expect(page.locator(`[data-screen="${screen}"]`).first()).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Status buttons 64 px, every other target 48 px, 12 px gaps between grid cells (Req 42.2, 42.4, 45.1).
 * Status buttons are the buttons in `[data-part="status-buttons"]`.
 */
export async function expectDriverTargets(page: Page): Promise<void> {
  const result = await page.evaluate(
    ({ minStatus, minOther, minGap }) => {
      const problems: string[] = [];
      const grid = document.querySelector('[data-part="status-buttons"]');
      const statusButtons = grid ? Array.from(grid.querySelectorAll("button")) : [];
      const all = Array.from(
        document.querySelectorAll<HTMLElement>(
          'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="radio"], [role="switch"]',
        ),
      );
      for (const el of all) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const need = statusButtons.includes(el as HTMLButtonElement) ? minStatus : minOther;
        if (r.width < need - 0.5 || r.height < need - 0.5) {
          const name = el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 20) ?? el.tagName;
          problems.push(`${el.tagName.toLowerCase()} "${name}" ${r.width.toFixed(1)}x${r.height.toFixed(1)} < ${need}`);
        }
      }
      const rects = statusButtons.map((b) => b.getBoundingClientRect());
      for (let i = 0; i < rects.length; i += 1) {
        for (let j = i + 1; j < rects.length; j += 1) {
          const a = rects[i];
          const b = rects[j];
          const dx = Math.max(a.left - b.right, b.left - a.right);
          const dy = Math.max(a.top - b.bottom, b.top - a.bottom);
          // Cells that touch in one axis must be at least minGap apart in the other.
          if (dx < 0 && dy < minGap - 0.5) problems.push(`status buttons ${i} and ${j} are ${dy.toFixed(1)} px apart vertically`);
          if (dy < 0 && dx < minGap - 0.5) problems.push(`status buttons ${i} and ${j} are ${dx.toFixed(1)} px apart horizontally`);
        }
      }
      return problems;
    },
    { minStatus: MIN_STATUS_PX, minOther: MIN_OTHER_PX, minGap: MIN_GAP_PX },
  );
  expect(result, "Driver target sizes and gaps").toEqual([]);
}

export interface MainLayout {
  viewport: { w: number; h: number };
  mainScroll: { scrollHeight: number; clientHeight: number };
  summary: Rect | null;
  strip: Rect | null;
  grid: Rect | null;
  /** Heights of the children of the summary: header, status block, indicator strip, ticket card. */
  summaryParts: number[];
  buttons: Rect[];
  notices: { key: string; rect: Rect; clipped: boolean }[];
  noticesBox: (Rect & { scrollHeight: number }) | null;
}

/** Geometry of the Main screen, read in the page. Used for the visibility check and the measurements. */
export async function measureMain(page: Page): Promise<MainLayout> {
  return page.evaluate(() => {
    const rect = (el: Element | null): Rect | null => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    };
    const main = document.querySelector<HTMLElement>('[data-screen="Main"]');
    const box = document.querySelector<HTMLElement>('[data-part="notices"]')?.parentElement ?? null;
    return {
      viewport: { w: window.innerWidth, h: window.innerHeight },
      mainScroll: { scrollHeight: main?.scrollHeight ?? 0, clientHeight: main?.clientHeight ?? 0 },
      summary: rect(document.querySelector('[data-part="summary"]')),
      strip: rect(document.querySelector('[role="group"][aria-label="Link status"]')),
      grid: rect(document.querySelector('[data-part="status-buttons"]')),
      summaryParts: Array.from(document.querySelectorAll('[data-part="summary"] > *')).map((el) => Math.round(el.getBoundingClientRect().height * 10) / 10),
      buttons: Array.from(document.querySelectorAll('[data-part="status-buttons"] button')).map((b) => rect(b) as Rect),
      notices: Array.from(document.querySelectorAll<HTMLElement>('[data-part="notices"] > li')).map((li) => ({
        key: li.dataset.key ?? "",
        rect: rect(li) as Rect,
        clipped: li.scrollHeight > li.clientHeight + 1,
      })),
      noticesBox: box ? { ...(rect(box) as Rect), scrollHeight: box.scrollHeight } : null,
    };
  });
}

/**
 * Overlap checks that a viewport test cannot see (task 18.1 fix run):
 * - no status button's box intersects the notice row, the indicator strip, the ticket card or the status block;
 * - no status button extends outside its grid container;
 * - the status label and the time in the status block do not intersect, and the label's content stays inside its box.
 */
export async function expectNoOverlaps(page: Page): Promise<void> {
  const problems = await page.evaluate(() => {
    const out: string[] = [];
    const box = (el: Element) => el.getBoundingClientRect();
    const hit = (a: DOMRect, b: DOMRect) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
    const grid = document.querySelector('[data-part="status-buttons"]');
    const buttons = grid ? Array.from(grid.querySelectorAll("button")) : [];
    const noticeList = document.querySelector('[data-part="notices"]');
    const named: [string, Element | null][] = [
      ["notice row", noticeList?.parentElement ?? null],
      ["indicator strip", document.querySelector('[role="group"][aria-label="Link status"]')],
      ["status block", document.querySelector('[data-part="summary"] > [data-mode]')],
    ];
    // The ticket card is the summary child that is neither the header, the status block nor the strip.
    const summary = document.querySelector('[data-part="summary"]');
    const strip = named[1][1];
    const ticket = summary
      ? Array.from(summary.children).find(
          (c) => c.tagName !== "HEADER" && !c.hasAttribute("data-mode") && c !== strip && !c.contains(strip) && !c.querySelector('[role="group"][aria-label="Link status"]'),
        )
      : null;
    named.push(["ticket card", ticket ?? null]);
    buttons.forEach((b, i) => {
      const r = box(b);
      for (const [name, el] of named) {
        if (el && hit(r, box(el))) {
          const e = box(el);
          out.push(`status button ${i} (y ${r.top}-${r.bottom}) intersects ${name} (y ${e.top}-${e.bottom})`);
        }
      }
      if (grid) {
        const g = box(grid);
        if (r.left < g.left - 0.5 || r.right > g.right + 0.5 || r.top < g.top - 0.5 || r.bottom > g.bottom + 0.5) {
          out.push(`status button ${i} [${r.left},${r.top},${r.right},${r.bottom}] is outside its grid [${g.left},${g.top},${g.right},${g.bottom}]`);
        }
      }
    });
    const first = document.querySelector('[data-part="summary"] > [data-mode] [class*="first"]');
    if (first && first.children.length >= 2) {
      const time = first.children[first.children.length - 1];
      const labels = Array.from(first.children).slice(0, -1);
      for (const l of labels) {
        const lr = box(l);
        if (hit(lr, box(time))) out.push(`status label box intersects time box`);
        // Content must stay inside the label box: no glyph may run into the time.
        for (const d of Array.from(l.querySelectorAll("*"))) {
          if (box(d).right > lr.right + 0.5) out.push(`status label content ends at ${box(d).right} past its box ${lr.right}`);
        }
        const text = Array.from(l.querySelectorAll("span")).pop() as HTMLElement | undefined;
        if (text && text.scrollWidth > text.clientWidth + 1 && getComputedStyle(text).textOverflow !== "ellipsis") {
          out.push("status label overflows without ellipsis");
        }
      }
    }
    return out;
  });
  expect(problems, "Main layout overlaps").toEqual([]);
}

/**
 * Every status button, the one-touch summary and every notice are fully inside the viewport, and neither the page
 * nor `<main>` scrolls (Req 45.1, 45.2, 45.8).
 */
export async function expectMainFullyVisible(page: Page, minNoticeHeightPx = 0): Promise<MainLayout> {
  const m = await measureMain(page);
  const inside = (r: Rect) => r.y >= -0.5 && r.y + r.h <= m.viewport.h + 0.5 && r.x >= -0.5 && r.x + r.w <= m.viewport.w + 0.5;
  expect(m.mainScroll.scrollHeight, "<main> vertical overflow").toBeLessThanOrEqual(m.mainScroll.clientHeight);
  expect(m.summary && inside(m.summary), `summary ${JSON.stringify(m.summary)} inside viewport`).toBe(true);
  expect(m.buttons.length, "status buttons").toBeGreaterThan(0);
  m.buttons.forEach((b, i) => expect(inside(b), `status button ${i} ${JSON.stringify(b)} inside viewport`).toBe(true));
  for (const n of m.notices) {
    expect(inside(n.rect), `notice ${n.key} ${JSON.stringify(n.rect)} inside viewport`).toBe(true);
    expect(n.clipped, `notice ${n.key} is clipped`).toBe(false);
    expect(n.rect.h, `notice ${n.key} height`).toBeGreaterThanOrEqual(minNoticeHeightPx);
  }
  if (m.noticesBox) expect(m.noticesBox.scrollHeight, "notice list is clipped").toBeLessThanOrEqual(Math.ceil(m.noticesBox.h) + 1);
  await expectNoOverlaps(page);
  return m;
}

// ---------------------------------------------------------------------------------------------------------------
// Screen opening for the UI review checks (task 18.1 step 6b)

export type DriverScreenId = "CallSignSelect" | "Main" | "MenuSheet" | "AudioFault" | "TicketView" | "Directions" | "CancelNotice";

/** Main with every optional element on screen: ready-mix, Active Ticket, receipt-off notice, no fix, Wake Lock warning. */
export const MAIN_RICH: DriverOptions = { callSign: "MIX-01", ticket: true, mic: "denied", gps: false, wakeLock: "rejected" };

/** Notes on the ticket of the ticket-screen checks. Two sentences, so the notes line wraps on a 360 px screen. */
export const TICKET_NOTES = "Gate B. Call the site foreman 30 min before arrival.";

/**
 * Base of the ticket screens (task 18.3): a ready-mix truck with an Active Ticket that has notes, a GPS fix and a stored
 * route. MIX-01 has seven statuses, so the status dock shows three next statuses and ALL STATUSES.
 */
export const TICKET_SCREEN_BASE: DriverOptions = {
  callSign: "MIX-01",
  ticket: true,
  gps: true,
  mic: "granted",
  wakeLock: "granted",
  ticketOverrides: { notes: TICKET_NOTES },
  route: { source: SourceCode.TAPANA_QTZ, destination: DestinationCode.CONCRETE_PLANT_1 },
};

/** Region each screen's checks measure. A modal dialog hides the page behind it. */
export const SCREEN_SCOPE: Record<DriverScreenId, string> = {
  CallSignSelect: "body",
  Main: "body",
  MenuSheet: '[role="dialog"]',
  AudioFault: "body",
  TicketView: "body",
  Directions: "body",
  CancelNotice: "body",
};

/**
 * Screens the shared review checks of `ui-review.spec.ts` loop over. The ticket screens (task 18.3) run their own full
 * set of review checks in `ticket-directions.spec.ts`, as `HaulEntry` does in `haul-entry.spec.ts`.
 */
export const DRIVER_SCREEN_IDS: readonly DriverScreenId[] = ["CallSignSelect", "Main", "MenuSheet", "AudioFault"];

/** Cancellation revision of the fixture ticket, as `/api/tickets/pending` and the stream send it. */
export const CANCEL_FIXTURE: TicketFixture = { ...TICKET_FIXTURE, revision: 3, action: "CANCEL" };

/**
 * Delivers a cancellation revision of the Active Ticket through the stubbed poll and stream. Routes added later run
 * first, so these replace the stubs of `openDriver`. The stream reconnects after at most 5 s (`SSE_RETRY_MS`).
 */
export async function deliverCancel(page: Page, callSign: string, overrides: Partial<TicketFixture> = {}): Promise<void> {
  const body = { ...CANCEL_FIXTURE, ...overrides, callSign };
  await page.route(/\/api\/tickets\/pending/, (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ tickets: [body] }) }),
  );
  await page.route(/\/api\/tickets\/stream/, (r) =>
    r.fulfill({ status: 200, contentType: "text/event-stream", body: `data: ${JSON.stringify(body)}\n\n` }),
  );
}

/** Opens one Driver screen with the server stubbed. `extra` overrides the stub options. */
export async function openDriverScreen(
  page: Page,
  testInfo: TestInfo,
  screen: DriverScreenId,
  extra: Partial<DriverOptions> = {},
): Promise<{ assertNone: () => void }> {
  const ticketScreen = screen === "TicketView" || screen === "Directions" || screen === "CancelNotice";
  const base: DriverOptions =
    screen === "CallSignSelect"
      ? { callSign: null }
      : screen === "AudioFault"
        ? { callSign: "DUMP-01", audioFault: true }
        : ticketScreen
          ? TICKET_SCREEN_BASE
          : MAIN_RICH;
  const opts = { ...base, ...extra };
  const external = await openDriver(page, page.context(), testInfo, opts);
  if (screen === "Main" || screen === "MenuSheet" || ticketScreen) {
    await waitForScreen(page, "Main");
    if (opts.ticket === true) await expect(page.getByText("10482").first()).toBeVisible({ timeout: 15_000 });
    if (screen === "MenuSheet") {
      await page.getByRole("button", { name: "Menu", exact: true }).tap();
      await waitForScreen(page, "MenuSheet");
      await expect(page.getByRole("dialog")).toBeVisible();
    } else if (screen === "TicketView") {
      await page.locator('section[aria-label^="Active"] button').first().tap();
      await waitForScreen(page, "TicketView");
    } else if (screen === "Directions") {
      if (opts.offline) await page.context().setOffline(true);
      if (opts.ticket === true) await page.getByRole("button", { name: "DIRECTIONS", exact: true }).tap();
      else {
        await page.getByRole("button", { name: "Menu", exact: true }).tap();
        await page.getByRole("dialog").getByRole("button", { name: "DIRECTIONS", exact: true }).tap();
      }
      await waitForScreen(page, "Directions");
    } else if (screen === "CancelNotice") {
      await deliverCancel(page, opts.callSign ?? "MIX-01");
      await waitForScreen(page, "CancelNotice");
    }
  } else {
    await waitForScreen(page, screen);
  }
  return external;
}

// ---------------------------------------------------------------------------------------------------------------
// Pour Complete Entry Screen and no-ticket notice (task 18.5; Req 5.13, 35.1-35.18)

export interface PostedFrame {
  status: number;
  callSign: string;
  payload: unknown;
}

/** Records every frame posted to `/api/frames` from now on, parsed. Beacons and status frames alike. */
export async function recordFrames(page: Page): Promise<() => PostedFrame[]> {
  const bodies: Buffer[] = [];
  await page.route(/\/api\/frames$/, async (r) => {
    const b = r.request().postDataBuffer();
    if (b) bodies.push(b);
    await r.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  return () =>
    bodies.flatMap((b) => {
      const f = parseFrame(new Uint8Array(b), { mode: "decode" });
      return f.ok ? [{ status: f.header.status as number, callSign: f.header.callSign, payload: (f.body as { payload: unknown }).payload }] : [];
    });
}

/** The `POUR_COMPLETE` frames among the recorded ones, as payloads. */
export const pourFrames = (frames: () => PostedFrame[]): PourCompletePayload[] =>
  frames()
    .filter((f) => f.status === StatusCode.POUR_COMPLETE)
    .map((f) => f.payload as PourCompletePayload);

/** The beacons among the recorded frames. */
export const beaconFrames = (frames: () => PostedFrame[]): PostedFrame[] =>
  frames().filter((f) => f.status === StatusCode.POSITION_BEACON);

/** Where the driver taps POUR_COMPLETE: the Main buttons, the status dock of the ticket view, or the ALL STATUSES sheet. */
export type PourEntryPoint = "main" | "dock" | "sheet";

export interface OpenedPour {
  external: { assertNone: () => void };
  frames: () => PostedFrame[];
}

/**
 * Opens Main for MIX-01 with the Active Ticket (10482, revision 2, 6.0 m³) and taps POUR_COMPLETE from `entry`. The
 * screen is not waited for, so a test can assert what a tap does or does not open. `ticket: false` gives the case
 * without an Active Ticket (the notice, Req 35.15).
 */
export async function openPourFrom(
  page: Page,
  testInfo: TestInfo,
  entry: PourEntryPoint,
  extra: Partial<DriverOptions> = {},
): Promise<OpenedPour> {
  const opts: DriverOptions = { ...TICKET_SCREEN_BASE, ...extra };
  const external = await openDriver(page, page.context(), testInfo, opts);
  const frames = await recordFrames(page);
  await waitForScreen(page, "Main");
  if (opts.ticket !== false) await expect(page.getByText("10482").first()).toBeVisible({ timeout: 15_000 });
  const pour = '[data-status="POUR_COMPLETE"]';
  if (entry === "main") {
    await page.locator(`[data-part="status-buttons"] ${pour}`).tap();
    return { external, frames };
  }
  // The dock shows the next three statuses after the current one, so send POUR_STARTED first (the dock then has
  // POUR_COMPLETE). The sheet lists every status. Both live on the ticket view.
  if (entry === "dock") {
    await page.locator('[data-part="status-buttons"] [data-status="POUR_STARTED"]').tap();
    await expect(page.locator('div[data-mode="confirmed"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('div[data-mode="idle"]')).toBeVisible({ timeout: 15_000 });
  }
  await page.locator('section[aria-label^="Active"] button').first().tap();
  await waitForScreen(page, "TicketView");
  if (entry === "dock") {
    await page.locator(`[data-part="status-dock"] ${pour}`).tap();
  } else {
    await page.locator('[data-part="all-statuses"]').tap();
    await page.getByRole("dialog").locator(pour).tap();
  }
  return { external, frames };
}
