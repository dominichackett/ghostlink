import { expect, test, type Page, type TestInfo } from "@playwright/test";
import {
  MIN_STATUS_LABEL_PX,
  MIN_FONT_PX,
  MIN_DRIVER_PRIMARY_CONTRAST,
  expectAxeColorContrast,
  expectAxeNoViolations,
  expectContrast,
  expectDocumentBasics,
  expectKeyboardOrderAndFocus,
  expectReducedMotionDisablesMotion,
  expectTargetGaps,
  liveRegionOf,
  measureFonts,
  tabThrough,
} from "../helpers/a11y";
import { openDriver, waitForScreen, type DriverOptions } from "../helpers/driver";

// Driver App accessibility checks (task 18.1 step 6a; Req 44.4, 44.5, 45.2, 49.1, 49.2, 49.3, 49.5, 49.6).
// Runs in the four driver projects, so every check runs in Day and Night Mode, in portrait and landscape.
// The server is stubbed as in main.spec.ts. Nothing is excluded: a failing node is a defect in the component.

type ScreenId = "CallSignSelect" | "Main" | "MenuSheet" | "AudioFault";

interface ScreenCase {
  /** CSS selector of the region the checks measure. A modal dialog hides the page behind it. */
  scope: string;
  open: (page: Page, testInfo: TestInfo) => Promise<void>;
}

async function openScreen(page: Page, testInfo: TestInfo, opts: DriverOptions, screen: string): Promise<void> {
  await openDriver(page, page.context(), testInfo, opts);
  await waitForScreen(page, screen);
}

const MAIN_RICH: DriverOptions = { callSign: "MIX-01", ticket: true, mic: "denied", gps: false, wakeLock: "rejected" };

const SCREENS: Record<ScreenId, ScreenCase> = {
  CallSignSelect: { scope: "body", open: (p, t) => openScreen(p, t, { callSign: null }, "CallSignSelect") },
  Main: {
    scope: "body",
    open: async (p, t) => {
      await openScreen(p, t, MAIN_RICH, "Main");
      await expect(p.getByText("10482").first()).toBeVisible({ timeout: 15_000 });
      await expect(p.locator('[data-part="notices"] [data-key="rx-off"]')).toBeVisible();
    },
  },
  MenuSheet: {
    scope: '[role="dialog"]',
    open: async (p, t) => {
      await openScreen(p, t, MAIN_RICH, "Main");
      await expect(p.locator('[data-part="notices"] [data-key="rx-off"]')).toBeVisible();
      await p.getByRole("button", { name: "Menu", exact: true }).click();
      await waitForScreen(p, "MenuSheet");
      await expect(p.getByRole("dialog")).toBeVisible();
    },
  },
  AudioFault: { scope: "body", open: (p, t) => openScreen(p, t, { callSign: "DUMP-01", audioFault: true }, "AudioFault") },
};

const isPortrait = (page: Page) => {
  const v = page.viewportSize();
  return !!v && v.width < v.height;
};

