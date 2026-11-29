import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { parseFrame } from "../../../src/protocol/frame";
import { DestinationCode, SourceCode, StatusCode } from "../../../src/protocol/types";
import { checkAxe, expectNoScroll, expectPlexFontsOnly, expectTargetSizes, scanTextNodes, themeFor } from "../helpers";
import {
  MIN_DRIVER_PRIMARY_CONTRAST,
  MIN_FONT_PX,
  expectAxeColorContrast,
  expectAxeNoViolations,
  expectContrast,
  expectDocumentBasics,
  expectKeyboardOrderAndFocus,
  expectMotionBudget,
  expectReducedMotionDisablesMotion,
  expectTargetGaps,
  listHoverRules,
  liveRegionOf,
  measureFonts,
  measureLabels,
  scanColorUse,
} from "../helpers/a11y";
import { lime, neutral, themes, type ThemeName } from "../../../src/design/tokens";
import { expectDriverTargets, expectNoOverlaps, openDriver, publicConfigFixture, waitForScreen } from "../helpers/driver";

// Plant Picker (haul-cubic-yards task 11.5; Req 11.1-11.3, 11.5-11.8, 13.1, 13.3, 13.5, 13.6). Runs in the four driver
// projects (day/night, portrait/landscape) with DUMP-01, so axe and the layout checks run in `driver-day` and
// `driver-night`. The server is stubbed with `page.route` on relative paths. Plant and quarry names are read from the
// `sites` of the fixture config, the same data `/api/config` serves. Visual snapshots: `plant-picker-empty` (no route,
// so the quarry group is shown) and `plant-picker-chosen` under __screenshots__/<project>/.

const cfg = publicConfigFixture() as { sites: Record<string, { name: string }> };
const site = (code: string) => cfg.sites[code].name;
const PLANTS = [
  ["BLOCK_PLANT", DestinationCode.BLOCK_PLANT],
  ["CONCRETE_PLANT_1", DestinationCode.CONCRETE_PLANT_1],
  ["CONCRETE_PLANT_2", DestinationCode.CONCRETE_PLANT_2],
  ["CONCRETE_PLANT_3", DestinationCode.CONCRETE_PLANT_3],
  ["CONCRETE_PLANT_4", DestinationCode.CONCRETE_PLANT_4],
  ["CONCRETE_PLANT_5", DestinationCode.CONCRETE_PLANT_5],
] as const;
const QUARRIES = [
  ["TAPANA_QTZ", SourceCode.TAPANA_QTZ],
  ["MARACAS_LMS", SourceCode.MARACAS_LMS],
] as const;
/** A quarry source and no plant: the picker asks for the plant only. */
const ROUTE_NO_PLANT = { source: SourceCode.TAPANA_QTZ, destination: 0 };

const stored = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);
const dumpButton = (page: Page) => page.locator('[data-part="status-buttons"] [data-status="DUMPED_AT_HOPPER"]');
const picker = (page: Page) => page.locator('[data-screen="PlantPicker"]');
const radio = (page: Page, name: string) => picker(page).getByRole("radio", { name, exact: true });
const confirmButton = (page: Page) => picker(page).getByRole("button", { name: "CONFIRM", exact: true });
const cancelButton = (page: Page) => picker(page).getByRole("button", { name: "CANCEL", exact: true });

/** A `click` and nothing else: what a screen reader's double-tap sends. */
const bareClick = (target: Locator, detail = 0) =>
  target.evaluate((el, d) => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, detail: d }));
  }, detail);

async function snap(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true, timeout: 20_000 });
}

interface Opened {
  external: { assertNone: () => void };
  /** Origins of every request the page made, in order. */
  origins: string[];
  /** `DUMPED_AT_HOPPER` frames posted to `/api/frames`, parsed. */
  dumps: () => { source: number; destination: number; callSign: string }[];
}

