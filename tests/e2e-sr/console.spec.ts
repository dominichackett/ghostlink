import type { Page } from "@playwright/test";
import { dashboardLabels } from "../../src/copy/terms";
import {
  alertsPanel, browseMode, delay, expect, focusMode, key, expectInOrder, expectItem, expectSaid, heard, heardPage, openDash, said, tabUntil, test, type Nvda,
} from "./helpers";

// Console section (3.1) of docs/screen-reader-pass.md, steps CO-1 to CO-22, run with NVDA (UI-49.1, Req 49.1).
// Each step clears NVDA's phrase log, performs the key or command, and asserts on what NVDA said. Steps that the page performs
// itself (a focus move from Playwright, a message on the stubbed `/ws`) run inside `nvda.capture` (`heardPage`).
// The server is stubbed by `openConsole`, as in the other Dashboard specs, so no MySQL is needed.

test.describe.configure({ timeout: 4 * 60_000 });
test.use({ nvdaStartOptions: { capture: true } });

/** NVDA+Space: browse mode to focus mode and back. In focus mode the single-key shortcuts reach the page ("pass-through"). */
const toggleMode = (nvda: Nvda) => nvda.perform(nvda.keyboardCommands.toggleBetweenBrowseAndFocusMode);
const toTop = (nvda: Nvda) => nvda.press("Control+Home");
const skipLink = (page: Page) => page.getByRole("link", { name: dashboardLabels.skipToAlerts, exact: true });
const alertRow = (page: Page, id: string) => alertsPanel(page).locator(`li[data-alert-id="${id}"]`);
const fleet = (page: Page) => page.locator('[data-panel="fleet"]');
const tickets = (page: Page) => page.locator('[data-panel="tickets"]');

