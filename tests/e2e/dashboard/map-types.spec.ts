import { expect, test, type Locator, type Page, type Route, type TestInfo } from "@playwright/test";
import { imageryAttribution, mapAttribution, mapTypeAnnouncement } from "../../../src/copy/terms";
import { MAP_TYPE_STORAGE_KEY } from "../../../src/ui/map/map-types";
import { buildPmtiles, solidPng } from "../../server/pmtiles-fixture";
import { checkAxe, expectPlexFontsOnly, scanComputedStyles, scanTextNodes, themeFor } from "../helpers";
import { expectAxeColorContrast, expectContrast, expectKeyboardOrderAndFocus, expectReducedMotionDisablesMotion } from "../helpers/a11y";
import { FIXTURE_TRUCKS, openConsole, type ConsoleHandle } from "../helpers/dashboard";

// Map Type Control on the Console (ghostlink-admin-maps task 25.8; Req 16.1-16.3, 17.7, 18.1-18.10, 19.3, 19.5, 19.6, 19.9,
// 23.3, 23.4, 23.8). The satellite tileset is not in the repository. The specs stub `GET /api/map/types` and serve a small
// raster PMTiles file built by tests/server/pmtiles-fixture.ts at /tiles/trinidad-imagery.pmtiles through `page.route`.
// One directory entry with a run length makes every tile of zoom 0 to 14 the same solid PNG, so the browser draws a real
// raster layer. The imagery is a single colour, so these specs check the style switch, the attribution, the plates and
// the pixels of the raster, not what real imagery looks like.

test.describe.configure({ timeout: 120_000 });

const BASEMAP_TIMEOUT = 60_000;
const MARKERS = FIXTURE_TRUCKS.length + 2 + 6 + 1; // trucks, quarries, plants, one open Customer Pour Site
const IMAGERY_COLOUR: [number, number, number] = [74, 107, 58];
const ATTRIBUTION = imageryAttribution([2025]);
const TILESET = buildPmtiles({
  metadata: { attribution: ATTRIBUTION, period: "2025-01-01/2025-03-31", luminance_p02: 0.05, luminance_p98: 0.5 },
  uniformTile: solidPng(256, IMAGERY_COLOUR),
});
const AVAILABLE_BODY = {
  satellite: {
    available: true, bytes: TILESET.length, minZoom: 0, maxZoom: 14, bounds: { west: -61.95, south: 10.03, east: -60.89, north: 10.85 },
    attribution: ATTRIBUTION, period: "2025-01-01/2025-03-31", luminance: { p02: 0.05, p98: 0.5 },
  },
};

type Kind = "street" | "satellite" | "hybrid";
const NAME: Record<Kind, string> = { street: "Street", satellite: "Satellite", hybrid: "Hybrid" };
const KEY: Record<Kind, string> = { street: "STREET", satellite: "SATELLITE", hybrid: "HYBRID" };

const mapPanel = (page: Page) => page.locator('[data-panel="map"]');
const container = (page: Page) => mapPanel(page).locator("[data-basemap]");
const frame = (page: Page) => mapPanel(page).locator("[data-map-frame]");
const group = (page: Page) => mapPanel(page).getByRole("radiogroup", { name: "Map type" });
const radio = (page: Page, kind: Kind) => group(page).getByRole("radio", { name: new RegExp(`^${NAME[kind]}`) });
const attribution = (page: Page) => frame(page).locator(':scope > p:not([role="alert"])');
/** Live region of the control: the sibling of the radiogroup. */
const announcement = (page: Page) => group(page).locator("xpath=following-sibling::*[@role='status']");
const storedType = (page: Page) => page.evaluate((k) => localStorage.getItem(k), MAP_TYPE_STORAGE_KEY);

/** Answers a request for the fixture tileset with the byte range PMTiles asks for. */
function serveTileset(route: Route): Promise<void> {
  const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? "");
  const headers = { "accept-ranges": "bytes", "content-type": "application/octet-stream" };
  if (!range) return route.fulfill({ status: 200, headers, body: TILESET });
  const start = Number(range[1]);
  const end = Math.min(range[2] ? Number(range[2]) : TILESET.length - 1, TILESET.length - 1);
  return route.fulfill({
    status: 206,
    headers: { ...headers, "content-range": `bytes ${start}-${end}/${TILESET.length}` },
    body: TILESET.subarray(start, end + 1),
  });
}

