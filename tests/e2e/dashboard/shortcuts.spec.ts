import { expect, test, type Page } from "@playwright/test";
import { fleetLabels, shortcutHelpLabels } from "../../../src/copy/terms";
import { SHORTCUTS } from "../../../src/ui/alerts/shortcuts";
import { checkAxe, themeFor } from "../helpers";
import { openConsole, TICKET_FIXTURE, type ConsoleHandle } from "../helpers/dashboard";

// Keyboard shortcuts (task 20.13; Req 46.8, 49.2, 49.3, 49.7, 50.2, 50.4, 50.8). The server is stubbed (helpers/dashboard.ts)
// with the operations data, so the Alert Area, the fleet table, the ticket list and the map all have content.
// Visual snapshots (Req 50.3-50.5): `help-overlay.png` and `focused-fleet.png` under __screenshots__/<project>/.

const BASEMAP_TIMEOUT = 60_000;

const panel = (page: Page, id: string) => page.locator(`[data-panel="${id}"]`);
const dialog = (page: Page) => page.getByRole("dialog");
const theme = (page: Page) => page.locator("html");
const alertRow = (page: Page, id: string) => panel(page, "alerts").locator(`li[data-alert-id="${id}"]`);
const gridRow = (page: Page, id: "fleet" | "tickets", index: number) =>
  panel(page, id).locator(`[role="grid"] [role="row"][data-index="${index}"]`);

async function open(page: Page, testInfo: Parameters<typeof openConsole>[1]): Promise<ConsoleHandle> {
  const handle = await openConsole(page, testInfo, { state: "ready", ops: true, ticketData: TICKET_FIXTURE });
  await expect(alertRow(page, "alert-4")).toBeVisible();
  await expect(gridRow(page, "fleet", 0)).toBeVisible();
  await expect(gridRow(page, "tickets", 0)).toBeVisible();
  return handle;
}

interface FocusInfo {
  panel: string | null;
  tag: string;
  focusVisible: boolean;
  outlineStyle: string;
  outlineWidth: number;
}

/** The focused element, the panel it is in, and whether it shows a focus ring (the map ring is drawn on its frame). */
async function focused(page: Page): Promise<FocusInfo> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    const ringEl = el.tagName === "CANVAS" ? (el.closest("[data-basemap]") as HTMLElement) : el;
    const cs = getComputedStyle(ringEl);
    return {
      panel: el.closest("[data-panel]")?.getAttribute("data-panel") ?? null,
      tag: el.tagName,
      focusVisible: el.matches(":focus-visible"),
      outlineStyle: cs.outlineStyle,
      outlineWidth: parseFloat(cs.outlineWidth),
    };
  });
}

async function expectRing(page: Page, panelId: string): Promise<void> {
  const f = await focused(page);
  expect(f.panel, "panel of the focused element").toBe(panelId);
  expect(f.focusVisible, "focus-visible").toBe(true);
  expect(f.outlineStyle, "outline style").toBe("solid");
  expect(f.outlineWidth, "outline width").toBeGreaterThanOrEqual(2);
}

const key = (page: Page, k: string) => page.keyboard.press(k);