test("CO-1 to CO-6: title, landmarks, headings, skip links, header and theme toggle", async ({ page, nvda }, testInfo) => {
  await openDash(page, testInfo, nvda);

  // CO-1
  const title = await heard(nvda, "CO-1", () => nvda.perform(nvda.keyboardCommands.reportTitle));
  // NVDA's synthesizer splits the camel-case title: "GhostLink" is spoken as "Ghost Link".
  expectSaid("CO-1", title, /Ghost\s?Link/);
  await expect.soft(page).toHaveTitle("GhostLink");

  // CO-2: landmarks in order (D). The skip links are the first landmark: the cursor starts inside it, so step back to it once.
  const landmarks = await heard(nvda, "CO-2", async () => {
    await toTop(nvda);
    for (let i = 0; i < 10; i += 1) await nvda.nextLandmark();
  }, 800);
  expectInOrder("CO-2", landmarks, [
    /banner/i, /Dispatch console/, /ALERTS/, /FLEET/, /TICKETS/, /MAP/, /INVENTORY/, /FRAMES/, /content\s?info/i,
  ]);
  expectItem("CO-2 main", landmarks, /Dispatch console/, /main landmark/i);
  expectItem("CO-2 banner", landmarks, /banner landmark/i);
  expectItem("CO-2 footer", landmarks, /content info landmark/i);
  for (const name of ["ALERTS", "FLEET", "TICKETS", "MAP", "FRAMES"]) expectItem(`CO-2 ${name}`, landmarks, new RegExp(`${name}, region`));
  const nav = await heard(nvda, "CO-2 navigation", async () => {
    await toTop(nvda);
    await nvda.nextLandmark();
    await nvda.previousLandmark();
  }, 800);
  expectItem("CO-2 navigation", nav, /Skip links/, /navigation landmark/i);

  // CO-3: headings, level 1 then the six level 2 panel headings (H).
  const headings = await heard(nvda, "CO-3", async () => {
    await toTop(nvda);
    for (let i = 0; i < 7; i += 1) await nvda.nextHeading();
  }, 800);
  expectInOrder("CO-3", headings, [/GHOSTLINK DISPATCH/, /ALERTS/, /FLEET/, /TICKETS/, /MAP/, /INVENTORY/, /FRAMES/]);
  expectItem("CO-3 h1", headings, /GHOSTLINK DISPATCH/, /heading, level 1/);
  for (const name of ["ALERTS", "FLEET", "TICKETS", "MAP", "INVENTORY", "FRAMES"]) {
    expectItem(`CO-3 ${name}`, headings, new RegExp(`${name}, heading, level 2`));
  }

  // CO-4: skip links by Tab, activate the first. NVDA's browse cursor moves Chrome's sequential focus starting point, so the
  // first link is focused by the harness (setup); the Tab, Shift+Tab and Enter that follow are NVDA's.
  const skip1 = await heardPage(nvda, "CO-4 first link", () => skipLink(page).focus());
  expectItem("CO-4 first", skip1, /Skip to Alert Area/, /link/i);
  const skip2 = await heard(nvda, "CO-4 Tab", () => nvda.press("Tab"));
  expectItem("CO-4 second", skip2, /Skip to fleet table/, /link/i);
  await nvda.press("Shift+Tab");
  const skipActivated = await heard(nvda, "CO-4 Enter", () => nvda.press("Enter"), 800);
  // The target is a container with no role: NVDA reads the Alert Area from its start (region, heading, counts, list).
  expectSaid("CO-4 target", skipActivated, /ALERTS, region/);
  expectSaid("CO-4 target", skipActivated, /CRITICAL 3\s*WARNING 4/);

  // CO-5: header in browse mode, then Tab through its controls.
  const header = await heard(nvda, "CO-5 browse", async () => {
    await toTop(nvda);
    for (let i = 0; i < 10; i += 1) await nvda.next();
  }, 800);
  expectSaid("CO-5", header, /GHOSTLINK DISPATCH/);
  expectSaid("CO-5", header, /14:32:07 AST \(UTC-4\)/);
  expectSaid("CO-5", header, /ONLINE updated \d\d:\d\d:\d\d/);
  expectSaid("CO-5", header, /RADIO OFF/);
  expectSaid("CO-5", header, /TX STATION: NONE/);
  await heardPage(nvda, "CO-5 start", () => skipLink(page).focus());
  const controls = await tabUntil(nvda, "CO-5 tab", /Keyboard shortcuts/, 12);
  expectItem("CO-5 LISTEN", controls, /LISTEN/, /button/i);
  expectItem("CO-5 TRANSMIT", controls, /TRANSMIT/, /toggle button/i, /not pressed/i);
  expectItem("CO-5 theme", controls, /Theme: DARK/, /button/i);
  expectItem("CO-5 help", controls, /Keyboard shortcuts/, /button/i);

  // CO-6: the theme button. Its name carries the state, so there is no "pressed".
  const themeFocus = await heard(nvda, "CO-6 Shift+Tab", () => nvda.press("Shift+Tab"));
  expectItem("CO-6 focus", themeFocus, /Theme: DARK/, /button/i);
  expect.soft(said(themeFocus), "CO-6: the theme button has no pressed state").not.toMatch(/pressed/i);
  const toLight = await heard(nvda, "CO-6 activate", () => nvda.press("Enter"), 1000);
  expectSaid("CO-6", toLight, /Theme: LIGHT/);
  await expect.soft(page.locator("html")).toHaveAttribute("data-theme", "dash-light");
  const toDark = await heard(nvda, "CO-6 activate again", () => nvda.press("Enter"), 1000);
  expectSaid("CO-6", toDark, /Theme: DARK/);
  await expect.soft(page.locator("html")).toHaveAttribute("data-theme", "dash-dark");
});