interface OpenOptions {
  /** Satellite tileset on the server. Default true. */
  available?: boolean;
  /** Map Type stored in this browser before the page loads. */
  stored?: string;
  /** Extra routes, registered after the stubs so they take precedence. */
  routes?: (page: Page) => Promise<void>;
}

/** Console with the fleet, the markers and the basemap settled, with the satellite tileset present or not. */
async function openMap(page: Page, testInfo: TestInfo, o: OpenOptions = {}): Promise<ConsoleHandle> {
  const available = o.available ?? true;
  const handle = await openConsole(page, testInfo, {
    state: "ready",
    before: async (p) => {
      if (available) {
        await p.route(/\/api\/map\/types$/, (r) =>
          r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(AVAILABLE_BODY) }));
        await p.route(/\/tiles\/trinidad-imagery\.pmtiles$/, serveTileset);
      }
      if (o.stored !== undefined) {
        // Seeded once per tab, so a reload keeps what the app stored.
        await p.addInitScript(
          ([k, v]) => {
            if (!sessionStorage.getItem("e2e-map-type-seeded")) {
              sessionStorage.setItem("e2e-map-type-seeded", "1");
              localStorage.setItem(k!, v!);
            }
          },
          [MAP_TYPE_STORAGE_KEY, o.stored],
        );
      }
      await o.routes?.(p);
    },
  });
  await settle(page);
  return handle;
}

/** The basemap has loaded and every marker is placed with its label side decided. */
async function settle(page: Page): Promise<void> {
  await expect(container(page)).toHaveAttribute("data-basemap", "ready", { timeout: BASEMAP_TIMEOUT });
  await expect(mapPanel(page).locator('[role="img"]')).toHaveCount(MARKERS, { timeout: 30_000 });
  await expect.poll(() => page.locator(".maplibregl-marker:not([data-label-side])").count(), { timeout: 30_000 }).toBe(0);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
}

/** Waits until the map draws `kind` and has finished loading it. */
async function drawn(page: Page, kind: Kind): Promise<void> {
  await expect(container(page)).toHaveAttribute("data-map-type", kind, { timeout: BASEMAP_TIMEOUT });
  await expect(frame(page)).toHaveAttribute("data-map-type", kind);
  await settle(page);
}

async function choose(page: Page, kind: Kind): Promise<void> {
  await radio(page, kind).click();
  await drawn(page, kind);
  await page.mouse.move(0, 0);
}

/** Colour a custom property resolves to, as `rgb(...)`. */
async function resolved(page: Page, cssVar: string): Promise<string> {
  return page.evaluate((v) => {
    const probe = document.createElement("span");
    probe.style.setProperty("background-color", `var(${v})`);
    document.body.appendChild(probe);
    const out = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return out;
  }, cssVar);
}

/** Share of sampled map pixels within a few levels of `rgb`, read from a screenshot of the map area with the markers hidden. */
async function shareOfColour(page: Page, rgb: [number, number, number]): Promise<number> {
  const map = container(page);
  const png = await map.screenshot({ style: ".maplibregl-marker, [role=group], p { visibility: hidden !important; }" });
  return page.evaluate(async ([b64, want]) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    let hit = 0;
    let total = 0;
    for (let y = 0.1; y < 1; y += 0.1) {
      for (let x = 0.1; x < 1; x += 0.1) {
        const [r, g, b] = ctx.getImageData(Math.floor(x * img.width), Math.floor(y * img.height), 1, 1).data;
        total += 1;
        if (Math.abs(r! - want![0]!) <= 6 && Math.abs(g! - want![1]!) <= 6 && Math.abs(b! - want![2]!) <= 6) hit += 1;
      }
    }
    return hit / total;
  }, [png.toString("base64"), rgb] as const);
}

/** Visible label plates (the label block of each marker) and the pairs of them that intersect. */
async function plateReport(page: Page): Promise<{ visible: number; overlaps: string[]; backgrounds: string[] }> {
  return page.evaluate(() => {
    const plates = Array.from(document.querySelectorAll<HTMLElement>('[data-panel="map"] [role="img"] > span'))
      .map((el) => ({ el, r: el.getBoundingClientRect(), cs: getComputedStyle(el) }))
      .filter((p) => p.cs.visibility !== "hidden" && p.r.width > 0);
    const overlaps: string[] = [];
    for (let i = 0; i < plates.length; i += 1) {
      for (let j = i + 1; j < plates.length; j += 1) {
        const a = plates[i]!.r;
        const b = plates[j]!.r;
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
          overlaps.push(`${plates[i]!.el.textContent} / ${plates[j]!.el.textContent}`);
        }
      }
    }
    return {
      visible: plates.length,
      overlaps,
      backgrounds: [...new Set(plates.map((p) => p.cs.backgroundColor))],
    };
  });
}

