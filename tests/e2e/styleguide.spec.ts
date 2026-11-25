import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  AXE_TAGS,
  blockExternalRequests,
  expectMapControlsInsideMap,
  expectMarkerLabelsApart,
  expectPlexFontsOnly,
  expectTypeSamplesIntact,
  scanComputedStyles,
  scanTextNodes,
  setTheme,
  themeFor,
  type ThemeName,
} from "./helpers";

// Style Guide specs (task 25.9; Req 49.7, 50.3-50.5, 50.8-50.11).
// /styleguide renders the four themes in `section[data-theme]` wrappers with a fixed clock.

const THEMES: readonly ThemeName[] = ["driver-day", "driver-night", "dash-dark", "dash-light"];

async function openStyleGuide(page: Page, theme: ThemeName): Promise<void> {
  await page.goto("/styleguide");
  // The Next.js dev indicator (a fixed badge at the bottom-left, with an issue count) is captured by
  // element screenshots and counts as an obscuring element in axe colour-contrast. It is dev tooling,
  // not product UI, so hide it here and leave next.config.ts alone.
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await setTheme(page, theme);
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator("main h1")).toBeVisible();
  // `load` covers images and stylesheets and fonts.ready covers fonts. `networkidle` hung for the
  // whole test timeout under four parallel workers on the dev server, though the page holds no
  // long-lived request when idle. The external-host test still waits for networkidle itself.
  await page.waitForLoadState("load");
  // DataTable sets `--cols` and `--row-y` from ref callbacks, so until React hydrates the server
  // HTML has no grid columns and every row sits at y=0. Wait for every grid row to carry `--cols`
  // so snapshots never capture the pre-hydration layout.
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll<HTMLElement>('[role="grid"] [role="row"]')).every(
      (row) => row.style.getPropertyValue("--cols") !== "",
    ),
  );
}

// The tall group captures take several seconds each with four workers rendering the page.
const SHOT = { timeout: 20_000 } as const;

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