test("CO-7 to CO-10: Alert Area counts, rows, row names, arrows and buttons", async ({ page, nvda }, testInfo) => {
  await openDash(page, testInfo, nvda);

  // CO-7: the counts and the list, in browse mode.
  const counts = await heard(nvda, "CO-7", async () => {
    await toTop(nvda);
    await nvda.nextLandmark();
    await nvda.nextLandmark(); // the ALERTS region
    for (let i = 0; i < 5; i += 1) await nvda.next();
  }, 800);
  expectSaid("CO-7", counts, /CRITICAL 3/);
  expectSaid("CO-7", counts, /WARNING 4/);
  expectItem("CO-7 list", counts, /Active alerts, list, with 7 items/);

  // CO-8: the current alert row has focus, in focus mode (NVDA+Space; in browse mode NVDA reads the text of the row instead of
  // its name). The harness puts focus on the row, which is the roving tab stop of the list.
  await toggleMode(nvda);
  await heardPage(nvda, "CO-8 focus", () => alertRow(page, "alert-4").focus());
  const row = await heard(nvda, "CO-8 row", () => nvda.perform(nvda.keyboardCommands.reportCurrentFocus));
  expectItem("CO-8", row, /Critical alert, \d+ min\. HYDRATION EXPIRY MIX-02\. Truck MIX-02 passed its hydration limit\. Call the driver\./, /list item/, /focused/, /1 of 7/);
  await expect.soft(page.getByRole("listitem", { name: /^Critical alert, .* HYDRATION EXPIRY MIX-02/ })).toHaveCount(1);

  // CO-9: arrows, End, Home move between rows.
  const down = await heard(nvda, "CO-9 Down", () => nvda.press("ArrowDown"));
  expectItem("CO-9 NO CONTACT", down, /Critical alert, \d+ min\. NO CONTACT DUMP-05\. Truck DUMP-05 has sent no frame since \d\d:\d\d:\d\d\. Call the driver on voice\./, /2 of 7/);
  const down2 = await heard(nvda, "CO-9 Down 2", () => nvda.press("ArrowDown"));
  expectItem("CO-9 UNDELIVERED", down2, /UNDELIVERED 10471 MIX-02\. Ticket 10471 is undelivered after 5 attempts\. Resend the ticket or call the driver\./, /3 of 7/);
  const up = await heard(nvda, "CO-9 Up", () => nvda.press("ArrowUp"));
  expectItem("CO-9 Up", up, /NO CONTACT DUMP-05/, /2 of 7/);
  const end = await heard(nvda, "CO-9 End", () => nvda.press("End"));
  expectItem("CO-9 End", end, /Warning alert, \d+ min\. VOLUME REVIEW MIX-01/, /7 of 7/);
  const home = await heard(nvda, "CO-9 Home", () => nvda.press("Home"));
  expectItem("CO-9 Home", home, /Critical alert, \d+ min\. HYDRATION EXPIRY MIX-02/, /1 of 7/);

  // CO-10: Tab inside a warning row (VOLUME REVIEW MIX-01 is the last row).
  await nvda.press("End");
  const open = await heard(nvda, "CO-10 Tab 1", () => nvda.press("Tab"));
  expectItem("CO-10 open", open, /Open: Volume review MIX-01/, /button/i);
  const ack = await heard(nvda, "CO-10 Tab 2", () => nvda.press("Tab"));
  expectItem("CO-10 ack", ack, /Acknowledge: Volume review MIX-01/, /button/i);
  const names = await alertsPanel(page).locator("button[data-action]").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  expect.soft(new Set(names).size, "CO-10: no two buttons in the Alert Area share a name").toBe(names.length);
  const visible = await alertsPanel(page).locator("button[data-action]").evaluateAll((els) => els.map((e) => (e.textContent ?? "").trim()));
  expect.soft(visible.every((v) => v === "OPEN" || v === "ACK"), "CO-10: visible text stays OPEN or ACK").toBe(true);
});