test.describe("driver app accessibility", () => {
  test.setTimeout(90_000);

  for (const [name, screen] of Object.entries(SCREENS) as [ScreenId, ScreenCase][]) {
    test.describe(name, () => {
      // UI-44.4, UI-44.5: contrast.
      test("contrast: text 4.5:1, driver primary text 7:1, controls and icons 3:1", async ({ page }, testInfo) => {
        await screen.open(page, testInfo);
        await expectAxeColorContrast(page);
        const samples = await expectContrast(page, { scope: screen.scope, primaryMin: MIN_DRIVER_PRIMARY_CONTRAST });
        const lowest = (kind: string) => Math.min(...samples.filter((s) => s.kind === kind).map((s) => s.ratio));
        testInfo.annotations.push({
          type: "contrast",
          description: `${name}: text ${samples.filter((s) => s.kind === "text").length} min ${lowest("text").toFixed(2)}; controls min ${lowest("control").toFixed(2)}; icons min ${lowest("icon").toFixed(2)}`,
        });
      });

      // UI-44.4, UI-44.5 (minimum font sizes), UI-45.14 inputs.
      test("font sizes: smallest text and status labels", async ({ page }, testInfo) => {
        await screen.open(page, testInfo);
        const f = await measureFonts(page, screen.scope);
        testInfo.annotations.push({ type: "font", description: `${name}: min ${f.min.px}px (${f.min.desc})` });
        expect(f.min.px, `smallest text on ${name}: ${f.min.desc}`).toBeGreaterThanOrEqual(MIN_FONT_PX);
        for (const l of f.statusLabels) {
          expect(l.px, `status label ${l.desc} size`).toBeGreaterThanOrEqual(MIN_STATUS_LABEL_PX);
          expect(l.weight, `status label ${l.desc} weight`).toBeGreaterThanOrEqual(700);
        }
        if (name === "Main") expect(f.statusLabels.length, "status labels measured").toBeGreaterThan(0);
      });

      // UI-45.2: gaps between adjacent targets.
      test("gaps: 12 px between touch targets", async ({ page }, testInfo) => {
        await screen.open(page, testInfo);
        const count = await expectTargetGaps(page, screen.scope);
        expect(count, "targets measured").toBeGreaterThan(0);
      });

      // UI-49.2, UI-49.3: tab order and focus indicator.
      test("keyboard: every control is reached in order with a visible focus indicator", async ({ page }, testInfo) => {
        await screen.open(page, testInfo);
        const readingOrder = name === "Main" ? isPortrait(page) : true;
        await expectKeyboardOrderAndFocus(page, screen.scope, { readingOrder });
      });

      // UI-49.5: reduced motion.
      test("reduced motion: no transition or animation", async ({ page }, testInfo) => {
        await screen.open(page, testInfo);
        await expectReducedMotionDisablesMotion(page);
      });

      // UI-49.1: WCAG 2.2 AA.
      test("WCAG 2.2 AA: axe reports no violation of any impact", async ({ page }, testInfo) => {
        await screen.open(page, testInfo);
        await expectAxeNoViolations(page);
        await expectDocumentBasics(page);
      });
    });
  }

  // UI-49.2: activation by keyboard.
  test("keyboard: Enter selects a call sign", async ({ page }, testInfo) => {
    await SCREENS.CallSignSelect.open(page, testInfo);
    await page.getByRole("button", { name: /DUMP-01/ }).focus();
    await page.keyboard.press("Enter");
    await waitForScreen(page, "Main");
    await expect(page.locator('[data-screen="Main"] header')).toContainText("DUMP-01");
  });

  test("keyboard: Enter and Space send a status, Space toggles beaconing", async ({ page }, testInfo) => {
    // The third button is DUMPED AT HOPPER. With a stored route (TAPANA_QTZ to CONCRETE_PLANT_1) it sends at once
    // instead of opening the Plant Picker (haul-cubic-yards Req 11.6).
    await openScreen(page, testInfo, { callSign: "DUMP-01", route: { source: 0x01, destination: 0x20 } }, "Main");
    const buttons = page.locator('[data-part="status-buttons"] button');
    await expect(buttons).toHaveCount(4);
    await buttons.nth(1).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator('div[data-mode="confirmed"]')).toContainText(/SENT: .+ \/ (INTERNET|VHF)/, { timeout: 15_000 });
    const first = await page.locator('div[data-mode="confirmed"]').textContent();
    for (const b of await buttons.all()) await expect(b).toBeEnabled({ timeout: 15_000 });
    await buttons.nth(2).focus();
    await page.keyboard.press("Space");
    await expect(page.locator('div[data-mode="confirmed"]')).not.toHaveText(first ?? "", { timeout: 15_000 });
    await expect(page.locator('div[data-mode="confirmed"]')).toContainText(/SENT: .+ \/ (INTERNET|VHF)/);
    // The status block (route selector) opens by Enter and closes by Escape, returning focus to it.
    await expect(page.locator('div[data-mode="idle"]')).toBeVisible({ timeout: 15_000 });
    const open = page.locator('div[data-mode="idle"] button');
    await open.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(open).toBeFocused();
  });

  test("keyboard: MenuSheet opens by Enter, traps focus, switches by Enter and Space, closes by Escape", async ({ page }, testInfo) => {
    await openScreen(page, testInfo, { callSign: "DUMP-01", mic: "denied" }, "Main");
    const menu = page.getByRole("button", { name: "Menu", exact: true });
    await menu.focus();
    await page.keyboard.press("Enter");
    await waitForScreen(page, "MenuSheet");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // Focus is inside the dialog and stays there, forwards and backwards, for more presses than there are controls.
    const scope = '[role="dialog"]';
    const { controls } = await expectKeyboardOrderAndFocus(page, scope, { readingOrder: true });
    const inside = async () => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'));
    for (let i = 0; i < controls.length + 3; i += 1) {
      await page.keyboard.press("Tab");
      expect(await inside(), `Tab ${i} stays in the dialog`).toBe(true);
    }
    const back = await tabThrough(page, scope, controls.length + 3, true);
    expect(back.every((s) => s.index >= 0), "Shift+Tab stays on dialog controls").toBe(true);

    // Enter selects a theme, Space toggles vibration.
    const themeNight = dialog.getByRole("radio", { name: /night/i });
    await themeNight.focus();
    await page.keyboard.press("Enter");
    await expect(themeNight).toHaveAttribute("aria-checked", "true");
    const vib = dialog.getByRole("switch");
    const before = await vib.getAttribute("aria-checked");
    await vib.focus();
    await page.keyboard.press("Space");
    await expect(vib).not.toHaveAttribute("aria-checked", before ?? "");
    await page.keyboard.press("Space");
    await expect(vib).toHaveAttribute("aria-checked", before ?? "");

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(menu).toBeFocused();
  });

  test("keyboard: Space activates Reload on the audio fault screen", async ({ page }, testInfo) => {
    await SCREENS.AudioFault.open(page, testInfo);
    const reload = page.getByRole("button", { name: /reload/i });
    await reload.focus();
    const loaded = page.waitForEvent("load", { timeout: 20_000 });
    await page.keyboard.press("Space");
    await loaded;
  });

  // UI-49.6: live regions.
  test("live region: the confirmation line is polite and updates when a status is sent", async ({ page }, testInfo) => {
    await openScreen(page, testInfo, { callSign: "DUMP-01" }, "Main");
    const region = page.locator("div[data-mode][aria-live]");
    await expect(region).toHaveAttribute("aria-live", "polite");
    const handle = await region.elementHandle();
    const before = (await region.textContent()) ?? "";
    expect(before).not.toMatch(/SENT:/);
    await page.locator('[data-part="status-buttons"] button').nth(1).click();
    await expect(region).toContainText(/SENT: .+ \/ (INTERNET|VHF)/, { timeout: 15_000 });
    // The same node is updated, so assistive technology announces the change rather than a new region.
    expect(await handle?.evaluate((n) => n.isConnected), "live region node survives the update").toBe(true);
    await expect(region).toHaveAttribute("aria-live", "polite");
    expect((await region.textContent()) ?? "").not.toBe(before);
  });

  test("live region: Main notices use the politeness of their severity", async ({ page }, testInfo) => {
    await SCREENS.Main.open(page, testInfo);
    const notices = await liveRegionOf(page, '[data-part="notices"] > li > [data-tone]');
    expect(notices.length, "Main shows one notice").toBe(1);
    expect(notices[0].text).toContain("VHF ticket receipt is off");
    expect(notices[0].politeness, "receipt off is critical: assertive").toBe("assertive");
  });

  test("live region: every MenuSheet notice sits in a live region matching its severity", async ({ page }, testInfo) => {
    await SCREENS.MenuSheet.open(page, testInfo);
    const tones = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[role="dialog"] [data-part="notices"] > li')).map((li) => ({
        key: li.getAttribute("data-key") ?? "",
        tone: li.querySelector("[data-tone]")?.getAttribute("data-tone") ?? "",
      })),
    );
    // The no-fix notice appears only after a status is sent without a fix, so it is not in this state.
    expect(tones.map((t) => `${t.key}:${t.tone}`)).toEqual(["rx-off:bad", "wake-lock:warn", "background:info"]);
    const regions = await liveRegionOf(page, '[role="dialog"] [data-part="notices"] > li [data-tone]');
    const expected = { bad: "assertive", warn: "polite", info: "polite" } as const;
    tones.forEach((t, i) => {
      expect(regions[i].politeness, `notice ${t.key} (${t.tone})`).toBe(expected[t.tone as keyof typeof expected]);
    });
  });

  test("live region: the audio fault message is an alert", async ({ page }, testInfo) => {
    await SCREENS.AudioFault.open(page, testInfo);
    const [msg] = await liveRegionOf(page, '[data-screen="AudioFault"] p');
    expect(msg.politeness).toBe("assertive");
    expect(msg.text).toContain("Audio subsystem failed to start");
  });

  test("live region: the call sign list has no alert or status message to announce", async ({ page }, testInfo) => {
    await SCREENS.CallSignSelect.open(page, testInfo);
    await expect(page.locator('[data-screen="CallSignSelect"] [role="alert"], [data-screen="CallSignSelect"] [role="status"], [data-screen="CallSignSelect"] [aria-live]')).toHaveCount(0);
  });
});
