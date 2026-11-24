import { expect, type Page, type TestInfo } from "@playwright/test";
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

export interface ConsoleOptions {
  /** Server state. `ready` answers hello and the empty snapshot. `unavailable` closes with 1013, as server.ts does without MySQL. */
  server?: "ready" | "unavailable";
  /** Viewport override. Default: the project viewport. */
  viewport?: { width: number; height: number };
}

export interface ConsoleHandle {
  assertNone: () => void;
  /** Hosts of every HTTP and WebSocket request the page made. */
  hosts: () => string[];
}

/** Opens `/dashboard` with the server stubbed, in the project theme, and waits until the shell is online. */
export async function openConsole(page: Page, testInfo: TestInfo, opts: ConsoleOptions = {}): Promise<ConsoleHandle> {
  const theme = themeFor(testInfo);
  const external = await blockExternalRequests(page);
  const seen = new Set<string>();
  page.on("request", (r) => seen.add(new URL(r.url()).host));
  page.on("websocket", (ws) => seen.add(new URL(ws.url()).host));

  await page.route(/\/api\/fleet$/, (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ fleet: [] }) }),
  );
  await page.routeWebSocket(/\/ws$/, (ws) => {
    if (opts.server === "unavailable") {
      ws.close({ code: 1013, reason: "Sync is not ready." });
      return;
    }
    ws.send(JSON.stringify({ type: "hello", sessionId: "c1" }));
    ws.send(JSON.stringify(EMPTY_SNAPSHOT));
  });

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
  await waitForConsole(page, opts.server ?? "ready");
  await page.clock.setFixedTime(FIXED_TIME);
  await expect(page.locator("header time")).toHaveText("14:32:07 AST (UTC-4)", { timeout: 10_000 });
  return { assertNone: () => external.assertNone(), hosts: () => [...seen] };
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