test("CO-11: A on a row acknowledges the alert and focus moves to the next row", async ({ page, nvda }, testInfo) => {
  await openDash(page, testInfo, nvda);
  await toggleMode(nvda);
  await heardPage(nvda, "CO-11 row", () => alertRow(page, "alert-4").focus());
  const acked = await heard(nvda, "CO-11 A", () => nvda.press("a"), 1500);
  await expect.soft(alertsPanel(page).locator('ul[aria-label="Active alerts"] > li')).toHaveCount(6);
  await expect.soft(alertsPanel(page).getByText(/ACKNOWLEDGED \(1\)/)).toBeVisible();
  await expect.soft(alertsPanel(page).locator("summary, details").filter({ hasText: /ACKNOWLEDGED \(1\)/ }).first()).toBeVisible();
  expectItem("CO-11 next row", acked, /Critical alert, \d+ min\. NO CONTACT DUMP-05\. Truck DUMP-05 has sent no frame/, /1 of 6/);
  expect.soft(said(acked), "CO-11: the acknowledged row is not read again").not.toMatch(/HYDRATION EXPIRY MIX-02/);
});

test("CO-12 to CO-16: fleet grid, filter, tickets grid, actions menu, map", async ({ page, nvda }, testInfo) => {
  await openDash(page, testInfo, nvda);

  // CO-12: browse mode first, to hear the column headers, then pass-through 2.
  const table = await heard(nvda, "CO-12 browse", async () => {
    await toTop(nvda);
    await nvda.nextLandmark();
    await nvda.nextLandmark();
    await nvda.nextLandmark(); // FLEET
    for (let i = 0; i < 12; i += 1) await nvda.next();
  }, 800);
  // NVDA words the table and its cells in more than one order ("Fleet, table, with ..." or "table, with ..., Fleet").
  expectSaid("CO-12 grid", table, /table, with 11 rows and 5 columns/);
  expectSaid("CO-12 grid name", table, /Fleet/);
  for (const [n, h] of [[1, "CALL SIGN"], [2, "STATUS"], [3, "LAST SEEN"], [4, "AGE"], [5, "LOAD"]] as const) {
    expectSaid(`CO-12 header ${h}`, table, new RegExp(`column ${n},[^|]*${h}[^|]*button|column ${n},[^|]*button[^|]*${h}`));
  }
  // Back to the top first: NVDA+Space on the fleet cell read above would itself focus the DUMP-05 row, and then 2 would
  // not move focus at all.
  await toTop(nvda);
  await focusMode(page, nvda);
  // The page moves focus in its key handler, so the key is pressed with full capture (`key`), which waits for that speech.
  const fleetRow = await key(nvda, "CO-12 key 2", "2");
  expectItem("CO-12 first row", fleetRow, /DUMP-05 NO CONTACT 14:09:00 23 min/, /row/i);
  const fleetNext = await heard(nvda, "CO-12 ArrowDown", () => nvda.press("ArrowDown"));
  expectItem("CO-12 row 2", fleetNext, /MIX-01 ARRIVED ON SITE 14:27:00 5 min 6\.0 m/, /row/i);
  await nvda.press("ArrowDown");
  await nvda.press("ArrowDown");
  const dump01 = await heard(nvda, "CO-12 DUMP-01 row", () => nvda.press("ArrowDown"));
  expectItem("CO-12 DUMP-01", dump01, /DUMP-01 LOADED \d\d:\d\d:\d\d \d+ min 18\.5 yd\S{0,3}/, /row/i);

  // CO-13: the filter. NVDA says "slash" for the key in its name, so match the word.
  // Guidepup's `press` cannot send "/" (no key code), so the characters are typed; the page sees a real "/" keydown.
  const filter = await heard(nvda, "CO-13 /", () => nvda.type("/"), 1500);
  expectItem("CO-13", filter, /FILTER (slash|\/)/, /edit/i);
  const typed = await heard(nvda, "CO-13 type", () => nvda.type("xyz"), 2500);
  // NVDA does not speak the quotation marks around xyz.
  expectSaid("CO-13 status", typed, /No call sign or status matches xyz\s?\. Clear the filter to see the whole fleet\./);
  await nvda.press("Control+a");
  await nvda.press("Backspace");
  await expect.soft(fleet(page).locator('[role="row"]')).toHaveCount(11);

  // CO-14: pass-through 3.
  // Single keys are ignored while a field has focus, so Tab out of the filter first (to the fleet grid).
  await nvda.press("Tab");
  await focusMode(page, nvda);
  const ticketGrid = await heard(nvda, "CO-14 key 3", () => nvda.press("3"), 1200);
  expectSaid("CO-14 grid", ticketGrid, /10490/);
  expectItem("CO-14 row", ticketGrid, /10490/, /row/i);
  const newButton = await heardPage(nvda, "CO-14 NEW TICKET", () => tickets(page).getByRole("button", { name: "NEW TICKET", exact: true }).focus());
  expectItem("CO-14 new", newButton, /NEW TICKET/, /button/i);
  const resend = await heardPage(nvda, "CO-14 Resend", () => tickets(page).getByRole("button", { name: "Resend ticket 10471", exact: true }).first().focus());
  expectItem("CO-14 resend", resend, /Resend ticket 10471/, /button/i);
  const openT = await heardPage(nvda, "CO-14 Open", () => tickets(page).getByRole("button", { name: "Open ticket 10490", exact: true }).focus());
  expectItem("CO-14 open", openT, /Open ticket 10490/, /button/i);
  const undelivered = await heard(nvda, "CO-14 undelivered list", async () => {
    await browseMode(page, nvda);
    await toTop(nvda);
    for (let i = 0; i < 4; i += 1) await nvda.nextLandmark();
    for (let i = 0; i < 6; i += 1) await nvda.next();
  }, 800);
  expectSaid("CO-14 list", undelivered, /Undelivered tickets, list, with 1 item/);
  expectSaid("CO-14 list", undelivered, /UNDELIVERED 10471 MIX-02\. Ticket 10471 is undelivered after 5 attempts\. Resend the ticket or call( \|)? the driver\./);
  expectSaid("CO-14 list", undelivered, /button, Resend ticket 10471/);
  expectSaid("CO-14 table", undelivered, /Tickets/);
  await expect.soft(tickets(page).getByRole("grid", { name: "Tickets" }).locator('[role="row"]')).toHaveCount(7);

  // CO-15: the Actions menu, activated in focus mode (in browse mode NVDA's Enter goes to the row under the virtual cursor).
  await focusMode(page, nvda);
  const actions = await heardPage(nvda, "CO-15 Actions", () => tickets(page).getByRole("button", { name: "Actions for ticket 10490", exact: true }).focus());
  expectItem("CO-15 actions", actions, /Actions for ticket 10490/, /button/i);
  const menu = await heard(nvda, "CO-15 open", () => nvda.press("Enter"), 1200);
  expectItem("CO-15 menu", menu, /Edit ticket/, /1 of 2/);
  const down = await heard(nvda, "CO-15 Down", () => nvda.press("ArrowDown"), 1000);
  expectItem("CO-15 menu 2", down, /Cancel ticket/, /2 of 2/);
  // Only the legal actions of a CREATED ticket are in the menu.
  await expect.soft(page.getByRole("menuitem")).toHaveText(["Edit ticket", "Cancel ticket"]);
  const closed = await heard(nvda, "CO-15 Esc", () => nvda.press("Escape"), 1200);
  expectSaid("CO-15 focus back", closed, /Actions for ticket 10490/);
  await expect.soft(tickets(page).getByRole("button", { name: "Actions for ticket 10490", exact: true })).toBeFocused();

  // CO-16: pass-through 4.
  await focusMode(page, nvda);
  const map = await heard(nvda, "CO-16 key 4", () => nvda.press("4"), 1500);
  expectSaid("CO-16 map", map, /Fleet map\. The fleet table lists the same positions\./);
  // NVDA names the map but does not say "application" for it (it says the MAP region it sits in): the role is checked in the DOM.
  await expect.soft(page.locator('[data-panel="map"] [role="application"]')).toHaveAttribute("aria-label", "Fleet map. The fleet table lists the same positions.");
  const markers = await page.locator('[data-panel="map"] [role="img"]').evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  console.log(`[CO-16] marker names in the DOM: ${JSON.stringify(markers)}`);
  expect.soft(markers.join("|")).toMatch(/DUMP-01, Loaded, position at \d\d:\d\d/);
  expect.soft(markers.join("|")).toMatch(/DUMP-05, NO CONTACT 14:09, last status En Route/);
});

