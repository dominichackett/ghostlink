import { expect, test, type Page } from "@playwright/test";
import { dashboardLabels } from "../../../src/copy/terms";
import { FIXED_TIME, OPS_ALERT_ORDER, openConsole, TICKET_FIXTURE, type ConsoleHandle } from "../helpers/dashboard";

// Screen-reader defects of the Dashboard found in the pre-pass review (UI-49.1; Req 46.7, 46.11, 49.1, 49.2, 49.3):
// focus return of the shortcut help, focus on the first invalid field of the haul volume dialog, names of the alert rows and
// their buttons, the alert live regions, the spoken units of the number inputs and one announcement of a lost connection.
// The server is stubbed (helpers/dashboard.ts) as in the other Dashboard specs.

test.describe.configure({ timeout: 120_000 });

const alertsPanel = (page: Page) => page.locator('[data-panel="alerts"]');
const alertRow = (page: Page, id: string) => alertsPanel(page).locator(`li[data-alert-id="${id}"]`);
const dialog = (page: Page) => page.getByRole("dialog");
const liveAssertive = (page: Page) => alertsPanel(page).locator('div[role="alert"][class*="live"]');
const livePolite = (page: Page) => alertsPanel(page).locator('div[role="status"][class*="live"]');
const announcer = (page: Page) => page.locator('[data-part="connection-announcer"]');
const helpButton = (page: Page) => page.getByRole("button", { name: dashboardLabels.shortcutHelp, exact: true });

async function open(page: Page, testInfo: Parameters<typeof openConsole>[1]): Promise<ConsoleHandle> {
  const handle = await openConsole(page, testInfo, { state: "ready", ops: true, ticketData: TICKET_FIXTURE });
  await expect(alertsPanel(page).locator('ul[aria-label="Active alerts"] > li')).toHaveCount(OPS_ALERT_ORDER.length, { timeout: 30_000 });
  return handle;
}

/** Records the text of every node added to the matching elements, as a screen reader sees live region changes. */
async function recordAdditions(page: Page, selector: string): Promise<void> {
  await page.evaluate((sel) => {
    const w = window as unknown as { __added: string[] };
    w.__added = [];
    for (const el of Array.from(document.querySelectorAll(sel))) {
      new MutationObserver((muts) => {
        for (const m of muts) for (const n of Array.from(m.addedNodes)) if (n.textContent) w.__added.push(n.textContent);
      }).observe(el, { childList: true, subtree: true });
    }
  }, selector);
}
const added = (page: Page) => page.evaluate(() => (window as unknown as { __added: string[] }).__added);

const lowStock = (id: number) => ({
  type: "alert",
  alert: {
    id, type: "LOW_STOCK", status: "ACTIVE", plantCode: "CONCRETE_PLANT_1", aggregate: "LIMESTONE", levelTenths: 900,
    thresholdTenths: 1000, createdAt: FIXED_TIME.toISOString(),
  },
});

test.describe("screen reader: focus", () => {
  test("B1: the shortcut help returns focus to the header button, or to the control that had focus when ? was pressed", async ({ page }, testInfo) => {
    await open(page, testInfo);
    await helpButton(page).click();
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(helpButton(page), "focus returns to the header button").toBeFocused();

    // Opened with `?` while a row of the fleet grid has focus: focus returns to that row.
    await page.keyboard.press("2");
    const row = page.locator('[data-panel="fleet"] [role="grid"] [role="row"][tabindex="0"]').first();
    await expect(row).toBeFocused();
    await page.keyboard.press("?");
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(row, "focus returns to the fleet row").toBeFocused();
  });

  test("B6: the help tells screen reader users how to reach the single-key shortcuts", async ({ page }, testInfo) => {
    await open(page, testInfo);
    await helpButton(page).click();
    await expect(dialog(page).locator('[data-part="screen-reader-note"]')).toContainText("NVDA+Space");
    // The console is not a `role="application"`: NVDA keeps browse mode for headings, landmarks and tables.
    await expect(page.locator('main[aria-label="Dispatch console"]')).not.toHaveAttribute("role", "application");
  });

  test("B2: an invalid haul volume focuses the first invalid field of the dialog", async ({ page }, testInfo) => {
    await open(page, testInfo);
    await page.getByRole("tab", { name: "HAULS", exact: true }).click();
    await page.getByRole("button", { name: "CORRECT entry 2 of DUMP-01", exact: true }).click();
    const d = dialog(page);
    await expect(d).toBeVisible();
    const volume = d.getByLabel("NEW HAUL VOLUME");
    await volume.fill("18.55");
    await d.getByRole("button", { name: "APPLY", exact: true }).click();
    await expect(volume).toHaveAttribute("aria-invalid", "true");
    await expect(volume, "focus moves to the first invalid field").toBeFocused();
    // Its error is read once, as its description. The dispatcher error, on a field without focus, stays a live alert
    // (UI-49.1, TC-4: NVDA read the haul volume error twice).
    await expect(volume).toHaveAccessibleDescription(/has more than one decimal place/);
    await expect(d.getByRole("alert")).toHaveCount(1);
    await expect(d.getByRole("alert")).toContainText("Dispatcher name is empty.");
    // With a valid haul volume and no name, the dispatcher name is the first invalid field.
    await volume.fill("18.5");
    await d.getByRole("button", { name: "APPLY", exact: true }).click();
    await expect(d.getByLabel("DISPATCHER NAME")).toBeFocused();
  });
});

