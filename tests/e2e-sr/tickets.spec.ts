import type { Page } from "@playwright/test";
import {
  browseMode, delay, dialogOf, expect, expectInOrder, expectItem, expectSaid, focusMode, heard, heardPage, key, openDash, said,
  tabUntil, test, type Nvda,
} from "./helpers";

// TicketForm (3.2) and TicketDetail (3.3) sections of docs/screen-reader-pass.md, run with NVDA (UI-49.1, Req 49.1).
// The dialogs are opened and driven with NVDA's keys in focus mode. Field values that are only setup for a later step are
// filled by Playwright; the step under test (the key press and what NVDA says) is NVDA's.

test.describe.configure({ timeout: 9 * 60_000 });
test.use({ nvdaStartOptions: { capture: true } });

const tickets = (page: Page) => page.locator('[data-panel="tickets"]');
const toTop = (nvda: Nvda) => nvda.press("Control+Home");

async function focusButton(page: Page, nvda: Nvda, id: string, name: string): Promise<string[]> {
  return heardPage(nvda, id, () => tickets(page).getByRole("button", { name, exact: true }).first().focus());
}

test("TF-1 to TF-9: new ticket form", async ({ page, nvda }, testInfo) => {
  await openDash(page, testInfo, nvda);
  await focusMode(page, nvda);

  // TF-1
  await focusButton(page, nvda, "TF-1 focus", "NEW TICKET");
  const opened = await key(nvda, "TF-1 Enter", "Enter");
  expectItem("TF-1 dialog", opened, /NEW TICKET, dialog/);
  expectSaid("TF-1 description", opened, /Create a delivery ticket\. It is sent to the driver when saved\./);
  expectSaid("TF-1 focus", opened, /Close, button/);
  const d = dialogOf(page);
  await expect.soft(d.getByRole("heading", { level: 2, name: "NEW TICKET" })).toBeVisible();
  await expect.soft(d.getByLabel("Ticket ID", { exact: true })).toBeVisible({ timeout: 20_000 });

  // TF-2: Tab through the fields.
  const fields = await tabUntil(nvda, "TF-2", /CREATE TICKET/, 20);
  expectItem("TF-2 Ticket ID", fields, /Ticket ID, edit/, /Leave blank to assign the next ID\./);
  expectItem("TF-2 Call sign", fields, /Call sign, combo box/);
  expectItem("TF-2 Customer", fields, /Customer, edit/);
  expectItem("TF-2 Job site", fields, /Job site, edit/);
  expectItem("TF-2 latitude", fields, /Site latitude, edit/, /Unit: degrees/);
  expectItem("TF-2 longitude", fields, /Site longitude, edit/, /Unit: degrees/);
  expectItem("TF-2 Mix design", fields, /Mix design, edit/);
  expectItem("TF-2 Volume", fields, /Volume, edit/, /Unit: cubic metres/);
  expectItem("TF-2 Batch time", fields, /Batch time, edit/, /YYYY-MM-DD HH:mm, 24-hour, Port of Spain time\./, /\d{4}-\d\d-\d\d \d\d:\d\d/);
  expectItem("TF-2 Batching plant", fields, /Batching plant, combo box/, /None/);
  expectItem("TF-2 Notes", fields, /Notes \(optional\), edit/);
  expectItem("TF-2 CLOSE", fields, /CLOSE, button/);
  expectItem("TF-2 CREATE", fields, /CREATE TICKET, button/);
  expectInOrder("TF-2 order", fields, [
    /Ticket ID/, /Call sign/, /Customer/, /Job site/, /Site latitude/, /Site longitude/, /Mix design/, /Volume/, /Batch time/,
    /Batching plant/, /Notes/, /CLOSE/, /CREATE TICKET/,
  ]);
  // The visible suffixes are hidden from the reader, so the unit is spoken once.
  expect.soft(said(fields), "TF-2: the suffix deg is not spoken").not.toMatch(/\bdeg\b/);

  // TF-4: CREATE TICKET with the form empty (focus is on it after TF-2).
  const empty = await key(nvda, "TF-4", "Enter", 1500);
  expectItem("TF-4 focus", empty, /Call sign, combo box/, /invalid/i);
  expectSaid("TF-4 alert", empty, /Target call sign\s*("")?\s*is not a provisioned ready-mix call sign\. Choose a ready-mix truck\./);
  const times = said(empty).match(/is not a provisioned ready-mix call sign/g)?.length ?? 0;
  console.log(`[TF-4] the call sign message was spoken ${times} time(s)`);
  expect.soft(times, "TF-4: the message of the focused field is spoken once").toBe(1);
  await expect.soft(d.getByRole("combobox", { name: "Call sign" })).toBeFocused();

  // TF-3: open the call sign list (focus is on the combo box after TF-4).
  const list = await key(nvda, "TF-3 open", "Enter", 5000);
  expectSaid("TF-3 MIX-01", list, /MIX-01/);
  const options = await page.getByRole("option").allTextContents();
  console.log(`[TF-3] options in the DOM: ${JSON.stringify(options)}`);
  const next = await key(nvda, "TF-3 Down", "ArrowDown");
  expectSaid("TF-3 MIX-02", next, /MIX-02/);
  await nvda.press("ArrowUp");
  // TF-5: choose MIX-01, then CREATE TICKET.
  const chosen = await key(nvda, "TF-5 choose", "Enter");
  expectSaid("TF-5 chosen", chosen, /MIX-01/);
  await heardPage(nvda, "TF-5 focus create", () => d.getByRole("button", { name: "CREATE TICKET", exact: true }).focus());
  const noCustomer = await key(nvda, "TF-5", "Enter", 6000);
  expectItem("TF-5 focus", noCustomer, /Customer, edit/, /invalid/i);
  expectSaid("TF-5 alert", noCustomer, /Customer name is empty\. Enter a customer name\./);

  // TF-6: every field filled except a bad batch time (setup by Playwright).
  await d.getByLabel("Ticket ID", { exact: true }).fill("10482");
  await d.getByLabel("Customer", { exact: true }).fill("Kamal Construction");
  await d.getByLabel("Job site", { exact: true }).fill("Arima");
  await d.getByLabel("Site latitude", { exact: true }).fill("10.6373");
  await d.getByLabel("Site longitude", { exact: true }).fill("-61.2819");
  await d.getByLabel("Mix design", { exact: true }).fill("C25");
  await d.getByLabel("Volume", { exact: true }).fill("6.0");
  const batch = d.getByLabel("Batch time", { exact: true });
  const goodBatch = await batch.inputValue();
  await batch.fill("tomorrow");
  await d.getByLabel("Notes (optional)", { exact: true }).fill("Gate B. Call the site foreman 30 min before arrival.");
  await heardPage(nvda, "TF-6 focus create", () => d.getByRole("button", { name: "CREATE TICKET", exact: true }).focus());
  const badTime = await key(nvda, "TF-6", "Enter", 6000);
  expectItem("TF-6 focus", badTime, /Batch time, edit/, /invalid/i);
  expectSaid("TF-6 alert", badTime, /Batch time is not a valid time\. Enter the date and time as YYYY-MM-DD HH:mm in 24-hour Port of Spain time\./);

  // TF-7: fix the batch time. The server has no database, so the save fails with a general error.
  await batch.fill(goodBatch);
  const createButton = d.getByRole("button", { name: /CREATE TICKET|SAVING/ });
  await heardPage(nvda, "TF-7 focus create", () => createButton.focus());
  const saved = await key(nvda, "TF-7", "Enter", 8000);
  const general = await d.locator('p[role="alert"]').allTextContents();
  console.log(`[TF-7] general error in the DOM: ${JSON.stringify(general)}`);
  expect.soft(general.length, "TF-7: a general error is shown").toBeGreaterThan(0);
  if (general.length) expectSaid("TF-7 alert", saved, new RegExp(general[general.length - 1]!.trim().slice(0, 30).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  await expect.soft(d.getByRole("button", { name: "CREATE TICKET", exact: true }), "TF-7: focus stays on the button").toBeFocused();

  // TF-8: Tab past CREATE TICKET wraps to Close.
  const wrap = await heard(nvda, "TF-8 Tab", () => nvda.press("Tab"));
  expectItem("TF-8", wrap, /Close, button/);
  // In browse mode the console behind is not reachable: NVDA's document ends at the dialog.
  await browseMode(page, nvda);
  const behind = await heard(nvda, "TF-8 browse", async () => {
    await toTop(nvda);
    for (let i = 0; i < 6; i += 1) await nvda.nextLandmark();
  }, 800);
  expect.soft(said(behind), "TF-8: the console landmarks are not reachable from the dialog").not.toMatch(/FLEET, region|Dispatch console, main landmark/);

  // TF-9: Esc closes and focus returns to NEW TICKET.
  await focusMode(page, nvda);
  await heardPage(nvda, "TF-9 focus close", () => d.getByRole("button", { name: "Close", exact: true }).first().focus());
  const closed = await key(nvda, "TF-9 Esc", "Escape", 5000);
  await expect.soft(dialogOf(page)).toHaveCount(0);
  expectItem("TF-9", closed, /NEW TICKET, button/);
  await expect.soft(tickets(page).getByRole("button", { name: "NEW TICKET", exact: true })).toBeFocused();
});

test("TF-10: edit ticket form", async ({ page, nvda }, testInfo) => {
  await openDash(page, testInfo, nvda);
  await focusMode(page, nvda);
  await focusButton(page, nvda, "TF-10 focus actions", "Actions for ticket 10490");
  await key(nvda, "TF-10 menu", "Enter");
  const opened = await key(nvda, "TF-10 Edit", "Enter", 6000);
  expectItem("TF-10 dialog", opened, /EDIT TICKET 10490, dialog/);
  expectSaid("TF-10 description", opened, /Ticket 10490 is at revision 1\. Saving stores revision 2 and sends it again\./);
  const d = dialogOf(page);
  await expect.soft(d.getByLabel("Ticket ID", { exact: true })).toBeDisabled({ timeout: 20_000 });
  const fields = await tabUntil(nvda, "TF-10 Tab", /SAVE CHANGES/, 20);
  expectItem("TF-10 save", fields, /SAVE CHANGES, button/);
  // A disabled field is not a Tab stop, so NVDA reads it in browse mode, as "unavailable".
  await browseMode(page, nvda);
  const ticketId = await heard(nvda, "TF-10 Ticket ID", async () => {
    await toTop(nvda);
    for (let i = 0; i < 8; i += 1) await nvda.next();
  }, 800);
  // NVDA reads the label and the field as two lines in browse mode: "Ticket ID", then "edit, unavailable, 10490".
  expectSaid("TF-10 dimmed", ticketId, /Ticket ID edit, unavailable, 10490/);
  await focusMode(page, nvda);
  await heardPage(nvda, "TF-10 focus close", () => d.getByRole("button", { name: "Close", exact: true }).first().focus());
  const closed = await key(nvda, "TF-10 Esc", "Escape");
  expectSaid("TF-10 return", closed, /Actions for ticket 10490/);
  await expect.soft(tickets(page).getByRole("button", { name: "Actions for ticket 10490", exact: true })).toBeFocused();
});

test("TD-1 to TD-10: ticket detail", async ({ page, nvda }, testInfo) => {
  const { handle } = await openDash(page, testInfo, nvda);
  await focusMode(page, nvda);

  // TD-1
  await focusButton(page, nvda, "TD-1 focus", "Open ticket 10482");
  const opened = await key(nvda, "TD-1 Enter", "Enter", 6000);
  expectItem("TD-1 dialog", opened, /TICKET 10482, dialog/);
  expectSaid("TD-1 description", opened, /Ticket 10482 for Maharaj Homes at Couva Pour Site, call sign MIX-01\./);
  expectSaid("TD-1 focus", opened, /Close, button/);
  const d = dialogOf(page);
  await expect.soft(d.getByRole("heading", { level: 2, name: "TICKET 10482" })).toBeVisible();
  await expect.soft(d.getByRole("region", { name: "Delivery attempts" }).getByRole("table")).toBeVisible({ timeout: 20_000 });
  await delay(1000);

  // TD-2 to TD-4, TD-7: read the dialog in browse mode.
  await browseMode(page, nvda);
  const sections = await heard(nvda, "TD-2", async () => {
    await toTop(nvda);
    for (let i = 0; i < 6; i += 1) await nvda.nextHeading();
  }, 800);
  expectInOrder("TD-2", sections, [/LATEST REVISION/, /POUR RECORD/, /REVISION HISTORY/, /DELIVERY ATTEMPTS/, /VOLUME AUDIT/]);
  for (const h of ["LATEST REVISION", "POUR RECORD", "REVISION HISTORY", "DELIVERY ATTEMPTS", "VOLUME AUDIT"]) {
    expectItem(`TD-2 ${h}`, sections, new RegExp(`${h}, heading, level 3`));
  }
  const all = await heard(nvda, "TD-3 to TD-7 read", async () => {
    await toTop(nvda);
    for (let i = 0; i < 90; i += 1) await nvda.next();
  }, 1000);
  for (const [t, v] of [
    ["STATUS", "ARRIVED/POURING|ARRIVED slash POURING"], ["DELIVERY", "Delivered"], ["REV", "1"], ["CALL SIGN", "MIX-01"],
    ["CUSTOMER", "Maharaj Homes"], ["JOB SITE", "Couva Pour Site"], ["MIX", "C ?25"], ["VOLUME", "6\\.0 m"],
    ["BATCH TIME", "\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d"], ["BATCHING PLANT", "CONCRETE.PLANT.2"], ["NOTES", "NONE"],
  ] as const) expectSaid(`TD-3 ${t}`, all, new RegExp(`${t}[^|]{0,40}\\|?[^|]{0,10}${v}`));
  expectSaid("TD-4 button", all, /button, CORRECT VOLUMES|CORRECT VOLUMES, button/);
  for (const [t, v] of [["ORDERED", "6\\.0 m"], ["VOLUME POURED", "5\\.0 m"], ["VOLUME RETURNED", "1\\.0 m"], ["RETURN REASON", "Customer refused"]] as const) {
    expectSaid(`TD-4 ${t}`, all, new RegExp(`${t}[^|]{0,40}\\|?[^|]{0,10}${v}`));
  }
  expectSaid("TD-4 not reported", all, /NOT REPORTED/);
  expect.soft(said(all), "TD-4: no CORRECTED for this ticket").not.toMatch(/\bCORRECTED\b/);
  expectSaid("TD-7", all, /TICKET 10482: no Volume Audit Entry\. An entry appears when a dispatcher or the driver changes the volumes\./);

  // TD-5, TD-6: the tables, with their column headers.
  await focusMode(page, nvda);
  const history = await heardPage(nvda, "TD-5 focus", () => d.getByRole("region", { name: "Revisions" }).focus());
  expectSaid("TD-5 region", history, /Revisions/);
  await browseMode(page, nvda);
  const tables = await heard(nvda, "TD-5 TD-6 tables", async () => {
    await toTop(nvda);
    await nvda.perform(nvda.keyboardCommands.moveToNextTable);
    for (let i = 0; i < 10; i += 1) await nvda.next();
    await nvda.perform(nvda.keyboardCommands.moveToNextTable);
    for (let i = 0; i < 14; i += 1) await nvda.next();
  }, 1000);
  for (const h of ["REV", "ACTION", "STORED", "CUSTOMER", "JOB SITE", "MIX", "VOLUME", "BATCH TIME"]) expectSaid(`TD-5 ${h}`, tables, new RegExp(h));
  for (const h of ["NO", "TRANSPORT", "STARTED", "ENDED", "RESULT"]) expectSaid(`TD-6 ${h}`, tables, new RegExp(h));
  expectSaid("TD-6 row", tables, /INTERNET/);
  expectSaid("TD-6 row", tables, /PUSHED/);
  // Ctrl+Alt+Arrow reads a cell with its column header.
  const cell = await heard(nvda, "TD-5 Ctrl+Alt+Right", async () => {
    await toTop(nvda);
    await nvda.perform(nvda.keyboardCommands.moveToNextTable);
    await nvda.perform(nvda.keyboardCommands.moveToNextRow);
    await nvda.perform(nvda.keyboardCommands.moveToNextColumn);
  }, 800);
  expectSaid("TD-5 header with cell", cell, /ACTION/);

  // TD-8: CORRECT VOLUMES opens a second dialog; Esc returns to the button.
  await focusMode(page, nvda);
  await heardPage(nvda, "TD-8 focus", () => d.getByRole("button", { name: "CORRECT VOLUMES", exact: true }).focus());
  const second = await key(nvda, "TD-8 Enter", "Enter", 6000);
  expectItem("TD-8 dialog", second, /CORRECT VOLUMES, dialog/);
  await expect.soft(page.getByRole("dialog", { name: "CORRECT VOLUMES" })).toBeVisible();
  await heardPage(nvda, "TD-8 focus close", () => page.getByRole("dialog", { name: "CORRECT VOLUMES" }).getByRole("button", { name: "Close", exact: true }).first().focus());
  const back = await key(nvda, "TD-8 Esc", "Escape");
  expectItem("TD-8 return", back, /CORRECT VOLUMES, button/);
  await expect.soft(d.getByRole("button", { name: "CORRECT VOLUMES", exact: true })).toBeFocused();

  // TD-9: the connection drops with the dialog open.
  const lost = await heardPage(nvda, "TD-9", async () => { handle.disconnect(); await delay(3000); }, 10_000);
  expectSaid("TD-9 status", lost, /TICKET 10482: no connection to the server\. Showing ticket data from \d\d:\d\d:\d\d\. History, attempts and audit are not refreshed\./);
  await expect.soft(d.getByText(/TICKET 10482: no connection to the server/)).toBeVisible();

  // TD-10: Esc closes; focus returns to Open ticket 10482.
  const closed = await key(nvda, "TD-10 Esc", "Escape");
  await expect.soft(dialogOf(page)).toHaveCount(0);
  expectSaid("TD-10 return", closed, /Open ticket 10482/);
  await expect.soft(tickets(page).getByRole("button", { name: "Open ticket 10482", exact: true })).toBeFocused();
});
