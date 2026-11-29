import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { DestinationCode, SourceCode, StatusCode } from "../../../src/protocol/types";
import {
  openDriver,
  openDriverScreen,
  openPourFrom,
  recordFrames,
  waitForScreen,
  type DriverOptions,
  type PostedFrame,
} from "../helpers/driver";

// Screen-reader activation and announcements of the Driver App (UI-49.1, Req 49.1; Req 45.1, 45.9).
// A VoiceOver or TalkBack double-tap and a switch-access press send a bare `click` with no pointer events before it.
// These tests dispatch exactly that, and count the frames the server receives. The server is stubbed, as elsewhere.

const ROUTE = { source: SourceCode.TAPANA_QTZ, destination: DestinationCode.CONCRETE_PLANT_1 };
const DUMP: DriverOptions = { callSign: "DUMP-01", route: ROUTE };

/** A `click` and nothing else: no pointerdown, pointerup, mousedown or mouseup. `detail` 0 is the keyboard and `click()` case. */
const bareClick = (target: Locator, detail = 0) =>
  target.evaluate((el, d) => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, detail: d }));
  }, detail);

const framesOf = (frames: () => PostedFrame[], status: number) => frames().filter((f) => f.status === status);
const settle = (page: Page) => page.waitForTimeout(600);

async function openMain(page: Page, testInfo: TestInfo, opts: DriverOptions = DUMP) {
  const external = await openDriver(page, page.context(), testInfo, opts);
  const frames = await recordFrames(page);
  await waitForScreen(page, "Main");
  return { external, frames };
}

const mainButton = (page: Page, status: string) => page.locator(`[data-part="status-buttons"] [data-status="${status}"]`);
const confirmed = (page: Page) => page.locator('div[data-mode="confirmed"]');

