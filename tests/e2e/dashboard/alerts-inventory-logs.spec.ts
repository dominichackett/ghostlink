import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { formatLocalTime } from "../../../src/copy/format";
import { destinationName as destinationNameOf, sourceName as sourceNameOf } from "../../../src/dashboard/panels/tonnage-model";
import { testConfig } from "../../fixtures/test-config";
import { SourceCode, DestinationCode } from "../../../src/protocol/types";
import { checkAxe, expectNoScroll, themeFor } from "../helpers";

// Site names come from the Fixture Configuration, which carries the same names as the seeded database the e2e run uses.
const sourceName = (code: number | null) => sourceNameOf(testConfig, code);
const destinationName = (code: number | null) => destinationNameOf(testConfig, code);
import {
  FIXED_TIME, OPS_ALERT_ORDER, OPS_AUDIT, OPS_HAUL_ALERTS, OPS_TONNAGE, openConsole, waitForConsole, type ConsoleHandle, type PanelStateName,
} from "../helpers/dashboard";

// Alert Area, inventory and the BILLING, HAULS and HYDRATION logs, and the haul volume correction dialog (task 20.3;
// Req 8.4, 8.5, 9.5, 9.6, 9.8, 10.3, 10.5, 10.6, 11.2, 11.6, 30.4, 30.7, 30.12, 30.15, 30.18, 30.19, 31.13, 46.1, 46.2,
// 46.5-46.7, 46.9-46.11, 48.4, 48.5, 50.4, 50.8, 50.9). The server is stubbed (helpers/dashboard.ts) with the operations
// fixture: `ops: true` seeds alerts of every type, inventory, hydration timers, billing and tonnage entries.

test.describe.configure({ timeout: 150_000 });

const WIDE_MIN = 1600;
const nbsp = (s: string | null): string => (s ?? "").replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim();

const alertsPanel = (page: Page) => page.locator('[data-panel="alerts"]');
const activeRows = (page: Page) => alertsPanel(page).locator('ul[aria-label="Active alerts"] > li');
const ackRows = (page: Page) => alertsPanel(page).locator('ul[aria-label="Acknowledged alerts"] > li');
const alertRow = (page: Page, id: string) => alertsPanel(page).locator(`li[data-alert-id="${id}"]`);
const ackButton = (page: Page, id: string) => alertRow(page, id).getByRole("button", { name: /^Acknowledge: / });
const liveAssertive = (page: Page) => alertsPanel(page).locator('div[role="alert"][class*="live"]');
const livePolite = (page: Page) => alertsPanel(page).locator('div[role="status"][class*="live"]');
const grid = (page: Page, name: string) => page.getByRole("grid", { name, exact: true });
const gridRows = (page: Page, name: string) => grid(page, name).locator('[role="row"][data-index]');
const logsPanel = (page: Page) => page.locator('[data-panel="logs"]');
const inventoryPanel = (page: Page) => page.locator('[data-panel="inventory"]');
const dialog = (page: Page) => page.getByRole("dialog");

const ORIGIN = `127.0.0.1:${process.env.E2E_PORT ?? "3100"}`;

async function activeIds(page: Page): Promise<string[]> {
  return activeRows(page).evaluateAll((els) => els.map((e) => e.getAttribute("data-alert-id") ?? ""));
}

async function ackedIds(page: Page): Promise<string[]> {
  return ackRows(page).evaluateAll((els) => els.map((e) => e.getAttribute("data-alert-id") ?? ""));
}

/** Text of an element with a space between its text nodes, so adjacent spans do not run together. */
async function spaced(el: Locator): Promise<string> {
  return nbsp(
    await el.evaluate((root) => {
      const parts: string[] = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) parts.push(n.textContent ?? "");
      return parts.join(" ");
    }),
  );
}

/** Cell texts of a grid row, in column order. */
async function cellTexts(row: Locator): Promise<string[]> {
  return row.locator('[role="gridcell"]').evaluateAll((cells) => cells.map((c) => (c.textContent ?? "").replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim()));
}

/** Header texts of a grid. */
async function headerTexts(g: Locator): Promise<string[]> {
  return (await g.locator('[role="columnheader"]').allTextContents()).map(nbsp);
}

