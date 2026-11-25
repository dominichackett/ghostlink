import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { checkAxe, expectNoScroll, setTheme, themeFor } from "../helpers";
import { FIXED_TIME, openConsole, type ConsoleHandle, type PanelStateName } from "../helpers/dashboard";

// VOLUMES panel: the daily summary per Batching Plant and per customer name (task 20.10; Req 39.2, 39.3, 39.4, 39.5, 43.6,
// 46.4, 46.9-46.11, 48.4, 49.3, 49.7, 50.2, 50.4, 50.8). The server is stubbed as in the other Dashboard specs: `/ws` answers
// with a snapshot of tickets and Pour Records, and `pour` messages are sent over the stubbed socket.
// Operational day at FIXED_TIME (14:32:07 in Port of Spain): 2025-03-12T04:00:00.000Z to 2025-03-13T04:00:00.000Z.

test.describe.configure({ timeout: 150_000 });

const ORIGIN = `127.0.0.1:${process.env.E2E_PORT ?? "3100"}`;
const nbsp = (s: string | null): string => (s ?? "").replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim();

const ticketRow = (ticketId: number, batchingPlant: string | null, customer: string) => ({
  ticketId, callSign: "MIX-01", customer, jobSite: "Couva Pour Site", mixDesign: "C25", volumeTenths: 60,
  batchTime: "2025-03-12T12:00:00.000Z", ticketStatus: "COMPLETED", deliveryState: "DELIVERED", revision: 1, attemptCount: 1,
  lastAttempt: { transport: "INTERNET", startedAt: "2025-03-12T12:05:00.000Z" }, siteLat: 10.42, siteLon: -61.45, notes: "",
  batchingPlant,
});
const pourRow = (ticketId: number, orderedTenths: number, pouredTenths: number, returnedTenths: number, pourCompleteAt: string) => ({
  ticketId, orderedTenths, pouredTenths, returnedTenths, pourCompleteAt, reasonCode: returnedTenths > 0 ? 1 : 0,
  onSiteWaitSec: 600, pourDurationSec: 1800, corrected: false,
});

/** Four pours in the day and one that completed in the last millisecond of the day before (not counted). */
const VOLUME_FIXTURE = {
  tickets: [
    ticketRow(20001, "CONCRETE_PLANT_2", "Maharaj Homes"),
    ticketRow(20002, null, "Ali & Sons"),
    ticketRow(20003, "CONCRETE_PLANT_1", "Singh Builders"),
    ticketRow(20004, "BLOCK_PLANT", "Maharaj Homes"),
    ticketRow(20005, "CONCRETE_PLANT_1", "Ramdeen Builders"),
  ],
  pours: [
    pourRow(20001, 60, 50, 10, "2025-03-12T12:00:00.000Z"),
    pourRow(20002, 45, 45, 0, "2025-03-12T15:00:00.000Z"),
    pourRow(20003, 80, 80, 0, "2025-03-12T16:00:00.000Z"),
    pourRow(20004, 100, 95, 5, "2025-03-12T17:00:00.000Z"),
    pourRow(20005, 90, 90, 0, "2025-03-12T03:59:59.999Z"),
  ],
} as const;

const PLANT_ROWS = [
  ["Block Plant", "10.0 m³", "9.5 m³", "0.5 m³"],
  ["Concrete Plant 1", "8.0 m³", "8.0 m³", "0.0 m³"],
  ["Concrete Plant 2", "6.0 m³", "5.0 m³", "1.0 m³"],
  ["UNASSIGNED", "4.5 m³", "4.5 m³", "0.0 m³"],
];
const CUSTOMER_ROWS = [
  ["Ali & Sons", "4.5 m³", "4.5 m³", "0.0 m³"],
  ["Maharaj Homes", "16.0 m³", "14.5 m³", "1.5 m³"],
  ["Singh Builders", "8.0 m³", "8.0 m³", "0.0 m³"],
];

