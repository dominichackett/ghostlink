import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { DEFAULT_MAP_BOUNDS } from "../../../config/map-bounds";
import { pinPickerLabels, sitePinLabels } from "../../../src/copy/terms";
import { ticketFormBudget } from "../../../src/design/layout-budget";
import { coordLabel, formatCoord, project, unproject } from "../../../src/ui/map/pin-model";
import { checkAxe, expectNoScroll, expectPlexFontsOnly, parkMouse, scanComputedStyles, scanTextNodes, themeFor } from "../helpers";
import { expectAxeColorContrast, expectContrast, expectKeyboardOrderAndFocus, expectReducedMotionDisablesMotion } from "../helpers/a11y";
import { TICKET_CONFIG_BODY, TICKET_FIXTURE, TICKET_ORDER, openConsole, type ConsoleHandle } from "../helpers/dashboard";

// Pin Picker in the ticket form (ghostlink-admin-maps task 29.6; Req 21.1-21.16, 22.1-22.9, 23.3, 23.4, 23.8).
// The server is stubbed as in tickets.spec.ts: `/ws`, `GET /api/config` and `/api/tickets*` are answered by the test. The
// offline basemap is the real one served by the app.

test.describe.configure({ timeout: 150_000 });

const BASEMAP_TIMEOUT = 60_000;
const ORIGIN = `127.0.0.1:${process.env.E2E_PORT ?? "3100"}`;
const BOUNDS = DEFAULT_MAP_BOUNDS;
const SAVED = { P_COUVA_DEPOT: { name: "Couva Depot", lat: 10.41, lon: -61.46 } };
const CONFIG_BODY = { ...TICKET_CONFIG_BODY, savedSites: SAVED };
/** Two quarries, six plants and the Saved Pour Site: the reference markers of the picker. */
const SITE_MARKERS = 2 + 6 + Object.keys(SAVED).length;
const EDIT_ID = 10471;
const EDIT_POINT = { lat: 10.42, lon: -61.45 };

/** Records every WebGL context the page creates, so a test can count the ones that are still alive. Passed as a string for tsx. */
const GL_TRACKER = `(function () {
  var original = HTMLCanvasElement.prototype.getContext;
  window.__gl = [];
  window.__frames = 0;
  HTMLCanvasElement.prototype.getContext = function (type) {
    var ctx = original.apply(this, arguments);
    if (ctx && /webgl/.test(String(type)) && window.__gl.indexOf(ctx) < 0) window.__gl.push(ctx);
    return ctx;
  };
  (function tick() { window.__frames += 1; requestAnimationFrame(tick); })();
})();`;

const dialog = (page: Page) => page.getByRole("dialog");
const picker = (page: Page) => dialog(page).locator("[data-pin-picker]");
const frame = (page: Page) => picker(page).locator("[data-map-frame]");
const container = (page: Page) => frame(page).locator("[data-basemap]");
const canvas = (page: Page) => container(page).locator("canvas.maplibregl-canvas");
const pinShape = (page: Page) => frame(page).locator('[data-site-shape="crosshair"]');
const sitePin = (page: Page) => frame(page).locator("[data-site-pin]");
const latField = (page: Page) => dialog(page).getByLabel("Site latitude", { exact: true });
const lonField = (page: Page) => dialog(page).getByLabel("Site longitude", { exact: true });
const siteSelect = (page: Page) => dialog(page).getByRole("combobox", { name: "Site", exact: true });
const notice = (page: Page) => frame(page).locator('[data-part="pin-notice"]');
const live = (page: Page) => picker(page).locator('[data-part="pin-live"]');
const readout = (page: Page) => picker(page).locator('[data-part="pin-readout"]');
const clearButton = (page: Page) => dialog(page).getByRole("button", { name: pinPickerLabels.clear, exact: true });
const ticketsPanel = (page: Page) => page.locator('[data-panel="tickets"]');

interface Call { method: string; path: string; body: unknown }
interface Opened { handle: ConsoleHandle; calls: Call[] }

async function openConsoleWithTickets(page: Page, testInfo: TestInfo, routes?: (p: Page) => Promise<void>): Promise<Opened> {
  const calls: Call[] = [];
  const handle = await openConsole(page, testInfo, {
    state: "ready",
    ticketData: TICKET_FIXTURE,
    before: async (p) => {
      await p.addInitScript({ content: GL_TRACKER });
      await p.route(/\/api\/config$/, (r) =>
        r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(CONFIG_BODY) }));
      await p.route(/\/api\/tickets(\/\d+)?$/, (r) => {
        const req = r.request();
        let body: unknown = null;
        try { body = req.postDataJSON(); } catch { body = null; }
        calls.push({ method: req.method(), path: new URL(req.url()).pathname, body });
        return r.fulfill({ status: req.method() === "POST" ? 201 : 200, contentType: "application/json", body: JSON.stringify({ ticketId: 10500, revision: 1 }) });
      });
      await routes?.(p);
    },
  });
  await expect(ticketsPanel(page).locator('[role="row"][data-index]')).toHaveCount(TICKET_ORDER.length, { timeout: 30_000 });
  return { handle, calls };
}

/** The map has loaded and the reference markers have their label side. */
async function settled(page: Page): Promise<void> {
  await expect(container(page)).toHaveAttribute("data-basemap", "ready", { timeout: BASEMAP_TIMEOUT });
  await expect(frame(page).locator('[role="img"]')).toHaveCount(SITE_MARKERS, { timeout: 30_000 });
  await expect.poll(() => frame(page).evaluate((el) =>
    Array.from(el.querySelectorAll<HTMLElement>(".maplibregl-marker")).filter((m) => !m.dataset.labelSide && !m.querySelector("[data-site-pin]")).length),
  { timeout: 30_000 }).toBe(0);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
}