async function selectTab(page: Page, name: "FRAMES" | "BILLING" | "HAULS" | "HYDRATION"): Promise<void> {
  const tab = page.getByRole("tab", { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

/** Console with the operations fixture, waited until every alert is on screen. */
async function openOps(page: Page, testInfo: TestInfo, viewport?: { width: number; height: number }): Promise<ConsoleHandle> {
  const handle = await openConsole(page, testInfo, { state: "ready", ops: true, ...(viewport ? { viewport } : {}) });
  await expect(activeRows(page)).toHaveCount(OPS_ALERT_ORDER.length, { timeout: 30_000 });
  return handle;
}

/** Reloads the page, waits for the shell and puts the fixed clock back. */
async function reload(page: Page): Promise<void> {
  // One minute early first: React keeps the server-rendered clock text when the client time never changes.
  await page.clock.setFixedTime(new Date(FIXED_TIME.getTime() - 60_000));
  await page.reload();
  await waitForConsole(page);
  await page.clock.setFixedTime(FIXED_TIME);
  await expect(page.locator("header time")).toHaveText("14:32:07 AST (UTC-4)", { timeout: 10_000 });
}

// ---------------------------------------------------------------------------------------------------------------

test.describe("alert area", () => {
  test("orders alerts by severity then age and shows one SeverityBadge, the age, the type and the subject per row", async ({ page }, testInfo) => {
    await openOps(page, testInfo);
    expect(await activeIds(page), "severity first, then older first").toEqual([...OPS_ALERT_ORDER]);

    const rows = await activeRows(page).evaluateAll((els) =>
      els.map((e) => ({
        id: e.getAttribute("data-alert-id"),
        severity: e.getAttribute("data-severity"),
        badges: Array.from(e.querySelectorAll("[data-severity]")).filter((b) => b !== e).map((b) => ({
          severity: b.getAttribute("data-severity"), label: (b.textContent ?? "").trim(), icons: b.querySelectorAll("svg").length,
        })),
      })),
    );
    const label = { critical: "CRITICAL", warning: "WARNING" } as const;
    for (const r of rows) {
      expect(r.badges, `${r.id} badges`).toHaveLength(1);
      expect(r.badges[0]!.severity, `${r.id} badge severity`).toBe(r.severity);
      expect(r.badges[0]!.label, `${r.id} badge text`).toBe(label[r.severity as "critical" | "warning"]);
      expect(r.badges[0]!.icons, `${r.id} badge icon`).toBe(1);
    }
    // The three critical alerts come first, and the header counts them.
    expect(rows.map((r) => r.severity)).toEqual(["critical", "critical", "critical", "warning", "warning", "warning", "warning"]);
    await expect(alertsPanel(page)).toContainText("CRITICAL 3");
    await expect(alertsPanel(page)).toContainText("WARNING 4");
    // The counts are not clipped at any width: every count lies inside the panel.
    const clipped = await alertsPanel(page).evaluate((panel) => {
      const p = panel.getBoundingClientRect();
      return Array.from(panel.querySelectorAll("[data-severity]"))
        .filter((e) => e.tagName === "SPAN" && /^(CRITICAL|WARNING) \d+$/.test((e.textContent ?? "").trim()))
        .filter((e) => e.getBoundingClientRect().right > p.right + 0.5).length;
    });
    expect(clipped, "counts clipped by the panel").toBe(0);
    // Ages: the hydration expiry was raised 2 min before the fixed time, the low stock alert 30 min before.
    expect(await spaced(alertRow(page, "alert-4"))).toContain("2 min");
    expect(await spaced(alertRow(page, "alert-1"))).toContain("30 min");
  });

  test("lists each alert type with its required fields (Req 8.4, 11.6, 30.18, 31.13, 36.7, 46.6)", async ({ page }, testInfo) => {
    await openOps(page, testInfo);
    const text = async (id: string) => spaced(alertRow(page, id));

    const lowStock = await text("alert-1");
    for (const part of ["LOW STOCK", "BLOCK_PLANT", "QUARTZITE", "80.0 yd³", "below 100.0 yd³"]) expect(lowStock, `low stock: ${part}`).toContain(part);

    const tonnage = await text("alert-2");
    for (const part of ["HAUL REVIEW", "DUMP-01", "35.0 yd³", "5.0 yd³ to 30.0 yd³"]) expect(tonnage, `tonnage review: ${part}`).toContain(part);
    await expect(alertRow(page, "alert-2").getByRole("button", { name: /^Open: / })).toBeVisible();

    const volume = await text("alert-3");
    for (const part of ["VOLUME REVIEW", "MIX-01", "Ticket 10482", "ordered 6.0 m³", "poured 5.0 m³", "returned 2.0 m³", "tolerance 0.5 m³", "above the ticket volume"]) {
      expect(volume, `volume review: ${part}`).toContain(part);
    }
    await expect(alertRow(page, "alert-3").getByRole("button", { name: /^Open: / })).toBeVisible();

    const expiry = await text("alert-4");
    for (const part of ["HYDRATION EXPIRY", "MIX-02", "passed its hydration limit"]) expect(expiry, `hydration expiry: ${part}`).toContain(part);

    const warning = await text("alert-5");
    for (const part of ["HYDRATION WARNING", "MIX-03", "26 min"]) expect(warning, `hydration warning: ${part}`).toContain(part);

    const undelivered = await text("undelivered-10471");
    for (const part of ["UNDELIVERED", "10471", "MIX-02", "Ticket 10471 is undelivered after 5 attempts. Resend the ticket or call the driver."]) {
      expect(undelivered, `undelivered: ${part}`).toContain(part);
    }

    const noContact = await text("no-contact-DUMP-05");
    for (const part of ["NO CONTACT", "DUMP-05", "no frame since 14:09:00", "Call the driver on voice."]) expect(noContact, `no contact: ${part}`).toContain(part);

    // OPEN only for the two review alerts, ACK for every active alert.
    await expect(alertsPanel(page).getByRole("button", { name: /^Open: / })).toHaveCount(2);
    await expect(alertsPanel(page).getByRole("button", { name: /^Acknowledge: / })).toHaveCount(OPS_ALERT_ORDER.length);
  });

  test("ACK moves an alert to the ACKNOWLEDGED section, and OPEN opens the correction", async ({ page }, testInfo) => {
    const handle = await openOps(page, testInfo);
    await expect(alertsPanel(page).locator("details")).toHaveCount(0);

    await ackButton(page, "alert-1").click();
    await expect.poll(() => handle.acked()).toEqual([1]);
    await expect(activeRows(page)).toHaveCount(OPS_ALERT_ORDER.length - 1);
    await expect(alertsPanel(page).locator("summary")).toHaveText("ACKNOWLEDGED (1)");
    await alertsPanel(page).locator("summary").click();
    const acked = alertRow(page, "alert-1");
    await expect(acked).toHaveAttribute("data-status", "ACKNOWLEDGED");
    expect(await ackedIds(page)).toEqual(["alert-1"]);
    expect(await spaced(acked)).toContain("ACK 14:32:07");
    await expect(acked.getByRole("button", { name: /^Acknowledge: / })).toHaveCount(0);
    await expect(alertsPanel(page)).toContainText("WARNING 3");

    // An alert the server does not keep is acknowledged in the browser and sends nothing.
    await ackButton(page, "undelivered-10471").click();
    await expect(alertsPanel(page).locator("summary")).toHaveText("ACKNOWLEDGED (2)");
    expect(handle.acked(), "no request for a browser alert").toEqual([1]);
    await expect(alertsPanel(page)).toContainText("CRITICAL 2");

    // OPEN of the Haul Review Alert opens the haul volume correction for its entry. Escape returns focus to OPEN.
    const open = alertRow(page, "alert-2").getByRole("button", { name: /^Open: / });
    await open.click();
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).toContainText("Entry 2 of DUMP-01.");
    await expect(dialog(page)).toContainText("It is now 20.0 yd³.");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(open).toBeFocused();

    // OPEN of the Volume Review Alert opens the volume correction of its ticket (task 20.7). Escape returns focus to OPEN
    // and the alert stays active, because only a successful correction resolves it.
    const openVolume = alertRow(page, "alert-3").getByRole("button", { name: /^Open: / });
    await openVolume.click();
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole("heading", { name: "CORRECT VOLUMES" })).toBeVisible();
    await expect(dialog(page)).toContainText("Ticket 10482 of MIX-01.");
    await expect(alertsPanel(page).locator('p[data-kind="info"]')).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(openVolume).toBeFocused();
    await expect(alertRow(page, "alert-3")).toHaveAttribute("data-status", "ACTIVE");

    // A Volume Review Alert of a pour that names no ticket has nothing to correct: OPEN says so and opens no dialog.
    handle.send({
      type: "alert",
      alert: { id: 8, type: "VOLUME_REVIEW", status: "ACTIVE", callSign: "MIX-02", ticketId: null, createdAt: FIXED_TIME.toISOString(), detail: { conditions: ["NO_TICKET"] } },
    });
    const openNoTicket = alertRow(page, "alert-8").getByRole("button", { name: /^Open: / });
    await openNoTicket.click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(alertsPanel(page).locator('p[data-kind="info"]')).toContainText("The pour of MIX-02 names no ticket");
    await expect(alertRow(page, "alert-8")).toHaveAttribute("data-status", "ACTIVE");
  });

  test("a new alert is announced in a live region with the politeness of its severity", async ({ page }, testInfo) => {
    const handle = await openOps(page, testInfo);
    // The alerts the snapshot lists are on screen at load and are not announced. (The NO CONTACT alert is derived from the
    // fleet once the clock passes its limit, so it may be announced; it is not one of the snapshot alerts.)
    expect(await liveAssertive(page).textContent()).not.toContain("HYDRATION EXPIRY");
    await expect(livePolite(page)).toHaveText("");

    handle.send({
      type: "alert",
      alert: {
        id: 6, type: "LOW_STOCK", status: "ACTIVE", plantCode: "CONCRETE_PLANT_1", aggregate: "LIMESTONE", levelTenths: 900,
        thresholdTenths: 1000, createdAt: FIXED_TIME.toISOString(),
      },
    });
    await expect(livePolite(page)).toContainText("Warning: LOW STOCK CONCRETE_PLANT_1.");
    expect(await liveAssertive(page).textContent(), "a warning is not announced assertively").not.toContain("LOW STOCK");

    handle.send({ type: "alert", alert: { id: 7, type: "HYDRATION_EXPIRY", status: "ACTIVE", callSign: "MIX-04", remainingSeconds: 0, createdAt: FIXED_TIME.toISOString() } });
    await expect(liveAssertive(page)).toContainText("Critical: HYDRATION EXPIRY MIX-04.");
    await expect(livePolite(page), "a critical alert does not replace the polite message").toContainText("Warning: LOW STOCK");

    // Both are rows, not toasts: the alerts stay in the list.
    await expect(alertRow(page, "alert-6")).toBeVisible();
    await expect(alertRow(page, "alert-7")).toBeVisible();
    // The live regions are visually hidden.
    for (const region of [liveAssertive(page), livePolite(page)]) {
      const box = await region.evaluate((el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height }; });
      expect(box.w * box.h, "live region is visually hidden").toBeLessThanOrEqual(1);
    }
  });

  test("shows an Unrouted Dump row (acknowledge only) and a pre-cutover Haul Review row (haul-cubic-yards Req 4.6, 4.8, 10.3, 12.5, 12.6)", async ({ page }, testInfo) => {
    const handle = await openOps(page, testInfo);
    // The type ids stay internal: the rows say HAUL REVIEW and UNROUTED DUMP, and VOLUME REVIEW is unchanged.
    expect(await spaced(alertRow(page, "alert-2"))).toContain("HAUL REVIEW");
    expect(await spaced(alertRow(page, "alert-3"))).toContain("VOLUME REVIEW");

    handle.send({ type: "alert", alert: OPS_HAUL_ALERTS.preCutover });
    handle.send({ type: "alert", alert: OPS_HAUL_ALERTS.unrouted });
    await expect(activeRows(page)).toHaveCount(OPS_ALERT_ORDER.length + 2);

    const unrouted = alertRow(page, "alert-10");
    await expect(unrouted).toHaveAttribute("data-severity", "warning");
    const unroutedText = await spaced(unrouted);
    expect(unroutedText).toContain("UNROUTED DUMP");
    expect(unroutedText).not.toContain("DUMP UNROUTED");
    expect(unroutedText).toContain("DUMP-02");
    expect(unroutedText).toContain("Dump from DUMP-02 at 14:22 has no destination plant. Call the driver and book the load by hand.");
    await expect(unrouted.getByRole("button", { name: /^Acknowledge: / })).toHaveCount(1);
    await expect(unrouted.getByRole("button", { name: /^Open: / }), "an unrouted dump has no OPEN").toHaveCount(0);

    const preCutover = alertRow(page, "alert-9");
    const preCutoverText = await spaced(preCutover);
    expect(preCutoverText).toContain("HAUL REVIEW");
    expect(preCutoverText).toContain("DUMP-03");
    expect(preCutoverText).toContain("Frame 10482 from DUMP-03 was sent before the haul volume cutover and adds nothing to any stockpile. Book the load by hand if it was delivered.");
    // It has no haul entry yet, so OPEN says so and opens no dialog.
    await preCutover.getByRole("button", { name: /^Open: / }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(alertsPanel(page).locator('p[data-kind="info"]')).toContainText("DUMP-03 has no haul entry yet.");

    // Acknowledge resolves the Unrouted Dump row into the ACKNOWLEDGED section and posts to the server.
    await unrouted.getByRole("button", { name: /^Acknowledge: / }).click();
    await expect.poll(() => handle.acked()).toEqual([10]);
    await expect(unrouted).toHaveAttribute("data-status", "ACKNOWLEDGED");
    handle.assertNone();
  });

  test("an alert persists across a reload until it is acknowledged (Req 8.5, 31.13, 46.7)", async ({ page }, testInfo) => {
    const handle = await openOps(page, testInfo);
    await reload(page);
    await expect(activeRows(page)).toHaveCount(OPS_ALERT_ORDER.length, { timeout: 30_000 });
    expect(await activeIds(page), "same alerts, same order after a reload").toEqual([...OPS_ALERT_ORDER]);

    // Acknowledge a server alert, a derived UNDELIVERED alert and a derived NO CONTACT alert.
    await ackButton(page, "alert-1").click();
    await ackButton(page, "undelivered-10471").click();
    await ackButton(page, "no-contact-DUMP-05").click();
    await expect(alertsPanel(page).locator("summary")).toHaveText("ACKNOWLEDGED (3)");
    await expect.poll(() => handle.acked()).toEqual([1]);

    await reload(page);
    const remaining = OPS_ALERT_ORDER.filter((id) => !["alert-1", "undelivered-10471", "no-contact-DUMP-05"].includes(id));
    await expect(activeRows(page)).toHaveCount(remaining.length, { timeout: 30_000 });
    expect(await activeIds(page), "acknowledged alerts stay out of the active list").toEqual([...remaining]);
    await expect(alertsPanel(page).locator("summary")).toHaveText("ACKNOWLEDGED (3)");
    await alertsPanel(page).locator("summary").click();
    expect((await ackedIds(page)).sort()).toEqual(["alert-1", "no-contact-DUMP-05", "undelivered-10471"]);

    // A resolved alert is gone: the correction of entry 2 resolves the Tonnage Review Alert.
    handle.send({ type: "alert", alert: { id: 2, type: "TONNAGE_REVIEW", status: "RESOLVED" } });
    await expect(alertRow(page, "alert-2")).toHaveCount(0);
    await reload(page);
    await expect(alertRow(page, "alert-2")).toHaveCount(0);
    await expect(activeRows(page)).toHaveCount(remaining.length - 1, { timeout: 30_000 });
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("inventory panel", () => {
  test("lists the levels per plant in yd³ and marks a level below its threshold with text and an icon", async ({ page }, testInfo) => {
    await openOps(page, testInfo);
    const g = grid(page, "Inventory");
    await expect(g).toBeVisible();
    // No UPDATED column: Req 8 and the design list levels only. The panel header carries the last update time.
    expect(await headerTexts(g)).toEqual(["PLANT", "QUARTZITE", "LIMESTONE"]);
    await expect(gridRows(page, "Inventory")).toHaveCount(3);
    const rows = await gridRows(page, "Inventory").evaluateAll((els) =>
      els.map((r) => ({ i: Number((r as HTMLElement).dataset.index), cells: Array.from(r.querySelectorAll('[role="gridcell"]')).map((c) => (c.textContent ?? "").replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim()) }))
        .sort((a, b) => a.i - b.i).map((r) => r.cells),
    );
    expect(rows[0]![0]).toBe("Block Plant");
    expect(rows[0]![1]).toContain("80.0 yd³");
    expect(rows[0]![1], "LOW is a word").toContain("LOW");
    expect(rows[0]![2]).toContain("150.0 yd³");
    expect(rows[0]![2]).not.toContain("LOW");
    expect(rows[1]).toEqual(["Concrete Plant 1", "240.0 yd³", "310.0 yd³"]);
    expect(rows[2]![0]).toBe("Concrete Plant 2");
    expect(rows[2]![1]).toBe("NO LEVEL");
    expect(rows[2]![2]).toBe("180.0 yd³");
    await expect(gridRows(page, "Inventory").first().locator("svg")).toHaveCount(1); // the LOW icon
    // The icon is not shrunk to zero width and not clipped by its cell, which clips its overflow at the left (Req 44.1).
    const box = await gridRows(page, "Inventory").first().evaluate((r) => {
      const s = r.querySelector("svg")!.getBoundingClientRect();
      const c = r.querySelector("svg")!.closest('[role="gridcell"]')!.getBoundingClientRect();
      return { width: s.width, clipped: c.left - s.left };
    });
    expect(box.width).toBeGreaterThan(0);
    expect(box.clipped).toBeLessThanOrEqual(0);
    await expect(inventoryPanel(page)).toContainText(/UPDATED \d\d:\d\d:\d\d/);
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("logs panel", () => {
  test("BILLING shows TTD money and every field, hides zero-charge rows, and keeps its rows across a reload (Req 9.5, 9.6, 9.8)", async ({ page }, testInfo) => {
    const handle = await openOps(page, testInfo);
    await selectTab(page, "BILLING");
    expect(await headerTexts(grid(page, "Billing"))).toEqual(["TIME", "TYPE", "CALL SIGN", "SITE", "TICKET", "FREE TIME", "WAIT", "EXCESS", "CHARGE"]);
    // The zero-charge Site Demurrage of ticket 10470 is not a row.
    await expect(gridRows(page, "Billing")).toHaveCount(2);
    const byIndex = async () => {
      const rows = await gridRows(page, "Billing").evaluateAll((els) =>
        els.map((r) => ({ i: Number((r as HTMLElement).dataset.index), cells: Array.from(r.querySelectorAll('[role="gridcell"]')).map((c) => (c.textContent ?? "").replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim()) }))
          .sort((a, b) => a.i - b.i).map((r) => r.cells));
      return rows;
    };
    // Newest first: the Site Demurrage 2 min ago, then the loading demurrage 10 min ago.
    expect(await byIndex()).toEqual([
      ["14:30:07", "SITE", "MIX-01", "Couva Pour Site", "10482", "30 min", "40 min", "10 min", "TTD 50.00"],
      ["14:22:07", "LOADING", "DUMP-01", "Tapana Quarry", "", "60 min", "75 min 30 s", "16 min", "TTD 80.00"],
    ]);
    expect(nbsp(await grid(page, "Billing").textContent())).not.toContain("TTD 0.00");

    // A new event arrives, the server keeps it, and a reload lists all three rows.
    handle.send({
      type: "demurrage",
      event: {
        kind: "LOADING", ticketId: null, callSign: "DUMP-02", loadingSite: "Maracas Quarry", freeMinutes: 60, waitSeconds: 4200,
        excessMinutes: 10, chargeCents: 5000, createdAt: new Date(FIXED_TIME.getTime() - 60_000).toISOString(),
      },
    });
    await expect(gridRows(page, "Billing")).toHaveCount(3);
    await reload(page);
    await selectTab(page, "BILLING");
    await expect(gridRows(page, "Billing")).toHaveCount(3);
    expect((await byIndex()).map((r) => r[2])).toEqual(["DUMP-02", "MIX-01", "DUMP-01"]);
  });

  test("HYDRATION shows the remaining time, which changes once a minute with the clock (Req 11.2, 11.6)", async ({ page }, testInfo) => {
    await openOps(page, testInfo);
    await selectTab(page, "HYDRATION");
    expect(await headerTexts(grid(page, "Hydration"))).toEqual(["CALL SIGN", "REMAINING", "EXPIRES", "TICKET", "STATE"]);
    const rows = async () => {
      const all = await gridRows(page, "Hydration").evaluateAll((els) =>
        els.map((r) => ({ i: Number((r as HTMLElement).dataset.index), cells: Array.from(r.querySelectorAll('[role="gridcell"]')).map((c) => (c.textContent ?? "").replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim()) }))
          .sort((a, b) => a.i - b.i).map((r) => r.cells));
      return all;
    };
    await expect(gridRows(page, "Hydration")).toHaveCount(3);
    // Least time left first. The state is a severity badge with text.
    expect(await rows()).toEqual([
      ["MIX-02", "EXPIRED", "14:31:07", "10471", "CRITICAL"],
      ["MIX-03", "26 min", "14:57:37", "10470", "WARNING"],
      ["MIX-04", "1 h 03 min", "15:34:07", "", "OK"],
    ]);

    // Twenty seconds later, in the same minute, nothing changes.
    await page.clock.setFixedTime(new Date(FIXED_TIME.getTime() + 20_000));
    await expect(page.locator("header time")).toHaveText("14:32:27 AST (UTC-4)", { timeout: 10_000 });
    expect((await rows())[1]![1]).toBe("26 min");

    // Past the minute boundary the figures drop by one minute.
    await page.clock.setFixedTime(new Date(FIXED_TIME.getTime() + 60_000));
    await expect(page.locator("header time")).toHaveText("14:33:07 AST (UTC-4)", { timeout: 10_000 });
    await expect.poll(async () => (await rows()).map((r) => r[1])).toEqual(["EXPIRED", "25 min", "1 h 02 min"]);
  });

  test("HAULS shows the cumulative haul volume with the ESTIMATED portion, the entries, and the audit in ascending order", async ({ page }, testInfo) => {
    await openOps(page, testInfo);
    await page.route(/\/api\/tonnage\/3\/audit$/, (r) =>
      r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ audit: OPS_AUDIT }) }));
    await selectTab(page, "HAULS");

    const tapana = `${sourceName(SourceCode.TAPANA_QTZ)} > ${destinationName(DestinationCode.BLOCK_PLANT)}`;
    const maracas = `${sourceName(SourceCode.MARACAS_LMS)} > ${destinationName(DestinationCode.CONCRETE_PLANT_2)}`;
    expect(await headerTexts(grid(page, "Cumulative haul volume"))).toEqual(["ROUTE", "ENTRIES", "TOTAL", "ESTIMATED"]);
    const routes = await gridRows(page, "Cumulative haul volume").evaluateAll((els) =>
      els.map((r) => ({ i: Number((r as HTMLElement).dataset.index), cells: Array.from(r.querySelectorAll('[role="gridcell"]')).map((c) => (c.textContent ?? "").replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim()) }))
        .sort((a, b) => a.i - b.i).map((r) => r.cells));
    // Sorted by route name. Entry 2 (20.0 yd³) is ESTIMATED, so it is the ESTIMATED portion of its route.
    const expected = [
      [tapana, "2", "38.5 yd³", "20.0 yd³"],
      [maracas, "1", "12.0 yd³", "0.0 yd³"],
    ].sort((a, b) => (a[0]! < b[0]! ? -1 : 1));
    expect(routes).toEqual(expected);

    expect(await headerTexts(grid(page, "Haul log"))).toEqual(["TIME", "CALL SIGN", "HAUL VOLUME", "SOURCE", "LOAD TICKET", "CORRECTED", "ACTION"]);
    await expect(gridRows(page, "Haul log")).toHaveCount(3);
    const entries = await gridRows(page, "Haul log").evaluateAll((els) =>
      els.map((r) => ({ i: Number((r as HTMLElement).dataset.index), cells: Array.from(r.querySelectorAll('[role="gridcell"]')).map((c) => (c.textContent ?? "").replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim()) }))
        .sort((a, b) => a.i - b.i).map((r) => r.cells));
    expect(entries.map((r) => r.slice(0, 6))).toEqual([
      ["14:20:07", "DUMP-01", "18.5 yd³", "ENTERED", "ST-4471", "CORRECTED"],
      ["13:50:07", "DUMP-01", "20.0 yd³", "ESTIMATED", "", ""],
      ["13:10:07", "DUMP-01", "12.0 yd³", "ENTERED", "ST-4408", ""],
    ]);

    // Select the corrected entry: its audit entries are listed oldest first although the server sent them newest first.
    await expect(page.getByRole("region", { name: "Haul volume audit" })).toContainText("Select a haul entry");
    await gridRows(page, "Haul log").first().locator('[role="gridcell"]').first().click();
    await expect(grid(page, "Haul volume audit")).toBeVisible();
    await expect(gridRows(page, "Haul volume audit")).toHaveCount(3);
    const audit = await gridRows(page, "Haul volume audit").evaluateAll((els) =>
      els.map((r) => ({ i: Number((r as HTMLElement).dataset.index), cells: Array.from(r.querySelectorAll('[role="gridcell"]')).map((c) => (c.textContent ?? "").replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim()) }))
        .sort((a, b) => a.i - b.i).map((r) => r.cells));
    const at = (a: { correctedAt: string }) => formatLocalTime(Date.parse(a.correctedAt));
    expect(audit).toEqual([
      [at(OPS_AUDIT[1]), "K. Baptiste", "20.0 yd³", "19.5 yd³"],
      [at(OPS_AUDIT[2]), "A. Ramdeen", "19.5 yd³", "19.0 yd³"],
      [at(OPS_AUDIT[0]), "A. Ramdeen", "19.0 yd³", "18.5 yd³"],
    ]);
    expect(audit.map((r) => r[0]), "ascending time").toEqual([...audit.map((r) => r[0]!)].sort());
    expect(OPS_TONNAGE.length).toBe(3);
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("haul volume correction dialog", () => {
  const correct = (page: Page, id: number) => page.getByRole("button", { name: `CORRECT entry ${id} of DUMP-01`, exact: true });

  test("takes 0.1 yd³ steps and a dispatcher name, retries with the same Correction ID, and returns focus to its trigger", async ({ page }, testInfo) => {
    const handle = await openOps(page, testInfo);
    const bodies: { correctionId: string; newTenths: number; dispatcher: string }[] = [];
    await page.route(/\/api\/tonnage\/2\/corrections$/, (r) => {
      bodies.push(JSON.parse(r.request().postData() ?? "{}"));
      if (bodies.length === 1) {
        return r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "The database is unavailable." }) });
      }
      return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...OPS_TONNAGE[1], tonnageTenths: 185, tonnageSource: "ENTERED", corrected: true }) });
    });
    await selectTab(page, "HAULS");
    const trigger = correct(page, 2);
    await trigger.click();
    const d = dialog(page);
    await expect(d).toBeVisible();
    await expect(d.getByRole("heading", { name: "CORRECT HAUL VOLUME" })).toBeVisible();
    await expect(d).toContainText("Entry 2 of DUMP-01. It is now 20.0 yd³. The stockpile of the plant changes by the difference.");
    const tonnage = d.getByLabel("NEW HAUL VOLUME");
    const name = d.getByLabel("DISPATCHER NAME");
    await expect(tonnage).toHaveValue("20.0");
    await expect(d).toContainText("8.0 yd³ to 24.0 yd³ in steps of 0.1 yd³.");
    await expect(d.locator(":focus"), "focus moves into the dialog").toHaveCount(1);

    // 18.55 yd³ is not a multiple of 0.1 yd³ and the name is empty: both fields name the problem and nothing is sent.
    await tonnage.fill("18.55");
    await d.getByRole("button", { name: "APPLY", exact: true }).click();
    // The haul volume field takes focus, so its error is its description, not a live alert (UI-49.1, TC-4).
    await expect(d.locator('p[data-part="field-error"]').first()).toContainText("0.1");
    await expect(d).toContainText("Dispatcher name is empty.");
    await expect(tonnage).toHaveAttribute("aria-invalid", "true");
    expect(bodies, "no request for invalid input").toHaveLength(0);

    await tonnage.fill("18.5");
    await name.fill("A. Ramdeen");
    await d.getByRole("button", { name: "APPLY", exact: true }).click();
    await expect(d.getByText(/Haul entry 2 was not corrected\. The database is unavailable\. Press APPLY to retry\./)).toBeVisible();
    await d.getByRole("button", { name: "APPLY", exact: true }).click();
    await expect(d).toHaveCount(0);
    expect(bodies).toHaveLength(2);
    expect(bodies[1]!.correctionId, "the retry sends the same Correction ID").toBe(bodies[0]!.correctionId);
    expect(bodies[0]).toMatchObject({ newTenths: 185, dispatcher: "A. Ramdeen" });
    expect(bodies[0]!.correctionId).toMatch(/\S{8,}/);
    await expect(trigger, "focus returns to the CORRECT button").toBeFocused();

    // The server then broadcasts the corrected entry and resolves the alert.
    handle.send({ type: "tonnage", entry: { ...OPS_TONNAGE[1], tonnageTenths: 185, tonnageSource: "ENTERED", corrected: true } });
    handle.send({ type: "alert", alert: { id: 2, type: "TONNAGE_REVIEW", status: "RESOLVED" } });
    await expect(alertRow(page, "alert-2")).toHaveCount(0);
    await expect.poll(async () => (await cellTexts(gridRows(page, "Haul log").nth(1)))[2]).toBe("18.5 yd³");
  });

  test("a 409 names the entry, takes a new Correction ID and keeps the dialog open", async ({ page }, testInfo) => {
    await openOps(page, testInfo);
    const ids: string[] = [];
    await page.route(/\/api\/tonnage\/3\/corrections$/, (r) => {
      ids.push(JSON.parse(r.request().postData() ?? "{}").correctionId);
      if (ids.length === 1) {
        // The wording of `haulCorrectionMessages.idUsedForEntry` (src/copy/terms.ts).
        return r.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: `Correction ID ${ids[0]} was already used for haul entry 2. Send the correction with a new Correction ID.` }) });
      }
      return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...OPS_TONNAGE[2], tonnageTenths: 190 }) });
    });
    await selectTab(page, "HAULS");
    await correct(page, 3).click();
    const d = dialog(page);
    await d.getByLabel("NEW HAUL VOLUME").fill("19.0");
    await d.getByLabel("DISPATCHER NAME").fill("K. Baptiste");
    await d.getByRole("button", { name: "APPLY", exact: true }).click();
    await expect(d.getByText(`Haul entry 3 was not corrected. Correction ID ${ids[0]} was already used for haul entry 2. Send the correction with a new Correction ID. Press APPLY to send the correction again with a new Correction ID.`)).toBeVisible();
    await expect(d).toBeVisible();
    await d.getByRole("button", { name: "APPLY", exact: true }).click();
    await expect(d).toHaveCount(0);
    expect(ids).toHaveLength(2);
    expect(ids[1], "a new Correction ID after a 409").not.toBe(ids[0]);
    await expect(correct(page, 3)).toBeFocused();
  });

  test("Escape and CANCEL close the dialog and return focus to the CORRECT button", async ({ page }, testInfo) => {
    await openOps(page, testInfo);
    await selectTab(page, "HAULS");
    const trigger = correct(page, 1);
    await trigger.click();
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await trigger.click();
    await dialog(page).getByRole("button", { name: "CANCEL", exact: true }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("accessibility, layout and requests", () => {
  /** Checks the page with each log tab, the acknowledged section and the open dialog. */
  async function axeEverywhere(page: Page): Promise<void> {
    await checkAxe(page);
    for (const tab of ["BILLING", "HAULS", "HYDRATION"] as const) {
      await selectTab(page, tab);
      await checkAxe(page);
    }
    await selectTab(page, "HAULS");
    await correctButton(page).click();
    await expect(dialog(page)).toBeVisible();
    await checkAxe(page);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
  }
  const correctButton = (page: Page) => page.getByRole("button", { name: "CORRECT entry 2 of DUMP-01", exact: true });

  test("axe: no serious or critical violations in the dark and the light theme, including the open dialog", async ({ page }, testInfo) => {
    const handle = await openOps(page, testInfo);
    const own = themeFor(testInfo);
    await ackButton(page, "alert-1").click();
    await expect.poll(() => handle.acked()).toEqual([1]);
    await alertsPanel(page).locator("summary").click(); // the acknowledged section is open too
    await axeEverywhere(page);
    await page.getByRole("button", { name: "Theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", own === "dash-dark" ? "dash-light" : "dash-dark");
    await axeEverywhere(page);
    handle.assertNone();
  });

  test("axe: no serious or critical violations with the Haul Review and Unrouted Dump rows, in the dark and the light theme", async ({ page }, testInfo) => {
    const handle = await openOps(page, testInfo);
    handle.send({ type: "alert", alert: OPS_HAUL_ALERTS.preCutover });
    handle.send({ type: "alert", alert: OPS_HAUL_ALERTS.unrouted });
    await expect(activeRows(page)).toHaveCount(OPS_ALERT_ORDER.length + 2);
    const own = themeFor(testInfo);
    await checkAxe(page);
    await page.getByRole("button", { name: "Theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", own === "dash-dark" ? "dash-light" : "dash-dark");
    await checkAxe(page);
    handle.assertNone();
  });

  test("wide: no page scroll at 1920x1080 with the Haul Review and Unrouted Dump rows added", async ({ page }, testInfo) => {
    test.skip((page.viewportSize()?.width ?? 0) < WIDE_MIN, "wide profile only");
    const handle = await openOps(page, testInfo);
    handle.send({ type: "alert", alert: OPS_HAUL_ALERTS.preCutover });
    handle.send({ type: "alert", alert: OPS_HAUL_ALERTS.unrouted });
    await expect(activeRows(page)).toHaveCount(OPS_ALERT_ORDER.length + 2);
    await expectNoScroll(page);
    await selectTab(page, "HAULS");
    await expectNoScroll(page);
  });

  test("wide: no page scroll at 1920x1080 with every panel full", async ({ page }, testInfo) => {
    test.skip((page.viewportSize()?.width ?? 0) < WIDE_MIN, "wide profile only");
    await openOps(page, testInfo);
    await expectNoScroll(page);
    for (const tab of ["BILLING", "HAULS", "HYDRATION"] as const) {
      await selectTab(page, tab);
      await expectNoScroll(page);
    }
    const vp = page.viewportSize()!;
    const boxes = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>("[data-panel]")).map((el) => { const r = el.getBoundingClientRect(); return { p: el.dataset.panel, right: r.right, bottom: r.bottom }; }));
    for (const b of boxes) {
      expect(b.right, `${b.p} right`).toBeLessThanOrEqual(vp.width + 0.5);
      expect(b.bottom, `${b.p} bottom`).toBeLessThanOrEqual(vp.height + 0.5);
    }
  });

  test("compact: the page does not scroll and the alert list and logs scroll inside their panels at 1366x768", async ({ page }, testInfo) => {
    test.skip((page.viewportSize()?.width ?? 0) >= WIDE_MIN, "compact profile only");
    await openOps(page, testInfo);
    await expectNoScroll(page);
    // The last alert is reached by scrolling inside the Alert Area and ends inside the panel.
    const last = alertRow(page, OPS_ALERT_ORDER[OPS_ALERT_ORDER.length - 1]!);
    await last.scrollIntoViewIfNeeded();
    const m = await page.evaluate(() => {
      const panel = document.querySelector('[data-panel="alerts"]')!.getBoundingClientRect();
      const row = document.querySelector('[data-panel="alerts"] li[data-alert-id="alert-3"]')!.getBoundingClientRect();
      return { pageScroll: document.documentElement.scrollTop, rowBottom: row.bottom, rowTop: row.top, panelBottom: panel.bottom, panelTop: panel.top };
    });
    expect(m.pageScroll, "the page did not scroll").toBe(0);
    expect(m.rowBottom, "last alert inside the panel").toBeLessThanOrEqual(m.panelBottom + 0.5);
    expect(m.rowTop, "last alert inside the panel").toBeGreaterThanOrEqual(m.panelTop - 0.5);
    for (const tab of ["BILLING", "HAULS", "HYDRATION"] as const) {
      await selectTab(page, tab);
      await expectNoScroll(page);
      const overflow = await page.evaluate(() => getComputedStyle(document.querySelector('[data-panel="logs"] [role="tabpanel"]:not([data-state="inactive"])')!).overflowY);
      expect(overflow, `${tab} content scrolls inside the panel`).toBe("auto");
    }
    await expectNoScroll(page);
  });

  test("no request goes to a host other than the app origin, through every panel and the dialog", async ({ page }, testInfo) => {
    const handle = await openOps(page, testInfo);
    await ackButton(page, "alert-1").click();
    await expect.poll(() => handle.acked()).toEqual([1]);
    for (const tab of ["BILLING", "HAULS", "HYDRATION"] as const) await selectTab(page, tab);
    await selectTab(page, "HAULS");
    await correctButton(page).click();
    await expect(dialog(page)).toBeVisible();
    handle.assertNone();
    expect(new Set(handle.hosts()), "hosts contacted").toEqual(new Set([ORIGIN]));
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Visual regression of the five states. The project fixes the theme and the viewport, so each baseline is one of the
// four dashboard projects (dark and light, wide and compact).

test.describe("visual regression", () => {
  const STATES: readonly PanelStateName[] = ["ready", "empty", "loading", "error", "offline"];

  for (const state of STATES) {
    // The snapshot file of the HAULS tab keeps the name `logs-tonnage-*` of the committed baselines (the tab id is TONNAGE).
    test(`${state}: alerts, inventory and the BILLING, TONNAGE and HYDRATION tabs`, async ({ page }, testInfo) => {
      await page.route(/\/api\/tonnage\/\d+\/audit$/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ audit: [] }) }));
      if (state === "ready") await openOps(page, testInfo);
      else await openConsole(page, testInfo, { state });
      await expect(alertsPanel(page)).toHaveScreenshot(`alerts-${state}.png`);
      await expect(inventoryPanel(page)).toHaveScreenshot(`inventory-${state}.png`);
      for (const tab of ["BILLING", "HAULS", "HYDRATION"] as const) {
        await selectTab(page, tab);
        await expect(logsPanel(page)).toHaveScreenshot(`logs-${tab === "HAULS" ? "tonnage" : tab.toLowerCase()}-${state}.png`);
      }
    });
  }

  test("ready: the Alert Area with a Haul Review row, a pre-cutover Haul Review row and an Unrouted Dump row", async ({ page }, testInfo) => {
    const handle = await openOps(page, testInfo);
    handle.send({ type: "alert", alert: OPS_HAUL_ALERTS.preCutover });
    handle.send({ type: "alert", alert: OPS_HAUL_ALERTS.unrouted });
    await expect(activeRows(page)).toHaveCount(OPS_ALERT_ORDER.length + 2);
    // The list scrolls inside its panel: bring the last rows into view so the snapshot shows the Unrouted Dump row.
    await alertRow(page, "alert-10").scrollIntoViewIfNeeded();
    await expect(alertRow(page, "alert-10")).toBeInViewport();
    await expect(alertsPanel(page)).toHaveScreenshot("alerts-haul-unrouted.png");
  });

  test("ready: the acknowledged section of the Alert Area", async ({ page }, testInfo) => {
    const handle = await openOps(page, testInfo);
    await ackButton(page, "alert-1").click();
    await expect.poll(() => handle.acked()).toEqual([1]);
    await ackButton(page, "undelivered-10471").click();
    await alertsPanel(page).locator("summary").click();
    await expect(ackRows(page)).toHaveCount(2);
    await expect(alertsPanel(page)).toHaveScreenshot("alerts-acknowledged.png");
  });

  test("the haul volume correction dialog, open and with its errors", async ({ page }, testInfo) => {
    await openOps(page, testInfo);
    await selectTab(page, "HAULS");
    await page.getByRole("button", { name: "CORRECT entry 2 of DUMP-01", exact: true }).click();
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).locator(":focus")).toHaveCount(1);
    await expect(dialog(page)).toHaveScreenshot("dialog-open.png");
    await dialog(page).getByLabel("NEW HAUL VOLUME").fill("18.55");
    await dialog(page).getByRole("button", { name: "APPLY", exact: true }).click();
    await expect(dialog(page)).toContainText("Dispatcher name is empty.");
    await expect(dialog(page)).toHaveScreenshot("dialog-errors.png");
  });
});