test("CO-17 to CO-19: inventory and volumes tabs, logs tabs, footer", async ({ page, nvda }, testInfo) => {
  await openDash(page, testInfo, nvda);

  // CO-17
  const focusInv = await heardPage(nvda, "CO-17 tab focus", () => page.getByRole("tab", { name: "INVENTORY", exact: true }).focus());
  expectItem("CO-17", focusInv, /INVENTORY/, /tab/i, /selected/i);
  expectSaid("CO-17", focusInv, /Inventory and volumes/);
  const right = await heard(nvda, "CO-17 ArrowRight", () => nvda.press("ArrowRight"), 1000);
  expectItem("CO-17 volumes", right, /VOLUMES/, /tab/i, /selected/i);
  await expect.soft(page.getByRole("region", { name: "VOLUMES" })).toBeVisible();
  await nvda.press("ArrowLeft");
  const inv = await heard(nvda, "CO-17 inventory", async () => {
    await browseMode(page, nvda);
    await toTop(nvda);
    for (let i = 0; i < 6; i += 1) await nvda.nextLandmark(); // INVENTORY
    for (let i = 0; i < 16; i += 1) await nvda.next();
  }, 1000);
  // The grid shows the plant's display name ("Block Plant"), not its code, and the cell reads "LOW 80.0 yd³".
  expectSaid("CO-17 grid", inv, /table, with 4 rows and 3 columns, Inventory/);
  expectSaid("CO-17 plant", inv, /PLANT, column 1, Block Plant/);
  expectSaid("CO-17 low", inv, /QUARTZITE, column 2, LOW 80\.0 yd\S{0,3}/);

  // CO-18
  const logs = await heardPage(nvda, "CO-18 focus", () => page.getByRole("tab", { name: "FRAMES", exact: true }).focus());
  expectItem("CO-18", logs, /FRAMES/, /tab/i, /selected/i);
  expectSaid("CO-18", logs, /Logs/);
  const billing = await heard(nvda, "CO-18 ArrowRight", () => nvda.press("ArrowRight"), 1000);
  expectItem("CO-18 billing", billing, /BILLING/, /tab/i, /selected/i);
  for (const name of ["HAULS", "RETURNED", "HYDRATION"]) {
    const t = await heard(nvda, `CO-18 ${name}`, () => nvda.press("ArrowRight"), 800);
    expectItem(`CO-18 ${name}`, t, new RegExp(name), /tab/i, /selected/i);
  }
  await expect.soft(page.getByRole("heading", { level: 2, name: "HYDRATION" })).toBeVisible();

  // CO-19
  const footer = await heard(nvda, "CO-19", async () => {
    await browseMode(page, nvda);
    await toTop(nvda);
    for (let i = 0; i < 8; i += 1) await nvda.nextLandmark(); // content info
    for (let i = 0; i < 8; i += 1) await nvda.next();
  }, 1000);
  expectItem("CO-19 footer", footer, /content info landmark/);
  expectSaid("CO-19", footer, /Session counters, list/);
  for (const k of ["FRAMES OK", "DISCARDED", "STATUS", "BEACONS", "ACKS"]) expectSaid(`CO-19 ${k}`, footer, new RegExp(k));
  expectSaid("CO-19", footer, /LAST SYNC \d\d:\d\d:\d\d/);
});

