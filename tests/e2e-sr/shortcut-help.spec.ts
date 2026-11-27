import { shortcutHelpLabels } from "../../src/copy/terms";
import { waitForConsole } from "../e2e/helpers/dashboard";
import {
  browseMode, dialogOf, expect, expectInOrder, expectItem, expectSaid, focusBrowser, focusMode, heard, heardPage, key, openDash,
  said, test, type Nvda,
} from "./helpers";

// ShortcutHelp section (3.6) of docs/screen-reader-pass.md, run with NVDA (UI-49.1, Req 49.1, WCAG 2.1.4).

test.describe.configure({ timeout: 9 * 60_000 });
test.use({ nvdaStartOptions: { capture: true } });

const toTop = (nvda: Nvda) => nvda.press("Control+Home");

test("SH-1 to SH-9: shortcut help, the single-key switch and the screen reader note", async ({ page, nvda }, testInfo) => {
  await openDash(page, testInfo, nvda);
  const helpButton = page.getByRole("banner").getByRole("button", { name: "Keyboard shortcuts", exact: true });
  await focusMode(page, nvda);

  // SH-1
  await heardPage(nvda, "SH-1 focus", () => helpButton.focus());
  const opened = await key(nvda, "SH-1 Enter", "Enter", 1500);
  expectItem("SH-1 dialog", opened, /KEYBOARD SHORTCUTS, dialog/);
  expectSaid("SH-1 description", opened, /Single keys are ignored while a field or dialog has focus\./);
  expectSaid("SH-1 focus", opened, /Close, button/);

  // SH-1a
  const toggle = await key(nvda, "SH-1a Tab", "Tab");
  expectItem("SH-1a", toggle, /Single-key shortcuts/, /ON/, /toggle button/, /pressed/);
  expect.soft(said(toggle), "SH-1a: on means pressed, not not pressed").not.toMatch(/not pressed/);

  // SH-2, SH-3, SH-6 text: browse mode.
  await browseMode(page, nvda);
  const table = await heard(nvda, "SH-2 SH-3 read", async () => {
    await toTop(nvda);
    for (let i = 0; i < 34; i += 1) await nvda.next();
  }, 1000);
  expectSaid("SH-2 table", table, /table, with 13 rows and 2 columns/);
  // The headers are "Key" and "Action" in the markup and drawn in capitals by CSS. Chrome exposes the drawn text, so NVDA
  // says "KEY" and "ACTION".
  expectSaid("SH-2 headers", table, /row 1, column 1, KEY/);
  expectSaid("SH-2 headers", table, /column 2, ACTION/);
  // At NVDA's default symbol level ("some") the "?" key cell is silent and "/" is spoken as "slash".
  expectSaid("SH-3 slash", table, /KEY, column 1, slash/);
  expectInOrder("SH-3 rows", table, [
    /Focus the Alert Area/, /Focus the fleet table/, /Focus the ticket list/, /Focus the map \(then arrow keys pan, (\+|plus) and (-|minus|dash) zoom\)/,
    /New ticket/, /Acknowledge the selected alert/, /Toggle dark and light theme/, /Focus the fleet filter/,
    /Open the shortcut help overlay/, /Close the dialog or overlay/, /Move through and open rows in the focused grid/,
  ]);
  expectSaid("SH-6 note", table, /Screen reader users: NVDA keeps these keys for its own navigation in browse mode\. Press NVDA (\+|plus) ?Space to switch to focus mode, or move with Tab and the arrow keys inside the alert, fleet and ticket grids\. Every shortcut also has a button or field on the page\./);

  // SH-4: D while the dialog is open does nothing.
  await focusMode(page, nvda);
  const themeBefore = await page.locator("html").getAttribute("data-theme");
  await key(nvda, "SH-4 D", "d");
  await expect.soft(page.locator("html"), "SH-4: the theme does not change").toHaveAttribute("data-theme", themeBefore ?? "dash-dark");
  await expect.soft(dialogOf(page)).toBeVisible();

  // SH-7: Space on the switch.
  await heardPage(nvda, "SH-7 focus", () => dialogOf(page).getByRole("button", { name: /Single-key shortcuts/ }).focus());
  const off = await key(nvda, "SH-7 Space", "Space", 1000);
  // NVDA reports only the changed state of the focused toggle ("not pressed"). NVDA+Tab then reads its name and state.
  expectSaid("SH-7 not pressed", off, /not pressed/);
  const offFocus = await heard(nvda, "SH-7 NVDA+Tab", () => nvda.perform(nvda.keyboardCommands.reportCurrentFocus));
  expectItem("SH-7", offFocus, /Single-key shortcuts OFF/, /toggle button/, /not pressed/);
  await browseMode(page, nvda);
  const caption = await heard(nvda, "SH-7 caption", async () => {
    await toTop(nvda);
    await nvda.perform(nvda.keyboardCommands.moveToNextTable);
  }, 1000);
  expectSaid("SH-7 caption", caption, new RegExp(shortcutHelpLabels.offNotice.slice(0, 40).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));

  // SH-5 (button case) and SH-8: Esc closes, focus returns to the header button; the single keys then do nothing.
  await focusMode(page, nvda);
  const closed = await key(nvda, "SH-5 Esc", "Escape", 1000);
  await expect.soft(dialogOf(page)).toHaveCount(0);
  expectItem("SH-5 return", closed, /Keyboard shortcuts, button/);
  await expect.soft(helpButton).toBeFocused();
  await focusMode(page, nvda);
  for (const k of ["n", "1", "d"]) await key(nvda, `SH-8 ${k}`, k);
  await heard(nvda, "SH-8 ?", () => nvda.type("?", { capture: true }));
  await expect.soft(dialogOf(page), "SH-8: no ticket form, no help").toHaveCount(0);
  await expect.soft(page.locator("html"), "SH-8: no theme change").toHaveAttribute("data-theme", themeBefore ?? "dash-dark");
  await expect.soft(helpButton, "SH-8: 1 does not move focus").toBeFocused();
  // The grid keys still work.
  await heardPage(nvda, "SH-8 row", () => page.locator('[data-panel="fleet"] [role="grid"] [role="row"][tabindex="0"]').first().focus());
  const down = await key(nvda, "SH-8 ArrowDown", "ArrowDown");
  expectItem("SH-8 grid", down, /MIX-01 ARRIVED ON SITE/, /row/);

  // SH-9: reload, the switch is still off. Turn it on, Esc, then N opens NEW TICKET.
  await page.reload();
  await waitForConsole(page);
  await focusBrowser(page, nvda);
  await focusMode(page, nvda);
  await heardPage(nvda, "SH-9 focus", () => helpButton.focus());
  await key(nvda, "SH-9 open", "Enter", 1500);
  const stillOff = await key(nvda, "SH-9 Tab", "Tab");
  expectItem("SH-9 still off", stillOff, /Single-key shortcuts/, /OFF/, /not pressed/);
  const on = await key(nvda, "SH-9 Space", "Space", 1000);
  expectItem("SH-9 on state", on, /^pressed$/);
  const onFocus = await heard(nvda, "SH-9 NVDA+Tab", () => nvda.perform(nvda.keyboardCommands.reportCurrentFocus));
  expectItem("SH-9 on", onFocus, /Single-key shortcuts ON/, /toggle button/, /pressed/);
  await key(nvda, "SH-9 Esc", "Escape", 1000);
  const form = await key(nvda, "SH-9 N", "n", 2000);
  expectItem("SH-9 form", form, /NEW TICKET, dialog/);
  await key(nvda, "SH-9 close form", "Escape", 1000);

  // SH-5 (? case): ? on a grid row opens the help, Esc returns focus to that row.
  const row = page.locator('[data-panel="fleet"] [role="grid"] [role="row"][tabindex="0"]').first();
  await heardPage(nvda, "SH-5 row", () => row.focus());
  await focusMode(page, nvda);
  const help = await heard(nvda, "SH-5 ?", () => nvda.type("?", { capture: true }), 1500);
  expectSaid("SH-5 opened by ?", help, /KEYBOARD SHORTCUTS, dialog/);
  await expect.soft(dialogOf(page)).toBeVisible();
  const back = await key(nvda, "SH-5 Esc from ?", "Escape", 1000);
  expectItem("SH-5 row return", back, /DUMP-05 NO CONTACT/, /row/);
  await expect.soft(row).toBeFocused();

  // SH-6 check: in browse mode 2 is NVDA's heading key; in focus mode 2 focuses the fleet table.
  await heardPage(nvda, "SH-6 blur", () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()));
  await browseMode(page, nvda);
  await toTop(nvda);
  const browse2 = await key(nvda, "SH-6 browse 2", "2");
  expectSaid("SH-6 browse", browse2, /heading, level 2/);
  await expect.soft(page.locator('[data-panel="fleet"] [role="grid"] [role="row"]:focus')).toHaveCount(0);
  await focusMode(page, nvda);
  const focus2 = await key(nvda, "SH-6 focus 2", "2");
  expectItem("SH-6 focus", focus2, /DUMP-05 NO CONTACT/, /row/);
  await expect.soft(row).toBeFocused();
});
