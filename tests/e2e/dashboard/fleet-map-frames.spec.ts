import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { formatLocalTime } from "../../../src/copy/format";
import { channelLabels, counterLabels, fleetLabels, fleetNoMatchMessage, frameLabels, mapAttribution, statusLabelDisplay } from "../../../src/copy/terms";
import { panelStateMessage } from "../../../src/copy/panel-states";
import { LOAD_STATUS_VISUALS, LOAD_STATUSES, NO_CONTACT_VISUAL } from "../../../src/design/status";
import { contrastRatio, resolveToken, type ThemeName } from "../../../src/design/tokens";
import { AXE_TAGS, checkAxe, themeFor } from "../helpers";
import { testConfig } from "../../fixtures/test-config";
import {
  beaconMessage, FIXED_TIME, FIXTURE_COUNTS, FIXTURE_NO_CONTACT_TIME, FIXTURE_TICKET, FIXTURE_TRUCKS, FIXTURE_URGENCY_ORDER,
  fixtureFrames, openConsole, type ConsoleHandle, type ConsoleOptions, type PanelStateName,
} from "../helpers/dashboard";

// Fleet, map, frame list, counters bar and channel display (task 20.2; Req 6.1-6.8, 27.1, 27.2, 27.4, 28.8, 28.9, 32.21,
// 43.4-43.6, 44.2, 44.3, 46.4, 46.9-46.11, 47.1-47.5, 48.3-48.5, 49.3, 49.4, 49.7, 50.4, 50.8, 50.9).
// The server is stubbed (helpers/dashboard.ts) with a seeded fleet and frames. The basemap is the real self-hosted
// PMTiles file, so these tests need public/tiles/trinidad.pmtiles on disk.

test.describe.configure({ timeout: 120_000 });

const BASEMAP_TIMEOUT = 60_000;
const nbsp = (s: string | null): string => (s ?? "").replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim();

const fleet = (page: Page) => page.getByRole("grid", { name: "Fleet" });
const fleetRows = (page: Page) => fleet(page).locator('[role="row"][data-index]');
const fleetRow = (page: Page, callSign: string) => fleetRows(page).filter({ has: page.getByRole("gridcell", { name: callSign, exact: true }) });
const frames = (page: Page) => page.getByRole("grid", { name: "Frames" });
const frameRows = (page: Page) => frames(page).locator('[role="row"][data-index]');
const mapPanel = (page: Page) => page.locator('[data-panel="map"]');
const truckMarkers = (page: Page) => mapPanel(page).locator('[role="img"]:has(svg[data-shape])');
const siteMarkers = (page: Page) => mapPanel(page).locator('[role="img"][data-kind]');
const truckMarker = (page: Page, callSign: string) => mapPanel(page).locator(`[role="img"][aria-label^="${callSign},"]`);

const MARKERS = FIXTURE_TRUCKS.length + 2 + 6 + 1; // trucks, quarries, plants, one open Customer Pour Site

/** Cell texts of the row at `data-index`, in column order. */
async function cellTexts(row: Locator): Promise<string[]> {
  return row.locator('[role="gridcell"]').evaluateAll((cells) => cells.map((c) => (c.textContent ?? "").replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim()));
}

/** Text of an element with a space between its text nodes, so adjacent spans do not run together. */
async function spaced(el: Locator): Promise<string> {
  return nbsp(
    await el.evaluate((root) => {
      const parts: string[] = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) parts.push(n.textContent ?? "");
      return parts.join(" ");
    }),
  );
}

async function waitForBasemap(page: Page): Promise<void> {
  await expect(mapPanel(page).locator("[data-basemap]")).toHaveAttribute("data-basemap", "ready", { timeout: BASEMAP_TIMEOUT });
}

/** Every marker has been placed and its label side decided by the layout. */
async function waitForMarkers(page: Page): Promise<void> {
  await expect(mapPanel(page).locator('[role="img"]')).toHaveCount(MARKERS, { timeout: 30_000 });
  await expect.poll(() => page.locator(".maplibregl-marker:not([data-label-side])").count(), { timeout: 30_000 }).toBe(0);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
}

/** Seeded console: every panel loaded, the NO CONTACT flag fetched, the frames listed, the basemap and markers settled. */
async function openReady(page: Page, testInfo: TestInfo, opts: ConsoleOptions = {}): Promise<ConsoleHandle> {
  const handle = await openConsole(page, testInfo, { ...opts, state: "ready" });
  await expect(fleetRows(page)).toHaveCount(FIXTURE_TRUCKS.length, { timeout: 30_000 });
  await expect(fleetRows(page).locator('[data-pattern="dashed"]')).toHaveCount(1, { timeout: 30_000 });
  await expect(frames(page)).toHaveAttribute("aria-rowcount", String((opts.frames ?? 12) + 1), { timeout: 60_000 });
  await waitForBasemap(page);
  await waitForMarkers(page);
  return handle;
}