test("CO-20 and CO-21: live alerts at two severities", async ({ page, nvda }, testInfo) => {
  const { handle } = await openDash(page, testInfo, nvda);
  await focusMode(page, nvda);
  await nvda.press("2"); // focus in the fleet panel, as in the doc

  // The regions the announcements go through: assertive for critical, polite for warning.
  const assertive = alertsPanel(page).locator('div[role="alert"][class*="live"]');
  const polite = alertsPanel(page).locator('div[role="status"][class*="live"]');

  // CO-20
  const critical = await heardPage(nvda, "CO-20", async () => {
    handle.send({ type: "alert", alert: { id: 6, type: "HYDRATION_EXPIRY", status: "ACTIVE", callSign: "MIX-04", remainingSeconds: 0, createdAt: "2025-03-12T18:32:00.000Z" } });
  }, 6000);
  expectSaid("CO-20", critical, /Critical: HYDRATION EXPIRY MIX-04\. Truck MIX-04 passed its hydration limit\. Call the driver\./);
  expect.soft(critical.filter((p) => /Critical: HYDRATION EXPIRY MIX-04/.test(p)).length, "CO-20: announced once, not duplicated").toBe(1);
  await expect.soft(assertive).toContainText("Critical: HYDRATION EXPIRY MIX-04");
  await expect.soft(assertive).toHaveAttribute("aria-atomic", "false");
  await expect.soft(alertsPanel(page).getByText(/CRITICAL\s*4/)).toBeVisible();

  // CO-21
  const warning = await heardPage(nvda, "CO-21", async () => {
    handle.send({ type: "alert", alert: { id: 7, type: "LOW_STOCK", status: "ACTIVE", plantCode: "CONCRETE_PLANT_2", aggregate: "LIMESTONE", levelTenths: 900, thresholdTenths: 1000, createdAt: "2025-03-12T18:32:00.000Z" } });
  }, 6000);
  expectSaid("CO-21", warning, /Warning: LOW STOCK CONCRETE.PLANT.2\. CONCRETE.PLANT.2 LIMESTONE stock is 90\.0 yd\S{0,3}, below 100\.0 yd\S{0,3}\. Order aggregate\./);
  expect.soft(warning.filter((p) => /Warning: LOW STOCK/.test(p)).length, "CO-21: announced once, not duplicated").toBe(1);
  expect.soft(said(warning), "CO-21: the earlier critical message is not read again").not.toMatch(/HYDRATION EXPIRY MIX-04/);
  await expect.soft(polite).toContainText("Warning: LOW STOCK CONCRETE_PLANT_2");
});

