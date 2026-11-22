import { expect, test } from "@playwright/test";
import {
  blockExternalRequests,
  checkAxe,
  expectNoScroll,
  expectPlexFontsOnly,
  expectTargetSizes,
  platformFonts,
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
    const external = await blockExternalRequests(page);
    await page.goto("/styleguide");
    await setTheme(page, themeFor(testInfo));

    await checkAxe(page);
    await expectTargetSizes(page);
    expect(await scanComputedStyles(page)).toEqual([]);
    const text = await scanTextNodes(page);
    expect(text.emoji).toEqual([]);
    expect(await platformFonts(page)).toBeInstanceOf(Array);
    await expectPlexFontsOnly(page);
    external.assertNone();
  });

  test("expectNoScroll runs", async ({ page }) => {
    // The styleguide scrolls by design, so exercise this helper on a fixed-size page.
    await page.setContent('<body style="margin:0;overflow:hidden"><p>ok</p></body>');
    await expectNoScroll(page);
  });

  test("screenshot baseline", async ({ page }, testInfo) => {
    await page.goto("/styleguide");
    await setTheme(page, themeFor(testInfo));
    await expect(page).toHaveScreenshot("styleguide.png");
  });
});