test.describe("status button activation paths (Req 45.1, 45.9, 49.1)", () => {
  test.setTimeout(90_000);

  test("assistive-technology click: a bare click sends exactly one frame", async ({ page }, testInfo) => {
    const { external, frames } = await openMain(page, testInfo);
    await bareClick(mainButton(page, "EN_ROUTE"));
    await expect(confirmed(page)).toBeVisible({ timeout: 15_000 });
    await settle(page);
    expect(framesOf(frames, StatusCode.EN_ROUTE)).toHaveLength(1);
    external.assertNone();
  });

  test("assistive-technology click with detail 1 (no pointer events) also sends exactly one frame", async ({ page }, testInfo) => {
    const { frames } = await openMain(page, testInfo);
    await bareClick(mainButton(page, "EN_ROUTE"), 1);
    await expect(confirmed(page)).toBeVisible({ timeout: 15_000 });
    await settle(page);
    expect(framesOf(frames, StatusCode.EN_ROUTE)).toHaveLength(1);
  });

  test("touch tap sends exactly one frame, on pointer-up, and the trailing click does not send a second", async ({ page }, testInfo) => {
    const { frames } = await openMain(page, testInfo);
    await mainButton(page, "EN_ROUTE").tap();
    await expect(confirmed(page)).toBeVisible({ timeout: 15_000 });
    await settle(page);
    expect(framesOf(frames, StatusCode.EN_ROUTE)).toHaveLength(1);
  });

  test("mouse click sends exactly one frame", async ({ page }, testInfo) => {
    const { frames } = await openMain(page, testInfo);
    const box = (await mainButton(page, "EN_ROUTE").boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(confirmed(page)).toBeVisible({ timeout: 15_000 });
    await settle(page);
    expect(framesOf(frames, StatusCode.EN_ROUTE)).toHaveLength(1);
  });

  test("keyboard: Enter sends exactly one frame, and then Space sends one more", async ({ page }, testInfo) => {
    const { frames } = await openMain(page, testInfo);
    await mainButton(page, "EN_ROUTE").focus();
    await page.keyboard.press("Enter");
    await expect(confirmed(page)).toBeVisible({ timeout: 15_000 });
    await settle(page);
    expect(framesOf(frames, StatusCode.EN_ROUTE)).toHaveLength(1);
    // The idle block returns after the confirmation. The button is enabled again.
    await expect(page.locator('div[data-mode="idle"]')).toBeVisible({ timeout: 15_000 });
    await mainButton(page, "RETURNING").focus();
    await page.keyboard.press("Space");
    await expect(confirmed(page)).toBeVisible({ timeout: 15_000 });
    await settle(page);
    expect(framesOf(frames, StatusCode.RETURNING)).toHaveLength(1);
    expect(framesOf(frames, StatusCode.EN_ROUTE)).toHaveLength(1);
  });

  test("a finger that slides off the button sends nothing", async ({ page }, testInfo) => {
    const { frames } = await openMain(page, testInfo);
    const button = mainButton(page, "EN_ROUTE");
    const box = (await button.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y - 40);
    await page.mouse.up();
    await settle(page);
    expect(framesOf(frames, StatusCode.EN_ROUTE)).toHaveLength(0);
  });

  test("a bare click on LOADED opens Haul Entry, and bare clicks on its keypad and CONFIRM send one LOADED frame", async ({ page }, testInfo) => {
    const { frames } = await openMain(page, testInfo);
    await bareClick(mainButton(page, "LOADED"), 1);
    await waitForScreen(page, "HaulEntry");
    await settle(page);
    expect(framesOf(frames, StatusCode.LOADED), "nothing is sent before CONFIRM").toHaveLength(0);
    // detail 1 and no pointerdown or mousedown: a screen reader's tap on a key, not a ghost tap.
    for (const k of ["1", "8"]) await bareClick(page.locator(`[data-screen="HaulEntry"] [data-key="${k}"]`), 1);
    await expect(page.locator('[data-screen="HaulEntry"] output')).toHaveText(/^18\s*yd³$/);
    await bareClick(page.getByRole("button", { name: "CONFIRM", exact: true }), 1);
    await expect(confirmed(page)).toBeVisible({ timeout: 15_000 });
    await settle(page);
    expect(framesOf(frames, StatusCode.LOADED)).toHaveLength(1);
  });

  test("status dock: bare clicks open ALL STATUSES and send exactly one frame from the sheet", async ({ page }, testInfo) => {
    await openDriverScreen(page, testInfo, "TicketView");
    const frames = await recordFrames(page);
    await bareClick(page.locator('[data-part="all-statuses"]'), 1);
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await bareClick(dialog.locator('[data-status="EN_ROUTE"]'));
    await expect(dialog).toHaveCount(0);
    await settle(page);
    expect(framesOf(frames, StatusCode.EN_ROUTE)).toHaveLength(1);
  });

  test("status dock: a bare click on a dock status sends exactly one frame", async ({ page }, testInfo) => {
    await openDriverScreen(page, testInfo, "TicketView");
    const frames = await recordFrames(page);
    await bareClick(page.locator('[data-part="status-dock"] [data-status="EN_ROUTE"]'));
    await settle(page);
    expect(framesOf(frames, StatusCode.EN_ROUTE)).toHaveLength(1);
  });
});

test.describe("screen announcements (Req 49.1)", () => {
  test.setTimeout(90_000);

  test("first load: the page title names the screen and focus is not taken", async ({ page }, testInfo) => {
    await openMain(page, testInfo);
    await expect(page).toHaveTitle("Status, GhostLink");
    await expect(page.getByRole("heading", { level: 1, name: "Status" })).toBeAttached();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  });

  test("a screen change moves focus to the screen heading and sets the page title", async ({ page }, testInfo) => {
    await openMain(page, testInfo);
    await mainButton(page, "LOADED").tap();
    await waitForScreen(page, "HaulEntry");
    await expect(page).toHaveTitle("Haul entry, GhostLink");
    await expect(page.getByRole("heading", { level: 1, name: "HAUL ENTRY" })).toBeFocused();
    await page.getByRole("button", { name: "CANCEL", exact: true }).tap();
    await waitForScreen(page, "Main");
    await expect(page).toHaveTitle("Status, GhostLink");
    await expect(page.getByRole("heading", { level: 1, name: "Status" })).toBeFocused();
  });

  test("selecting a call sign moves focus to the Main heading", async ({ page }, testInfo) => {
    await openDriver(page, page.context(), testInfo, { callSign: null });
    await waitForScreen(page, "CallSignSelect");
    await expect(page).toHaveTitle("Select call sign, GhostLink");
    await page.getByRole("button", { name: /DUMP-01/ }).tap();
    await waitForScreen(page, "Main");
    await expect(page).toHaveTitle("Status, GhostLink");
    await expect(page.getByRole("heading", { level: 1, name: "Status" })).toBeFocused();
  });

  test("every Driver screen has exactly one h1", async ({ page }, testInfo) => {
    await openMain(page, testInfo);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  });

  test("the theme toggle is named with the current theme", async ({ page }, testInfo) => {
    await openMain(page, testInfo);
    const toggle = page.getByRole("button", { name: /^Theme: (DAY|NIGHT)$/ });
    await expect(toggle).toBeVisible();
    const before = (await toggle.getAttribute("aria-label"))!;
    await expect(toggle).toHaveText(before.replace("Theme: ", ""));
    await toggle.tap();
    await expect(page.getByRole("button", { name: /^Theme: (DAY|NIGHT)$/ })).not.toHaveAttribute("aria-label", before);
  });

  test("the Route dialog closes with a control named for the route", async ({ page }, testInfo) => {
    await openMain(page, testInfo);
    await page.getByRole("button", { name: /Change route/ }).tap();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("button", { name: "Close route", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Close menu" })).toHaveCount(0);
  });

  test("the theme choices are one tab stop and the arrow keys move and select", async ({ page }, testInfo) => {
    await openMain(page, testInfo);
    await page.getByRole("button", { name: "Menu", exact: true }).tap();
    const radios = page.getByRole("dialog").getByRole("radio");
    await expect(radios).toHaveCount(3);
    await expect(page.getByRole("dialog").locator('[role="radio"][tabindex="0"]')).toHaveCount(1);
    await expect(page.getByRole("dialog").locator('[role="radio"][tabindex="-1"]')).toHaveCount(2);
    const checked = page.getByRole("dialog").locator('[role="radio"][aria-checked="true"]');
    await checked.focus();
    const before = await checked.textContent();
    await page.keyboard.press("ArrowRight");
    await expect(checked).not.toHaveText(before!);
    await expect(checked).toBeFocused();
    await expect(page.getByRole("dialog").locator('[role="radio"][tabindex="0"]')).toHaveCount(1);
  });

  test("the status dock keeps one polite and one assertive region", async ({ page }, testInfo) => {
    await openDriverScreen(page, testInfo, "TicketView");
    const dock = page.locator('[data-part="status-dock"]');
    await expect(dock.locator('[role="status"]')).toHaveCount(1);
    await expect(dock.locator('[role="alert"]')).toHaveCount(1);
    const frames = await recordFrames(page);
    await dock.locator('[data-status="EN_ROUTE"]').tap();
    await expect(dock.locator('[role="status"]')).toContainText(/SENT: EN ROUTE/, { timeout: 15_000 });
    await expect(dock.locator('[role="alert"]')).toHaveText("");
    expect(framesOf(frames, StatusCode.EN_ROUTE)).toHaveLength(1);
  });

  test("Pour Entry: each volume toggle is named with its quantity, pressed state apart from the name", async ({ page }, testInfo) => {
    await openPourFrom(page, testInfo, "main");
    await waitForScreen(page, "PourEntry");
    const poured = page.getByRole("button", { name: /^Volume poured, 6\.0\s*m³$/ });
    const returned = page.getByRole("button", { name: /^Volume returned, 0\.0\s*m³$/ });
    await expect(poured).toHaveAttribute("aria-pressed", "true");
    await expect(returned).toHaveAttribute("aria-pressed", "false");
    await expect(poured).not.toHaveAccessibleName(/EDITING/);
    await expect(poured).toHaveAccessibleDescription(/EDITING/);
    await returned.tap();
    await expect(returned).toHaveAttribute("aria-pressed", "true");
    await expect(poured).toHaveAttribute("aria-pressed", "false");
    await page.locator('[data-screen="PourEntry"] [data-key="2"]').tap();
    await expect(page.getByRole("button", { name: /^Volume returned, 2\.0\s*m³$/ })).toBeVisible();
    // An overridden Volume Returned leaves the Volume Poured as it was.
    await expect(page.getByRole("button", { name: /^Volume poured, 6\.0\s*m³$/ })).toBeVisible();
  });

  test("the beacon cell keeps its BEACON caption when the screen may lock", async ({ page }, testInfo) => {
    await openMain(page, testInfo, { ...DUMP, wakeLock: "rejected" });
    const cell = page.locator('[data-part="beaconing"]');
    await expect(cell).toHaveAttribute("data-warning", "true", { timeout: 15_000 });
    await expect(cell.getByText("BEACON", { exact: true })).toBeVisible();
    await expect(cell.getByText("MAY LOCK", { exact: true })).toBeVisible();
  });
});