test.describe("style guide", () => {
  // The page holds four themes of every component, so axe and screenshots are slow.
  test.setTimeout(180_000);

  for (const theme of THEMES) {
    test(`axe: no serious or critical violations in ${theme}`, async ({ page }, testInfo) => {
      await openStyleGuide(page, themeFor(testInfo));
      const builder = new AxeBuilder({ page }).withTags(AXE_TAGS).include(`section[data-theme="${theme}"]`);
      const { violations } = await builder.analyze();
      const blocking = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(
        blocking.map(
          (v) =>
            `${v.impact}: ${v.id} (${v.nodes.length} nodes) ${v.helpUrl}\n` +
            v.nodes.map((n) => `  ${n.target.join(" ")} ${n.any.map((a) => a.message).join("; ")}`).join("\n"),
        ),
        `axe violations in ${theme}`,
      ).toEqual([]);
    });
  }

  test("axe: token section has no serious or critical violations", async ({ page }, testInfo) => {
    await openStyleGuide(page, themeFor(testInfo));
    const { violations } = await new AxeBuilder({ page }).withTags(AXE_TAGS).include("#sg-tokens").analyze();
    const blocking = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(blocking.map((v) => `${v.impact}: ${v.id}`)).toEqual([]);
  });

  test("marker labels do not overlap", async ({ page }, testInfo) => {
    test.skip(!themeFor(testInfo).startsWith("dash"), "Map markers are Dashboard only");
    await openStyleGuide(page, themeFor(testInfo));
    await expectMarkerLabelsApart(page);
  });

  test("map controls sit inside their map sample", async ({ page }, testInfo) => {
    await openStyleGuide(page, themeFor(testInfo));
    await expectMapControlsInsideMap(page);
  });

  test("type scale samples do not overlap themselves", async ({ page }, testInfo) => {
    await openStyleGuide(page, themeFor(testInfo));
    await expectTypeSamplesIntact(page);
  });

  test("renders only IBM Plex fonts", async ({ page }, testInfo) => {
    await openStyleGuide(page, themeFor(testInfo));
    await expectPlexFontsOnly(page, "main");
  });

  test("no backdrop-filter anywhere", async ({ page }, testInfo) => {
    await openStyleGuide(page, themeFor(testInfo));
    expect(await scanComputedStyles(page)).toEqual([]);
  });

  test("no emoji in text", async ({ page }, testInfo) => {
    await openStyleGuide(page, themeFor(testInfo));
    expect((await scanTextNodes(page, "main")).emoji).toEqual([]);
  });

  test("makes no request to a host other than the GhostLink server", async ({ page }, testInfo) => {
    const external = await blockExternalRequests(page);
    await openStyleGuide(page, themeFor(testInfo));
    // Alone, the page reaches networkidle about 0.5 s after `load`. Under parallel workers the dev
    // server is slow enough that networkidle can miss the whole test timeout. Wait for it up to 20 s
    // and then assert: `blocked` records every external request whether or not the page went idle.
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
    external.assertNone();
  });

  test.describe("visual snapshots", () => {
    // Every component in each state sits in a `.group` under a theme wrapper. Snapshot each group
    // (and the colour swatches) separately so one tall page does not exceed the texture limit.
    // The outer COMPONENTS wrapper is itself a `.group` holding the others, so leaf groups only.
    async function groups(section: Locator): Promise<{ title: string; box: Locator }[]> {
      const boxes = section.locator("div:has(> h3):not(:has(div > h3))");
      const count = await boxes.count();
      const out: { title: string; box: Locator }[] = [];
      for (let i = 0; i < count; i += 1) {
        const box = boxes.nth(i);
        out.push({ title: (await box.locator("> h3").first().innerText()).trim(), box });
      }
      return out;
    }

    // Chromium element screenshots of targets taller than the viewport alternate by 1 px in height
    // between captures, so `toHaveScreenshot` never sees two equal frames. Grow the viewport height
    // (width unchanged, so layout is unchanged) until every target fits.
    async function fitViewport(page: Page, targets: Locator[]): Promise<void> {
      let tallest = 0;
      for (const target of targets) {
        const box = await target.boundingBox();
        if (box) tallest = Math.max(tallest, Math.ceil(box.height));
      }
      const size = page.viewportSize();
      if (size && tallest > size.height) {
        await page.setViewportSize({ width: size.width, height: tallest + 16 });
      }
    }

    test("token scales", async ({ page }, testInfo) => {
      await openStyleGuide(page, themeFor(testInfo));
      const tokens = page.locator("section[aria-labelledby=sg-tokens]");
      await fitViewport(page, [tokens]);
      await expect(tokens).toHaveScreenshot("tokens.png", SHOT);
    });

    for (const theme of THEMES) {
      test(`swatches and component states in ${theme}`, async ({ page }, testInfo) => {
        await openStyleGuide(page, themeFor(testInfo));
        // A sample wider than the page makes a mobile browser zoom out (innerWidth grows past the device width),
        // which offsets element captures. The page must never scroll sideways.
        const overflow = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          inner: window.innerWidth,
          client: document.documentElement.clientWidth,
        }));
        expect(overflow.scroll, "page scroll width").toBeLessThanOrEqual(overflow.client);
        expect(overflow.inner, "layout width").toBe(overflow.client);
        const section = page.locator(`section[data-theme="${theme}"]`);
        await expect(section.locator("[data-token]").first()).toBeAttached();
        const swatches = section.locator("ul:has([data-token])").first();
        const found = await groups(section);
        expect(found.length, "component groups").toBeGreaterThan(0);
        await fitViewport(page, [swatches, ...found.map((g) => g.box)]);
        await expect(swatches).toHaveScreenshot(`${theme}-swatches.png`, SHOT);
        for (const { title, box } of found) {
          await expect(box).toHaveScreenshot(`${theme}-${slug(title)}.png`, SHOT);
        }
      });
    }
  });
});

