import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { formatLocalTime } from "../../../src/copy/format";
import { checkAxe, expectNoScroll, setTheme, themeFor } from "../helpers";
import {
  FIXED_TIME, RETURNED_FIXTURE, RETURNED_ORDER, openConsole, waitForConsole, type ConsoleHandle, type PanelStateName,
} from "../helpers/dashboard";

// RETURNED tab of the logs panel and its Disposition dialog (task 20.9; Req 37.4, 37.5, 37.6, 37.8, 43.6, 46.4, 46.9-46.11,
// 48.4, 49.3, 49.7, 50.2, 50.4, 50.8). The server is stubbed as in the other Dashboard specs: `/ws` answers with the
// snapshot and `PATCH /api/returned-concrete/{id}/disposition` is answered by the test. `GET /api/config` answers the
// Fixture Configuration of the helper (`DASHBOARD_CONFIG_BODY`), so the return reason labels are its ones.

test.describe.configure({ timeout: 150_000 });

const ORIGIN = `127.0.0.1:${process.env.E2E_PORT ?? "3100"}`;
const PATCH_URL = /\/api\/returned-concrete\/(\d+)\/disposition$/;
const nbsp = (s: string | null): string => (s ?? "").replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim();

const logsPanel = (page: Page) => page.locator('[data-panel="logs"]');
// A CSS locator, not `getByRole`: with the dialog open the grid is aria-hidden and `getByRole` skips it.
const grid = (page: Page) => page.locator('[role="grid"][aria-label="Returned concrete"]');
const gridRows = (page: Page) => grid(page).locator('[role="row"][data-index]');
const dialog = (page: Page) => page.getByRole("dialog");
const setButton = (page: Page, ticketId: number, word: "SET" | "CHANGE" = "SET") =>
  page.getByRole("button", { name: `${word} disposition of ticket ${ticketId}`, exact: true });
const dispositionSelect = (d: Locator) => d.getByRole("combobox", { name: "DISPOSITION", exact: true });
const dispatcherField = (d: Locator) => d.getByLabel("DISPATCHER NAME");
const apply = (d: Locator) => d.getByRole("button", { name: "APPLY", exact: true });

interface Patched { id: number; body: { disposition: string; dispatcher: string } }

