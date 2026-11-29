import type { Page } from "@playwright/test";
import {
  alertsPanel, browseMode, dialogOf, expect, expectItem, expectSaid, focusMode, heard, heardPage, key, openDash, said, tabUntil,
  test, type Nvda,
} from "./helpers";

// VolumeCorrectionDialog (3.4) and TonnageCorrectionDialog (3.5) sections of docs/screen-reader-pass.md, run with NVDA
// (UI-49.1, Req 49.1). The first POST of each kind fails with 503 (stub in `openDash`), the retry succeeds.

test.describe.configure({ timeout: 9 * 60_000 });
test.use({ nvdaStartOptions: { capture: true } });

const alertRow = (page: Page, id: string) => alertsPanel(page).locator(`li[data-alert-id="${id}"]`);
const toTop = (nvda: Nvda) => nvda.press("Control+Home");

test("VC-1 to VC-8: volume correction from the Volume Review alert", async ({ page, nvda }, testInfo) => {
  const dash = await openDash(page, testInfo, nvda);
  await focusMode(page, nvda);

  // VC-1: the alert row and its buttons.
  const row = await heardPage(nvda, "VC-1 row", () => alertRow(page, "alert-3").focus());
  expectSaid("VC-1 name", row, /Warning alert, \d+ min\. VOLUME REVIEW MIX-01\. Ticket 10482: ordered 6\.0 m superscript 3 ?, poured 5\.0 m superscript 3 ?, returned 2\.0 m superscript 3 ?, tolerance 0\.5 m superscript 3 ?\. Poured plus returned is above the ticket volume by more than the tolerance\. Correct the volumes\./);
  const open = await key(nvda, "VC-1 Tab 1", "Tab");
  expectItem("VC-1 open", open, /Open: Volume review MIX-01, button/);
  const ack = await key(nvda, "VC-1 Tab 2", "Tab");
  expectItem("VC-1 ack", ack, /Acknowledge: Volume review MIX-01, button/);
  await nvda.press("Shift+Tab");

  // VC-2: OPEN.
  const opened = await key(nvda, "VC-2 Enter", "Enter", 2000);
  expectItem("VC-2 dialog", opened, /CORRECT VOLUMES, dialog/);
  expectSaid("VC-2 description", opened, /Ticket 10482 of MIX-01\. Ordered 6\.0 m superscript 3 ?, tolerance 0\.5 m superscript 3 ?\. It (is now poured 5\.0 m superscript 3 ?, returned 1\.0 m superscript 3 ?|has no pour record yet)\./);
  expectSaid("VC-2 focus", opened, /Close, button/);
  const d = dialogOf(page);
  await expect.soft(d.getByLabel("NEW VOLUME POURED")).toBeVisible({ timeout: 20_000 });

  // VC-3: Tab through the fields.
  const fields = await tabUntil(nvda, "VC-3", /APPLY, button/, 12);
  expectItem("VC-3 poured", fields, /NEW VOLUME POURED, edit/, /Unit: cubic metres/, /In steps of 0\.1 m superscript 3/);
  expectItem("VC-3 returned", fields, /NEW VOLUME RETURNED, edit/, /Unit: cubic metres/, /Enter 0\.0 m superscript 3 ?when nothing came back\./);
  expectItem("VC-3 reason", fields, /RETURN REASON, combo box/);
  expectItem("VC-3 dispatcher", fields, /DISPATCHER NAME, edit/);
  expectItem("VC-3 cancel", fields, /CANCEL, button/);
  expectItem("VC-3 apply", fields, /APPLY, button/);
  const pouredValue = await d.getByLabel("NEW VOLUME POURED").inputValue();
  const reasonText = await d.getByRole("combobox", { name: "RETURN REASON" }).textContent();
  console.log(`[VC-3] values in the DOM: poured "${pouredValue}", reason "${reasonText}"`);

  // VC-4: poured 7.0, returned 0.0, no name (setup by Playwright), then APPLY by NVDA.
  await d.getByLabel("NEW VOLUME POURED").fill("7.0");
  await d.getByLabel("NEW VOLUME RETURNED").fill("0.0");
  await d.getByLabel("DISPATCHER NAME").fill("");
  await heardPage(nvda, "VC-4 focus apply", () => d.getByRole("button", { name: "APPLY", exact: true }).focus());
  const invalid = await key(nvda, "VC-4", "Enter", 2000);
  expectSaid("VC-4 invalid", invalid, /invalid entry/);
  expectSaid("VC-4 sum", invalid, /Poured 7\.0 m superscript 3 ?plus returned 0\.0 m superscript 3 ?is above the ticket volume plus tolerance of 6\.5 m superscript 3 ?\. Lower one of the volumes\./);
  expectSaid("VC-4 name", invalid, /Dispatcher name is empty\. Enter the name of the dispatcher who corrects the volumes\./);
  const times = said(invalid).match(/is above the ticket volume plus tolerance/g)?.length ?? 0;
  console.log(`[VC-4] the sum message was spoken ${times} time(s)`);
  expect.soft(times, "VC-4: the message of the focused field is spoken once").toBe(1);

  // VC-5: valid values, first POST fails with 503.
  await d.getByLabel("NEW VOLUME POURED").fill("5.0");
  await d.getByLabel("NEW VOLUME RETURNED").fill("1.0");
  await d.getByLabel("DISPATCHER NAME").fill("A. Ramdeen");
  await heardPage(nvda, "VC-5 focus apply", () => d.getByRole("button", { name: "APPLY", exact: true }).focus());
  const failed = await key(nvda, "VC-5", "Enter", 2500);
  expectSaid("VC-5 alert", failed, /Ticket 10482 volumes were not corrected\. The database is unavailable\. Press APPLY to retry\. The same Correction ID is sent, so a repeat cannot apply twice\./);
  await expect.soft(d.getByRole("button", { name: "APPLY", exact: true }), "VC-5: focus stays on APPLY").toBeFocused();
  expect.soft(dash.posts.volume, "VC-5: one POST").toBe(1);

  // VC-6: APPLY again, the retry succeeds and focus returns to OPEN.
  await heardPage(nvda, "VC-6 focus apply", () => d.getByRole("button", { name: "APPLY", exact: true }).focus());
  const applied = await key(nvda, "VC-6", "Enter", 2500);
  await expect.soft(dialogOf(page)).toHaveCount(0);
  expectSaid("VC-6 focus back", applied, /Open: Volume review MIX-01/);
  await expect.soft(alertRow(page, "alert-3").getByRole("button", { name: /^Open: Volume review MIX-01/ })).toBeFocused();
  expect.soft(dash.posts.volume, "VC-6: two POSTs").toBe(2);

  // VC-7: reopen and CANCEL.
  await key(nvda, "VC-7 open", "Enter", 2000);
  await expect.soft(dialogOf(page)).toBeVisible();
  await heardPage(nvda, "VC-7 focus cancel", () => dialogOf(page).getByRole("button", { name: "CANCEL", exact: true }).focus());
  const cancelled = await key(nvda, "VC-7 Enter", "Enter", 1500);
  await expect.soft(dialogOf(page)).toHaveCount(0);
  expectSaid("VC-7 focus back", cancelled, /Open: Volume review MIX-01/);
  expect.soft(dash.posts.volume, "VC-7: nothing sent").toBe(2);

  // VC-8: Tab cycles inside the dialog, and browse mode does not reach the console.
  await key(nvda, "VC-8 open", "Enter", 2000);
  const cycle = await tabUntil(nvda, "VC-8 cycle", /Close, button/, 14);
  expect.soft(said(cycle), "VC-8: Tab stays in the dialog").not.toMatch(/Acknowledge:|FILTER|LISTEN/);
  expectItem("VC-8 wraps", cycle, /Close, button/);
  await browseMode(page, nvda);
  const behind = await heard(nvda, "VC-8 browse", async () => {
    await toTop(nvda);
    for (let i = 0; i < 5; i += 1) await nvda.nextLandmark();
  }, 800);
  expect.soft(said(behind), "VC-8: console landmarks are not reachable").not.toMatch(/FLEET, region|Dispatch console, main landmark/);
});