/** Computed rings of every truck and site marker: the outer casing and the inner outline of its shape (Req 19.1). */
async function markerRings(page: Page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll<SVGElement>('[data-panel="map"] [role="img"] svg')).map((svg) => {
      const outer = getComputedStyle(svg.querySelector('[data-ring="outer"]')!);
      const inner = getComputedStyle(svg.querySelector('[data-ring="inner"]')!);
      return {
        outerDisplay: outer.display, outerStroke: outer.stroke, outerWidth: parseFloat(outer.strokeWidth),
        innerStroke: inner.stroke, innerWidth: parseFloat(inner.strokeWidth),
      };
    }));
}

const center = (page: Page) =>
  container(page).evaluate((el) => ({ zoom: (el as HTMLElement).dataset.zoom, center: (el as HTMLElement).dataset.center }));

// ---------------------------------------------------------------------------------------------------------------

test.describe("map type control: tileset not installed", () => {
  test("Satellite and Hybrid show `not installed`, stay focusable and name npm run map:imagery (Req 18.1, 18.2, 18.8)", async ({ page }, testInfo) => {
    const handle = await openMap(page, testInfo, { available: false });
    await expect(group(page)).toBeVisible();
    await expect(group(page).getByRole("radio")).toHaveCount(3);
    await expect(radio(page, "street")).toHaveAttribute("aria-checked", "true");
    await expect(container(page)).toHaveAttribute("data-map-type", "street");
    for (const kind of ["satellite", "hybrid"] as const) {
      const r = radio(page, kind);
      await expect(r).toHaveText(new RegExp(`${NAME[kind]}\\s*not installed`));
      await expect(r).toHaveAttribute("aria-disabled", "true");
      await expect(r).not.toHaveAttribute("disabled", /.*/);
      await expect(r).toHaveAccessibleName(`${NAME[kind]} not installed`);
      await expect(r).toHaveAccessibleDescription(/missing on the server.*npm run map:imagery/);
    }
    await expect(radio(page, "street")).toHaveText("Street");

    // Arrow keys move focus onto the unavailable radio, so it can be read, and do not select it.
    await radio(page, "street").focus();
    await page.keyboard.press("ArrowRight");
    await expect(radio(page, "satellite")).toBeFocused();
    await expect(radio(page, "street")).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Space");
    // Playwright treats aria-disabled as not enabled, so the click is forced.
    await radio(page, "hybrid").click({ force: true });
    await expect(radio(page, "street")).toHaveAttribute("aria-checked", "true");
    await expect(container(page)).toHaveAttribute("data-map-type", "street");
    expect(await storedType(page), "nothing was stored").toBeNull();
    handle.assertNone();
  });

  test("a stored Satellite starts the map on Street and leaves the stored value unchanged (Req 18.7)", async ({ page }, testInfo) => {
    await openMap(page, testInfo, { available: false, stored: "SATELLITE" });
    await expect(container(page)).toHaveAttribute("data-map-type", "street");
    await expect(radio(page, "street")).toHaveAttribute("aria-checked", "true");
    expect(await storedType(page)).toBe("SATELLITE");
    await expect(attribution(page)).toHaveText(mapAttribution);
  });

  test("a stored value that is not a Map Type starts on Street (Req 18.7)", async ({ page }, testInfo) => {
    await openMap(page, testInfo, { stored: "TERRAIN" });
    await expect(container(page)).toHaveAttribute("data-map-type", "street");
    expect(await storedType(page)).toBe("TERRAIN");
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("map type control: tileset installed", () => {
  test("changing the type keeps the camera and the markers, draws the raster, shows the attribution and remembers the choice", async ({ page }, testInfo) => {
    const handle = await openMap(page, testInfo);
    await expect(container(page)).toHaveAttribute("data-map-type", "street");
    await expect(radio(page, "satellite")).not.toHaveAttribute("aria-disabled", /.*/);
    await expect(attribution(page)).toHaveText(mapAttribution);
    const before = await center(page);
    const labelsBefore = await mapPanel(page).locator('[role="img"] > span').allTextContents();

    // Satellite (Req 17.3, 17.7, 16.1, 19.3).
    await choose(page, "satellite");
    await expect(radio(page, "satellite")).toHaveAttribute("aria-checked", "true");
    await expect(announcement(page)).toHaveText(mapTypeAnnouncement("Satellite"));
    await expect(attribution(page)).toHaveText(ATTRIBUTION);
    expect(await center(page), "camera is unchanged").toEqual(before);
    expect(await mapPanel(page).locator('[role="img"] > span').allTextContents(), "marker labels are unchanged").toEqual(labelsBefore);
    expect(await storedType(page)).toBe("SATELLITE");
    expect(await shareOfColour(page, IMAGERY_COLOUR), "raster pixels of the fixture tileset").toBeGreaterThan(0.5);

    const plates = await plateReport(page);
    expect(plates.visible, "labels shown on plates").toBeGreaterThan(0);
    expect(plates.overlaps, "overlapping plates").toEqual([]);
    expect(plates.backgrounds, "plate colour is the map-label-plate token").toEqual([await resolved(page, "--color-map-label-plate")]);

    // The theme does not change the imagery (Req 17.8 applies to Street only).
    await page.getByRole("button", { name: "Theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", themeFor(testInfo) === "dash-dark" ? "dash-light" : "dash-dark");
    await settle(page);
    await expect(container(page)).toHaveAttribute("data-map-type", "satellite");
    await page.getByRole("button", { name: "Theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", themeFor(testInfo));
    await settle(page);

    // Hybrid shows both attributions (Req 16.2).
    await choose(page, "hybrid");
    await expect(announcement(page)).toHaveText(mapTypeAnnouncement("Hybrid"));
    await expect(attribution(page)).toContainText(ATTRIBUTION);
    await expect(attribution(page)).toContainText(mapAttribution);
    expect(await center(page), "camera is unchanged").toEqual(before);
    expect(await storedType(page)).toBe("HYBRID");

    // The choice survives a reload (Req 18.6).
    await page.reload();
    await expect(container(page)).toHaveAttribute("data-map-type", "hybrid", { timeout: BASEMAP_TIMEOUT });
    await settle(page);
    await expect(radio(page, "hybrid")).toHaveAttribute("aria-checked", "true");

    // Back to Street (Req 17.2).
    await choose(page, "street");
    await expect(attribution(page)).toHaveText(mapAttribution);
    await expect(announcement(page)).toHaveText(mapTypeAnnouncement("Street"));
    expect(await storedType(page)).toBe("STREET");

    // Only the origin was contacted, and the tileset came from it (Req 23.8).
    handle.assertNone();
    expect(handle.urls().some((u) => u.includes("/tiles/trinidad-imagery.pmtiles")), "imagery requested").toBe(true);
    expect(handle.urls().some((u) => u.includes("/map/style-satellite.json")), "satellite style requested").toBe(true);
    expect(handle.urls().some((u) => u.includes("/map/style-hybrid.json")), "hybrid style requested").toBe(true);
  });

  test("markers carry the two-ring outline on Satellite and Hybrid and not on Street (Req 19.1)", async ({ page }, testInfo) => {
    await openMap(page, testInfo);
    const light = await resolved(page, "--color-marker-outline-imagery-light");
    const dark = await resolved(page, "--color-marker-outline-imagery-dark");
    // `stroke` computes to `rgb(...)`; the resolved colours are the same format.
    const street = await markerRings(page);
    expect(street).toHaveLength(MARKERS);
    for (const m of street) {
      expect(m.outerDisplay, "no casing on Street").toBe("none");
      expect(m.outerStroke).toBe("none");
    }

    for (const kind of ["satellite", "hybrid"] as const) {
      await choose(page, kind);
      const rings = await markerRings(page);
      expect(rings, `${kind}: every marker`).toHaveLength(MARKERS);
      for (const m of rings) {
        expect(m.outerDisplay).not.toBe("none");
        expect(m.outerStroke, `${kind}: outer ring is marker-outline-imagery-dark`).toBe(dark);
        expect(m.innerStroke, `${kind}: inner ring is marker-outline-imagery-light`).toBe(light);
        expect(m.innerWidth, "inner ring width").toBeGreaterThanOrEqual(2);
        // The casing is centred on the shape, so the part outside the inner ring is (casing - inner) / 2 wide.
        expect((m.outerWidth - m.innerWidth) / 2, "outer ring width").toBeGreaterThanOrEqual(2);
      }
    }

    await choose(page, "street");
    for (const m of await markerRings(page)) expect(m.outerDisplay).toBe("none");
  });

  test("a stored Hybrid starts the map on Hybrid", async ({ page }, testInfo) => {
    await openMap(page, testInfo, { stored: "HYBRID" });
    await drawn(page, "hybrid");
    await expect(radio(page, "hybrid")).toHaveAttribute("aria-checked", "true");
    await expect(attribution(page)).toContainText(ATTRIBUTION);
  });

  test("arrow keys, Home and End select a type, one radio is in the tab order, and a live region announces it (Req 18.3, 18.4)", async ({ page }, testInfo) => {
    await openMap(page, testInfo);
    // Radix makes the group the one tab stop and hands focus to the checked radio, so Tab enters the group on one radio
    // and the next Tab leaves it.
    const inGroup = () => group(page).evaluate((g) => g.contains(document.activeElement));
    await mapPanel(page).getByRole("button", { name: "Fit fleet" }).focus();
    await page.keyboard.press("Tab");
    await expect(radio(page, "street")).toBeFocused();
    await page.keyboard.press("Tab");
    expect(await inGroup(), "Tab leaves the group: one stop").toBe(false);
    await page.keyboard.press("Shift+Tab");
    await expect(radio(page, "street")).toBeFocused();

    await page.keyboard.press("ArrowRight");
    await drawn(page, "satellite");
    await expect(radio(page, "satellite")).toBeFocused();
    await expect(radio(page, "satellite")).toHaveAttribute("aria-checked", "true");
    await expect(announcement(page)).toHaveText("Map type: Satellite");
    // Tabbing out and back lands on the checked radio.
    await page.keyboard.press("Tab");
    expect(await inGroup()).toBe(false);
    await page.keyboard.press("Shift+Tab");
    await expect(radio(page, "satellite")).toBeFocused();

    await page.keyboard.press("End");
    await drawn(page, "hybrid");
    await expect(radio(page, "hybrid")).toBeFocused();
    await expect(announcement(page)).toHaveText("Map type: Hybrid");

    await page.keyboard.press("ArrowRight"); // wraps to the first
    await drawn(page, "street");
    await expect(radio(page, "street")).toBeFocused();

    await page.keyboard.press("ArrowLeft"); // wraps to the last
    await drawn(page, "hybrid");
    await page.keyboard.press("ArrowUp");
    await drawn(page, "satellite");
    await page.keyboard.press("Home");
    await drawn(page, "street");
    await expect(radio(page, "street")).toBeFocused();
  });

  test("controls have targets of at least 32 px and a focus indicator of at least 2 px (Req 18.5)", async ({ page }, testInfo) => {
    await openMap(page, testInfo);
    const sizes = await group(page).getByRole("radio").evaluateAll((els) => els.map((e) => ({ w: e.getBoundingClientRect().width, h: e.getBoundingClientRect().height })));
    for (const s of sizes) {
      expect(s.h).toBeGreaterThanOrEqual(32);
      expect(s.w).toBeGreaterThanOrEqual(32);
    }
    // Tab from the "Fit fleet" button reaches the one radio in the tab order, with a keyboard focus ring.
    await mapPanel(page).getByRole("button", { name: "Fit fleet" }).focus();
    await page.keyboard.press("Tab");
    await expect(radio(page, "street")).toBeFocused();
    const outline = await radio(page, "street").evaluate((el) => {
      const cs = getComputedStyle(el);
      return { width: parseFloat(cs.outlineWidth), style: cs.outlineStyle };
    });
    expect(outline.style).not.toBe("none");
    expect(outline.width).toBeGreaterThanOrEqual(2);
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("a Map Type that does not load (Req 18.9, 18.10)", () => {
  const cases: ReadonlyArray<{ name: string; kind: Kind; routes: (p: Page) => Promise<void> }> = [
    {
      name: "the style file cannot be fetched",
      kind: "hybrid",
      routes: async (p) => { await p.route(/\/map\/style-hybrid\.json$/, (r) => r.abort("failed")); },
    },
    {
      name: "the satellite tileset cannot be read",
      kind: "satellite",
      routes: async (p) => { await p.route(/\/tiles\/trinidad-imagery\.pmtiles$/, (r) => r.abort("failed")); },
    },
  ];
  for (const c of cases) {
    test(`returns to Street and shows an error when ${c.name}`, async ({ page }, testInfo) => {
      await openMap(page, testInfo, { routes: c.routes });
      await radio(page, c.kind).click();
      const alert = mapPanel(page).getByRole("alert");
      await expect(alert).toContainText(`The ${NAME[c.kind]} map could not be loaded`, { timeout: BASEMAP_TIMEOUT });
      await expect(alert).toContainText("trinidad-imagery.pmtiles");
      await expect(alert).toContainText("returned to Street");
      await expect(radio(page, "street")).toHaveAttribute("aria-checked", "true");
      await expect(container(page)).toHaveAttribute("data-map-type", "street");
      await settle(page);
      await expect(attribution(page)).toHaveText(mapAttribution);
      await expect(mapPanel(page).locator("section")).not.toHaveAttribute("data-status", "error");
      expect(await storedType(page)).toBe("STREET");
      await expect(announcement(page)).toHaveText("Map type: Street");
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("accessibility and visual regression with each Map Type (Req 19.6, 19.9)", () => {
  for (const kind of ["street", "satellite", "hybrid"] as const) {
    test(`${kind}: axe finds no serious or critical violation and the map panel matches its baseline`, async ({ page }, testInfo) => {
      const handle = await openMap(page, testInfo);
      if (kind !== "street") await choose(page, kind);
      else await page.mouse.move(0, 0);
      await checkAxe(page);

      if (kind !== "street") {
        // The controls, the attribution and the labels sit on opaque plates with at least 4.5:1 text contrast (Req 19.6).
        const plate = await resolved(page, "--color-map-label-plate");
        const surfaces = await frame(page).evaluate((el) => {
          const bg = (n: Element | null) => (n ? getComputedStyle(n).backgroundColor : "");
          return {
            attribution: bg(el.querySelector(":scope > p")),
            zoom: bg(el.querySelector('[aria-label="Zoom in"]')),
            group: bg(el.querySelector('[role="radiogroup"]')),
          };
        });
        expect(surfaces).toEqual({ attribution: plate, zoom: plate, group: plate });
      }
      await expect(mapPanel(page)).toHaveScreenshot(`map-type-${kind}.png`);
      handle.assertNone();
    });
  }

  test("the Map Type Control is a labelled radiogroup with a polite live region", async ({ page }, testInfo) => {
    await openMap(page, testInfo);
    await expect(group(page)).toHaveAttribute("role", "radiogroup");
    await expect(announcement(page)).toHaveAttribute("aria-live", "polite");
    await expect(announcement(page)).toHaveText("");
    const own: Locator = group(page).getByRole("radio");
    await expect(own).toHaveCount(3);
  });
});

// UI review gates of the Map Type Control and the map frame with each Map Type (task 33.1; UI-42.2, 42.4, 42.11, 44.4, 49.2,
// 49.3, 49.5). Measured on the DOM of the frame (control, attribution plate, notices). The basemap pixels are not text.
test.describe("UI review gates with each Map Type", () => {
  for (const kind of ["street", "satellite", "hybrid"] as const) {
    test(`${kind}: fonts, no blur, no emoji, contrast, keyboard order, focus ring and reduced motion`, async ({ page }, testInfo) => {
      const handle = await openMap(page, testInfo);
      await choose(page, kind);
      const scope = '[data-panel="map"] [data-map-frame]';
      await expectPlexFontsOnly(page, '[data-panel="map"]'); // UI-42.11
      expect(await scanComputedStyles(page), "backdrop-filter").toEqual([]); // UI-42.2
      expect((await scanTextNodes(page, '[data-panel="map"]')).emoji, "emoji").toEqual([]); // UI-42.4
      await expectAxeColorContrast(page); // UI-44.4
      await expectContrast(page, { scope }); // UI-44.4 non-text 3:1 for the radios, icons and plates
      // UI-49.2, 49.3: the radiogroup is one tab stop, and the focused radio has a ring of 2 px or more at 3:1.
      await radio(page, kind).focus();
      await page.keyboard.press("Shift+Tab");
      const { stops } = await expectKeyboardOrderAndFocus(page, '[data-panel="map"] [role="radiogroup"]');
      expect(stops.map((s) => s.desc)).toEqual([expect.stringContaining(NAME[kind])]);
      await expect(radio(page, kind)).toBeFocused();
      await expectReducedMotionDisablesMotion(page); // UI-49.5
      handle.assertNone();
    });
  }
});