test.describe("screen reader: names", () => {
  test("B3: each alert row has a name that summarises it, and each ACK and OPEN button names its alert", async ({ page }, testInfo) => {
    await open(page, testInfo);
    const row = alertRow(page, "alert-4");
    await expect(row).toHaveAttribute("aria-label", /^Critical alert, \d+ min\. HYDRATION EXPIRY /);
    await expect(page.getByRole("listitem", { name: /^Critical alert, .* HYDRATION EXPIRY / })).toHaveCount(1);

    const buttons = alertsPanel(page).locator("button[data-action]");
    const rows = await buttons.evaluateAll((els) =>
      els.map((e) => ({ name: e.getAttribute("aria-label") ?? "", visible: (e.textContent ?? "").trim(), action: e.getAttribute("data-action") })));
    expect(rows.length).toBeGreaterThan(OPS_ALERT_ORDER.length);
    expect(new Set(rows.map((r) => r.name)).size, "every button of the Alert Area has its own name").toBe(rows.length);
    for (const r of rows) {
      // The visible text is ACK or OPEN, and the accessible name starts with it (WCAG 2.5.3, Label in Name).
      expect(r.visible).toBe(r.action === "open" ? "OPEN" : "ACK");
      expect(r.name.toLowerCase(), `${r.name} contains ${r.visible}`).toContain(r.visible.toLowerCase());
      expect(r.name).toMatch(r.action === "open" ? /^Open: \S/ : /^Acknowledge: \S/);
    }
    await expect(row.getByRole("button", { name: /^Acknowledge: Hydration expiry / })).toBeVisible();
  });

  test("B5: the unit of a number input is part of its description, and the visible suffix is unchanged", async ({ page }, testInfo) => {
    await open(page, testInfo);
    await page.keyboard.press("N");
    const d = dialog(page);
    await expect(d).toBeVisible();
    await expect(d.getByLabel("Site latitude", { exact: true })).toHaveAccessibleDescription(/Unit: degrees/);
    await expect(d.getByLabel("Site longitude", { exact: true })).toHaveAccessibleDescription(/Unit: degrees/);
    await expect(d.getByLabel("Volume", { exact: true })).toHaveAccessibleDescription(/Unit: cubic metres/);
    // The Ticket ID has no unit and keeps its hint as its only description.
    await expect(d.getByLabel("Ticket ID", { exact: true })).toHaveAccessibleDescription("Leave blank to assign the next ID.");
    // The suffix is still drawn.
    await expect(d.getByText("deg", { exact: true }).first()).toBeVisible();
    await page.keyboard.press("Escape");

    await page.getByRole("tab", { name: "HAULS", exact: true }).click();
    await page.getByRole("button", { name: "CORRECT entry 2 of DUMP-01", exact: true }).click();
    await expect(dialog(page).getByLabel("NEW HAUL VOLUME")).toHaveAccessibleDescription(/Unit: cubic yards.*in steps of 0\.1/);
  });
});

test.describe("screen reader: live regions", () => {
  test("B4: each new alert adds its own message, and an identical text is announced again (joining is unit-tested)", async ({ page }, testInfo) => {
    const handle = await open(page, testInfo);
    await recordAdditions(page, '[data-panel="alerts"] div[role="status"][class*="live"]');
    // Two alerts with the same text, one after the other: each one adds its own element.
    handle.send(lowStock(21));
    await expect(livePolite(page)).toContainText("Warning: LOW STOCK CONCRETE_PLANT_1.");
    handle.send(lowStock(22));
    await expect.poll(async () => (await added(page)).length).toBeGreaterThanOrEqual(2);
    const texts = await added(page);
    expect(texts[0]).toBe(texts[1]);
    expect(texts[0]).toContain("Warning: LOW STOCK CONCRETE_PLANT_1.");
    // The region holds one message, so a reader does not read the earlier one again.
    await expect(livePolite(page).locator("span")).toHaveCount(1);
    await expect(livePolite(page)).toHaveAttribute("aria-atomic", "false");
    await expect(liveAssertive(page)).toHaveAttribute("aria-atomic", "false");
  });

  test("B7: a lost connection is announced once by the console, and the panels' offline lines are not live", async ({ page }, testInfo) => {
    const handle = await open(page, testInfo);
    await expect(announcer(page)).toHaveText("");
    await recordAdditions(page, '[data-part="connection-announcer"]');
    handle.disconnect();
    await expect(page.getByText(/^OFFLINE/).first()).toBeVisible({ timeout: 20_000 });
    await expect(announcer(page)).toHaveText(dashboardLabels.connectionLost);
    expect(await added(page), "announced once").toEqual([dashboardLabels.connectionLost]);

    // Every panel still shows its offline text, and none of it is a live region.
    const offline = page.locator('div[data-state="offline"]');
    await expect.poll(() => offline.count()).toBeGreaterThanOrEqual(5);
    const roles = await offline.evaluateAll((els) => els.map((e) => e.getAttribute("role")));
    expect(roles.every((r) => r === null), `roles of the offline lines: ${roles.join(",")}`).toBe(true);
    await expect(page.locator('[role="status"]').filter({ hasText: /no connection to the server/ })).toHaveCount(0);
    await expect(page.getByText(/^FLEET: no connection to the server/)).toBeVisible();
    expect(await added(page), "still announced once").toHaveLength(1);
  });
});