interface LabelReport {
  visible: string[];
  hidden: string[];
  overlaps: string[];
  /** Visible labels that leave the map or lie under the map controls or the attribution. */
  misplaced: string[];
}

/** Visible marker labels, those hidden by the layout, and every pair of visible labels whose boxes intersect. */
async function labelReport(page: Page): Promise<LabelReport> {
  return page.evaluate(() => {
    const labels = Array.from(document.querySelectorAll<HTMLElement>('[data-panel="map"] [role="img"] > span > span')).map((el) => {
      const r = el.getBoundingClientRect();
      return { text: (el.textContent ?? "").trim(), hidden: getComputedStyle(el).visibility === "hidden", r };
    });
    const visible = labels.filter((l) => !l.hidden && l.r.width > 0);
    const overlaps: string[] = [];
    for (let i = 0; i < visible.length; i += 1) {
      for (let j = i + 1; j < visible.length; j += 1) {
        const a = visible[i]!.r;
        const b = visible[j]!.r;
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) overlaps.push(`${visible[i]!.text} / ${visible[j]!.text}`);
      }
    }
    const map = document.querySelector('[data-panel="map"] [data-basemap]')!.getBoundingClientRect();
    const covers = Array.from(document.querySelectorAll('[data-panel="map"] [data-map-frame] [role="group"], [data-panel="map"] [data-map-frame] > p')).map((e) => e.getBoundingClientRect());
    const misplaced = visible
      .filter((l) => l.r.left < map.left || l.r.right > map.right || l.r.top < map.top || l.r.bottom > map.bottom
        || covers.some((b) => l.r.left < b.right && b.left < l.r.right && l.r.top < b.bottom && b.top < l.r.bottom))
      .map((l) => l.text);
    return { misplaced, visible: visible.map((l) => l.text), hidden: labels.filter((l) => l.hidden).map((l) => l.text), overlaps };
  });
}

/** Colour a CSS custom property resolves to on this page, as computed `rgb(...)`. */
async function resolved(page: Page, cssVar: string, prop: "color" | "backgroundColor" = "color"): Promise<string> {
  return page.evaluate(([v, p]) => {
    const probe = document.createElement("span");
    probe.style.setProperty(p === "color" ? "color" : "background-color", `var(${v})`);
    document.body.appendChild(probe);
    const out = p === "color" ? getComputedStyle(probe).color : getComputedStyle(probe).backgroundColor;
    probe.remove();
    return out;
  }, [cssVar, prop] as const);
}

/** Switches to the other Dashboard theme through the toggle and waits until the basemap has loaded the new style. */
async function switchTheme(page: Page, to: ThemeName): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __basemapSeen: string[] };
    w.__basemapSeen = [];
    const el = document.querySelector('[data-panel="map"] [data-basemap]');
    if (el) new MutationObserver(() => w.__basemapSeen.push(el.getAttribute("data-basemap") ?? "")).observe(el, { attributes: true, attributeFilter: ["data-basemap"] });
  });
  await page.getByRole("button", { name: "Theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", to);
  await page.waitForFunction(() => {
    const seen = (window as unknown as { __basemapSeen: string[] }).__basemapSeen;
    return seen.includes("loading") && seen[seen.length - 1] === "ready";
  }, undefined, { timeout: BASEMAP_TIMEOUT });
  await waitForMarkers(page);
}

const hex2 = (n: number): string => n.toString(16).padStart(2, "0");
/** `rgb(1, 2, 3)` to `#010203`. */
const toHex = (rgb: string): string => {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(rgb);
  if (!m) throw new Error(`Not an rgb colour: ${rgb}`);
  return `#${hex2(+m[1]!)}${hex2(+m[2]!)}${hex2(+m[3]!)}`.toUpperCase();
};

// ---------------------------------------------------------------------------------------------------------------