async function openCreate(page: Page, testInfo: TestInfo, routes?: (p: Page) => Promise<void>): Promise<Opened> {
  const opened = await openConsoleWithTickets(page, testInfo, routes);
  await ticketsPanel(page).getByRole("button", { name: "NEW TICKET", exact: true }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(picker(page)).toBeVisible();
  return opened;
}

async function openEdit(page: Page, testInfo: TestInfo): Promise<Opened> {
  const opened = await openConsoleWithTickets(page, testInfo);
  await page.getByRole("button", { name: `Actions for ticket ${EDIT_ID}`, exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit ticket", exact: true }).click();
  await expect(dialog(page).getByRole("heading", { name: `EDIT TICKET ${EDIT_ID}` })).toBeVisible();
  await expect(picker(page)).toBeVisible();
  return opened;
}

/** The camera as the container publishes it. */
async function camera(page: Page): Promise<{ zoom: number; lat: number; lon: number }> {
  const d = await container(page).evaluate((el) => ({ zoom: (el as HTMLElement).dataset.zoom ?? "", center: (el as HTMLElement).dataset.center ?? "" }));
  const [lon, lat] = d.center.split(",").map(Number);
  return { zoom: Number(d.zoom), lat: lat!, lon: lon! };
}

async function mapBox(page: Page) {
  const box = await container(page).boundingBox();
  expect(box, "map box").not.toBeNull();
  return box!;
}

/** Latitude and longitude of a point at `x`, `y` pixels from the top-left of the map. */
async function pointAt(page: Page, x: number, y: number): Promise<{ lat: number; lon: number }> {
  const [cam, box] = [await camera(page), await mapBox(page)];
  const c = project({ lat: cam.lat, lon: cam.lon }, cam.zoom);
  return unproject(c.x + (x - box.width / 2), c.y + (y - box.height / 2), cam.zoom);
}

/** A point of the bare map near (`fx`, `fy`) of its size, where a click reaches the canvas and no marker or control. */
async function freePoint(page: Page, fx: number, fy: number): Promise<{ x: number; y: number }> {
  const box = await mapBox(page);
  const found = await container(page).evaluate((el, [bx, by, bw, bh, tx, ty]) => {
    const candidates: Array<{ x: number; y: number; d: number }> = [];
    for (let x = 12; x < bw - 12; x += 8) {
      for (let y = 12; y < bh - 12; y += 8) candidates.push({ x, y, d: Math.hypot(x - tx! * bw!, y - ty! * bh!) });
    }
    candidates.sort((a, b) => a.d - b.d);
    for (const c of candidates) {
      const hit = document.elementFromPoint(bx! + c.x, by! + c.y);
      if (hit && hit.classList.contains("maplibregl-canvas") && !hit.closest(".maplibregl-marker, [role=group], p")) return { x: c.x, y: c.y };
    }
    return null;
  }, [box.x, box.y, box.width, box.height, fx, fy] as const);
  expect(found, "a free point on the map").not.toBeNull();
  return found!;
}

async function clickMap(page: Page, x: number, y: number): Promise<void> {
  const box = await mapBox(page);
  await page.mouse.click(box.x + x, box.y + y);
}

async function shapeCentre(page: Page): Promise<{ x: number; y: number }> {
  const b = await pinShape(page).boundingBox();
  expect(b, "pin shape box").not.toBeNull();
  return { x: b!.x + b!.width / 2, y: b!.y + b!.height / 2 };
}

const num = async (loc: Locator): Promise<number> => Number(await loc.inputValue());

async function expectFieldsNear(page: Page, p: { lat: number; lon: number }, tol = 0.004): Promise<void> {
  expect(Math.abs((await num(latField(page))) - p.lat), "latitude field").toBeLessThan(tol);
  expect(Math.abs((await num(lonField(page))) - p.lon), "longitude field").toBeLessThan(tol);
}

/** Places a pin by a click on the bare map and returns the clicked point. */
async function placeByClick(page: Page, fx = 0.55, fy = 0.5): Promise<{ lat: number; lon: number; x: number; y: number }> {
  const at = await freePoint(page, fx, fy);
  const p = await pointAt(page, at.x, at.y);
  await clickMap(page, at.x, at.y);
  await expect(sitePin(page)).toHaveCount(1);
  return { ...p, ...at };
}

// ---------------------------------------------------------------------------------------------------------------

test.describe("placing the pin", () => {
  test("a click inside the Map Bounds places the pin, fills both fields at 6 decimals and announces it (Req 21.2, 21.7, 21.8)", async ({ page }, testInfo) => {
    const { handle } = await openCreate(page, testInfo);
    await settled(page);
    await expect(readout(page)).toHaveText(pinPickerLabels.noPin);
    await expect(sitePin(page)).toHaveCount(0);

    const placed = await placeByClick(page);
    await expectFieldsNear(page, placed);
    for (const f of [latField(page), lonField(page)]) await expect(f).toHaveValue(/^-?\d+\.\d{6}$/);
    const at = { lat: await num(latField(page)), lon: await num(lonField(page)) };
    await expect(frame(page)).toHaveAttribute("data-pin", `${formatCoord(at.lat)},${formatCoord(at.lon)}`);
    await expect(readout(page)).toHaveText(coordLabel(at.lat, at.lon));
    await expect(live(page)).toHaveText(coordLabel(at.lat, at.lon));

    // The pin is drawn at the click, as a focusable button whose name holds the coordinates and whose text is `Site`.
    const box = await mapBox(page);
    const centre = await shapeCentre(page);
    expect(Math.abs(centre.x - (box.x + placed.x)), "pin x").toBeLessThan(3);
    expect(Math.abs(centre.y - (box.y + placed.y)), "pin y").toBeLessThan(3);
    await expect(sitePin(page)).toHaveAttribute("role", "button");
    await expect(sitePin(page)).toHaveAttribute("tabindex", "0");
    await expect(sitePin(page)).toHaveAccessibleName(new RegExp(`^Site pin at ${at.lat.toFixed(6).replace(".", "\\.")}`));
    await expect(sitePin(page)).toContainText(sitePinLabels.text);
    // No truck marker is on the picker's map (Req 21.15), and the sites are labelled reference markers.
    await expect(frame(page).locator('[role="img"]')).toHaveCount(SITE_MARKERS);
    await expect(frame(page).locator('[role="img"]').filter({ hasText: /^(MIX|DUMP|TEF)/ })).toHaveCount(0);
    handle.assertNone();
  });

  test("a click outside the Map Bounds leaves the pin and the fields and says why (Req 21.9)", async ({ page }, testInfo) => {
    await openCreate(page, testInfo);
    await settled(page);
    await placeByClick(page);
    const before = { lat: await latField(page).inputValue(), lon: await lonField(page).inputValue() };
    const pinBefore = await shapeCentre(page);

    // The map shows more than the bounds on the long side. A point on the left edge is west of them.
    const box = await mapBox(page);
    const edge = { x: 8, y: Math.round(box.height * 0.62) };
    const outside = await pointAt(page, edge.x, edge.y);
    expect(outside.lon, "the left edge of the map is west of the bounds").toBeLessThan(BOUNDS.west);
    await clickMap(page, edge.x, edge.y);
    await expect(notice(page)).toHaveText(sitePinLabels.outsideBounds);
    await expect(notice(page)).toBeVisible();
    expect(await latField(page).inputValue()).toBe(before.lat);
    expect(await lonField(page).inputValue()).toBe(before.lon);
    expect(await shapeCentre(page)).toEqual(pinBefore);

    // A later placement inside the bounds removes the message.
    await placeByClick(page, 0.7, 0.45);
    await expect(notice(page)).toHaveText("");
  });

  test("a click that is outside the bounds with no pin places none (Req 21.9)", async ({ page }, testInfo) => {
    await openCreate(page, testInfo);
    await settled(page);
    const box = await mapBox(page);
    await clickMap(page, 8, Math.round(box.height * 0.62));
    await expect(notice(page)).toContainText("outside the map bounds");
    await expect(sitePin(page)).toHaveCount(0);
    await expect(latField(page)).toHaveValue("");
    await expect(lonField(page)).toHaveValue("");
  });

  test("the pin only fills the fields, and the form submits them with the same rules (Req 22.9)", async ({ page }, testInfo) => {
    const { calls } = await openCreate(page, testInfo);
    await settled(page);
    const d = dialog(page);
    await d.getByRole("combobox", { name: "Call sign", exact: true }).click();
    await page.getByRole("option", { name: "MIX-01", exact: true }).click();
    await d.getByLabel("Customer", { exact: true }).fill("Maharaj Homes");
    await d.getByLabel("Job site", { exact: true }).fill("Couva Pour Site");
    await d.getByLabel("Mix design", { exact: true }).fill("C25");
    await d.getByLabel("Volume", { exact: true }).fill("6.5");
    // No coordinates yet: the form reports the latitude, as before the picker existed.
    await d.getByRole("button", { name: "CREATE TICKET", exact: true }).click();
    await expect(latField(page)).toBeFocused();
    await expect(d.locator('[data-part="field-error"]')).toHaveCount(1);
    expect(calls).toEqual([]);

    await placeByClick(page);
    await expect(d.locator('[data-part="field-error"]'), "the messages on the coordinate fields are dropped").toHaveCount(0);
    const lat = Number(await latField(page).inputValue());
    const lon = Number(await lonField(page).inputValue());
    await d.getByRole("button", { name: "CREATE TICKET", exact: true }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toMatchObject({ siteLat: lat, siteLon: lon, jobSite: "Couva Pour Site", callSign: "MIX-01" });
    // The coordinates are inside the bounds the server checks.
    expect(lat).toBeGreaterThanOrEqual(BOUNDS.south);
    expect(lat).toBeLessThanOrEqual(BOUNDS.north);
    expect(lon).toBeGreaterThanOrEqual(BOUNDS.west);
    expect(lon).toBeLessThanOrEqual(BOUNDS.east);
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("dragging the pin", () => {
  test("updates the fields at most once per frame and sets the final value at the end (Req 21.3)", async ({ page }, testInfo) => {
    await openCreate(page, testInfo);
    await settled(page);
    const placed = await placeByClick(page, 0.45, 0.45);
    const start = await shapeCentre(page);
    const box = await mapBox(page);
    const target = { x: start.x + 90, y: start.y + 50 };
    expect(target.x, "target is on the map").toBeLessThan(box.x + box.width - 60);

    await frame(page).evaluate((el) => {
      const w = window as unknown as { __muts: number; __f0: number; __frames: number };
      w.__muts = 0;
      w.__f0 = w.__frames;
      new MutationObserver((records) => { w.__muts += records.length; }).observe(el, { attributes: true, attributeFilter: ["data-pin"] });
    });
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    const STEPS = 120;
    await page.mouse.move(target.x, target.y, { steps: STEPS });
    // Fields follow the drag before the button is released.
    await expect.poll(async () => Math.abs((await num(latField(page))) - placed.lat)).toBeGreaterThan(0.0005);
    await page.mouse.up();

    const fieldsAfter = { lat: await num(latField(page)), lon: await num(lonField(page)) };
    const expected = await pointAt(page, target.x - box.x, target.y - box.y);
    expect(Math.abs(fieldsAfter.lat - expected.lat), "final latitude").toBeLessThan(0.004);
    expect(Math.abs(fieldsAfter.lon - expected.lon), "final longitude").toBeLessThan(0.004);
    const counts = await page.evaluate(() => {
      const w = window as unknown as { __muts: number; __f0: number; __frames: number };
      return { updates: w.__muts, frames: w.__frames - w.__f0 };
    });
    expect(counts.updates, "the fields changed during the drag").toBeGreaterThan(1);
    expect(counts.updates, `updates ${counts.updates} in ${counts.frames} frames`).toBeLessThanOrEqual(counts.frames + 1);
    expect(counts.updates, "no more updates than mouse moves").toBeLessThanOrEqual(STEPS);
    const end = await shapeCentre(page);
    expect(Math.abs(end.x - target.x)).toBeLessThan(3);
    expect(Math.abs(end.y - target.y)).toBeLessThan(3);
    await expect(live(page)).toHaveText(coordLabel(fieldsAfter.lat, fieldsAfter.lon));
    // No click is read from the mouse-up of the drag: the pin was not moved to where the button was released twice.
    await expect(notice(page)).toHaveText("");
  });

  test("a pin released outside the Map Bounds goes back to its last position inside them and says why (Req 21.9)", async ({ page }, testInfo) => {
    await openCreate(page, testInfo);
    await settled(page);
    await placeByClick(page, 0.45, 0.5);
    const start = await shapeCentre(page);
    const box = await mapBox(page);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    // The left edge of the map is west of the bounds, so the release point is outside them.
    await page.mouse.move(box.x + 6, start.y, { steps: 30 });
    await page.mouse.up();
    await expect(notice(page)).toContainText("outside the map bounds");
    // The fields hold the last position inside the bounds, and the pin is drawn there, not where it was released.
    const lat = await num(latField(page));
    const lon = await num(lonField(page));
    expect(lon).toBeGreaterThanOrEqual(BOUNDS.west);
    expect(lat).toBeGreaterThanOrEqual(BOUNDS.south);
    expect(lat).toBeLessThanOrEqual(BOUNDS.north);
    await expect(frame(page)).toHaveAttribute("data-pin", `${formatCoord(lat)},${formatCoord(lon)}`);
    const back = await shapeCentre(page);
    const there = await pointAt(page, back.x - box.x, back.y - box.y);
    expect(Math.abs(there.lat - lat), "pin latitude against the field").toBeLessThan(0.004);
    expect(Math.abs(there.lon - lon), "pin longitude against the field").toBeLessThan(0.004);
    expect(back.x, "the pin is not at the release point").toBeGreaterThan(box.x + 6 + 3);
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("keyboard", () => {
  test("Enter places the pin at the centre, arrows move it by 8 px and 64 px with Shift, Escape returns to the latitude (Req 21.4-21.8)", async ({ page }, testInfo) => {
    await openCreate(page, testInfo);
    await settled(page);
    await canvas(page).focus();
    await expect(canvas(page)).toHaveAccessibleName(pinPickerLabels.map);
    const camBefore = await camera(page);
    await page.keyboard.press("Enter");
    await expect(sitePin(page)).toHaveCount(1);
    await expect(sitePin(page), "focus moves to the pin").toBeFocused();
    const box = await mapBox(page);
    const centred = await shapeCentre(page);
    expect(Math.abs(centred.x - (box.x + box.width / 2))).toBeLessThan(3);
    expect(Math.abs(centred.y - (box.y + box.height / 2))).toBeLessThan(3);
    await expectFieldsNear(page, camBefore);

    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    // MapLibre places a marker on a whole pixel, so a measured offset is within 1 px of the step.
    const near = (want: number, axis: "x" | "y") => async () => Math.abs((await shapeCentre(page))[axis] - centred[axis] - want) <= 1;
    await expect.poll(near(24, "x")).toBe(true);
    await page.keyboard.press("Shift+ArrowDown");
    await expect.poll(near(64, "y")).toBe(true);
    await page.keyboard.press("ArrowUp");
    await expect.poll(near(56, "y")).toBe(true);
    // The arrow keys moved the pin, not the map.
    const camAfter = await camera(page);
    expect(camAfter.zoom).toBe(camBefore.zoom);
    expect(camAfter.lat).toBeCloseTo(camBefore.lat, 3);
    expect(camAfter.lon).toBeCloseTo(camBefore.lon, 3);
    // The live region speaks the last position once the keys stop (Req 21.8).
    const now = { lat: await num(latField(page)), lon: await num(lonField(page)) };
    await expect(live(page)).toHaveText(coordLabel(now.lat, now.lon));
    await expect(sitePin(page)).toHaveAccessibleName(new RegExp(`^Site pin at ${now.lat.toFixed(6).replace(".", "\\.")}`));

    // Escape returns focus to the latitude field and leaves the dialog open (Req 21.6).
    await page.keyboard.press("Escape");
    await expect(latField(page)).toBeFocused();
    await expect(dialog(page)).toBeVisible();
  });

  test("Space places the pin too, and Enter on a map with a pin moves focus to it (Req 21.4)", async ({ page }, testInfo) => {
    await openCreate(page, testInfo);
    await settled(page);
    await canvas(page).focus();
    await page.keyboard.press("Space");
    await expect(sitePin(page)).toHaveCount(1);
    await canvas(page).focus();
    await page.keyboard.press("Enter");
    await expect(sitePin(page)).toBeFocused();
    await expect(sitePin(page)).toHaveCount(1);
  });

  test("the focus order is the fields, the Site select, the Map Type Control, the Pin Picker and the actions (Req 22.6)", async ({ page }, testInfo) => {
    await openCreate(page, testInfo);
    await settled(page);
    await placeByClick(page);
    await dialog(page).getByLabel("Notes (optional)", { exact: true }).focus();
    const here = () => page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return "";
      if (el.classList.contains("maplibregl-canvas")) return "map";
      if (el.hasAttribute("data-site-pin")) return "pin";
      if (el.getAttribute("role") === "radio") return "map-type";
      return el.getAttribute("aria-label") || (el.textContent ?? "").trim() || el.id;
    });
    const seen: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      await page.keyboard.press("Tab");
      seen.push(await here());
    }
    expect(seen[0], "the Site select follows the Notes field").toMatch(/^Custom location/);
    expect(seen.slice(1)).toEqual(["map-type", "map", "pin", "Zoom in", "Zoom out", "Clear pin", "CLOSE"]);
    await page.keyboard.press("Tab");
    expect(await here()).toBe("CREATE TICKET");
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("the fields and the Site select", () => {
  test("typing both coordinates moves the pin 300 ms later and keeps the last valid one for an invalid value (Req 21.10, 21.11)", async ({ page }, testInfo) => {
    await openEdit(page, testInfo);
    await settled(page);
    // The edit form puts the pin on the ticket and centres the map on it at zoom 14 (Req 22.1).
    await expect(frame(page)).toHaveAttribute("data-pin", `${formatCoord(EDIT_POINT.lat)},${formatCoord(EDIT_POINT.lon)}`);
    const cam = await camera(page);
    expect(cam.zoom).toBeCloseTo(14, 1);
    expect(cam.lat).toBeCloseTo(EDIT_POINT.lat, 3);
    expect(cam.lon).toBeCloseTo(EDIT_POINT.lon, 3);
    const box = await mapBox(page);
    const centred = await shapeCentre(page);
    expect(Math.abs(centred.x - (box.x + box.width / 2))).toBeLessThan(3);
    expect(Math.abs(centred.y - (box.y + box.height / 2))).toBeLessThan(3);

    // A point 0.18 degrees north is far outside a view at zoom 14: the pin moves and the camera follows.
    await latField(page).fill("10.60");
    await expect(frame(page)).toHaveAttribute("data-pin", `${formatCoord(10.6)},${formatCoord(EDIT_POINT.lon)}`);
    await expect.poll(async () => (await camera(page)).lat).toBeCloseTo(10.6, 2);
    const moved = await shapeCentre(page);
    expect(moved.y).toBeGreaterThan(box.y);
    expect(moved.y).toBeLessThan(box.y + box.height);
    await expect(sitePin(page)).toHaveCount(1);

    await lonField(page).fill("-61.30");
    await expect(frame(page)).toHaveAttribute("data-pin", `${formatCoord(10.6)},${formatCoord(-61.3)}`);

    // An invalid value keeps the last valid position, and the form shows the message when it is submitted.
    const last = await frame(page).getAttribute("data-pin");
    await latField(page).fill("abc");
    await page.waitForTimeout(600);
    await expect(frame(page)).toHaveAttribute("data-pin", last!);
    // A value outside the Map Bounds is not a valid position either.
    await latField(page).fill("11.5");
    await page.waitForTimeout(600);
    await expect(frame(page)).toHaveAttribute("data-pin", last!);
    await dialog(page).getByRole("button", { name: "SAVE CHANGES", exact: true }).click();
    await expect(latField(page)).toBeFocused();
    await expect(dialog(page).locator('[data-part="field-error"]')).toContainText("Latitude is outside the map bounds");
  });

  test("a Site select lists Custom location and the sites by type, and a site fills the fields, the name and the pin (Req 21.12, 21.13)", async ({ page }, testInfo) => {
    await openCreate(page, testInfo);
    await settled(page);
    await expect(siteSelect(page)).toHaveText("Custom location");
    await siteSelect(page).click();
    const labels = (await page.getByRole("option").allTextContents()).map((s) => s.replace(/\s+/g, " ").trim());
    expect(labels).toEqual([
      "Custom location",
      "Tapana Quarry", "Maracas St. Joseph Quarry",
      "Block Plant", "Concrete Plant 1", "Concrete Plant 2", "Concrete Plant 3", "Concrete Plant 4", "Concrete Plant 5",
      "Couva Depot",
    ]);
    for (const heading of [pinPickerLabels.groupQuarries, pinPickerLabels.groupPlants, pinPickerLabels.groupSaved]) {
      await expect(page.getByText(heading, { exact: true })).toBeVisible();
    }
    await page.getByRole("option", { name: "Concrete Plant 1", exact: true }).click();
    await expect(siteSelect(page)).toHaveText("Concrete Plant 1");
    await expect(latField(page)).toHaveValue("10.660200");
    await expect(lonField(page)).toHaveValue("-61.511500");
    await expect(dialog(page).getByLabel("Job site", { exact: true }), "an empty job site takes the site's name").toHaveValue("Concrete Plant 1");
    await expect(frame(page)).toHaveAttribute("data-pin", "10.660200,-61.511500");
    await expect(sitePin(page)).toHaveCount(1);

    // A job site that holds a name keeps it, and a Saved Pour Site fills the fields the same way.
    await dialog(page).getByLabel("Job site", { exact: true }).fill("My own name");
    await siteSelect(page).click();
    await page.getByRole("option", { name: "Couva Depot", exact: true }).click();
    await expect(latField(page)).toHaveValue("10.410000");
    await expect(lonField(page)).toHaveValue("-61.460000");
    await expect(dialog(page).getByLabel("Job site", { exact: true })).toHaveValue("My own name");
    await expect(frame(page)).toHaveAttribute("data-pin", "10.410000,-61.460000");
  });

  test("a later edit of a field, a click or a drag returns the Site select to Custom location (Req 21.14)", async ({ page }, testInfo) => {
    await openCreate(page, testInfo);
    await settled(page);
    const choose = async (name: string) => {
      await siteSelect(page).click();
      await page.getByRole("option", { name, exact: true }).click();
      await expect(siteSelect(page)).toHaveText(name);
    };
    await choose("Block Plant");
    await latField(page).press("End");
    await latField(page).pressSequentially("1");
    await expect(siteSelect(page)).toHaveText("Custom location");

    await choose("Block Plant");
    await placeByClick(page, 0.4, 0.55);
    await expect(siteSelect(page)).toHaveText("Custom location");

    await choose("Block Plant");
    await expect(frame(page)).toHaveAttribute("data-pin", "10.648900,-61.401200");
    const start = await shapeCentre(page);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 30, start.y + 20, { steps: 10 });
    await page.mouse.up();
    await expect(siteSelect(page)).toHaveText("Custom location");

    await choose("Block Plant");
    await sitePin(page).focus();
    await page.keyboard.press("ArrowLeft");
    await expect(siteSelect(page)).toHaveText("Custom location");
  });

  test("Clear pin removes the pin and empties both fields (Req 21.16)", async ({ page }, testInfo) => {
    await openCreate(page, testInfo);
    await settled(page);
    await siteSelect(page).click();
    await page.getByRole("option", { name: "Block Plant", exact: true }).click();
    await expect(sitePin(page)).toHaveCount(1);
    await clearButton(page).click();
    await expect(latField(page)).toHaveValue("");
    await expect(lonField(page)).toHaveValue("");
    await expect(sitePin(page)).toHaveCount(0);
    await expect(frame(page)).toHaveAttribute("data-pin", "");
    await expect(readout(page)).toHaveText(pinPickerLabels.noPin);
    await expect(siteSelect(page)).toHaveText("Custom location");
    await expect(live(page)).toHaveText(pinPickerLabels.cleared);
    await expect(clearButton(page)).toBeFocused();
    // The pin does not come back later from the debounce of the fields.
    await page.waitForTimeout(600);
    await expect(sitePin(page)).toHaveCount(0);
    // Job site name stays.
    await expect(dialog(page).getByLabel("Job site", { exact: true })).toHaveValue("Block Plant");
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("the basemap cannot be read", () => {
  test("shows an error strip over the map and keeps every field and the Site select enabled (Req 22.5)", async ({ page }, testInfo) => {
    const { calls, handle } = await openConsoleWithTickets(page, testInfo, async () => undefined);
    // The Console map has loaded. From here the picker's map cannot read its style or the tileset.
    await page.route(/\/map\/style-(dark|light)\.json$/, (r) => r.abort("failed"));
    await page.route(/\/tiles\/trinidad\.pmtiles$/, (r) => r.abort("failed"));
    await ticketsPanel(page).getByRole("button", { name: "NEW TICKET", exact: true }).click();
    await expect(dialog(page)).toBeVisible();
    await expect(container(page)).toHaveAttribute("data-basemap", "error", { timeout: BASEMAP_TIMEOUT });
    const strip = frame(page).locator('[data-part="basemap-error"]');
    await expect(strip).toBeVisible();
    await expect(strip).toContainText("trinidad.pmtiles");
    await expect(strip).toContainText("latitude and longitude fields still work");
    expect(await container(page).evaluate((el) => (el as HTMLElement).inert)).toBe(true);
    await expect(frame(page).getByRole("button", { name: "Zoom in" })).toHaveCount(0);

    // Nothing in the form is disabled.
    await expect(dialog(page).locator("input:disabled, textarea:disabled, button:disabled, [role=combobox][disabled]")).toHaveCount(0);
    await expect(siteSelect(page)).toBeEnabled();
    await siteSelect(page).click();
    await page.getByRole("option", { name: "Tapana Quarry", exact: true }).click();
    await expect(latField(page)).toHaveValue("10.711700");
    await expect(lonField(page)).toHaveValue("-61.241900");
    await expect(dialog(page).getByLabel("Job site", { exact: true })).toHaveValue("Tapana Quarry");
    await latField(page).fill("10.50");
    await lonField(page).fill("-61.40");
    await expect(latField(page)).toHaveValue("10.50");
    await expect(clearButton(page)).toBeEnabled();
    await clearButton(page).click();
    await expect(latField(page)).toHaveValue("");

    // The form still submits.
    const d = dialog(page);
    await d.getByRole("combobox", { name: "Call sign", exact: true }).click();
    await page.getByRole("option", { name: "MIX-02", exact: true }).click();
    await d.getByLabel("Customer", { exact: true }).fill("Maharaj Homes");
    await d.getByLabel("Job site", { exact: true }).fill("Couva Pour Site");
    await latField(page).fill("10.42");
    await lonField(page).fill("-61.45");
    await d.getByLabel("Mix design", { exact: true }).fill("C25");
    await d.getByLabel("Volume", { exact: true }).fill("6.5");
    await d.getByRole("button", { name: "CREATE TICKET", exact: true }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(calls.map((c) => c.method)).toEqual(["POST"]);
    expect(calls[0]!.body).toMatchObject({ siteLat: 10.42, siteLon: -61.45 });
    handle.assertNone();
  });

  test("the error state passes axe and matches its baseline", async ({ page }, testInfo) => {
    await openConsoleWithTickets(page, testInfo);
    await page.route(/\/map\/style-(dark|light)\.json$/, (r) => r.abort("failed"));
    await ticketsPanel(page).getByRole("button", { name: "NEW TICKET", exact: true }).click();
    await expect(container(page)).toHaveAttribute("data-basemap", "error", { timeout: BASEMAP_TIMEOUT });
    await checkAxe(page);
    await parkMouse(page);
    await expect(dialog(page)).toHaveScreenshot("pin-picker-basemap-error.png");
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("layout", () => {
  test("the dialog fits 1366 by 768 and 1920 by 1080 with no page scroll and no scroll inside it (Req 22.2, 22.3)", async ({ page }, testInfo) => {
    await openCreate(page, testInfo);
    await settled(page);
    await placeByClick(page);
    for (const viewport of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
      await page.setViewportSize(viewport);
      await expect.poll(async () => (await frame(page).boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(400);
      await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
      await expectNoScroll(page);
      const m = await dialog(page).evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight, sw: el.scrollWidth, cw: el.clientWidth, h: el.getBoundingClientRect().height, w: el.getBoundingClientRect().width, top: el.getBoundingClientRect().top }));
      const label = `${viewport.width}x${viewport.height}`;
      expect(m.sh, `${label}: dialog scroll height`).toBeLessThanOrEqual(m.ch);
      expect(m.sw, `${label}: dialog scroll width`).toBeLessThanOrEqual(m.cw);
      expect(m.top, `${label}: dialog top`).toBeGreaterThanOrEqual(0);
      const budget = ticketFormBudget(viewport);
      expect(budget.fits, `${label}: the budget fits`).toBe(true);
      expect(Math.abs(m.h - budget.dialogHeight), `${label}: measured ${m.h} px against the budget ${budget.dialogHeight} px`).toBeLessThanOrEqual(2);
      expect(Math.abs(m.w - budget.dialogWidth)).toBeLessThanOrEqual(1);
      const fb = await frame(page).boundingBox();
      expect(fb!.width, `${label}: picker width`).toBeGreaterThanOrEqual(400);
      expect(fb!.height, `${label}: picker height`).toBeGreaterThanOrEqual(300);
      expect(Math.abs(fb!.width - budget.pickerSize.width), "picker width against the budget").toBeLessThanOrEqual(2);
      // Every control of the dialog is inside it.
      const outside = await dialog(page).evaluate((el) => {
        const box = el.getBoundingClientRect();
        return Array.from(el.querySelectorAll<HTMLElement>("input, button, [role=combobox], [role=radio], canvas"))
          .filter((c) => {
            const r = c.getBoundingClientRect();
            return r.width > 0 && (r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1);
          }).map((c) => c.tagName + (c.getAttribute("aria-label") ?? ""));
      });
      expect(outside, `${label}: controls outside the dialog`).toEqual([]);
    }
  });

  test("with a validation message the dialog still fits 1366 by 768 and the actions are not clipped (Req 22.2)", async ({ page }, testInfo) => {
    await openCreate(page, testInfo);
    await settled(page);
    await page.setViewportSize({ width: 1366, height: 768 });
    const d = dialog(page);
    await d.getByRole("combobox", { name: "Call sign", exact: true }).click();
    await page.getByRole("option", { name: "MIX-02", exact: true }).click();
    await d.getByLabel("Customer", { exact: true }).fill("Maharaj Homes");
    await d.getByLabel("Job site", { exact: true }).fill("Couva Pour Site");
    await latField(page).fill("95");
    await lonField(page).fill("-61.45");
    await d.getByLabel("Mix design", { exact: true }).fill("C25");
    await d.getByLabel("Volume", { exact: true }).fill("6.5");
    await d.getByRole("button", { name: "CREATE TICKET", exact: true }).click();
    await expect(dialog(page).locator('[data-part="field-error"]')).toHaveCount(1);
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    await expectNoScroll(page);
    const m = await dialog(page).evaluate((el) => {
      const box = el.getBoundingClientRect();
      const actions = Array.from(el.querySelectorAll<HTMLElement>("button")).filter((b) => /CREATE TICKET|CLOSE|CANCEL/i.test(b.textContent ?? ""));
      const columns = el.querySelector<HTMLElement>("form > div");
      return {
        h: box.height, sh: el.scrollHeight, ch: el.clientHeight,
        columnsScroll: columns ? columns.scrollHeight - columns.clientHeight : -1,
        clipped: actions.filter((b) => { const r = b.getBoundingClientRect(); return r.bottom > box.bottom + 0.5 || r.top < box.top; }).length,
        actionCount: actions.length,
      };
    });
    const budget = ticketFormBudget({ width: 1366, height: 768 });
    expect(budget.fitsWithError).toBe(true);
    expect(m.actionCount, "the action buttons").toBeGreaterThanOrEqual(2);
    expect(m.clipped, "clipped actions").toBe(0);
    expect(m.sh, "dialog scroll height").toBeLessThanOrEqual(m.ch);
    expect(m.columnsScroll, "the columns do not scroll").toBeLessThanOrEqual(1);
    expect(m.h, `measured ${m.h} px, budget ${budget.dialogHeightWithError} px`).toBeLessThanOrEqual(720);
    expect(Math.abs(m.h - budget.dialogHeightWithError)).toBeLessThanOrEqual(2);
  });

  test("the edit form fits the same budget", async ({ page }, testInfo) => {
    await openEdit(page, testInfo);
    await settled(page);
    await expectNoScroll(page);
    const m = await dialog(page).evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight }));
    expect(m.sh).toBeLessThanOrEqual(m.ch);
    const fb = await frame(page).boundingBox();
    expect(fb!.width).toBeGreaterThanOrEqual(400);
    expect(fb!.height).toBeGreaterThanOrEqual(300);
  });

  test("below the height the dialog needs, its body scrolls inside the dialog and the page does not (Req 22.4)", async ({ page }, testInfo) => {
    await openCreate(page, testInfo);
    await settled(page);
    await page.setViewportSize({ width: 1366, height: 520 });
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    await expectNoScroll(page);
    // The columns of the form scroll inside the dialog. The actions stay below them, in view.
    const m = await dialog(page).evaluate((el) => {
      const box = el.getBoundingClientRect();
      const columns = el.querySelector<HTMLElement>("form > div")!;
      const before = columns.scrollTop;
      columns.scrollTop = columns.scrollHeight;
      const create = Array.from(el.querySelectorAll<HTMLElement>("button")).find((b) => /CREATE TICKET/i.test(b.textContent ?? ""))!.getBoundingClientRect();
      return {
        sh: columns.scrollHeight, ch: columns.clientHeight, moved: columns.scrollTop > before, overflow: getComputedStyle(columns).overflowY,
        h: box.height, actionsInView: create.bottom <= box.bottom + 0.5 && create.top >= box.top && create.bottom <= window.innerHeight,
      };
    });
    expect(m.sh, "the form has more content than it shows").toBeGreaterThan(m.ch);
    expect(m.moved, "the columns scroll").toBe(true);
    expect(["auto", "scroll"]).toContain(m.overflow);
    expect(m.actionsInView, "the actions stay in view").toBe(true);
    expect(m.h, "the dialog stays inside the viewport").toBeLessThanOrEqual(520);
    await expectNoScroll(page);
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("the map releases its WebGL context (Req 22.7)", () => {
  test("opening and closing the form 20 times leaves no canvas and no live context behind", async ({ page }, testInfo) => {
    await openConsoleWithTickets(page, testInfo);
    const live = () => page.evaluate(() => (window as unknown as { __gl: WebGLRenderingContext[] }).__gl.filter((c) => !c.isContextLost()).length);
    const canvases = () => page.locator("canvas.maplibregl-canvas").count();
    await expect.poll(live, { message: "the Console map has a context" }).toBeGreaterThan(0);
    // Counted once the Console map has its context: before that its canvas may not exist yet (seen in dash-dark, task 33.1).
    const baseCanvases = await canvases();
    const baseLive = await live();
    expect(baseCanvases).toBeGreaterThan(0);

    const open = ticketsPanel(page).getByRole("button", { name: "NEW TICKET", exact: true });
    for (let i = 0; i < 20; i += 1) {
      await open.click();
      await expect(dialog(page)).toBeVisible();
      await expect(canvas(page)).toHaveCount(1);
      // Every fifth time the map finishes loading, the others close while it is loading.
      if (i % 5 === 0) await expect(container(page)).toHaveAttribute("data-basemap", "ready", { timeout: BASEMAP_TIMEOUT });
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toHaveCount(0);
      expect(await canvases(), `canvases after closing ${i + 1}`).toBe(baseCanvases);
    }
    await expect.poll(live, { message: "live WebGL contexts", timeout: 15_000 }).toBe(baseLive);
    const created = await page.evaluate(() => (window as unknown as { __gl: unknown[] }).__gl.length);
    expect(created, "the picker created a context each time it opened").toBeGreaterThanOrEqual(baseLive + 20);
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("accessibility, requests and baselines", () => {
  test("the create form with a pin passes axe, in the project theme (Req 23.3)", async ({ page }, testInfo) => {
    const { handle } = await openCreate(page, testInfo);
    await settled(page);
    await placeByClick(page);
    await expect(page.locator("html")).toHaveAttribute("data-theme", themeFor(testInfo));
    await checkAxe(page);
    // The Site select open, with its group headings.
    await siteSelect(page).click();
    await expect(page.getByText(pinPickerLabels.groupQuarries, { exact: true })).toBeVisible();
    await checkAxe(page);
    await page.keyboard.press("Escape");
    handle.assertNone();
  });

  test("the edit form passes axe, in the project theme (Req 23.3)", async ({ page }, testInfo) => {
    await openEdit(page, testInfo);
    await settled(page);
    await checkAxe(page);
  });

  test("makes no request to a host other than the GhostLink server (Req 22.8, 23.8)", async ({ page }, testInfo) => {
    const { handle } = await openCreate(page, testInfo);
    await settled(page);
    await placeByClick(page);
    await siteSelect(page).click();
    await page.getByRole("option", { name: "Tapana Quarry", exact: true }).click();
    await page.waitForTimeout(500);
    handle.assertNone();
    for (const host of handle.hosts()) expect(host).toBe(ORIGIN);
    for (const url of handle.urls()) {
      expect(url.startsWith("data:") || url.startsWith("blob:") || new URL(url).host === ORIGIN, url).toBe(true);
    }
  });

  test("create form with a pin matches its baseline", async ({ page }, testInfo) => {
    await openCreate(page, testInfo);
    await settled(page);
    await latField(page).fill("10.60");
    await lonField(page).fill("-61.30");
    await expect(frame(page)).toHaveAttribute("data-pin", `${formatCoord(10.6)},${formatCoord(-61.3)}`);
    await expect(sitePin(page)).toHaveCount(1);
    await settled(page);
    await parkMouse(page);
    await expect(dialog(page)).toHaveScreenshot("pin-picker-create.png");
  });

  test("edit form matches its baseline", async ({ page }, testInfo) => {
    await openEdit(page, testInfo);
    await settled(page);
    await parkMouse(page);
    await expect(dialog(page)).toHaveScreenshot("pin-picker-edit.png");
  });
});

// UI review gates of the Pin Picker in the ticket form (task 33.1; UI-42.2, 42.4, 42.11, 44.2, 44.4, 49.2, 49.3, 49.5).
test.describe("UI review gates", () => {
  test("the form with a pin: fonts, no blur, no emoji, contrast, keyboard order, focus ring and reduced motion", async ({ page }, testInfo) => {
    const { handle } = await openCreate(page, testInfo);
    await settled(page);
    await placeByClick(page);
    await page.evaluate(() => document.fonts.ready);
    await expectPlexFontsOnly(page, '[role="dialog"]'); // UI-42.11
    expect(await scanComputedStyles(page), "backdrop-filter").toEqual([]); // UI-42.2
    expect((await scanTextNodes(page, '[role="dialog"]')).emoji, "emoji").toEqual([]); // UI-42.4
    await expectAxeColorContrast(page); // UI-44.4
    await expectContrast(page, { scope: '[role="dialog"]' }); // UI-44.4 non-text 3:1
    // UI-49.2, 49.3: every control of the dialog (fields, Site select, Map Type Control, map, actions) in DOM order, each with a ring.
    // The Map Type radios are a roving group: once one of them has had focus it is the single tab stop of the group.
    await dialog(page).getByRole("radiogroup", { name: "Map type" }).getByRole("radio", { checked: true }).focus();
    await latField(page).focus();
    await expectKeyboardOrderAndFocus(page, '[role="dialog"]');
    await expectReducedMotionDisablesMotion(page); // UI-49.5
    handle.assertNone();
  });
});