test("CO-20 and CO-21 politeness: alerts that arrive while NVDA is speaking", async ({ page, nvda }, testInfo) => {
  const { handle } = await openDash(page, testInfo, nvda);
  const sendCritical = () =>
    handle.send({ type: "alert", alert: { id: 6, type: "HYDRATION_EXPIRY", status: "ACTIVE", callSign: "MIX-04", remainingSeconds: 0, createdAt: "2025-03-12T18:32:00.000Z" } });
  const sendWarning = () =>
    handle.send({ type: "alert", alert: { id: 7, type: "LOW_STOCK", status: "ACTIVE", plantCode: "CONCRETE_PLANT_2", aggregate: "LIMESTONE", levelTenths: 900, thresholdTenths: 1000, createdAt: "2025-03-12T18:32:00.000Z" } });

  // Speech in progress: NVDA reads a long focused item (the VOLUME REVIEW row name is about 30 words). The alert arrives
  // 400 ms later, while that is spoken. The capture records the phrase order, which is all Guidepup can show: it logs
  // phrases, not audio, so whether the synthesizer cut the earlier phrase short is not visible in the log.
  await focusMode(page, nvda);
  const run = async (id: string, send: () => void, marker: RegExp) => {
    const log = await heardPage(nvda, id, async () => {
      await alertRow(page, "alert-3").focus();
      await delay(400);
      send();
      await delay(5000);
    }, 15_000);
    return { log, at: log.findIndex((p) => marker.test(p)), long: log.findIndex((p) => /VOLUME REVIEW MIX-01/.test(p)) };
  };
  // Observed with NVDA 2026.3 (see docs/screen-reader-pass.md, CO-20): NVDA queues both politeness levels the same way. The
  // alert text follows the item being read, in the same utterance, for `role="alert"` as for `role="status"`. Whether the
  // synthesizer cut the row short cannot be seen in a phrase log, so the test asserts the order NVDA logged.
  const position = (log: string[], re: RegExp) => said(log).search(re);
  const crit = await run("CO-20 during speech", sendCritical, /Critical: HYDRATION EXPIRY MIX-04/);
  expect.soft(crit.at, "CO-20: the critical message is spoken while other speech is in progress").toBeGreaterThanOrEqual(0);
  expect.soft(said(crit.log).match(/Critical: HYDRATION EXPIRY MIX-04/g)?.length ?? 0, "CO-20: once").toBe(1);
  expect.soft(position(crit.log, /Critical: HYDRATION EXPIRY MIX-04/), "CO-20: NVDA speaks it after the row being read")
    .toBeGreaterThan(position(crit.log, /VOLUME REVIEW MIX-01/));
  await heardPage(nvda, "CO-21 reset", () => alertRow(page, "alert-4").focus());
  const warn = await run("CO-21 during speech", sendWarning, /Warning: LOW STOCK/);
  expect.soft(warn.at, "CO-21: the warning is spoken while other speech is in progress").toBeGreaterThanOrEqual(0);
  expect.soft(said(warn.log).match(/Warning: LOW STOCK/g)?.length ?? 0, "CO-21: once").toBe(1);
  expect.soft(position(warn.log, /Warning: LOW STOCK/), "CO-21: the polite warning comes after the row being read")
    .toBeGreaterThan(position(warn.log, /VOLUME REVIEW MIX-01/));
});

