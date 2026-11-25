import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { checkAxe, expectNoScroll, expectPlexFontsOnly, scanTextNodes } from "../helpers";
import {
  expectDriverTargets,
  expectMainFullyVisible,
  measureMain,
  openDriver,
  waitForScreen,
  type DriverOptions,
} from "../helpers/driver";

// Driver App one-touch interface (task 18.1; Req 1.6, 4.1, 5.1, 5.4, 5.11, 24.7, 33.3, 42.2, 42.4, 42.11, 45.1, 45.2,
// 45.8, 49.1, 50.8, 50.9). Runs in the four driver projects (day/night, portrait/landscape).
// The server is stubbed with `page.route` on relative paths: no MySQL and no external host. One call sign per test.
// Visual snapshots (Req 50.3-50.5): one full-page PNG per case under __screenshots__/<project>/. The project fixes theme and orientation.

/** Checks every case shares: axe, no scroll, target sizes, platform fonts, no emoji, no external request. */
async function commonChecks(page: Page, external: { assertNone: () => void }): Promise<void> {
  await checkAxe(page);
  await expectNoScroll(page);
  await expectDriverTargets(page);
  await expectPlexFontsOnly(page, "body");
  expect((await scanTextNodes(page, "body")).emoji).toEqual([]);
  external.assertNone();
}

/** Computed font-family of each element must equal what `var(--font-mono)` resolves to (IBM Plex Mono; Req 43.4, 43.5). */
async function expectMono(page: Page, selector: string, what: string): Promise<void> {
  const r = await page.evaluate((sel) => {
    const probe = document.createElement("span");
    probe.style.fontFamily = "var(--font-mono)";
    document.body.appendChild(probe);
    const mono = getComputedStyle(probe).fontFamily;
    probe.remove();
    const els = Array.from(document.querySelectorAll(sel));
    return { mono, count: els.length, families: els.map((e) => getComputedStyle(e).fontFamily) };
  }, selector);
  expect(r.mono, "mono token resolves to IBM Plex Mono").toMatch(/plex.?mono/i);
  expect(r.count, `${what}: elements found`).toBeGreaterThan(0);
  for (const f of r.families) expect(f, `${what} font-family`).toBe(r.mono);
}

async function open(page: Page, testInfo: TestInfo, opts: DriverOptions, screen: string) {
  const external = await openDriver(page, page.context(), testInfo, opts);
  await waitForScreen(page, screen);
  return external;
}

/**
 * Full-page snapshot. Waits for fonts, two animation frames and (on Main) the idle status block, so the 5 s
 * confirmation line and mount transitions are gone. The clock is fixed in `openDriver`; animations are disabled by config.
 */