async function selectReturned(page: Page): Promise<void> {
  const tab = page.getByRole("tab", { name: "RETURNED", exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

/** Console with the returned fixture and the RETURNED tab selected, waited until every row is on screen. */
async function openReturned(page: Page, testInfo: TestInfo, viewport?: { width: number; height: number }): Promise<ConsoleHandle> {
  const handle = await openConsole(page, testInfo, { state: "ready", returnedData: RETURNED_FIXTURE, ...(viewport ? { viewport } : {}) });
  await selectReturned(page);
  await expect(gridRows(page)).toHaveCount(RETURNED_FIXTURE.length, { timeout: 30_000 });
  return handle;
}

/** Cell texts of every row in display order. */
async function table(page: Page): Promise<string[][]> {
  const rows = await gridRows(page).evaluateAll((els) =>
    els.map((r) => ({
      i: Number((r as HTMLElement).dataset.index),
      // Text nodes are joined with a space, so a badge and the button beside it do not run together.
      cells: Array.from(r.querySelectorAll('[role="gridcell"]')).map((c) => {
        const parts: string[] = [];
        const walker = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) parts.push(n.textContent ?? "");
        return parts.join(" ").replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim();
      }),
    })).sort((a, b) => a.i - b.i).map((r) => r.cells));
  return rows;
}

/** Stubs the route and returns the bodies it received. `answer` gets the 1-based call number. */
async function stubPatch(
  page: Page,
  answer: (n: number, p: Patched) => { status: number; body: unknown },
): Promise<Patched[]> {
  const patched: Patched[] = [];
  await page.route(PATCH_URL, (r) => {
    const id = Number(PATCH_URL.exec(r.request().url())![1]);
    expect(r.request().method()).toBe("PATCH");
    const p = { id, body: JSON.parse(r.request().postData() ?? "{}") } as Patched;
    patched.push(p);
    const a = answer(patched.length, p);
    return r.fulfill({ status: a.status, contentType: "application/json", body: JSON.stringify(a.body) });
  });
  return patched;
}

const settled = (id: number, disposition: string, by: string) => {
  const base = RETURNED_FIXTURE.find((r) => r.id === id)!;
  return { ...base, disposition, dispositionBy: by, dispositionAt: FIXED_TIME.toISOString() };
};

async function choose(page: Page, d: Locator, label: string): Promise<void> {
  await dispositionSelect(d).click();
  await page.getByRole("option", { name: label, exact: true }).click();
}

async function messages(d: Locator): Promise<string[]> {
  return (await d.locator('p[role="alert"]').allTextContents()).map(nbsp);
}

/** Reloads the page, waits for the shell and puts the fixed clock back. */
async function reload(page: Page): Promise<void> {
  await page.clock.setFixedTime(new Date(FIXED_TIME.getTime() - 60_000));
  await page.reload();
  await waitForConsole(page);
  await page.clock.setFixedTime(FIXED_TIME);
  await expect(page.locator("header time")).toHaveText("14:32:07 AST (UTC-4)", { timeout: 10_000 });
}

// ---------------------------------------------------------------------------------------------------------------

test.describe("returned concrete table", () => {
  test("shows the ticket, plant, volume in m³, return reason, return time and Disposition of every record (Req 37.4, 48.4, 48.5)", async ({ page }, testInfo) => {
    await openReturned(page, testInfo);
    const headers = (await grid(page).locator('[role="columnheader"]').allTextContents()).map(nbsp);
    expect(headers).toEqual(["TICKET", "DISPOSITION", "PLANT", "VOLUME", "REASON", "RETURNED"]);

    // The reason labels come from the config once it is read.
    await expect.poll(async () => (await table(page))[0]?.[4]).toBe("Customer refused");
    const at = (i: number) => formatLocalTime(Date.parse(RETURNED_FIXTURE[i]!.returnedAt));
    expect(await table(page)).toEqual([
      ["10482", "PENDING SET", "CONCRETE_PLANT_2", "1.0 m³", "Customer refused", at(0)],
      ["10475", "PENDING SET", "UNASSIGNED", "0.5 m³", "Customer refused", at(2)],
      ["10470", "REUSED CHANGE", "CONCRETE_PLANT_1", "2.5 m³", "Site not ready", at(1)],
      ["10460", "WASTED CHANGE", "CONCRETE_PLANT_2", "3.0 m³", "Site not ready", at(3)],
    ]);
    // 24-hour time in Port of Spain: the first record returned 40 min before 14:32:07.
    expect(at(0)).toBe("13:52:07");
    // The volume column is a number column and is right-aligned (Req 43.6).
    const aligns = await gridRows(page).first().locator('[role="gridcell"]').evaluateAll((cs) => cs.map((c) => getComputedStyle(c).textAlign));
    expect(aligns[3]).toBe("right");
    expect(aligns[0]).not.toBe("right");
  });

  test("lists PENDING records first and marks them with text, an icon and a warning edge, not colour alone (Req 37.4, 44.2)", async ({ page }, testInfo) => {
    await openReturned(page, testInfo);
    expect((await table(page)).map((r) => Number(r[0]))).toEqual([...RETURNED_ORDER]);

    const rows = await gridRows(page).evaluateAll((els) =>
      els.map((r) => {
        const badge = r.querySelector('[data-tone="delivery-pending"]');
        const cs = getComputedStyle(r);
        return {
          tone: r.getAttribute("data-tone"), edge: cs.borderLeftColor, bg: cs.backgroundColor,
          badgeText: (badge?.textContent ?? "").trim(), badgeIcons: badge?.querySelectorAll("svg").length ?? 0,
          settledIcons: r.querySelectorAll('[role="gridcell"]:nth-child(2) svg').length,
        };
      }));
    expect(rows.map((r) => r.tone)).toEqual(["attention", "attention", null, null]);
    for (const r of rows.slice(0, 2)) {
      expect(r.badgeText).toBe("PENDING");
      expect(r.badgeIcons, "PENDING badge has an icon").toBe(1);
    }
    for (const r of rows.slice(2)) expect(r.badgeText, "settled row has no PENDING badge").toBe("");
    expect(rows[0]!.edge, "PENDING rows have their own edge colour").not.toBe(rows[2]!.edge);
    expect(rows[0]!.bg, "PENDING rows have their own background").not.toBe(rows[2]!.bg);
    expect(rows[2]!.settledIcons, "a settled Disposition has an icon and text").toBe(1);
  });

  test("the Disposition and its button are in view without scrolling the table, and no cell of them is clipped", async ({ page }, testInfo) => {
    await openReturned(page, testInfo);
    const clipped = await gridRows(page).evaluateAll((els) => {
      const out: string[] = [];
      for (const r of els) {
        const frame = r.closest('[role="grid"]')!.getBoundingClientRect();
        const cell = r.querySelectorAll('[role="gridcell"]')[1] as HTMLElement;
        const c = cell.getBoundingClientRect();
        if (c.right > frame.right + 0.5) out.push(`cell right ${c.right} beyond frame ${frame.right}`);
        if (cell.scrollWidth > cell.clientWidth + 1) out.push(`cell content ${cell.scrollWidth} wider than ${cell.clientWidth}`);
        const b = r.querySelector("button")!.getBoundingClientRect();
        if (b.right > frame.right + 0.5) out.push(`button right ${b.right} beyond frame ${frame.right}`);
      }
      return out;
    });
    expect(clipped, "clipped Disposition cells").toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("Disposition dialog", () => {
  test("SET opens a dialog with the Disposition select and the dispatcher name, and Escape returns focus to SET", async ({ page }, testInfo) => {
    await openReturned(page, testInfo);
    const trigger = setButton(page, 10482);
    await trigger.click();
    const d = dialog(page);
    await expect(d).toBeVisible();
    await expect(d.getByRole("heading", { name: "SET DISPOSITION" })).toBeVisible();
    await expect(d).toContainText("Ticket 10482 returned 1.0 m³ to CONCRETE_PLANT_2. Disposition is PENDING.");
    await expect(dispositionSelect(d)).toContainText("Choose a disposition");
    await expect(dispatcherField(d)).toHaveValue("");
    await dispositionSelect(d).click();
    expect(await page.getByRole("option").allTextContents()).toEqual(["REUSED", "WASTED", "CREDITED"]);
    await page.getByRole("option", { name: "REUSED", exact: true }).click();
    await expect(dispositionSelect(d)).toContainText("REUSED");
    await page.keyboard.press("Escape");
    await expect(d).toHaveCount(0);
    await expect(trigger).toBeFocused();

    // CHANGE on a settled record names who set it and when.
    await setButton(page, 10470, "CHANGE").click();
    await expect(dialog(page)).toContainText(`Ticket 10470 returned 2.5 m³ to CONCRETE_PLANT_1. Disposition is REUSED. Last set by K. Baptiste at ${formatLocalTime(FIXED_TIME.getTime() - 60_000)}.`);
    await dialog(page).getByRole("button", { name: "CANCEL", exact: true }).click();
    await expect(dialog(page)).toHaveCount(0);
  });

  test("fits the dialog fields inside the dialog and the viewport, and the page does not scroll (Req 50.8)", async ({ page }, testInfo) => {
    await openReturned(page, testInfo);
    await expectNoScroll(page);
    await setButton(page, 10482).click();
    const d = dialog(page);
    await expect(d).toBeVisible();
    await expectNoScroll(page);
    const vp = page.viewportSize()!;
    const box = (await d.boundingBox())!;
    expect(box.x, "dialog left inside the viewport").toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, "dialog right inside the viewport").toBeLessThanOrEqual(vp.width);
    expect(box.y, "dialog top inside the viewport").toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, "dialog bottom inside the viewport").toBeLessThanOrEqual(vp.height);
    for (const f of [dispositionSelect(d), dispatcherField(d), apply(d), d.getByRole("button", { name: "CANCEL", exact: true })]) {
      const b = (await f.boundingBox())!;
      expect(b.x, "control left edge").toBeGreaterThanOrEqual(box.x);
      expect(b.x + b.width, "control right edge").toBeLessThanOrEqual(box.x + box.width);
    }
  });

  test("APPLY sends PATCH /api/returned-concrete/{id}/disposition with the Disposition and name, then the row shows it", async ({ page }, testInfo) => {
    const handle = await openReturned(page, testInfo);
    const patched = await stubPatch(page, (_, p) => ({ status: 200, body: settled(p.id, p.body.disposition, p.body.dispatcher) }));
    await setButton(page, 10482).click();
    const d = dialog(page);
    await choose(page, d, "WASTED");
    await expect(dispositionSelect(d)).toContainText("WASTED");
    await dispatcherField(d).fill(" A. Ramdeen ");
    await apply(d).click();
    await expect(d).toHaveCount(0);
    expect(patched).toEqual([{ id: 11, body: { disposition: "WASTED", dispatcher: "A. Ramdeen" } }]);
    expect(handle.urls().filter((u) => PATCH_URL.test(u))).toHaveLength(1);

    // The row changed from the answer alone (the stub sends no broadcast): WASTED with CHANGE, and the PENDING record
    // of ticket 10475 is now the only one on top.
    await expect.poll(async () => (await table(page)).map((r) => [r[0], r[1]])).toEqual([
      ["10475", "PENDING SET"], ["10470", "REUSED CHANGE"], ["10460", "WASTED CHANGE"], ["10482", "WASTED CHANGE"],
    ]);
    await expect(gridRows(page).filter({ hasText: "10475" })).toHaveAttribute("data-tone", "attention");
    await expect(gridRows(page).filter({ hasText: "10482" })).not.toHaveAttribute("data-tone", "attention");
    handle.assertNone();
  });

  test("each Req 37.6 rule fails alone, names only that rule, focuses its field and sends nothing", async ({ page }, testInfo) => {
    await openReturned(page, testInfo);
    const patched = await stubPatch(page, () => ({ status: 200, body: {} }));
    await setButton(page, 10482).click();
    const d = dialog(page);

    // Nothing chosen and no name: both rules fail, each under its own field.
    await apply(d).click();
    expect(await messages(d)).toEqual([
      "Disposition of ticket 10482 is not chosen. Choose REUSED, WASTED or CREDITED.",
      "Dispatcher name is empty. Enter the name of the dispatcher who sets the disposition.",
    ]);
    await expect(dispositionSelect(d)).toHaveAttribute("aria-invalid", "true");
    await expect(dispositionSelect(d)).toBeFocused();

    // Only the name is missing.
    await choose(page, d, "REUSED");
    await apply(d).click();
    expect(await messages(d)).toEqual(["Dispatcher name is empty. Enter the name of the dispatcher who sets the disposition."]);
    await expect(dispatcherField(d)).toBeFocused();
    await expect(d.locator('[aria-invalid="true"]')).toHaveCount(1);

    // Name of 65 characters.
    await dispatcherField(d).fill("x".repeat(65));
    await apply(d).click();
    expect(await messages(d)).toEqual(["Dispatcher name has 65 characters. Enter 64 characters or fewer."]);
    await expect(dispatcherField(d)).toBeFocused();

    expect(patched, "no request for invalid input").toHaveLength(0);
    // 64 characters is valid.
    await dispatcherField(d).fill("x".repeat(64));
    await apply(d).click();
    await expect(d).toHaveCount(0);
    expect(patched).toHaveLength(1);
  });

  test("a server 400 is shown under its field, and a failed request keeps the dialog open for a retry", async ({ page }, testInfo) => {
    await openReturned(page, testInfo);
    const patched = await stubPatch(page, (n, p) => (n === 1
      ? { status: 400, body: { error: "Dispatcher name must be 1 to 64 characters.", field: "dispatcher" } }
      : n === 2
        ? { status: 503, body: { error: "The database is unavailable." } }
        : { status: 200, body: settled(p.id, p.body.disposition, p.body.dispatcher) }));
    await setButton(page, 10482).click();
    const d = dialog(page);
    await choose(page, d, "CREDITED");
    await dispatcherField(d).fill("A. Ramdeen");

    await apply(d).click();
    await expect(d.getByText("Dispatcher name must be 1 to 64 characters.")).toBeVisible();
    await expect(dispatcherField(d)).toHaveAttribute("aria-invalid", "true");
    await expect(dispatcherField(d)).toBeFocused();

    await apply(d).click();
    await expect(d.getByText("Disposition of ticket 10482 was not set. The database is unavailable. Press APPLY to retry.")).toBeVisible();
    await expect(d).toBeVisible();
    await expect(apply(d)).toBeEnabled();
    expect((await table(page))[0]![1], "the row is unchanged after a failure").toBe("PENDING SET");

    await apply(d).click();
    await expect(d).toHaveCount(0);
    expect(patched.map((p) => p.body)).toEqual(Array(3).fill({ disposition: "CREDITED", dispatcher: "A. Ramdeen" }));
  });

  test("a 404 names the ticket", async ({ page }, testInfo) => {
    await openReturned(page, testInfo);
    await stubPatch(page, () => ({ status: 404, body: { error: "Returned concrete record 11 was not found." } }));
    await setButton(page, 10482).click();
    const d = dialog(page);
    await choose(page, d, "REUSED");
    await dispatcherField(d).fill("Sam");
    await apply(d).click();
    await expect(d).toContainText("Returned concrete of ticket 10482 was not found. Returned concrete record 11 was not found. Close the dialog and check the ticket.");
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("live updates and persistence", () => {
  test("a `returned` message adds a PENDING record on top and changes a Disposition in place (Req 37.8)", async ({ page }, testInfo) => {
    const handle = await openReturned(page, testInfo);
    handle.send({
      type: "returned",
      record: { id: 15, ticketId: 10490, plantCode: "CONCRETE_PLANT_4", volumeTenths: 7, reasonCode: 2, returnedAt: new Date(FIXED_TIME.getTime() - 60_000).toISOString(), disposition: "PENDING", dispositionBy: null, dispositionAt: null },
    });
    await expect(gridRows(page)).toHaveCount(5);
    expect((await table(page)).map((r) => Number(r[0]))).toEqual([10490, 10482, 10475, 10470, 10460]);
    expect((await table(page))[0]).toEqual(expect.arrayContaining(["PENDING SET", "CONCRETE_PLANT_4", "0.7 m³"]));

    // A volume correction changes the volume of a record and leaves its Disposition.
    handle.send({ type: "returned", record: { ...RETURNED_FIXTURE[0], volumeTenths: 15 } });
    await expect.poll(async () => (await table(page)).find((r) => r[0] === "10482")?.[3]).toBe("1.5 m³");
    expect((await table(page)).find((r) => r[0] === "10482")![1]).toBe("PENDING SET");

    // Another dispatcher settles ticket 10475: it leaves the top group.
    handle.send({ type: "returned", record: settled(13, "CREDITED", "K. Baptiste") });
    await expect.poll(async () => (await table(page)).map((r) => [r[0], r[1]])).toEqual([
      // Settled records follow by return time, newest first: ticket 10475 returned 90 min ago, so it is last.
      ["10490", "PENDING SET"], ["10482", "PENDING SET"], ["10470", "REUSED CHANGE"], ["10460", "WASTED CHANGE"], ["10475", "CREDITED CHANGE"],
    ]);
    // The logs header shows the time of the last update.
    await expect(logsPanel(page)).toContainText(/UPDATED \d\d:\d\d:\d\d/);
  });

  test("the records and their Dispositions are there after a reload (Req 37.4, 37.8)", async ({ page }, testInfo) => {
    const handle = await openReturned(page, testInfo);
    await stubPatch(page, (_, p) => ({ status: 200, body: settled(p.id, p.body.disposition, p.body.dispatcher) }));
    await setButton(page, 10482).click();
    await choose(page, dialog(page), "REUSED");
    await dispatcherField(dialog(page)).fill("A. Ramdeen");
    await apply(dialog(page)).click();
    await expect(dialog(page)).toHaveCount(0);
    // The server broadcasts the record after the commit, and a reload lists it from the snapshot.
    handle.send({ type: "returned", record: settled(11, "REUSED", "A. Ramdeen") });
    await expect.poll(async () => (await table(page)).map((r) => r[1])).toEqual(["PENDING SET", "REUSED CHANGE", "WASTED CHANGE", "REUSED CHANGE"]);

    await reload(page);
    await selectReturned(page);
    await expect(gridRows(page)).toHaveCount(4, { timeout: 30_000 });
    expect((await table(page)).map((r) => [r[0], r[1]])).toEqual([
      ["10475", "PENDING SET"], ["10470", "REUSED CHANGE"], ["10460", "WASTED CHANGE"], ["10482", "REUSED CHANGE"],
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("accessibility, layout and requests", () => {
  test("axe: no serious or critical violations in the dark and the light theme, with the tab, the dialog and the list open (Req 49.7, 50.4)", async ({ page }, testInfo) => {
    const handle = await openReturned(page, testInfo);
    const own = themeFor(testInfo);
    const other = own === "dash-dark" ? "dash-light" : "dash-dark";
    const everywhere = async () => {
      await checkAxe(page);
      await setButton(page, 10482).click();
      const d = dialog(page);
      await expect(d).toBeVisible();
      await checkAxe(page);
      await apply(d).click(); // both fields invalid
      await expect(d.locator('[aria-invalid="true"]')).toHaveCount(2);
      await checkAxe(page);
      await dispositionSelect(d).click();
      await expect(page.getByRole("option", { name: "REUSED", exact: true })).toBeVisible();
      await checkAxe(page);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await expect(d).toHaveCount(0);
    };
    await everywhere();
    await setTheme(page, other);
    await everywhere();
    await setTheme(page, own);
    handle.assertNone();
  });

  test("focus stays in the dialog while it is open and the row buttons are keyboard reachable (Req 49.2)", async ({ page }, testInfo) => {
    await openReturned(page, testInfo);
    await setButton(page, 10482).focus();
    await page.keyboard.press("Enter");
    const d = dialog(page);
    await expect(d).toBeVisible();
    const inside = async () => expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')), "focus stays in the dialog").toBe(true);
    for (let i = 0; i < 8; i += 1) { await page.keyboard.press("Tab"); await inside(); }
    for (let i = 0; i < 8; i += 1) { await page.keyboard.press("Shift+Tab"); await inside(); }
  });

  test("no request goes to a host other than the app origin", async ({ page }, testInfo) => {
    const handle = await openReturned(page, testInfo);
    await stubPatch(page, (_, p) => ({ status: 200, body: settled(p.id, p.body.disposition, p.body.dispatcher) }));
    await setButton(page, 10482).click();
    await choose(page, dialog(page), "WASTED");
    await dispatcherField(dialog(page)).fill("A. Ramdeen");
    await apply(dialog(page)).click();
    await expect(dialog(page)).toHaveCount(0);
    handle.assertNone();
    expect(new Set(handle.hosts()), "hosts contacted").toEqual(new Set([ORIGIN]));
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Visual regression of the five states of the tab. The project fixes the theme and the viewport, so the baselines are
// the four dashboard projects (dark and light, wide and compact).

test.describe("visual regression", () => {
  const STATES: readonly PanelStateName[] = ["ready", "empty", "loading", "error", "offline"];

  for (const state of STATES) {
    test(`RETURNED tab, ${state}`, async ({ page }, testInfo) => {
      if (state === "ready") await openReturned(page, testInfo);
      else {
        await openConsole(page, testInfo, { state });
        await selectReturned(page);
      }
      await page.evaluate(() => document.fonts.ready);
      if (state === "ready") await expect.poll(async () => (await table(page))[0]?.[4]).toBe("Customer refused");
      await expect(logsPanel(page)).toHaveScreenshot(`returned-${state}.png`);
    });
  }
});