test.describe("fleet panel", () => {
  test("every load status has a badge with its configured label, icon and colour token", async ({ page }, testInfo) => {
    await openReady(page, testInfo);
    const icons = new Set<string>();
    const tones = new Set<string>();
    for (const status of LOAD_STATUSES) {
      const truck = FIXTURE_TRUCKS.find((t) => t.status === status && !t.noContact)!;
      const badge = fleetRow(page, truck.callSign).locator("[data-tone]");
      const visual = LOAD_STATUS_VISUALS[status];
      await expect(badge, `${status} badge`).toHaveAttribute("data-tone", visual.colorToken);
      await expect(badge).toHaveAttribute("data-pattern", "solid");
      expect(nbsp(await badge.textContent()), `${status} label`).toBe(statusLabelDisplay(status, testConfig.ui));
      // The 4 px edge is the status colour token, never a literal.
      const want = await resolved(page, `--color-${visual.colorToken}`);
      expect(await badge.evaluate((el) => getComputedStyle(el).borderLeftColor), `${status} edge colour`).toBe(want);
      expect(await badge.evaluate((el) => getComputedStyle(el).borderLeftWidth), `${status} edge width`).toBe("4px");
      const svg = badge.locator("svg");
      await expect(svg, `${status} icon`).toHaveCount(1);
      icons.add(await svg.innerHTML());
      tones.add(visual.colorToken);
    }
    expect(tones.size, "distinct colour tokens").toBe(LOAD_STATUSES.length);
    expect(icons.size, "distinct icon shapes").toBe(LOAD_STATUSES.length);
  });

  test("NO CONTACT is a dashed signal-off badge and sorts first, then the urgency order", async ({ page }, testInfo) => {
    await openReady(page, testInfo);
    const nc = fleetRow(page, "DUMP-05").locator("[data-tone]");
    await expect(nc).toHaveAttribute("data-tone", NO_CONTACT_VISUAL.colorToken);
    await expect(nc).toHaveAttribute("data-pattern", "dashed");
    expect(nbsp(await nc.textContent())).toBe("NO CONTACT");
    expect(await nc.evaluate((el) => getComputedStyle(el).borderTopStyle), "dashed outline").toBe("dashed");
    expect(await nc.evaluate((el) => getComputedStyle(el).borderTopWidth), "dashed outline width").toBe("2px");
    await expect(nc.locator("svg")).toHaveCount(1);
    // A truck with no status shows text, not a badge.
    await expect(fleetRow(page, "MIX-05")).toContainText(fleetLabels.noStatus);

    const order = await fleetRows(page).evaluateAll((rows) =>
      rows
        .map((r) => ({ i: Number((r as HTMLElement).dataset.index), t: (r.querySelector('[role="gridcell"]')?.textContent ?? "").trim() }))
        .sort((a, b) => a.i - b.i)
        .map((r) => r.t),
    );
    expect(order, "default sort: urgency, then call sign").toEqual([...FIXTURE_URGENCY_ORDER]);
  });

  test("/ focuses the filter and the filter narrows the rows", async ({ page }, testInfo) => {
    await openReady(page, testInfo);
    const filter = page.getByRole("searchbox", { name: fleetLabels.filterLabel });
    await expect(filter).not.toBeFocused();
    await page.locator("body").press("/");
    await expect(filter).toBeFocused();
    // The slash did not land in the field.
    await expect(filter).toHaveValue("");

    await filter.fill("mix-0");
    await expect(fleetRows(page)).toHaveCount(5);
    await filter.fill("no contact");
    await expect(fleetRows(page)).toHaveCount(1);
    await expect(fleetRow(page, "DUMP-05")).toBeVisible();
    await filter.fill("zzz");
    await expect(fleetRows(page)).toHaveCount(0);
    await expect(fleet(page)).toHaveCount(0);
    await expect(page.getByText(fleetNoMatchMessage("zzz"))).toBeVisible();
    await filter.fill("");
    await expect(fleetRows(page)).toHaveCount(FIXTURE_TRUCKS.length);
  });

  test("times are 24-hour, quantities carry units, numbers are right-aligned and rows are at most 32 px", async ({ page }, testInfo) => {
    await openReady(page, testInfo);
    for (const t of FIXTURE_TRUCKS) {
      const [callSign, , lastSeen, age, load] = await cellTexts(fleetRow(page, t.callSign));
      expect(callSign).toBe(t.callSign);
      // The fixture time is 14:32:07 local. A truck seen N min and 7 s ago was seen at 14:(32-N):00.
      expect(lastSeen, `${t.callSign} last seen`).toBe(`14:${String(32 - t.seenMinAgo).padStart(2, "0")}:00`);
      expect(lastSeen).toMatch(/^\d{2}:\d{2}:\d{2}$/);
      expect(age, `${t.callSign} age`).toBe(`${t.seenMinAgo} min`);
      expect(load, `${t.callSign} load`).toBe(t.tonnageTenths === undefined ? (t.callSign === "MIX-01" ? "6.0 m³" : "") : "18.5 yd³");
    }
    expect(nbsp(await fleet(page).textContent())).not.toMatch(/\b(AM|PM)\b/);

    const numbers = await fleet(page).locator('[role="gridcell"][data-kind="number"]').evaluateAll((cells) =>
      cells.map((c) => getComputedStyle(c).textAlign),
    );
    expect(numbers.length, "number cells").toBeGreaterThan(0);
    expect(numbers.every((a) => a === "right" || a === "end"), `number alignment ${[...new Set(numbers)]}`).toBe(true);
    const heights = await fleetRows(page).evaluateAll((rows) => rows.map((r) => r.getBoundingClientRect().height));
    expect(Math.max(...heights), "row height").toBeLessThanOrEqual(32);
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("map panel", () => {
  test("loads the self-hosted basemap with every non-origin request blocked and none attempted", async ({ page }, testInfo) => {
    const external = await openReady(page, testInfo);
    external.assertNone();
    const origin = `127.0.0.1:${process.env.E2E_PORT ?? "3100"}`;
    expect(new Set(external.hosts()), "hosts contacted").toEqual(new Set([origin]));
    const urls = external.urls();
    expect(urls.some((u) => u.includes("/map/style-")), "style file requested").toBe(true);
    expect(urls.some((u) => u.includes("/tiles/trinidad.pmtiles")), "tileset requested").toBe(true);
    expect(urls.some((u) => u.includes("/map/glyphs/")), "glyphs requested").toBe(true);
    expect(urls.every((u) => /^(http:\/\/127\.0\.0\.1|data:|blob:|ws:\/\/127\.0\.0\.1)/.test(u)), "every request URL is on the origin").toBe(true);
  });

  test("truck markers take the shape of the Vehicle Class and the fill of the load status", async ({ page }, testInfo) => {
    await openReady(page, testInfo);
    await expect(truckMarkers(page)).toHaveCount(FIXTURE_TRUCKS.length);
    for (const t of FIXTURE_TRUCKS) {
      const marker = truckMarker(page, t.callSign);
      const shape = marker.locator("svg[data-shape]");
      await expect(shape, `${t.callSign} shape`).toHaveAttribute("data-shape", t.vehicleClass === "READY_MIX" ? "hexagon" : "square");
      const glyph = shape.locator("[data-glyph]");
      if (t.noContact) {
        await expect(shape).toHaveAttribute("data-fill", "surface");
        await expect(shape).toHaveAttribute("data-outline", "severity-critical");
        await expect(marker).toHaveAttribute("data-variant", "no-contact");
        await expect(glyph).toHaveAttribute("data-glyph", "signal-off");
        expect(await shape.locator('polygon[data-ring="inner"]').getAttribute("stroke-dasharray"), `${t.callSign} dashed outline`).not.toBeNull();
        continue;
      }
      await expect(glyph).toHaveAttribute("data-glyph", t.vehicleClass === "READY_MIX" ? "mixer-truck" : "dump-truck");
      const token = t.status ? LOAD_STATUS_VISUALS[t.status].colorToken : "surface-raised";
      await expect(shape, `${t.callSign} fill token`).toHaveAttribute("data-fill", token);
      const fill = await shape.locator('polygon[data-ring="inner"]').evaluate((el) => getComputedStyle(el).fill);
      expect(fill, `${t.callSign} painted fill`).toBe(await resolved(page, `--color-${token}`));
      await expect(marker.locator("span").first()).toHaveText(t.callSign);
    }
  });

  test("quarry, plant and Customer Pour Site markers have distinct shapes and labels", async ({ page }, testInfo) => {
    await openReady(page, testInfo);
    await expect(siteMarkers(page)).toHaveCount(9);
    const quarries = mapPanel(page).locator('[role="img"][data-kind="quarry"]');
    const plants = mapPanel(page).locator('[role="img"][data-kind="plant"]');
    const pour = mapPanel(page).locator('[role="img"][data-kind="pour"]');
    await expect(quarries).toHaveCount(2);
    await expect(plants).toHaveCount(6);
    await expect(pour).toHaveCount(1);
    await expect(quarries.first().locator("svg")).toHaveAttribute("data-site-shape", "triangle");
    await expect(plants.first().locator("svg")).toHaveAttribute("data-site-shape", "circle");
    await expect(pour.locator("svg")).toHaveAttribute("data-site-shape", "pin");
    await expect(quarries.first()).toHaveAttribute("aria-label", "Tapana Quarry");
    // The open ticket's job site is a marker with its Ticket ID, the completed ticket's job site is not.
    await expect(pour).toHaveAttribute("aria-label", `${FIXTURE_TICKET.jobSite}, Ticket ${FIXTURE_TICKET.ticketId}`);
    await expect(mapPanel(page).locator('[role="img"][aria-label^="Arima Pour Site"]')).toHaveCount(0);
  });

  test("a NO CONTACT marker shows the indicator and the time of its last position", async ({ page }, testInfo) => {
    await openReady(page, testInfo);
    const marker = truckMarker(page, "DUMP-05");
    await expect(marker).toHaveAttribute("aria-label", new RegExp(`^DUMP-05, NO CONTACT ${FIXTURE_NO_CONTACT_TIME}, last status`));
    const second = marker.locator('span[data-line="second"]');
    await expect(second).toHaveText(`NO CONTACT ${FIXTURE_NO_CONTACT_TIME}`);
    // The highest label priority: the layout keeps it visible.
    expect(await second.evaluate((el) => getComputedStyle(el).visibility)).toBe("visible");
    expect(FIXTURE_NO_CONTACT_TIME).toBe(formatLocalTime(FIXED_TIME.getTime() - 23 * 60_000 - 7000).slice(0, 5));
  });

  test("a beacon moves the marker and leaves its status colour and status unchanged", async ({ page }, testInfo) => {
    const handle = await openReady(page, testInfo);
    const shape = truckMarker(page, "MIX-03").locator("svg[data-shape]");
    const centre = async () => shape.evaluate((el) => { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    const before = await centre();
    const fillBefore = await shape.locator('polygon[data-ring="inner"]').evaluate((el) => getComputedStyle(el).fill);
    const tokenBefore = await shape.getAttribute("data-fill");
    const beaconsRadio = FIXTURE_COUNTS.beacons.RADIO;

    handle.send(beaconMessage("MIX-03", 10.62, -61.37));
    await expect.poll(async () => { const c = await centre(); return Math.hypot(c.x - before.x, c.y - before.y); }, { timeout: 15_000 }).toBeGreaterThan(5);
    expect(await shape.getAttribute("data-fill"), "fill token").toBe(tokenBefore);
    expect(await shape.locator('polygon[data-ring="inner"]').evaluate((el) => getComputedStyle(el).fill), "painted fill").toBe(fillBefore);
    await expect(truckMarker(page, "MIX-03")).toHaveAttribute("aria-label", /^MIX-03, Pour Complete, position at 14:32$/i);
    // The fleet table still shows the last status frame, and the beacon is counted as a beacon.
    await expect(fleetRow(page, "MIX-03").locator("[data-tone]")).toHaveAttribute("data-tone", LOAD_STATUS_VISUALS.POUR_COMPLETE.colorToken);
    await expect(page.locator('[data-group="beacons"]')).toContainText(String(beaconsRadio + 1));
  });

  test("no two visible marker labels overlap, at the fitted view and after zooming", async ({ page }, testInfo) => {
    await openReady(page, testInfo);
    const settle = async () => {
      await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => r())))));
      await page.waitForTimeout(250);
    };
    const check = async (step: string) => {
      await settle();
      const report = await labelReport(page);
      expect(report.overlaps, `${step}: overlapping labels (visible ${report.visible.length}, hidden ${report.hidden.length})`).toEqual([]);
      expect(report.misplaced, step + ": labels outside the map or under its controls").toEqual([]);
      return report;
    };
    const fitted = await check("fitted view");
    expect(fitted.visible.length, "labels shown").toBeGreaterThanOrEqual(3);
    expect(fitted.visible, "NO CONTACT label shown").toContain(`NO CONTACT ${FIXTURE_NO_CONTACT_TIME}`);
    // The seeded plants and trucks sit within a few hundred metres of each other, so the layout must hide labels.
    expect(fitted.hidden.length, "labels hidden by the layout at the fitted view").toBeGreaterThan(0);

    await page.getByRole("button", { name: "Zoom out" }).click();
    await check("zoomed out");
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Zoom in" }).click();
    const zoomedIn = await check("zoomed in");
    expect(zoomedIn.visible.length, "labels shown when zoomed in").toBeGreaterThan(0);
    await page.getByRole("button", { name: "Fit fleet" }).click();
    await check("fit fleet");
  });

  test("the data attribution is visible inside the map panel", async ({ page }, testInfo) => {
    await openReady(page, testInfo);
    const attribution = mapPanel(page).getByText(mapAttribution, { exact: true });
    await expect(attribution).toBeVisible();
    const inside = await attribution.evaluate((el) => {
      const a = el.getBoundingClientRect();
      const p = el.closest("[data-panel]")!.getBoundingClientRect();
      return a.left >= p.left && a.right <= p.right + 0.5 && a.top >= p.top && a.bottom <= p.bottom + 0.5;
    });
    expect(inside, "attribution inside the panel").toBe(true);
  });

  test("a basemap that cannot be loaded puts the map panel in its error state", async ({ page }, testInfo) => {
    const handle = await openConsole(page, testInfo, {
      state: "ready",
      before: async (p) => { await p.route(/\/tiles\/trinidad\.pmtiles/, (r) => r.abort("failed")); },
    });
    await expect(mapPanel(page).locator("section")).toHaveAttribute("data-status", "error", { timeout: BASEMAP_TIMEOUT });
    await expect(mapPanel(page)).toContainText(panelStateMessage("map", "error", {}).replace(/\{retry\}.*/, "").slice(0, 30));
    handle.assertNone();
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("frame list", () => {
  test("lists frames newest first with every column and the Channel of first receipt", async ({ page }, testInfo) => {
    await openReady(page, testInfo);
    const headers = await frames(page).locator('[role="columnheader"]').allTextContents();
    expect(headers.map((h) => h.trim())).toEqual([
      frameLabels.time, frameLabels.callSign, frameLabels.source, frameLabels.destination, frameLabels.status,
      frameLabels.coordinates, frameLabels.received, frameLabels.channel,
    ]);
    const expected = fixtureFrames(12);
    const rows = await frameRows(page).evaluateAll((els) =>
      els
        .map((r) => ({ i: Number((r as HTMLElement).dataset.index), cells: Array.from(r.querySelectorAll('[role="gridcell"]')).map((c) => (c.textContent ?? "").replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim()) }))
        .sort((a, b) => a.i - b.i)
        .map((r) => r.cells),
    );
    await expect(frames(page)).toHaveAttribute("aria-rowcount", "13");
    expect(rows.length, "rows rendered").toBeGreaterThanOrEqual(6);
    expect(rows.map((r) => r[0]), "time descending").toEqual([...rows.map((r) => r[0]!)].sort().reverse());
    rows.forEach((cells, i) => {
      const f = expected[i]!;
      const truck = FIXTURE_TRUCKS.find((t) => t.callSign === f.callSign)!;
      expect(cells[0], `row ${i} time`).toBe(formatLocalTime(Date.parse(f.frameTs)));
      expect(cells[1], `row ${i} call sign`).toBe(f.callSign);
      expect(cells[5], `row ${i} position`).toBe(`${truck.lat.toFixed(4)}, ${truck.lon.toFixed(4)}`);
      expect(cells[6], `row ${i} received`).toBe(formatLocalTime(Date.parse(f.frameTs)));
      expect(cells[7], `row ${i} channel`).toBe(f.channel);
      expect(cells[4], `row ${i} status text`).not.toBe("");
    });
  });

  test("is virtualised: 300 frames render a bounded number of rows", async ({ page }, testInfo) => {
    await openReady(page, testInfo, { frames: 300 });
    await expect(frames(page)).toHaveAttribute("aria-rowcount", "301", { timeout: 60_000 });
    const rendered = () => frameRows(page).count();
    expect(await rendered(), "rows in the DOM at the top").toBeLessThan(60);
    // Scrolling to the end renders the last rows and still a bounded number.
    await frameRows(page).first().focus();
    await page.keyboard.press("End");
    await expect(frames(page).locator('[role="row"][data-index="299"]')).toHaveCount(1);
    expect(await rendered(), "rows in the DOM at the end").toBeLessThan(60);
    await expect(page.getByRole("list", { name: counterLabels.group })).toContainText(String(FIXTURE_COUNTS.validStatusFrames + 300));
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("counters bar", () => {
  const counters = (page: Page) => page.getByRole("list", { name: counterLabels.group });
  const group = async (page: Page, id: "status" | "beacons" | "acks") => spaced(page.locator(`[data-group="${id}"]`));

  test("keeps valid and discarded frames and the per-Channel counts of status frames, beacons and ACKs apart", async ({ page }, testInfo) => {
    const handle = await openReady(page, testInfo);
    const sent = fixtureFrames(12);
    const radio = sent.filter((f) => f.channel === "RADIO").length;
    const internet = sent.length - radio;
    const first = await spaced(counters(page).locator("li").first());
    expect(first).toBe(`${counterLabels.framesOk} ${FIXTURE_COUNTS.validStatusFrames + 12} ${counterLabels.discarded} ${FIXTURE_COUNTS.discards}`);
    const status = (r: number, i: number) => `${counterLabels.status} ${counterLabels.radio} ${r} ${counterLabels.internet} ${i}`;
    const beacons = (r: number, i: number) => `${counterLabels.beacons} ${counterLabels.radio} ${r} ${counterLabels.internet} ${i}`;
    const acks = (r: number, i: number) => `${counterLabels.acks} ${counterLabels.radio} ${r} ${counterLabels.internet} ${i}`;
    expect(await group(page, "status")).toBe(status(FIXTURE_COUNTS.statusFrames.RADIO + radio, FIXTURE_COUNTS.statusFrames.INTERNET + internet));
    expect(await group(page, "beacons")).toBe(beacons(7, 3));
    expect(await group(page, "acks")).toBe(acks(5, 2));

    // A beacon changes the beacon count only.
    handle.send({ ...beaconMessage("DUMP-01", 10.69, -61.29, "b-1"), channel: "RADIO" });
    await expect.poll(() => group(page, "beacons")).toBe(beacons(8, 3));
    // An ACK changes the ACK count only.
    handle.send({ type: "ack", callSign: "MIX-01", frameId: "a-1", ticketId: FIXTURE_TICKET.ticketId, revision: 1, channel: "INTERNET" });
    await expect.poll(() => group(page, "acks")).toBe(acks(5, 3));
    expect(await group(page, "beacons")).toBe(beacons(8, 3));
    expect(await group(page, "status")).toBe(status(FIXTURE_COUNTS.statusFrames.RADIO + radio, FIXTURE_COUNTS.statusFrames.INTERNET + internet));
    // A repeated Frame ID counts once.
    handle.send({ ...beaconMessage("DUMP-01", 10.69, -61.29, "b-1") });
    handle.send({ type: "ack", callSign: "MIX-01", frameId: "a-1", ticketId: FIXTURE_TICKET.ticketId, revision: 1, channel: "RADIO" });
    // The server reports discards through `counts`, which replaces the counters with the server's own.
    handle.send({
      type: "counts",
      counts: {
        statusFrames: { RADIO: FIXTURE_COUNTS.statusFrames.RADIO + radio, INTERNET: FIXTURE_COUNTS.statusFrames.INTERNET + internet },
        beacons: { RADIO: 8, INTERNET: 3 },
        acks: { RADIO: 5, INTERNET: 3 },
        validStatusFrames: FIXTURE_COUNTS.validStatusFrames + 12,
        discards: 9,
      },
    });
    await expect.poll(async () => spaced(counters(page).locator("li").first())).toContain(`${counterLabels.discarded} 9`);
    expect(await group(page, "beacons")).toBe(beacons(8, 3));
    expect(await group(page, "acks")).toBe(acks(5, 3));
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("channel display", () => {
  const channels = (page: Page) => page.getByRole("grid", { name: channelLabels.table });
  const channelRow = (page: Page, channel: "RADIO" | "INTERNET") => channels(page).locator('[role="row"][data-index]').filter({ hasText: channel });
  const section = (page: Page) => page.getByRole("region", { name: channelLabels.table });

  test("shows the Channel of first arrival per frame, and a repeated Frame ID stays on its first Channel", async ({ page }, testInfo) => {
    const handle = await openReady(page, testInfo);
    const sent = fixtureFrames(12);
    const summary = (channel: "RADIO" | "INTERNET") => {
      const own = sent.filter((f) => f.channel === channel);
      return [channel, String(own.length), own[0]!.callSign, formatLocalTime(Date.parse(own[0]!.frameTs))];
    };
    expect(await cellTexts(channelRow(page, "RADIO"))).toEqual(summary("RADIO"));
    expect(await cellTexts(channelRow(page, "INTERNET"))).toEqual(summary("INTERNET"));

    // f-0000 first arrived on INTERNET. The same frame over RADIO later changes nothing.
    const repeated = sent[0]!;
    expect(repeated.channel).toBe("INTERNET");
    handle.send({
      type: "frame", channel: "RADIO",
      frame: { frameId: repeated.frameId, callSign: repeated.callSign, status: 0xa0, lat: 1, lon: 1, frameTs: repeated.frameTs, receivedAt: repeated.frameTs },
    });
    // A new frame over RADIO is counted on RADIO.
    handle.send({
      type: "frame", channel: "RADIO",
      frame: { frameId: "f-new", callSign: "DUMP-02", sourceCode: 1, destCode: 0x10, status: 0xa1, lat: 10.62, lon: -61.35, frameTs: new Date(FIXED_TIME.getTime() - 29 * 60_000).toISOString(), receivedAt: new Date(FIXED_TIME.getTime() - 29 * 60_000).toISOString() },
    });
    await expect.poll(async () => (await cellTexts(channelRow(page, "RADIO")))[1]).toBe(String(Number(summary("RADIO")[1]) + 1));
    expect(await cellTexts(channelRow(page, "INTERNET"))).toEqual(summary("INTERNET"));
    await expect(frames(page)).toHaveAttribute("aria-rowcount", "14");
  });

  test("shows the Transmit Station state and the dispatch radio state in text", async ({ page }, testInfo) => {
    const handle = await openReady(page, testInfo);
    const text = async () => spaced(section(page));
    expect(await text()).toContain(`${channelLabels.txStation} ${channelLabels.txNone}`);
    handle.send({ type: "station", role: "this-browser" });
    await expect.poll(text).toContain(`${channelLabels.txStation} ${channelLabels.txThisBrowser}`);
    handle.send({ type: "station", role: "other-browser" });
    await expect.poll(text).toContain(`${channelLabels.txStation} ${channelLabels.txOtherBrowser}`);
    handle.send({ type: "station", role: "none" });
    await expect.poll(text).toContain(`${channelLabels.txStation} ${channelLabels.txNone}`);
    // The dispatch radio receiver is off until the radio UI starts it, so the busy state reads NOT LISTENING.
    expect(await text()).toContain(`${channelLabels.radio} ${channelLabels.radioOff}`);
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("accessibility", () => {
  test("axe reports no serious or critical violations in both themes, with no exclusion", async ({ page }, testInfo) => {
    const external = await openReady(page, testInfo);
    const own = themeFor(testInfo);
    const other: ThemeName = own === "dash-dark" ? "dash-light" : "dash-dark";
    const incomplete: string[] = [];

    for (const theme of [own, other]) {
      if (theme !== own) await switchTheme(page, theme);
      await checkAxe(page);
      const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      const contrast = results.incomplete.filter((r) => r.id === "color-contrast");
      const nodes = contrast.flatMap((r) => r.nodes.map((n) => `${n.target.join(" ")}: ${n.any[0]?.message ?? n.failureSummary ?? ""}`));
      incomplete.push(`${theme}: ${nodes.length} incomplete color-contrast node(s)${nodes.length ? ` (${nodes.slice(0, 6).join(" | ")})` : ""}`);
      testInfo.annotations.push({ type: `axe-incomplete-color-contrast ${theme}`, description: String(nodes.length) });

      // Axe cannot read the canvas behind a marker label, so the label text is also checked against the colour it is
      // drawn on (its 1 px halo, the `bg` token) with the token values. The attribution sits on its own surface fill.
      const labels = await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>('[data-panel="map"] [role="img"] > span > span')).map((el) => {
          const cs = getComputedStyle(el);
          return { text: (el.textContent ?? "").trim(), color: cs.color, shadow: cs.textShadow, size: parseFloat(cs.fontSize), weight: cs.fontWeight };
        }),
      );
      expect(labels.length, `${theme}: label spans`).toBeGreaterThan(MARKERS - 1);
      const textHex = resolveToken(theme, "text")!;
      const bgHex = resolveToken(theme, "bg")!;
      expect(contrastRatio(textHex, bgHex), `${theme}: text token on bg token`).toBeGreaterThanOrEqual(4.5);
      for (const l of labels) {
        expect(toHex(l.color), `${theme}: "${l.text}" text colour is the text token`).toBe(textHex.toUpperCase());
        const halo = [...l.shadow.matchAll(/rgba?\([^)]+\)/g)].map((m) => toHex(m[0]));
        expect(halo.length, `${theme}: "${l.text}" halo layers`).toBe(8);
        for (const h of halo) {
          expect(h, `${theme}: "${l.text}" halo colour is the bg token`).toBe(bgHex.toUpperCase());
          expect(contrastRatio(toHex(l.color), h), `${theme}: "${l.text}" text on halo`).toBeGreaterThanOrEqual(4.5);
        }
      }
      const att = await mapPanelAttribution(page);
      expect(toHex(att.color), `${theme}: attribution colour`).toBe(resolveToken(theme, "text-muted")!.toUpperCase());
      expect(toHex(att.background), `${theme}: attribution background`).toBe(resolveToken(theme, "surface")!.toUpperCase());
      expect(contrastRatio(toHex(att.color), toHex(att.background)), `${theme}: attribution contrast`).toBeGreaterThanOrEqual(4.5);
    }
    external.assertNone();
    console.log(`[axe incomplete] ${testInfo.project.name}: ${incomplete.join("; ")}`);
  });
});

async function mapPanelAttribution(page: Page): Promise<{ color: string; background: string }> {
  return mapPanel(page).getByText(mapAttribution, { exact: true }).evaluate((el) => {
    const cs = getComputedStyle(el);
    return { color: cs.color, background: cs.backgroundColor };
  });
}

// ---------------------------------------------------------------------------------------------------------------

test.describe("visual regression", () => {
  const STATES: readonly PanelStateName[] = ["ready", "empty", "loading", "error", "offline"];

  for (const state of STATES) {
    test(`fleet, map and logs panels: ${state}`, async ({ page }, testInfo) => {
      if (state === "ready") await openReady(page, testInfo);
      else await openConsole(page, testInfo, { state });
      const expectedStatus = state === "offline" ? "offline" : state;
      // Every panel shows the state asked for. A panel that has data shows `ready`.
      if (state !== "ready") {
        await expect(page.locator('[data-panel="fleet"] [data-state]')).toHaveAttribute("data-state", expectedStatus);
        await expect(page.locator('[data-panel="map"] [data-state]')).toHaveAttribute("data-state", expectedStatus);
        await expect(page.locator('[data-panel="logs"] [role="tabpanel"]:not([data-state="inactive"]) [data-state]').first()).toHaveAttribute("data-state", expectedStatus);
      }
      for (const panel of ["fleet", "map", "logs"] as const) {
        await expect(page.locator(`[data-panel="${panel}"]`)).toHaveScreenshot(`${panel}-${state}.png`);
      }
    });
  }

  test("map panel: basemap unavailable", async ({ page }, testInfo) => {
    await openConsole(page, testInfo, {
      state: "ready",
      before: async (p) => { await p.route(/\/tiles\/trinidad\.pmtiles/, (r) => r.abort("failed")); },
    });
    await expect(mapPanel(page).locator("section")).toHaveAttribute("data-status", "error", { timeout: BASEMAP_TIMEOUT });
    await expect(mapPanel(page)).toHaveScreenshot("map-basemap-error.png");
  });
});