/** Opens Main for DUMP-01 with the given stored route (none by default) and records the posted `DUMPED_AT_HOPPER` frames. */
async function openMain(
  page: Page,
  testInfo: TestInfo,
  route?: { source: number; destination: number },
): Promise<Opened> {
  const origins: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (!["data:", "blob:", "about:"].includes(u.protocol)) origins.push(u.origin);
  });
  const external = await openDriver(page, page.context(), testInfo, { callSign: "DUMP-01", route });
  const bodies: Buffer[] = [];
  await page.route(/\/api\/frames$/, async (r) => {
    const b = r.request().postDataBuffer();
    if (b) bodies.push(b);
    await r.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  await waitForScreen(page, "Main");
  const dumps = () =>
    bodies.flatMap((b) => {
      const f = parseFrame(new Uint8Array(b), { mode: "decode" });
      return f.ok && f.header.status === StatusCode.DUMPED_AT_HOPPER
        ? [{ source: f.header.source, destination: f.header.destination, callSign: f.header.callSign }]
        : [];
    });
  return { external, origins, dumps };
}

/** Taps DUMPED AT HOPPER and waits for the picker. */
async function openPicker(page: Page, testInfo: TestInfo, route?: { source: number; destination: number }): Promise<Opened> {
  const opened = await openMain(page, testInfo, route);
  await dumpButton(page).tap();
  await waitForScreen(page, "PlantPicker");
  return opened;
}

/** Every button and radio of the picker is at least 64 px high and wide (Req 11.7), and the screen does not scroll. */
async function expectPickerLayout(page: Page, testInfo: TestInfo, withQuarry: boolean): Promise<void> {
  const m = await page.evaluate(() => {
    const main = document.querySelector<HTMLElement>('[data-screen="PlantPicker"]')!;
    const controls = Array.from(main.querySelectorAll("button")).map((b) => {
      const r = b.getBoundingClientRect();
      return { name: (b.textContent ?? "").trim(), w: r.width, h: r.height, right: r.right, bottom: r.bottom, left: r.left, top: r.top };
    });
    const hit = (a: (typeof controls)[number], b: (typeof controls)[number]) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
    const overlaps: string[] = [];
    for (let i = 0; i < controls.length; i += 1) {
      for (let j = i + 1; j < controls.length; j += 1) {
        if (hit(controls[i], controls[j])) overlaps.push(`${controls[i].name} intersects ${controls[j].name}`);
      }
    }
    return {
      controls,
      overlaps,
      scroll: [main.scrollHeight, main.clientHeight, main.scrollWidth, main.clientWidth],
      viewport: [window.innerWidth, window.innerHeight],
    };
  });
  expect(m.controls.length, "plants, confirm, cancel and the quarries when asked").toBe(6 + 2 + (withQuarry ? 2 : 0));
  for (const c of m.controls) {
    expect(c.h, `${c.name} height`).toBeGreaterThanOrEqual(63.5);
    expect(c.w, `${c.name} width`).toBeGreaterThanOrEqual(63.5);
    expect(c.left, `${c.name} left edge`).toBeGreaterThanOrEqual(-0.5);
    expect(c.top, `${c.name} top edge`).toBeGreaterThanOrEqual(-0.5);
    expect(c.right, `${c.name} right edge`).toBeLessThanOrEqual(m.viewport[0] + 0.5);
    expect(c.bottom, `${c.name} bottom edge`).toBeLessThanOrEqual(m.viewport[1] + 0.5);
  }
  expect(m.overlaps, "controls do not intersect").toEqual([]);
  expect(m.scroll[0], "<main> vertical overflow").toBeLessThanOrEqual(m.scroll[1]);
  expect(m.scroll[2], "<main> horizontal overflow").toBeLessThanOrEqual(m.scroll[3]);
  const smallest = m.controls.reduce((a, c) => (c.h < a.h ? c : a));
  testInfo.annotations.push({
    type: "plant-picker-targets",
    description: `${m.viewport[0]}x${m.viewport[1]}: ${m.controls.length} controls, smallest ${smallest.name} ${Math.round(smallest.w)}x${Math.round(smallest.h)} px, main ${m.scroll[0]}/${m.scroll[1]} px`,
  });
}

/** Axe, no scroll, target sizes, fonts, emoji, overlaps and no request to another host. */
async function commonChecks(page: Page, testInfo: TestInfo, opened: Opened, withQuarry: boolean): Promise<void> {
  await checkAxe(page);
  await expectNoScroll(page);
  await expectDriverTargets(page);
  await expectTargetSizes(page);
  await expectPlexFontsOnly(page, "body");
  expect((await scanTextNodes(page, "body")).emoji).toEqual([]);
  await expectNoOverlaps(page);
  await expectPickerLayout(page, testInfo, withQuarry);
  opened.external.assertNone();
  const own = new URL(page.url()).origin;
  expect(opened.origins.filter((o) => o !== own), "requests to an origin other than the app").toEqual([]);
}

/** The review checks every Driver screen record cites: contrast, fonts, gaps, keyboard, motion, hover and colour use. */
async function reviewChecks(page: Page, testInfo: TestInfo, state: string): Promise<void> {
  await expectAxeColorContrast(page);
  await expectContrast(page, { scope: "body", primaryMin: MIN_DRIVER_PRIMARY_CONTRAST });
  await expectAxeNoViolations(page);
  await expectDocumentBasics(page);

  const f = await measureFonts(page, "body");
  expect(f.min.px, `smallest text: ${f.min.desc}`).toBeGreaterThanOrEqual(MIN_FONT_PX);
  // The primary label of this screen is the title: at least 24 px. The two group headings and the context line are secondary.
  const labels = await measureLabels(page, { title: '[data-screen="PlantPicker"] h1' });
  expect(labels.title[0].px, "title size").toBeGreaterThanOrEqual(24);
  const confirm = await measureLabels(page, { confirm: '[data-screen="PlantPicker"] button[data-variant="primary"]' });
  expect(confirm.confirm[0].px, "confirm label size").toBeGreaterThanOrEqual(20);
  expect(confirm.confirm[0].weight, "confirm label weight").toBeGreaterThanOrEqual(700);
  testInfo.annotations.push({ type: "primary-labels", description: `${state}: title ${labels.title[0].px}px; confirm ${confirm.confirm[0].px}px` });

  expect(await expectTargetGaps(page), "targets measured").toBeGreaterThan(0);
  await page.locator('[data-screen="PlantPicker"] h1').tap();
  await expectKeyboardOrderAndFocus(page, "body", { readingOrder: (page.viewportSize()?.width ?? 0) < (page.viewportSize()?.height ?? 0) });
  await expectReducedMotionDisablesMotion(page);

  // No message while nothing failed: the error region is absent (it is an alert when it shows).
  expect(await liveRegionOf(page, '[data-screen="PlantPicker"] [role="alert"]'), "no error message").toEqual([]);

  const theme = (await page.locator("html").getAttribute("data-theme")) as ThemeName;
  const c = themes[theme].color;
  const upper = (s: string) => s.toUpperCase();
  const greys = new Set(Object.values(neutral).map(upper));
  const accent = new Set([upper(c.accent), upper(c["on-accent"])]);
  expect(Object.values(lime).map(upper), "accent is Signal Lime").toContain(upper(c.accent));
  const statusTokens = ["severity-info", "severity-warning", "severity-critical", "status-loaded"] as const;
  const statusOnly = new Set(
    statusTokens.map((k) => upper((c as Record<string, string>)[k])).filter((h) => !greys.has(h) && !accent.has(h)),
  );
  const uses = await scanColorUse(page, "body");
  expect(uses.length, "colours measured").toBeGreaterThan(10);
  const foreign = uses.filter((u) => !greys.has(u.hex) && !accent.has(u.hex) && !statusOnly.has(u.hex));
  expect(foreign.map((u) => `${u.prop} ${u.hex} on ${u.el}`), "colours outside greys, accent and status colours").toEqual([]);
  expect(uses.filter((u) => u.alpha < 1).map((u) => `${u.prop} ${u.hex} on ${u.el}`), "translucent colours").toEqual([]);
  expect(uses.filter((u) => statusOnly.has(u.hex) && u.ctx === null).map((u) => `${u.prop} ${u.hex} on ${u.el}`), "status colours outside a status element").toEqual([]);

  // Numbers and codes: every text node with a digit is monospace or tabular, and the call sign is monospace uppercase.
  const typo = await page.evaluate(() => {
    const bad: string[] = [];
    const codes: { text: string; mono: boolean; upper: boolean }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = (n.textContent ?? "").trim();
      const el = n.parentElement;
      if (!text || !el || el.closest("script, style, noscript") || getComputedStyle(el).visibility === "hidden") continue;
      const cs = getComputedStyle(el);
      const mono = /mono/i.test(cs.fontFamily);
      if (/\d/.test(text) && !mono && !/tabular-nums/.test(cs.fontVariantNumeric)) bad.push(`"${text}" in ${cs.fontFamily}`);
      if (/^(DUMP|MIX)-\d+$/i.test(text)) codes.push({ text, mono, upper: text === text.toUpperCase() });
    }
    return { bad, codes };
  });
  expect(typo.bad, "numbers outside monospace or tabular figures").toEqual([]);
  expect(typo.codes.length, "call sign found").toBe(1);
  expect(typo.codes.filter((x) => !x.mono || !x.upper), "call sign not monospace uppercase").toEqual([]);

  if (theme === "driver-night") {
    const whites = await page.evaluate(() =>
      Array.from(document.querySelectorAll("body, body *")).filter((e) => getComputedStyle(e).backgroundColor === "rgb(255, 255, 255)").map((e) => e.tagName),
    );
    expect(whites, "pure white fills in Night Mode").toEqual([]);
  }

  const allowed = /^(background(-[a-z]+)*|color|[a-z-]*-color|fill|stroke)$/;
  for (const r of await listHoverRules(page)) {
    expect(r.props.filter((p) => !allowed.test(p)), `:hover rule "${r.selector}" sets more than colour`).toEqual([]);
  }
  const { longestMs } = await expectMotionBudget(page, 200);
  testInfo.annotations.push({ type: "motion", description: `${state}: longest transition or animation ${longestMs} ms` });
}