test("CO-22: a lost connection is announced once", async ({ page, nvda }, testInfo) => {
  const { handle } = await openDash(page, testInfo, nvda);
  await focusMode(page, nvda);
  await nvda.press("2");
  const lost = await heardPage(nvda, "CO-22", async () => { handle.disconnect(); }, 8000);
  const announced = lost.filter((p) => p.includes(dashboardLabels.connectionLost));
  expect.soft(announced.length, "CO-22: the connection loss is announced exactly once").toBe(1);
  await expect.soft(page.locator('[data-part="connection-announcer"]')).toHaveText(dashboardLabels.connectionLost);
  await delay(1500);
  expect.soft((await nvda.spokenPhraseLog()).filter((p) => p.includes(dashboardLabels.connectionLost)).length, "CO-22: still once after a pause").toBe(1);

  // The panels' offline lines are not live: they are read when you move to them.
  await browseMode(page, nvda);
  const lamp = await heard(nvda, "CO-22 lamp", async () => {
    await toTop(nvda);
    for (let i = 0; i < 6; i += 1) await nvda.next();
  }, 800);
  expectSaid("CO-22 lamp", lamp, /OFFLINE last update \d\d:\d\d:\d\d/);
  // Each panel: move to its region and read its first lines. The offline line follows the heading.
  const expected: Array<[number, RegExp]> = [
    [2, /ALERTS: no connection to the server\. New alerts will not appear until the connection returns\./],
    [3, /FLEET: no connection to the server\. Showing data from \d\d:\d\d:\d\d\./],
    [4, /TICKETS: no connection to the server\. Showing data from \d\d:\d\d:\d\d\./],
    [5, /MAP: no connection to the server\. Showing positions from \d\d:\d\d:\d\d\./],
    [6, /INVENTORY: no connection to the server\. Showing levels from \d\d:\d\d:\d\d\./],
    [7, /FRAMES: no connection to the server\. Showing data from \d\d:\d\d:\d\d\./],
  ];
  for (const [n, re] of expected) {
    const panel = await heard(nvda, `CO-22 panel ${n}`, async () => {
      await toTop(nvda);
      for (let i = 0; i < n; i += 1) await nvda.nextLandmark();
      for (let i = 0; i < 9; i += 1) await nvda.next();
    }, 600);
    expectSaid(`CO-22 panel ${n}`, panel, re);
  }
});
