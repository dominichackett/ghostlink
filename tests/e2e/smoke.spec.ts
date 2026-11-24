import { expect, test } from "@playwright/test";
import {
  STYLEGUIDE_AXE_EXCLUDE,
  blockExternalRequests,
  checkAxe,
  expectNoScroll,
  expectPlexFontsOnly,
  expectTargetSizes,
  scanComputedStyles,
  scanTextNodes,
  setTheme,
  themeFor,
} from "./helpers";

// Proves each harness helper runs against /styleguide (task 23.5).
// /styleguide is built by a later task; until it exists the suite is skipped.
test.describe("harness smoke", () => {
  test.beforeEach(async ({ page, baseURL }, testInfo) => {
    const res = await page.request.get(`${baseURL}/styleguide`);
    test.skip(res.status() === 404, "/styleguide is not implemented yet");
    testInfo.annotations.push({ type: "theme", description: themeFor(testInfo) });
  });

  test("helpers run", async ({ page }, testInfo) => {
    // Solo on dash-dark: 17.2 s (axe 7 s, platform fonts 9 s over every node). 22 s with 2 workers. Timeout is about 3x solo.
    test.setTimeout(52_000);
    const external = await blockExternalRequests(page);
    await page.goto("/styleguide");
    await setTheme(page, themeFor(testInfo));

    // The token rows must fit the tokens section at narrow Driver widths (grid minimums used to push them past it).
    await expect.poll(() => page.evaluate(() => {
      const section = document.querySelector('section[aria-labelledby="sg-tokens"]');
      if (!section) return -1;
      const edge = section.getBoundingClientRect().right;
      return Array.from(section.querySelectorAll("h3, [data-size], [data-size] *, [class*=row] > *")).filter((e) => e.getBoundingClientRect().right > edge + 1).length;
    })).toBe(0);
    await checkAxe(page, { exclude: [...STYLEGUIDE_AXE_EXCLUDE] });
    // The guide shows controls at every density (Dashboard rows are 28 and 32 px), so the 44 px Driver rule
    // is exercised on a fixed page below and on the Driver App screens in tests/e2e/driver.
    expect(await scanComputedStyles(page)).toEqual([]);
    const text = await scanTextNodes(page);
    expect(text.emoji).toEqual([]);
    // expectPlexFontsOnly calls platformFonts, which walks every node over CDP (about 9 s on /styleguide), so it runs once.
    await expectPlexFontsOnly(page);
    external.assertNone();
  });

  test("expectTargetSizes runs", async ({ page }) => {
    await page.setContent('<body style="margin:0"><button style="width:64px;height:64px">Go</button></body>');
    await expectTargetSizes(page);
  });

  test("expectNoScroll runs", async ({ page }) => {
    // The styleguide scrolls by design, so exercise this helper on a fixed-size page.
    await page.setContent('<body style="margin:0;overflow:hidden"><p>ok</p></body>');
    await expectNoScroll(page);
  });

  test("screenshot baseline", async ({ page }, testInfo) => {
    await page.goto("/styleguide");
    // The Next.js dev indicator is dev tooling, not product UI (same as styleguide.spec.ts).
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
    await setTheme(page, themeFor(testInfo));
    await page.evaluate(() => document.fonts.ready);
    // VarBox and DataTable set custom properties from ref callbacks, so the server HTML has no
    // spacing or motion bars, weights or grid columns. Wait for hydration before the capture.
    await page.waitForFunction(
      () =>
        document.querySelector('[style*="--demo-"]') !== null &&
        Array.from(document.querySelectorAll<HTMLElement>('[role="grid"] [role="row"]')).every(
          (row) => row.style.getPropertyValue("--cols") !== "",
        ),
    );
    await expect(page).toHaveScreenshot("styleguide.png");
  });
});