test.describe("plant picker", () => {
  test.setTimeout(120_000);

  test("review checks: contrast, fonts, gaps, keyboard, motion, colour use, with a quarry group and with a plant chosen", async ({ page }, testInfo) => {
    const opened = await openPicker(page, testInfo);
    await reviewChecks(page, testInfo, "empty");
    await radio(page, site("BLOCK_PLANT")).tap();
    await radio(page, site("TAPANA_QTZ")).tap();
    await expect(confirmButton(page)).toBeEnabled();
    await reviewChecks(page, testInfo, "chosen");
    opened.external.assertNone();
  });

  test("no route: DUMPED AT HOPPER opens the picker, takes focus, and sends nothing (Req 11.1, 11.7, 11.8)", async ({ page }, testInfo) => {
    const opened = await openPicker(page, testInfo);
    await expect(page).toHaveTitle("Select plant, GhostLink");
    await expect(page.getByRole("heading", { level: 1, name: "SELECT PLANT" })).toBeFocused();
    await expect(page.locator('[data-part="context"]')).toContainText("DUMP-01");
    // Req 11.1: the six Destination Plants by name, from the `sites` of the runtime config. No route also asks for the quarry (Req 11.5).
    for (const [code] of PLANTS) await expect(radio(page, site(code))).toBeVisible();
    for (const [code] of QUARRIES) await expect(radio(page, site(code))).toBeVisible();
    await expect(picker(page).getByRole("radio")).toHaveCount(8);
    await expect(confirmButton(page)).toBeDisabled();
    await page.waitForTimeout(600);
    expect(opened.dumps(), "nothing is sent").toEqual([]);
    expect(await stored(page, "ghostlink_route"), "no route is stored").toBeNull();
    await snap(page, "plant-picker-empty");
    await commonChecks(page, testInfo, opened, true);
  });

  test("plant names come from the runtime config, not the Seed File (Req 11.1)", async ({ page }, testInfo) => {
    const opened = await openMain(page, testInfo, ROUTE_NO_PLANT);
    const config = publicConfigFixture() as { sites: Record<string, { name: string }> };
    config.sites.CONCRETE_PLANT_2.name = "Valsayn Plant";
    await page.route(/\/api\/config$/, (r) =>
      r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(config) }),
    );
    await page.reload();
    await waitForScreen(page, "Main");
    await dumpButton(page).tap();
    await waitForScreen(page, "PlantPicker");
    await expect(radio(page, "Valsayn Plant")).toBeVisible();
    await expect(picker(page).getByRole("radio", { name: site("CONCRETE_PLANT_2"), exact: true })).toHaveCount(0);
    opened.external.assertNone();
  });

  test("a stored quarry source asks for the plant only; Confirm sends one frame with the plant, stores the route and returns focus (Req 11.2, 11.5)", async ({ page }, testInfo) => {
    const opened = await openPicker(page, testInfo, ROUTE_NO_PLANT);
    await expect(picker(page).getByRole("radio")).toHaveCount(6);
    await expect(picker(page).getByText("Source quarry")).toHaveCount(0);
    await radio(page, site("CONCRETE_PLANT_3")).tap();
    await expect(radio(page, site("CONCRETE_PLANT_3"))).toBeChecked();
    await expect(confirmButton(page)).toBeEnabled();
    await snap(page, "plant-picker-chosen");
    await commonChecks(page, testInfo, opened, false);
    await confirmButton(page).tap();
    await waitForScreen(page, "Main");
    await expect.poll(() => opened.dumps().length, { timeout: 15_000 }).toBe(1);
    await page.waitForTimeout(600);
    expect(opened.dumps(), "exactly one frame").toEqual([
      { source: SourceCode.TAPANA_QTZ, destination: DestinationCode.CONCRETE_PLANT_3, callSign: "DUMP-01" },
    ]);
    expect(JSON.parse((await stored(page, "ghostlink_route")) as string)).toEqual({
      source: SourceCode.TAPANA_QTZ,
      destination: DestinationCode.CONCRETE_PLANT_3,
    });
    await expect(page).toHaveTitle("Status, GhostLink");
    await expect(dumpButton(page), "focus returns to DUMPED AT HOPPER").toBeFocused();
  });

  test("no route: the quarry and the plant are both required; Confirm sends the chosen source and destination (Req 11.2, 11.5)", async ({ page }, testInfo) => {
    const opened = await openPicker(page, testInfo);
    await radio(page, site("CONCRETE_PLANT_5")).tap();
    await expect(confirmButton(page), "a quarry is still needed").toBeDisabled();
    await radio(page, site("MARACAS_LMS")).tap();
    await expect(radio(page, site("MARACAS_LMS"))).toBeChecked();
    await expect(confirmButton(page)).toBeEnabled();
    await confirmButton(page).tap();
    await waitForScreen(page, "Main");
    await expect.poll(() => opened.dumps().length, { timeout: 15_000 }).toBe(1);
    await page.waitForTimeout(600);
    expect(opened.dumps()).toEqual([
      { source: SourceCode.MARACAS_LMS, destination: DestinationCode.CONCRETE_PLANT_5, callSign: "DUMP-01" },
    ]);
    expect(JSON.parse((await stored(page, "ghostlink_route")) as string)).toEqual({
      source: SourceCode.MARACAS_LMS,
      destination: DestinationCode.CONCRETE_PLANT_5,
    });
    await expect(dumpButton(page)).toBeFocused();

    // Req 11.6: with a destination stored, the next DUMPED AT HOPPER sends with one tap and opens nothing.
    await expect(page.locator('div[data-mode="idle"]')).toBeVisible({ timeout: 15_000 });
    await dumpButton(page).tap();
    await expect.poll(() => opened.dumps().length, { timeout: 15_000 }).toBe(2);
    await expect(picker(page)).toHaveCount(0);
    opened.external.assertNone();
  });

  test("Cancel sends nothing, leaves the route unchanged and returns focus (Req 11.3, 11.7)", async ({ page }, testInfo) => {
    const opened = await openPicker(page, testInfo, ROUTE_NO_PLANT);
    const before = await stored(page, "ghostlink_route");
    expect(JSON.parse(before as string)).toEqual(ROUTE_NO_PLANT);
    await radio(page, site("BLOCK_PLANT")).tap();
    await expect(radio(page, site("BLOCK_PLANT"))).toBeChecked();
    await cancelButton(page).tap();
    await waitForScreen(page, "Main");
    await page.waitForTimeout(600);
    expect(opened.dumps(), "no frame").toEqual([]);
    expect(await stored(page, "ghostlink_route"), "route unchanged").toBe(before);
    await expect(picker(page)).toHaveCount(0);
    await expect(page).toHaveTitle("Status, GhostLink");
    await expect(dumpButton(page), "focus returns to DUMPED AT HOPPER").toBeFocused();
    opened.external.assertNone();
  });

  test("Cancel with no route stores no route", async ({ page }, testInfo) => {
    const opened = await openPicker(page, testInfo);
    await radio(page, site("BLOCK_PLANT")).tap();
    await radio(page, site("TAPANA_QTZ")).tap();
    await cancelButton(page).tap();
    await waitForScreen(page, "Main");
    await page.waitForTimeout(600);
    expect(opened.dumps()).toEqual([]);
    expect(await stored(page, "ghostlink_route")).toBeNull();
    await expect(dumpButton(page)).toBeFocused();
  });

  test("ghost tap: the touch that opened the picker does not choose a plant (Req 11.1, 45.1)", async ({ page }, testInfo) => {
    const opened = await openPicker(page, testInfo, ROUTE_NO_PLANT);
    // The click and mousedown of the opening touch arrive on whatever is under the finger. Give them time.
    await page.waitForTimeout(600);
    await expect(picker(page).locator('[role="radio"][aria-checked="true"]')).toHaveCount(0);
    await expect(confirmButton(page)).toBeDisabled();
    expect(opened.dumps()).toEqual([]);
  });

  test("assistive technology: a bare click opens the picker once, and a double activation of CONFIRM sends one frame (Req 49.1)", async ({ page }, testInfo) => {
    const opened = await openMain(page, testInfo, ROUTE_NO_PLANT);
    await bareClick(dumpButton(page), 1);
    await waitForScreen(page, "PlantPicker");
    await page.waitForTimeout(600);
    expect(opened.dumps(), "opening sends nothing").toEqual([]);
    await bareClick(radio(page, site("CONCRETE_PLANT_1")), 1);
    await expect(radio(page, site("CONCRETE_PLANT_1"))).toBeChecked();
    // Two clicks in one task: the second must not start a second send.
    await confirmButton(page).evaluate((el) => {
      (el as HTMLButtonElement).click();
      (el as HTMLButtonElement).click();
    });
    await waitForScreen(page, "Main");
    await expect.poll(() => opened.dumps().length, { timeout: 15_000 }).toBe(1);
    await page.waitForTimeout(800);
    expect(opened.dumps(), "exactly one frame").toHaveLength(1);
    opened.external.assertNone();
  });

  test("keyboard: Tab reaches every choice, Space chooses, Enter on CONFIRM sends one frame and focus returns", async ({ page }, testInfo) => {
    const opened = await openMain(page, testInfo, ROUTE_NO_PLANT);
    await dumpButton(page).focus();
    await page.keyboard.press("Enter");
    await waitForScreen(page, "PlantPicker");
    await expect(page.getByRole("heading", { level: 1, name: "SELECT PLANT" })).toBeFocused();
    await radio(page, site("CONCRETE_PLANT_4")).focus();
    await page.keyboard.press("Space");
    await expect(radio(page, site("CONCRETE_PLANT_4"))).toBeChecked();
    await confirmButton(page).focus();
    await page.keyboard.press("Enter");
    await waitForScreen(page, "Main");
    await expect.poll(() => opened.dumps().length, { timeout: 15_000 }).toBe(1);
    expect(opened.dumps()[0].destination).toBe(DestinationCode.CONCRETE_PLANT_4);
    await expect(dumpButton(page)).toBeFocused();
  });

  test("status buttons still work: EN ROUTE sends at once and does not open the picker", async ({ page }, testInfo) => {
    const opened = await openMain(page, testInfo);
    await page.locator('[data-part="status-buttons"] [data-status="EN_ROUTE"]').tap();
    await expect(page.locator('div[data-mode="confirmed"]')).toBeVisible({ timeout: 15_000 });
    await expect(picker(page)).toHaveCount(0);
    opened.external.assertNone();
  });

  test("uses the project theme", async ({ page }, testInfo) => {
    await openPicker(page, testInfo);
    await expect(page.locator("html")).toHaveAttribute("data-theme", themeFor(testInfo));
  });
});