async function snap(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  if ((await page.locator('[data-screen="Main"]').count()) > 0) {
    await expect(page.locator('div[data-mode="idle"]')).toBeVisible({ timeout: 15_000 });
    // No status or beacon send in flight: the second line shows the route, not "SENDING OVER ...".
    await expect(page.locator('div[data-mode="idle"]')).not.toContainText(/SENDING OVER/i, { timeout: 15_000 });
  }
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true, timeout: 20_000 });
}
test.describe("driver app", () => {
  test.setTimeout(90_000);

  test("CallSignSelect: first launch has no stored call sign", async ({ page }, testInfo) => {
    const external = await open(page, testInfo, { callSign: null }, "CallSignSelect");
    await expect(page.getByRole("button", { name: /DUMP-01/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /MIX-01/ })).toBeVisible();
    await snap(page, "call-sign-select");
    await commonChecks(page, external);
  });

  test("Main: dump truck has 4 buttons", async ({ page }, testInfo) => {
    const external = await open(page, testInfo, { callSign: "DUMP-01" }, "Main");
    const grid = page.locator('[data-part="status-buttons"] button');
    await expect(grid).toHaveCount(4);
    await expect(page.locator('[data-screen="Main"]')).toHaveAttribute("data-buttons", "4");
    await expectMainFullyVisible(page);
    await snap(page, "main-dump");
    await commonChecks(page, external);
  });

  test("Main: ready-mix has 7 buttons, no DUMPED AT HOPPER, last button spans two columns", async ({ page }, testInfo) => {
    const external = await open(page, testInfo, { callSign: "MIX-01" }, "Main");
    const buttons = page.locator('[data-part="status-buttons"] button');
    await expect(buttons).toHaveCount(7);
    await expect(page.locator('[data-part="status-buttons"]')).not.toContainText(/HOPPER/i);
    const m = await expectMainFullyVisible(page);
    const first = m.buttons[0];
    const last = m.buttons[6];
    expect(last.w, "last button spans two columns").toBeGreaterThan(first.w * 1.9);
    expect(Math.abs(last.x - first.x), "last button starts in column 1").toBeLessThan(1);
    await snap(page, "main-ready-mix");
    await commonChecks(page, external);
  });

  test("Main: Active Ticket card", async ({ page }, testInfo) => {
    const external = await open(page, testInfo, { callSign: "DUMP-01", ticket: true }, "Main");
    await expect(page.getByText("10482").first()).toBeVisible({ timeout: 15_000 });
    await expectMainFullyVisible(page);
    // Req 43.4, 43.5: ticket number, volume, status labels and strip values are monospace.
    await expectMono(page, 'section[aria-label^="Active"] p:first-child span:nth-of-type(2)', "ticket number");
    await expectMono(page, 'section[aria-label^="Active"] .num', "volume");
    await expectMono(page, '[data-part="status-buttons"] button span:last-child', "status button labels");
    await expectMono(page, '[role="group"][aria-label="Link status"] [data-tone] > span:last-child', "strip values");
    await snap(page, "main-active-ticket");
    await commonChecks(page, external);
  });

  test("Main: VHF ticket receipt is off banner when the microphone is denied", async ({ page }, testInfo) => {
    const external = await open(page, testInfo, { callSign: "DUMP-01", mic: "denied" }, "Main");
    const banner = page.locator('[data-part="notices"] [data-key="rx-off"]');
    await expect(banner).toContainText("VHF ticket receipt is off");
    await expect(banner.getByRole("button", { name: /enable/i })).toBeVisible();
    await expectMainFullyVisible(page);
    await commonChecks(page, external);
  });

  test("Main: no-GPS-fix warning in the GPS cell after a status is sent without a fix", async ({ page }, testInfo) => {
    const external = await open(page, testInfo, { callSign: "DUMP-01", gps: false }, "Main");
    await page.locator('[data-part="status-buttons"] button').nth(1).click(); // EN ROUTE
    const cell = page.locator('[data-part="gps"]');
    await expect(cell).toHaveAttribute("data-warning", "true", { timeout: 15_000 });
    await expect(cell.getByText("NO FIX", { exact: true })).toBeVisible();
    await expect(cell.locator("svg")).toHaveCount(1); // warning icon: shape as well as colour
    await expect(page.locator('[data-part="notices"] [data-key="no-fix"]')).toHaveCount(0);
    await expectMainFullyVisible(page);
    await commonChecks(page, external);
  });

  test("Main: Wake Lock rejected shows the warning in the Beaconing cell", async ({ page }, testInfo) => {
    const external = await open(page, testInfo, { callSign: "DUMP-01", wakeLock: "rejected" }, "Main");
    const cell = page.locator('[data-part="beaconing"]');
    await expect(cell).toHaveAttribute("data-warning", "true", { timeout: 15_000 });
    await expect(cell.getByText("MAY LOCK", { exact: true })).toBeVisible();
    await expect(cell.getByText("BEACON", { exact: true })).toBeVisible();
    // The state is spoken, not drawn, in the compact warning state (no room beside MAY LOCK).
    await expect(cell.getByText("ACTIVE", { exact: true })).toBeAttached();
    await expect(cell.locator("svg")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "PAUSE" })).toBeVisible();
    await expect(page.locator('[data-part="notices"] [data-key="wake-lock"]')).toHaveCount(0);
    await expectMainFullyVisible(page);
    await commonChecks(page, external);
  });

  test("Main: Active Ticket plus notices keeps buttons, summary and notices fully visible", async ({ page }, testInfo) => {
    // Worst case for the layout budget: 7 buttons, Active Ticket, microphone banner, no-fix indicator, background notice.
    const external = await open(
      page,
      testInfo,
      { callSign: "MIX-01", ticket: true, mic: "denied", gps: false, wakeLock: "rejected" },
      "Main",
    );
    await expect(page.getByText("10482").first()).toBeVisible({ timeout: 15_000 });
    await page.locator('[data-part="status-buttons"] button').nth(1).click(); // EN ROUTE
    // The 5 s confirmation line is taller than the 64 px status block. Measure the settled screen.
    await expect(page.locator('[data-part="status-buttons"]')).toBeVisible();
    // The send completes (fake encoder posts "done"), the 5 s confirmation shows, then the block returns to idle.
    await expect(page.locator('div[data-mode="confirmed"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('div[data-mode="idle"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('div[data-mode="idle"]')).not.toContainText(/SENDING OVER/i, { timeout: 15_000 });
    // Steady state: the send finished, so every status button is enabled again.
    await expect(page.locator('[data-part="status-buttons"] button')).toHaveCount(7);
    for (const b of await page.locator('[data-part="status-buttons"] button').all()) await expect(b).toBeEnabled();
    // One notice row (receipt off). No fix and Wake Lock are warnings in the strip. Background is in the menu only.
    await expect(page.locator('[data-part="notices"] > li')).toHaveCount(1);
    await expect(page.locator('[data-part="notices"] [data-key="rx-off"]')).toBeVisible();
    await expect(page.locator('[data-part="gps"]').getByText("NO FIX", { exact: true })).toBeVisible();
    await expect(page.locator('[data-part="beaconing"]').getByText("MAY LOCK", { exact: true })).toBeVisible();
    await expectMono(page, 'div[data-mode="idle"] [data-tone] > span:last-child', "status block label (EN ROUTE)");
    const m = await measureMain(page);
    testInfo.annotations.push({
      type: "layout",
      description: JSON.stringify({
        viewport: m.viewport,
        stripH: m.strip?.h,
        noticeH: m.notices.map((n) => [n.key, Math.round(n.rect.h)]),
        noticesBoxH: m.noticesBox ? Math.round(m.noticesBox.h) : null,
        noticesBoxScrollH: m.noticesBox?.scrollHeight,
        mainScroll: m.mainScroll,
      }),
    });
    console.log(`LAYOUT ${testInfo.project.name} ${JSON.stringify(m)}`);
    await expectMainFullyVisible(page, 16);
    await snap(page, "main-worst-case");
    // design.md: 48 px in portrait. In landscape the 252 px summary column holds two rows: 32 + 12 + 48 = 92 px.
    const stripMax = m.viewport.w > m.viewport.h ? 92.5 : 48.5;
    expect(m.strip?.h ?? 0, "indicator strip height").toBeLessThanOrEqual(stripMax);
    await commonChecks(page, external);
  });

  test("MenuSheet: open", async ({ page }, testInfo) => {
    // Microphone denied, so the Notices section lists the receipt-off notice with its Enable button.
    const external = await open(page, testInfo, { callSign: "DUMP-01", mic: "denied" }, "Main");
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await waitForScreen(page, "MenuSheet");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("button", { name: /change driver/i })).toBeVisible();
    // The menu lists every notice in full, including the background notice (Req 24.7), which Main does not show.
    await expect(page.getByRole("dialog").locator('[data-key="background"]')).toContainText("Beaconing pauses");
    await snap(page, "menu-sheet-open");
    // The dialog's own scroll area may scroll (Main may not). Every entry is reachable by scroll and by keyboard,
    // and focus never leaves the dialog.
    const dialog = page.getByRole("dialog");
    const changeDriver = dialog.getByRole("button", { name: /change driver/i });
    await dialog.getByRole("button", { name: /enable/i }).scrollIntoViewIfNeeded();
    await expect(dialog.getByRole("button", { name: /enable/i })).toBeVisible();
    await changeDriver.scrollIntoViewIfNeeded();
    const reach = await dialog.evaluate((d) => {
      const r = d.getBoundingClientRect();
      const b = Array.from(d.querySelectorAll("button")).find((x) => /change driver/i.test(x.textContent ?? ""));
      const br = b?.getBoundingClientRect();
      return {
        scrolls: d.scrollHeight > d.clientHeight,
        overflowY: getComputedStyle(d).overflowY,
        insideDialog: !!br && br.top >= r.top - 0.5 && br.bottom <= r.bottom + 0.5,
        insideViewport: r.top >= -0.5 && r.bottom <= window.innerHeight + 0.5,
      };
    });
    expect(reach.insideViewport, "dialog inside viewport").toBe(true);
    expect(reach.insideDialog, "Change driver is reachable by scroll").toBe(true);
    if (reach.scrolls) expect(["auto", "scroll"]).toContain(reach.overflowY);
    const count = await dialog.locator("button, [role=switch], [role=radio]").count();
    for (let i = 0; i < count + 2; i += 1) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')), "focus stays in the dialog").toBe(true);
    }
    await commonChecks(page, external);
    await page.keyboard.press("Escape");
    await expect(page.locator('[data-part="notices"] [data-key="background"]')).toHaveCount(0);
  });

  test("AudioFault: transmitter start-up fails", async ({ page }, testInfo) => {
    const external = await open(page, testInfo, { callSign: "DUMP-01", audioFault: true }, "AudioFault");
    await expect(page.locator('[data-screen="AudioFault"] [role="alert"]')).toContainText("Audio subsystem failed to start");
    await snap(page, "audio-fault");
    await commonChecks(page, external);
  });
});