test("TC-1 to TC-7: haul volume correction from the alert and from the HAULS tab", async ({ page, nvda }, testInfo) => {
  const dash = await openDash(page, testInfo, nvda);
  await focusMode(page, nvda);

  // TC-1
  const row = await heardPage(nvda, "TC-1 row", () => alertRow(page, "alert-2").focus());
  expectSaid("TC-1 name", row, /Warning alert, \d+ min\. HAUL REVIEW DUMP-01\. Reported 35\.0 yd\S{0,3} is outside the vehicle class bounds\. Bounds are 5\.0 yd\S{0,3} to 30\.0 yd\S{0,3}\. Correct the haul entry\./);
  const open = await key(nvda, "TC-1 Tab 1", "Tab");
  expectItem("TC-1 open", open, /Open: Haul review DUMP-01, button/);
  const ack = await key(nvda, "TC-1 Tab 2", "Tab");
  expectItem("TC-1 ack", ack, /Acknowledge: Haul review DUMP-01, button/);
  await nvda.press("Shift+Tab");

  // TC-2
  const opened = await key(nvda, "TC-2 Enter", "Enter", 2000);
  expectItem("TC-2 dialog", opened, /CORRECT HAUL VOLUME, dialog/);
  expectSaid("TC-2 description", opened, /Entry 2 of DUMP-01\. It is now 20\.0 yd\S{0,3}\. The stockpile of the plant changes by the difference\./);
  expectSaid("TC-2 focus", opened, /Close, button/);
  const d = dialogOf(page);

  // TC-3
  const fields = await tabUntil(nvda, "TC-3", /APPLY, button/, 8);
  expectItem("TC-3 haul volume", fields, /NEW HAUL VOLUME, edit/, /Unit: cubic yards/, /5\.0 yd\S{0,3} to 30\.0 yd\S{0,3} in steps of 0\.1 yd\S{0,3}\./, /20\.0/);
  expectItem("TC-3 dispatcher", fields, /DISPATCHER NAME, edit/);
  expectItem("TC-3 cancel", fields, /CANCEL, button/);
  expectItem("TC-3 apply", fields, /APPLY, button/);

  // TC-4: 18.55 and no name.
  await d.getByLabel("NEW HAUL VOLUME").fill("18.55");
  await d.getByLabel("DISPATCHER NAME").fill("");
  await heardPage(nvda, "TC-4 focus apply", () => d.getByRole("button", { name: "APPLY", exact: true }).focus());
  const invalid = await key(nvda, "TC-4", "Enter", 2000);
  expectItem("TC-4 focus", invalid, /NEW HAUL VOLUME, edit/, /invalid entry/);
  expectSaid("TC-4 haul volume", invalid, /0\.1/);
  expectSaid("TC-4 name", invalid, /Dispatcher name is empty\./);
  await expect.soft(d.getByLabel("NEW HAUL VOLUME")).toBeFocused();
  const volumeMessage = (await d.getByLabel("NEW HAUL VOLUME").getAttribute("aria-describedby"))?.split(" ").pop();
  const messageText = volumeMessage ? await page.locator(`[id="${volumeMessage}"]`).innerText() : "";
  const head = messageText.replace(/\u00A0/g, " ").trim().slice(0, 25);
  const times = head ? said(invalid).split(head).length - 1 : 0;
  console.log(`[TC-4] haul volume message "${messageText.trim()}" was spoken ${times} time(s)`);
  expect.soft(times, "TC-4: the message of the focused field is spoken once").toBe(1);

  // TC-5: 18.5, name, first POST fails.
  await d.getByLabel("NEW HAUL VOLUME").fill("18.5");
  await d.getByLabel("DISPATCHER NAME").fill("A. Ramdeen");
  await heardPage(nvda, "TC-5 focus apply", () => d.getByRole("button", { name: "APPLY", exact: true }).focus());
  const failed = await key(nvda, "TC-5", "Enter", 2500);
  expectSaid("TC-5 alert", failed, /Haul entry 2 was not corrected\. The database is unavailable\. Press APPLY to retry\./);
  await expect.soft(d.getByRole("button", { name: "APPLY", exact: true }), "TC-5: focus stays on APPLY").toBeFocused();

  // TC-6: retry succeeds, focus returns to OPEN.
  await heardPage(nvda, "TC-6 focus apply", () => d.getByRole("button", { name: "APPLY", exact: true }).focus());
  const applied = await key(nvda, "TC-6", "Enter", 2500);
  await expect.soft(dialogOf(page)).toHaveCount(0);
  expectSaid("TC-6 focus back", applied, /Open: Haul review DUMP-01/);
  expect.soft(dash.posts.tonnage, "TC-6: two POSTs").toBe(2);

  // TC-7: from the HAULS tab, CANCEL returns to the row's CORRECT button.
  await heardPage(nvda, "TC-7 tab", () => page.getByRole("tab", { name: "HAULS", exact: true }).focus());
  await key(nvda, "TC-7 select tab", "Enter");
  const correct = await heardPage(nvda, "TC-7 focus correct", () => page.getByRole("button", { name: "CORRECT entry 2 of DUMP-01", exact: true }).focus());
  expectItem("TC-7 button", correct, /CORRECT entry 2 of DUMP-01, button/);
  await expect.soft(page.getByRole("button", { name: "CORRECT entry 2 of DUMP-01", exact: true })).toHaveText("CORRECT");
  await key(nvda, "TC-7 open", "Enter", 2000);
  await expect.soft(dialogOf(page)).toBeVisible();
  await heardPage(nvda, "TC-7 focus cancel", () => dialogOf(page).getByRole("button", { name: "CANCEL", exact: true }).focus());
  const cancelled = await key(nvda, "TC-7 cancel", "Enter", 1500);
  await expect.soft(dialogOf(page)).toHaveCount(0);
  expectItem("TC-7 focus back", cancelled, /CORRECT entry 2 of DUMP-01, button/);
});