const volumesPanel = (page: Page) => page.locator('[data-panel="volumes"]');
const grid = (page: Page, name: "Volumes by plant" | "Volumes by customer") => volumesPanel(page).locator(`[role="grid"][aria-label="${name}"]`);
const groupTab = (page: Page, name: "PLANT" | "CUSTOMER") => volumesPanel(page).getByRole("tab", { name, exact: true });

/** Cell texts of every row in display order. */
async function table(page: Page, name: "Volumes by plant" | "Volumes by customer"): Promise<string[][]> {
  const rows = await grid(page, name).locator('[role="row"][data-index]').evaluateAll((els) =>
    els.map((r) => ({
      i: Number((r as HTMLElement).dataset.index),
      cells: Array.from(r.querySelectorAll('[role="gridcell"]')).map((c) => (c.textContent ?? "").replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim()),
    })).sort((a, b) => a.i - b.i).map((r) => r.cells));
  return rows;
}

async function showGrouping(page: Page, name: "PLANT" | "CUSTOMER"): Promise<void> {
  const tab = groupTab(page, name);
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

/** In the compact profile the volumes panel is the VOLUMES tab beside INVENTORY. Selects it, and does nothing in the wide profile. */
async function showVolumes(page: Page): Promise<void> {
  const outer = page.getByRole("tab", { name: "VOLUMES", exact: true });
  if ((await outer.count()) > 0) {
    await outer.click();
    await expect(outer).toHaveAttribute("aria-selected", "true");
  }
}

async function openVolumes(page: Page, testInfo: TestInfo, viewport?: { width: number; height: number }): Promise<ConsoleHandle> {
  const handle = await openConsole(page, testInfo, { state: "ready", ticketData: VOLUME_FIXTURE, ...(viewport ? { viewport } : {}) });
  await showVolumes(page);
  await expect(grid(page, "Volumes by plant").locator('[role="row"][data-index]')).toHaveCount(PLANT_ROWS.length, { timeout: 30_000 });
  return handle;
}

/** Message the server sends after the commit of a pour (design, Sync protocol). */
const pourMessage = (p: ReturnType<typeof pourRow>, t: ReturnType<typeof ticketRow>) => ({ type: "pour", pour: p, ticket: t });

// ---------------------------------------------------------------------------------------------------------------

test.describe("volume summaries", () => {
  test("shows the plant table with UNASSIGNED and the customer table, volumes in m³ with one decimal (Req 39.2, 39.3, 39.4, 48.4)", async ({ page }, testInfo) => {
    await openVolumes(page, testInfo);
    expect((await grid(page, "Volumes by plant").locator('[role="columnheader"]').allTextContents()).map(nbsp)).toEqual(["PLANT", "ORDERED", "POURED", "RETURNED"]);
    // The pour that completed in the last millisecond of the day before is not counted (ticket 20005, Concrete Plant 1).
    expect(await table(page, "Volumes by plant")).toEqual(PLANT_ROWS);

    await showGrouping(page, "CUSTOMER");
    expect((await grid(page, "Volumes by customer").locator('[role="columnheader"]').allTextContents()).map(nbsp)).toEqual(["CUSTOMER", "ORDERED", "POURED", "RETURNED"]);
    expect(await table(page, "Volumes by customer")).toEqual(CUSTOMER_ROWS);
    for (const row of await table(page, "Volumes by customer")) for (const v of row.slice(1)) expect(v).toMatch(/^-?\d+\.\d m³$/);

    await showGrouping(page, "PLANT");
    expect(await table(page, "Volumes by plant")).toEqual(PLANT_ROWS);
  });

  test("volume cells are right-aligned and monospace, and the name cell is not (Req 43.6, 46.4)", async ({ page }, testInfo) => {
    await openVolumes(page, testInfo);
    for (const [group, name] of [["PLANT", "Volumes by plant"], ["CUSTOMER", "Volumes by customer"]] as const) {
      await showGrouping(page, group);
      const cells = await grid(page, name).locator('[role="row"][data-index]').first().locator('[role="gridcell"]').evaluateAll((cs) =>
        cs.map((c) => ({ align: getComputedStyle(c).textAlign, family: getComputedStyle(c).fontFamily, height: c.getBoundingClientRect().height })));
      expect(cells[0]!.align).not.toBe("right");
      for (const c of cells.slice(1)) expect(c.align).toBe("right");
      expect(cells[1]!.family).toMatch(/mono/i); // the monospace token, a self-hosted IBM Plex Mono face
      for (const c of cells) expect(c.height).toBeLessThanOrEqual(32);
      const heads = await grid(page, name).locator('[role="columnheader"]').evaluateAll((hs) => hs.map((h) => getComputedStyle(h).textAlign));
      expect(heads.slice(1)).toEqual(["right", "right", "right"]);
    }
  });

  test("no cell of either table is clipped, and the page does not scroll (Req 50.8)", async ({ page }, testInfo) => {
    await openVolumes(page, testInfo);
    await expectNoScroll(page);
    for (const [group, name] of [["PLANT", "Volumes by plant"], ["CUSTOMER", "Volumes by customer"]] as const) {
      await showGrouping(page, group);
      const g = grid(page, name);
      const problems = await g.evaluate((el) => {
        const out: string[] = [];
        const frame = el.getBoundingClientRect();
        for (const c of Array.from(el.querySelectorAll('[role="gridcell"], [role="columnheader"]')) as HTMLElement[]) {
          const r = c.getBoundingClientRect();
          if (r.right > frame.right + 0.5) out.push(`${c.textContent} right ${r.right} beyond ${frame.right}`);
          if (c.scrollWidth > c.clientWidth + 1) out.push(`${c.textContent} content ${c.scrollWidth} wider than ${c.clientWidth}`);
        }
        const scroller = el.firstElementChild as HTMLElement;
        if (scroller.scrollWidth > scroller.clientWidth + 1) out.push("table scrolls sideways");
        if (scroller.scrollHeight > scroller.clientHeight + 1) out.push("table scrolls vertically");
        return out;
      });
      expect(problems, `${group} table`).toEqual([]);
    }
    const vp = page.viewportSize()!;
    const box = (await volumesPanel(page).boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
    expect(box.y + box.height).toBeLessThanOrEqual(vp.height);
  });

  test("a `pour` message updates the totals within 200 ms, a correction replaces its row, and `returned` leaves the sums (Req 39.5)", async ({ page }, testInfo) => {
    const handle = await openVolumes(page, testInfo);
    const unassigned = () => grid(page, "Volumes by plant").locator('[role="row"]').filter({ hasText: "UNASSIGNED" });

    // A new pour of a ticket with no plant completes one minute before the fixed time.
    handle.send(pourMessage(pourRow(20006, 30, 30, 0, new Date(FIXED_TIME.getTime() - 60_000).toISOString()), ticketRow(20006, null, "Ali & Sons")));
    await expect(unassigned().locator('[role="gridcell"]').nth(1)).toHaveText("7.5 m³", { timeout: 200 });
    expect((await table(page, "Volumes by plant")).find((r) => r[0] === "UNASSIGNED")).toEqual(["UNASSIGNED", "7.5 m³", "7.5 m³", "0.0 m³"]);
    await showGrouping(page, "CUSTOMER");
    expect((await table(page, "Volumes by customer")).find((r) => r[0] === "Ali & Sons")).toEqual(["Ali & Sons", "7.5 m³", "7.5 m³", "0.0 m³"]);

    // A volume correction of ticket 20001 changes poured 5.0 to 4.0 and returned 1.0 to 2.0: replaced, not added.
    handle.send(pourMessage({ ...pourRow(20001, 60, 40, 20, "2025-03-12T12:00:00.000Z"), corrected: true }, ticketRow(20001, "CONCRETE_PLANT_2", "Maharaj Homes")));
    await expect(grid(page, "Volumes by customer").locator('[role="row"]').filter({ hasText: "Maharaj Homes" }).locator('[role="gridcell"]').nth(2)).toHaveText("13.5 m³", { timeout: 200 });
    expect((await table(page, "Volumes by customer")).find((r) => r[0] === "Maharaj Homes")).toEqual(["Maharaj Homes", "16.0 m³", "13.5 m³", "2.5 m³"]);

    // A `returned` message is applied without changing the sums of the Pour Records.
    handle.send({
      type: "returned",
      record: { id: 1, ticketId: 20001, plantCode: "CONCRETE_PLANT_2", volumeTenths: 20, reasonCode: 1, returnedAt: FIXED_TIME.toISOString(), disposition: "PENDING", dispositionBy: null, dispositionAt: null },
    });
    await expect(volumesPanel(page)).toContainText(/UPDATED \d\d:\d\d:\d\d/);
    expect((await table(page, "Volumes by customer")).find((r) => r[0] === "Maharaj Homes")).toEqual(["Maharaj Homes", "16.0 m³", "13.5 m³", "2.5 m³"]);

    // A pour that completed before the day starts is not counted.
    handle.send(pourMessage(pourRow(20007, 50, 50, 0, "2025-03-12T03:59:59.999Z"), ticketRow(20007, null, "Ali & Sons")));
    await page.waitForTimeout(300);
    expect((await table(page, "Volumes by customer")).find((r) => r[0] === "Ali & Sons")).toEqual(["Ali & Sons", "7.5 m³", "7.5 m³", "0.0 m³"]);
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("accessibility and requests", () => {
  test("axe: no serious or critical violations in the dark and the light theme, with each grouping (Req 49.7, 50.4)", async ({ page }, testInfo) => {
    const handle = await openVolumes(page, testInfo);
    const own = themeFor(testInfo);
    const other = own === "dash-dark" ? "dash-light" : "dash-dark";
    const everywhere = async () => {
      await showGrouping(page, "PLANT");
      await checkAxe(page);
      await showGrouping(page, "CUSTOMER");
      await checkAxe(page);
    };
    await everywhere();
    await setTheme(page, other);
    await everywhere();
    await setTheme(page, own);
    handle.assertNone();
  });

  test("the grouping tabs and the tables are reachable by keyboard (Req 49.2, 49.3)", async ({ page }, testInfo) => {
    await openVolumes(page, testInfo);
    await groupTab(page, "PLANT").focus();
    await page.keyboard.press("ArrowRight");
    await expect(groupTab(page, "CUSTOMER")).toHaveAttribute("aria-selected", "true");
    await expect(groupTab(page, "CUSTOMER")).toBeFocused();
    const outline = await groupTab(page, "CUSTOMER").evaluate((el) => getComputedStyle(el).outlineWidth);
    expect(parseFloat(outline)).toBeGreaterThanOrEqual(2);
    await page.keyboard.press("ArrowLeft");
    await expect(groupTab(page, "PLANT")).toHaveAttribute("aria-selected", "true");
  });

  test("no request goes to a host other than the app origin", async ({ page }, testInfo) => {
    const handle = await openVolumes(page, testInfo);
    handle.send(pourMessage(pourRow(20006, 30, 30, 0, new Date(FIXED_TIME.getTime() - 60_000).toISOString()), ticketRow(20006, null, "Ali & Sons")));
    await showGrouping(page, "CUSTOMER");
    handle.assertNone();
    expect(new Set(handle.hosts()), "hosts contacted").toEqual(new Set([ORIGIN]));
    // The summary follows the broadcast alone: no request to a report route.
    expect(handle.urls().filter((u) => /\/api\/reports\//.test(u))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Visual regression of the five states. The project fixes the theme and the viewport, so the baselines are the four
// dashboard projects (dark and light, wide and compact).

test.describe("visual regression", () => {
  const STATES: readonly PanelStateName[] = ["ready", "empty", "loading", "error", "offline"];

  for (const state of STATES) {
    test(`VOLUMES panel, ${state}`, async ({ page }, testInfo) => {
      if (state === "ready") await openVolumes(page, testInfo);
      else {
        await openConsole(page, testInfo, { state });
        await showVolumes(page);
      }
      await page.evaluate(() => document.fonts.ready);
      const panel: Locator = volumesPanel(page);
      await expect(panel).toHaveScreenshot(`volumes-${state}.png`);
    });
  }
});