test.describe("keyboard shortcuts", () => {
  test("1, 2, 3 and 4 move focus to the grid of the panel and show the focus ring", async ({ page }, testInfo) => {
    const external = await open(page, testInfo);
    await key(page, "1");
    await expect(alertRow(page, "alert-4")).toBeFocused();
    await expectRing(page, "alerts");

    await key(page, "2");
    await expect(gridRow(page, "fleet", 0)).toBeFocused();
    await expectRing(page, "fleet");

    await key(page, "3");
    await expect(gridRow(page, "tickets", 0)).toBeFocused();
    await expectRing(page, "tickets");

    await expect(panel(page, "map").locator("[data-basemap]")).toHaveAttribute("data-basemap", "ready", { timeout: BASEMAP_TIMEOUT });
    await key(page, "4");
    await expect(panel(page, "map").locator("canvas")).toBeFocused();
    await expectRing(page, "map");
    external.assertNone();
  });

  test("after 4 the arrow keys pan the map and + and - zoom it", async ({ page }, testInfo) => {
    await open(page, testInfo);
    const map = panel(page, "map").locator("[data-basemap]");
    await expect(map).toHaveAttribute("data-basemap", "ready", { timeout: BASEMAP_TIMEOUT });
    await key(page, "4");
    await expect(panel(page, "map").locator("canvas")).toBeFocused();
    const view = async () => {
      const zoom = Number(await map.getAttribute("data-zoom"));
      const [lng, lat] = (await map.getAttribute("data-center"))!.split(",").map(Number);
      return { zoom, lng: lng!, lat: lat! };
    };
    const start = await view();
    await key(page, "+");
    await expect.poll(async () => (await view()).zoom, { timeout: 10_000 }).toBeGreaterThan(start.zoom);
    const zoomed = await view();
    await key(page, "-");
    await expect.poll(async () => (await view()).zoom, { timeout: 10_000 }).toBeLessThan(zoomed.zoom);
    const before = await view();
    await key(page, "ArrowRight");
    await expect.poll(async () => (await view()).lng, { timeout: 10_000 }).toBeGreaterThan(before.lng);
    const east = await view();
    await key(page, "ArrowUp");
    await expect.poll(async () => (await view()).lat, { timeout: 10_000 }).toBeGreaterThan(east.lat);
  });

  test("/ focuses the fleet filter and the slash is not typed", async ({ page }, testInfo) => {
    await open(page, testInfo);
    const filter = page.getByRole("searchbox", { name: fleetLabels.filterLabel });
    await expect(filter).not.toBeFocused();
    await page.locator("body").press("/");
    await expect(filter).toBeFocused();
    await expect(filter).toHaveValue("");
  });

  test("N opens the new-ticket form", async ({ page }, testInfo) => {
    await open(page, testInfo);
    await key(page, "N");
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole("heading", { name: "NEW TICKET" })).toBeVisible();
    await key(page, "Escape");
    await expect(dialog(page)).toHaveCount(0);
  });

  test("A acknowledges the selected alert, and the top alert when none is selected", async ({ page }, testInfo) => {
    const handle = await open(page, testInfo);
    // The last row is selected with End. alert-3 is the Volume Review Alert, a server alert.
    await key(page, "1");
    await key(page, "End");
    await expect(alertRow(page, "alert-3")).toBeFocused();
    await key(page, "a");
    await expect.poll(() => handle.acked()).toEqual([3]);
    await expect(alertRow(page, "alert-3")).toHaveAttribute("data-status", "ACKNOWLEDGED");
    // Focus stays in the Alert Area, on a remaining alert, and the top alert is selected now.
    await expect(alertRow(page, "alert-4")).toBeFocused();
    await key(page, "A");
    await expect.poll(() => handle.acked()).toEqual([3, 4]);
    await expect(alertRow(page, "alert-4")).toHaveAttribute("data-status", "ACKNOWLEDGED");
  });

  test("D toggles the dark and light theme through the stored setting", async ({ page }, testInfo) => {
    await open(page, testInfo);
    const own = themeFor(testInfo);
    const other = own === "dash-dark" ? "dash-light" : "dash-dark";
    await key(page, "d");
    await expect(theme(page)).toHaveAttribute("data-theme", other);
    expect(await page.evaluate(() => localStorage.getItem("ghostlink_dash_theme"))).toBe(other);
    await key(page, "D");
    await expect(theme(page)).toHaveAttribute("data-theme", own);
    expect(await page.evaluate(() => localStorage.getItem("ghostlink_dash_theme"))).toBe(own);
  });

  test("? opens the help with every shortcut, and Esc closes it", async ({ page }, testInfo) => {
    await open(page, testInfo);
    await key(page, "?");
    const d = dialog(page);
    await expect(d.getByRole("heading", { name: "KEYBOARD SHORTCUTS" })).toBeVisible();
    const rows = d.locator("tbody tr");
    await expect(rows).toHaveCount(SHORTCUTS.length);
    for (const [i, s] of SHORTCUTS.entries()) {
      await expect(rows.nth(i).locator("kbd")).toHaveText(s.keys);
      await expect(rows.nth(i).locator("td").nth(1)).toHaveText(s.action);
    }
    await key(page, "Escape");
    await expect(d).toHaveCount(0);
    // The header button opens the same dialog.
    await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
    await expect(d).toBeVisible();
    await key(page, "Escape");
    await expect(d).toHaveCount(0);
  });

  test("single keys are ignored in an input, in a dialog and in the help", async ({ page }, testInfo) => {
    const handle = await open(page, testInfo);
    const own = themeFor(testInfo);
    const filter = page.getByRole("searchbox", { name: fleetLabels.filterLabel });
    await page.locator("body").press("/");
    await expect(filter).toBeFocused();
    for (const k of ["n", "a", "d", "1", "4", "?"]) await key(page, k);
    await expect(filter).toHaveValue("nad14?");
    await expect(filter).toBeFocused();
    await expect(dialog(page)).toHaveCount(0);
    await expect(theme(page)).toHaveAttribute("data-theme", own);
    expect(handle.acked()).toEqual([]);

    // A dialog is open: the form takes the keys and no second dialog opens.
    await filter.fill("");
    await filter.blur();
    await key(page, "N");
    await expect(dialog(page)).toHaveCount(1);
    for (const k of ["d", "?", "2"]) await key(page, k);
    await expect(dialog(page)).toHaveCount(1);
    await expect(dialog(page).getByRole("heading", { name: "NEW TICKET" })).toBeVisible();
    await expect(theme(page)).toHaveAttribute("data-theme", own);
    expect(await page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null)).toBe(true);
    await key(page, "Escape");
    await expect(dialog(page)).toHaveCount(0);

    // The help is a dialog too: D does not change the theme while it is open.
    await key(page, "?");
    await expect(dialog(page)).toBeVisible();
    await key(page, "d");
    await expect(theme(page)).toHaveAttribute("data-theme", own);
    await key(page, "Escape");
    await expect(dialog(page)).toHaveCount(0);
  });

  test("every grid moves with the arrows, Home and End and opens a row with Enter", async ({ page }, testInfo) => {
    await open(page, testInfo);
    // Fleet table.
    await key(page, "2");
    await key(page, "ArrowDown");
    await expect(gridRow(page, "fleet", 1)).toBeFocused();
    await key(page, "End");
    await expect(gridRow(page, "fleet", 9)).toBeFocused();
    await key(page, "ArrowUp");
    await expect(gridRow(page, "fleet", 8)).toBeFocused();
    await key(page, "Home");
    await expect(gridRow(page, "fleet", 0)).toBeFocused();
    // A fleet row has nothing to open, so Enter leaves focus where it is and opens no dialog.
    await key(page, "Enter");
    await expect(gridRow(page, "fleet", 0)).toBeFocused();
    await expect(dialog(page)).toHaveCount(0);

    // Alert Area: rows are in severity order. Enter on the Tonnage Review row opens its correction.
    await key(page, "1");
    await expect(alertRow(page, "alert-4")).toBeFocused();
    await key(page, "ArrowDown");
    await expect(alertRow(page, "no-contact-DUMP-05")).toBeFocused();
    await key(page, "End");
    await expect(alertRow(page, "alert-3")).toBeFocused();
    await key(page, "Home");
    await expect(alertRow(page, "alert-4")).toBeFocused();
    await alertRow(page, "alert-2").focus();
    await key(page, "Enter");
    await expect(dialog(page)).toBeVisible();
    await key(page, "Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(alertRow(page, "alert-2")).toBeFocused();

    // Ticket list: Enter opens the ticket detail.
    await key(page, "3");
    await key(page, "ArrowDown");
    await expect(gridRow(page, "tickets", 1)).toBeFocused();
    await key(page, "End");
    await key(page, "Home");
    await expect(gridRow(page, "tickets", 0)).toBeFocused();
    await key(page, "Enter");
    await expect(dialog(page)).toBeVisible();
    await key(page, "Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(gridRow(page, "tickets", 0)).toBeFocused();
  });

  test("axe finds no serious or critical violation in either theme, with a panel focused and the help open", async ({ page }, testInfo) => {
    const external = await open(page, testInfo);
    await key(page, "2");
    await expect(gridRow(page, "fleet", 0)).toBeFocused();
    await checkAxe(page);
    await key(page, "?");
    await expect(dialog(page)).toBeVisible();
    await checkAxe(page);
    await key(page, "Escape");
    await expect(dialog(page)).toHaveCount(0);

    const other = themeFor(testInfo) === "dash-dark" ? "dash-light" : "dash-dark";
    await key(page, "d");
    await expect(theme(page)).toHaveAttribute("data-theme", other);
    await key(page, "1");
    await expect(alertRow(page, "alert-4")).toBeFocused();
    await checkAxe(page);
    await key(page, "?");
    await expect(dialog(page)).toBeVisible();
    await checkAxe(page);
    await key(page, "Escape");
    external.assertNone();
  });

  // WCAG 2.1.4 Character Key Shortcuts (Req 49): the "Single-key shortcuts" switch in the help dialog.
  test("the single-key shortcuts switch turns the character keys off, survives a reload and turns them on", async ({ page }, testInfo) => {
    const external = await open(page, testInfo);
    const own = themeFor(testInfo);
    const header = page.getByRole("button", { name: "Keyboard shortcuts" });
    const toggle = dialog(page).getByRole("button", { name: new RegExp(shortcutHelpLabels.switchLabel) });
    const state = dialog(page).locator('[data-part="shortcut-state"]');

    // On by default.
    await key(page, "?");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(state).toHaveText("ON");
    await expect(dialog(page).locator('[data-part="shortcuts-off"]')).toHaveCount(0);

    // Turn it off in the dialog. The help table says so and the setting is stored.
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(state).toHaveText("OFF");
    await expect(dialog(page).locator('[data-part="shortcuts-off"]')).toHaveText(shortcutHelpLabels.offNotice);
    await expect(dialog(page).locator("tbody tr")).toHaveCount(SHORTCUTS.length);
    expect(await page.evaluate(() => localStorage.getItem("ghostlink_dash_shortcuts"))).toBe("off");
    await checkAxe(page); // axe with the dialog open and the shortcuts off
    await key(page, "Escape");
    await expect(dialog(page)).toHaveCount(0);

    // N, 1 and the other character keys do nothing. Esc still closes the dialog (checked above).
    await page.locator("body").press("n");
    await page.locator("body").press("1");
    await page.locator("body").press("?");
    await page.locator("body").press("d");
    await expect(dialog(page)).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement?.closest("[data-panel]") != null)).toBe(false);
    await expect(theme(page)).toHaveAttribute("data-theme", own);

    // The grid keys still work once a grid has focus by other means.
    await alertRow(page, "alert-4").focus();
    await key(page, "ArrowDown");
    await expect(alertRow(page, "no-contact-DUMP-05")).toBeFocused();
    await key(page, "End");
    await expect(alertRow(page, "alert-3")).toBeFocused();

    // Reload: still off. The header button opens the help, so the switch is always reachable.
    await page.reload();
    await expect(alertRow(page, "alert-4")).toBeVisible();
    await expect(gridRow(page, "tickets", 0)).toBeVisible();
    await page.locator("body").press("n");
    await expect(dialog(page)).toHaveCount(0);
    await header.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(state).toHaveText("OFF");

    // Turn it on: N opens the ticket form again.
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(state).toHaveText("ON");
    await checkAxe(page); // axe with the dialog open and the shortcuts on
    await key(page, "Escape");
    await expect(dialog(page)).toHaveCount(0);
    await page.locator("body").press("n");
    await expect(dialog(page).getByRole("heading", { name: "NEW TICKET" })).toBeVisible();
    external.assertNone();
  });

  test("visual regression: the help overlay and a focused panel", async ({ page }, testInfo) => {
    await open(page, testInfo);
    await key(page, "2");
    await expect(gridRow(page, "fleet", 0)).toBeFocused();
    await expect(panel(page, "fleet")).toHaveScreenshot("focused-fleet.png");
    await key(page, "?");
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).toHaveScreenshot("help-overlay.png");
  });
});
