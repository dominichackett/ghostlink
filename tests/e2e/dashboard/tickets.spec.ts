import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { formatLocalDateTime, formatLocalTime, formatMoney } from "../../../src/copy/format";
import { MIC_DENIED_MESSAGE } from "../../../src/copy/radio-receiver";
import { ticketListLabels as L, ticketUndeliveredLine } from "../../../src/copy/terms";
import { formatWait } from "../../../src/dashboard/panels/billing-model";
import { parseTicketConfig } from "../../../src/dashboard/panels/ticket-config";
import { validateTicketForm, type TicketFormValues } from "../../../src/dashboard/panels/ticket-form-model";
import { checkAxe, expectNoScroll, themeFor } from "../helpers";
import {
  FIXED_TIME, TICKET_CONFIG_BODY, TICKET_FIXTURE, TICKET_ORDER, openConsole, type ConsoleHandle, type PanelStateName,
} from "../helpers/dashboard";

// Ticket form and list, Transmit Station toggle, dispatch radio LISTEN control and the microphone error strip (task 20.4;
// Req 2.6, 31.1, 31.2, 31.7-31.14, 32.8, 36.15, 39.4, 39.6, 46.4, 46.8, 49.2, 50.9). The server is stubbed (see
// helpers/dashboard.ts): `/ws`, `GET /api/config`, `/api/tickets*` and `PUT /api/transmit-station` are answered by the test.

test.describe.configure({ timeout: 150_000 });

const ORIGIN = `127.0.0.1:${process.env.E2E_PORT ?? "3100"}`;
const nbsp = (s: string | null): string => (s ?? "").replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim();

const ticketsPanel = (page: Page) => page.locator('[data-panel="tickets"]');
const rowsOf = (page: Page) => ticketsPanel(page).locator('[role="row"][data-index]');
const rowOf = (page: Page, id: number) =>
  // The Ticket ID cell is a button named "Open ticket N" since task 20.8, so the cell name is no longer the bare ID.
  rowsOf(page).filter({ has: page.getByRole("button", { name: `Open ticket ${id}`, exact: true }) });
const dialog = (page: Page) => page.getByRole("dialog");
const banner = (page: Page) => page.getByRole("banner");
const newTicketButton = (page: Page) => ticketsPanel(page).getByRole("button", { name: "NEW TICKET", exact: true });
const actionsButton = (page: Page, id: number) => page.getByRole("button", { name: `Actions for ticket ${id}`, exact: true });
const micStrip = (page: Page) => page.locator('[data-part="mic-error"]');
const toggle = (page: Page) => banner(page).getByRole("button", { name: "TRANSMIT", exact: true });
const lamp = (page: Page, text: string) => banner(page).getByText(text, { exact: true });

interface Call {
  method: string;
  path: string;
  body: unknown;
}

interface Stub {
  handle: ConsoleHandle;
  /** `/api/tickets*` requests, in order. */
  calls: Call[];
  /** `PUT /api/transmit-station` bodies, in order. */
  station: unknown[];
  /** Makes the next ticket requests fail with this answer. */
  rejectTickets: (answer: { status: number; body: unknown } | null) => void;
  /** Makes `PUT /api/transmit-station` answer 503. */
  failStation: (fail: boolean) => void;
}

/** Page-side stub of `getUserMedia`, as the Driver helper has it. `window.__e2eMic` is `ok` or `denied`. Passed as a string for tsx. */
const MIC_STUB = `(function () {
  window.__e2eMic = "ok";
  var md = navigator.mediaDevices;
  if (!md) return;
  md.getUserMedia = async function () {
    if (window.__e2eMic === "denied") throw new DOMException("Permission denied", "NotAllowedError");
    var ctx = new AudioContext();
    return ctx.createMediaStreamDestination().stream;
  };
})();`;

async function openTickets(
  page: Page, testInfo: TestInfo, opts: { state?: PanelStateName; viewport?: { width: number; height: number } } = {},
): Promise<Stub> {
  const state = opts.state ?? "ready";
  const calls: Call[] = [];
  const station: unknown[] = [];
  let reject: { status: number; body: unknown } | null = null;
  let stationFails = false;
  const ref: { handle: ConsoleHandle | null } = { handle: null };
  const handle = await openConsole(page, testInfo, {
    state,
    ...(state === "ready" ? { ticketData: TICKET_FIXTURE } : {}),
    ...(opts.viewport ? { viewport: opts.viewport } : {}),
    before: async (p) => {
      await p.addInitScript({ content: MIC_STUB });
      await p.route(/\/api\/config$/, (r) =>
        r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(TICKET_CONFIG_BODY) }));
      await p.route(/\/api\/transmit-station$/, async (r) => {
        station.push(r.request().postDataJSON());
        if (stationFails) return r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Sync is not ready." }) });
        const enabled = (r.request().postDataJSON() as { enabled: boolean }).enabled;
        ref.handle?.send({ type: "station", role: enabled ? "this-browser" : "none" });
        return r.fulfill({ status: 200, contentType: "application/json", body: "{}" });
      });
      await p.route(/\/api\/tickets(\/\d+(\/(cancel|resend|status))?)?$/, (r) => {
        const req = r.request();
        const path = new URL(req.url()).pathname;
        let body: unknown = null;
        try { body = req.postDataJSON(); } catch { body = null; }
        calls.push({ method: req.method(), path, body });
        if (reject) return r.fulfill({ status: reject.status, contentType: "application/json", body: JSON.stringify(reject.body) });
        const id = Number(/tickets\/(\d+)/.exec(path)?.[1] ?? 10500);
        const created = req.method() === "POST" && path === "/api/tickets";
        return r.fulfill({ status: created ? 201 : 200, contentType: "application/json", body: JSON.stringify({ ticketId: id, revision: 1 }) });
      });
    },
  });
  ref.handle = handle;
  if (state === "ready") await expect(rowsOf(page)).toHaveCount(TICKET_ORDER.length, { timeout: 30_000 });
  return {
    handle, calls, station,
    rejectTickets: (a) => { reject = a; },
    failStation: (f) => { stationFails = f; },
  };
}

/** Header texts of the ticket table, in column order. */
async function headers(page: Page): Promise<string[]> {
  return (await ticketsPanel(page).getByRole("columnheader").allTextContents()).map(nbsp);
}

/** Text of one cell of a ticket row, found by its column header. */
async function cell(page: Page, id: number, header: string): Promise<string> {
  const index = (await headers(page)).indexOf(header);
  expect(index, `column ${header}`).toBeGreaterThanOrEqual(0);
  return nbsp(await rowOf(page, id).getByRole("gridcell").nth(index).textContent());
}

async function menuLabels(page: Page, id: number): Promise<string[]> {
  await actionsButton(page, id).click();
  await expect(page.getByRole("menu")).toBeVisible();
  const labels = (await page.getByRole("menuitem").allTextContents()).map(nbsp);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  return labels;
}

async function openForm(page: Page): Promise<void> {
  await newTicketButton(page).click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByLabel("Customer", { exact: true })).toBeVisible();
}

async function pick(page: Page, label: string, option: string): Promise<void> {
  await dialog(page).getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

/** Fills every field of the form with a valid ticket. Batch time is Port of Spain time. */
async function fillValid(page: Page, over: Partial<Record<"lat" | "plant", string>> = {}): Promise<void> {
  const d = dialog(page);
  await pick(page, "Call sign", "MIX-01");
  await d.getByLabel("Customer", { exact: true }).fill("Maharaj Homes");
  await d.getByLabel("Job site", { exact: true }).fill("Couva Pour Site");
  await d.getByLabel("Site latitude", { exact: true }).fill(over.lat ?? "10.42");
  await d.getByLabel("Site longitude", { exact: true }).fill("-61.45");
  await d.getByLabel("Mix design", { exact: true }).fill("C25");
  await d.getByLabel("Volume", { exact: true }).fill("6.5");
  await d.getByLabel("Batch time", { exact: true }).fill("2025-03-12 14:00");
  if (over.plant) await pick(page, "Batching plant", over.plant);
}

const submit = (page: Page) => dialog(page).getByRole("button", { name: "CREATE TICKET", exact: true });

// ---------------------------------------------------------------------------------------------------------------

test.describe("new ticket form", () => {
  test("N opens the form, and N typed inside an input does nothing", async ({ page }, testInfo) => {
    await openTickets(page, testInfo);
    // Typed into the fleet filter, N is text.
    const filter = page.locator('[data-panel="fleet"] input');
    await filter.click();
    await page.keyboard.press("N");
    await expect(filter).toHaveValue("N");
    await expect(dialog(page)).toHaveCount(0);
    await filter.fill("");
    await page.locator("body").click({ position: { x: 2, y: 2 } });
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("N");
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole("heading", { name: "NEW TICKET" })).toBeVisible();
    // Typed into a form field, N is text and does not open a second dialog.
    const customer = dialog(page).getByLabel("Customer", { exact: true });
    await customer.click();
    await page.keyboard.press("N");
    await expect(customer).toHaveValue("N");
    await expect(dialog(page)).toHaveCount(1);
  });

  test("the dialog traps focus and returns it to the trigger", async ({ page }, testInfo) => {
    await openTickets(page, testInfo);
    await openForm(page);
    const insideDialog = () => page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null);
    for (let i = 0; i < 28; i += 1) {
      await page.keyboard.press("Tab");
      expect(await insideDialog(), `focus inside the dialog after Tab ${i + 1}`).toBe(true);
    }
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press("Shift+Tab");
      expect(await insideDialog(), `focus inside the dialog after Shift+Tab ${i + 1}`).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(newTicketButton(page)).toBeFocused();
    // The CLOSE button closes it too and focus goes back again.
    await openForm(page);
    await dialog(page).getByRole("button", { name: "CLOSE", exact: true }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(newTicketButton(page)).toBeFocused();
  });

  test("shows every Req 31.1 field, with the ready-mix call signs and the Batching Plant drop-down", async ({ page }, testInfo) => {
    await openTickets(page, testInfo);
    await openForm(page);
    const d = dialog(page);
    for (const label of ["Ticket ID", "Customer", "Job site", "Site latitude", "Site longitude", "Mix design", "Volume", "Batch time", "Notes (optional)"]) {
      await expect(d.getByLabel(label, { exact: true }), label).toBeVisible();
    }
    await expect(d.getByLabel("Ticket ID", { exact: true })).toHaveValue("");
    await expect(d.getByLabel("Batch time", { exact: true })).toHaveValue(formatLocalDateTime(FIXED_TIME.getTime()));
    // Call sign: ready-mix trucks only, in name order. The dump truck is not offered.
    await d.getByRole("combobox", { name: "Call sign", exact: true }).click();
    expect((await page.getByRole("option").allTextContents()).map(nbsp)).toEqual(["MIX-01", "MIX-02", "MIX-03", "MIX-04", "MIX-05"]);
    await page.keyboard.press("Escape");
    // Batching plant: None, then the five concrete plants.
    await expect(d.getByRole("combobox", { name: "Batching plant", exact: true })).toHaveText("None");
    await d.getByRole("combobox", { name: "Batching plant", exact: true }).click();
    expect((await page.getByRole("option").allTextContents()).map(nbsp)).toEqual([
      "None", "CONCRETE_PLANT_1", "CONCRETE_PLANT_2", "CONCRETE_PLANT_3", "CONCRETE_PLANT_4", "CONCRETE_PLANT_5",
    ]);
    await page.getByRole("option", { name: "CONCRETE_PLANT_3", exact: true }).click();
    await expect(d.getByRole("combobox", { name: "Batching plant", exact: true })).toHaveText("CONCRETE_PLANT_3");
  });

  test("client validation shows the server's message for the failed rule, with its field focused and no request sent", async ({ page }, testInfo) => {
    const stub = await openTickets(page, testInfo);
    await openForm(page);
    await fillValid(page, { lat: "95" });
    await submit(page).click();
    const config = parseTicketConfig(TICKET_CONFIG_BODY)!;
    const values: TicketFormValues = {
      ticketId: "", callSign: "MIX-01", customer: "Maharaj Homes", jobSite: "Couva Pour Site", siteLat: "95", siteLon: "-61.45",
      mixDesign: "C25", volume: "6.5", batchTime: "2025-03-12 14:00", notes: "", batchingPlant: "",
    };
    const expected = validateTicketForm(values, config);
    expect(expected.ok).toBe(false);
    if (expected.ok) return;
    expect(expected.field).toBe("siteLat");
    const lat = dialog(page).getByLabel("Site latitude", { exact: true });
    await expect(lat).toBeFocused();
    await expect(lat).toHaveAttribute("aria-invalid", "true");
    const errors = dialog(page).locator('[data-part="field-error"]');
    await expect(errors).toHaveCount(1);
    await expect(errors).toHaveText(expected.message);
    expect(nbsp(await errors.textContent())).toBe("Site latitude is outside -90 to 90. Enter a latitude in degrees.");
    // The focused field reads its error as its description, so the error is not also a live alert: NVDA read it twice
    // (UI-49.1, Req 49; docs/screen-reader-pass.md TF-4).
    await expect(lat).toHaveAccessibleDescription(/Site latitude is outside -90 to 90\./);
    await expect(dialog(page).getByRole("alert")).toHaveCount(0);
    expect(stub.calls, "no request goes out for an invalid ticket").toEqual([]);

    // Keyboard focus on the failed numeric field: the focus ring is the wrapper's and surrounds the input and its unit (Req 49.3).
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(lat).toBeFocused();
    const wrap = lat.locator("xpath=..");
    const ring = await wrap.evaluate((el) => {
      const own = getComputedStyle(el);
      const input = el.querySelector("input")!;
      const unit = el.querySelector("input + span")!;
      const box = el.getBoundingClientRect();
      const inside = (r: DOMRect) => r.left >= box.left - 0.5 && r.right <= box.right + 0.5 && r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5;
      return {
        wrapOutlineStyle: own.outlineStyle, wrapOutlineWidth: parseFloat(own.outlineWidth), wrapOutlineColor: own.outlineColor,
        inputOutlineStyle: getComputedStyle(input).outlineStyle,
        unitText: unit.textContent, inputInside: inside(input.getBoundingClientRect()), unitInside: inside(unit.getBoundingClientRect()),
        invalid: el.getAttribute("data-invalid"),
      };
    });
    expect(ring.wrapOutlineStyle).toBe("solid");
    expect(ring.wrapOutlineWidth).toBeGreaterThanOrEqual(2);
    expect(ring.inputOutlineStyle, "no second ring on the inner input").toBe("none");
    expect(ring.invalid).toBe("true");
    expect(ring.unitText).toBe("deg");
    expect(ring.inputInside && ring.unitInside, "the ring's box contains the input and the unit").toBe(true);
  });

  test("an empty form fails on the call sign first, and a server rejection shows on the field it names", async ({ page }, testInfo) => {
    const stub = await openTickets(page, testInfo);
    await openForm(page);
    await submit(page).click();
    const callSign = dialog(page).getByRole("combobox", { name: "Call sign", exact: true });
    await expect(callSign).toBeFocused();
    await expect(callSign).toHaveAccessibleDescription(/is not a provisioned ready-mix call sign\. Choose a ready-mix truck\./);
    await expect(dialog(page).getByRole("alert"), "the focused field's error is read once, as its description").toHaveCount(0);
    await fillValid(page);
    await dialog(page).getByLabel("Ticket ID", { exact: true }).fill("10482");
    stub.rejectTickets({ status: 409, body: { error: "Ticket ID 10482 is already in use. Enter another ID or leave it blank.", field: "ticketId" } });
    await submit(page).click();
    await expect(dialog(page).getByLabel("Ticket ID", { exact: true })).toBeFocused();
    await expect(dialog(page).locator('[data-part="field-error"]')).toHaveText("Ticket ID 10482 is already in use. Enter another ID or leave it blank.");
    expect(stub.calls).toHaveLength(1);
  });

  test("a failed save keeps focus on the submit button, which is aria-disabled while saving (UI-49.1, TF-7)", async ({ page }, testInfo) => {
    const stub = await openTickets(page, testInfo);
    await openForm(page);
    await fillValid(page);
    stub.rejectTickets({ status: 503, body: { error: "The database is unavailable. Retry when the server reconnects." } });
    // A disabled button drops focus to the page: NVDA said "document" instead of staying on the button.
    await submit(page).evaluate((b) => {
      const w = window as unknown as { __busySeen: boolean };
      w.__busySeen = false;
      new MutationObserver(() => { if (b.getAttribute("aria-disabled") === "true" && !b.hasAttribute("disabled")) w.__busySeen = true; })
        .observe(b, { attributes: true });
    });
    await submit(page).focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => (window as unknown as { __busySeen: boolean }).__busySeen), { message: "aria-disabled while saving" }).toBe(true);
    await expect(dialog(page).getByRole("alert")).toHaveText("The database is unavailable. Retry when the server reconnects.");
    await expect(submit(page)).toBeFocused();
    await expect(submit(page)).not.toHaveAttribute("aria-disabled", "true");
    await expect(submit(page)).not.toHaveAttribute("disabled", "");
  });

  test("Esc on the edit form returns focus to the row's Actions button (UI-49.1, TF-10)", async ({ page }, testInfo) => {
    await openTickets(page, testInfo);
    await actionsButton(page, 10490).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Edit ticket", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(dialog(page).getByRole("heading", { name: "EDIT TICKET 10490" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(actionsButton(page, 10490), "focus returns to the opener, not the menu item that is gone").toBeFocused();
  });

  test("submit posts the expected body with the batch time in UTC, then closes and returns focus", async ({ page }, testInfo) => {
    const stub = await openTickets(page, testInfo);
    await openForm(page);
    await fillValid(page, { plant: "CONCRETE_PLANT_2" });
    await dialog(page).getByLabel("Notes (optional)", { exact: true }).fill("Gate 2");
    await submit(page).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(stub.calls).toEqual([{
      method: "POST",
      path: "/api/tickets",
      body: {
        ticketId: null, callSign: "MIX-01", customer: "Maharaj Homes", jobSite: "Couva Pour Site", siteLat: 10.42, siteLon: -61.45,
        mixDesign: "C25", volumeM3: 6.5, batchTime: "2025-03-12T18:00:00.000Z", notes: "Gate 2", batchingPlant: "CONCRETE_PLANT_2",
      },
    }]);
    await expect(newTicketButton(page)).toBeFocused();
  });

  test("editing a ticket starts from its values and puts them without the Ticket ID", async ({ page }, testInfo) => {
    const stub = await openTickets(page, testInfo);
    await actionsButton(page, 10471).click();
    await page.getByRole("menuitem", { name: "Edit ticket", exact: true }).click();
    const d = dialog(page);
    await expect(d.getByRole("heading", { name: "EDIT TICKET 10471" })).toBeVisible();
    await expect(d.getByLabel("Ticket ID", { exact: true })).toBeDisabled();
    await expect(d.getByLabel("Customer", { exact: true })).toHaveValue("Chaguanas Concrete Works");
    await expect(d.getByLabel("Batch time", { exact: true })).toHaveValue("2025-03-12 10:00");
    await d.getByLabel("Customer", { exact: true }).fill("Chaguanas Works");
    await d.getByRole("button", { name: "SAVE CHANGES", exact: true }).click();
    await expect(d).toHaveCount(0);
    expect(stub.calls).toEqual([{
      method: "PUT",
      path: "/api/tickets/10471",
      body: {
        callSign: "MIX-02", customer: "Chaguanas Works", jobSite: "Chaguanas Pour Site", siteLat: 10.42, siteLon: -61.45, mixDesign: "C35",
        volumeM3: 7, batchTime: "2025-03-12T14:00:00.000Z", notes: "", batchingPlant: null,
      },
    }]);
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("ticket list", () => {
  test("sorts by batch time descending by default and shows the Pour Record columns", async ({ page }, testInfo) => {
    await openTickets(page, testInfo);
    const ids = await rowsOf(page).evaluateAll((els) => els.map((e) => (e.querySelector('[role="gridcell"]')?.textContent ?? "").trim()));
    expect(ids.map(Number), "batch time descending").toEqual([...TICKET_ORDER]);
    await expect(ticketsPanel(page).getByRole("columnheader", { name: /^BATCH TIME/ })).toHaveAttribute("aria-sort", "descending");
    const h = await headers(page);
    for (const col of [L.ticket, L.callSign, L.status, L.delivery, L.actions, L.volume, L.batchTime, L.customer, L.jobSite, L.mix, L.revision,
      L.attempts, L.lastAttempt, L.ordered, L.poured, L.returned, L.returnReason, L.onSiteWait, L.pourDuration, L.siteDemurrage, L.corrected]) {
      expect(h, `column ${col}`).toContain(col);
    }
    // The table is wider than the panel and scrolls inside its own frame. The page does not scroll.
    await expectNoScroll(page);
  });

  test("shows units on every quantity, the status text and the Pour Record of a poured ticket", async ({ page }, testInfo) => {
    await openTickets(page, testInfo);
    expect(await cell(page, 10482, L.status)).toBe("ARRIVED/POURING");
    expect(await cell(page, 10482, L.volume)).toBe("6.0 m³");
    expect(await cell(page, 10482, L.batchTime)).toBe(formatLocalDateTime(Date.parse("2025-03-12T12:00:00.000Z")));
    expect(await cell(page, 10482, L.batchTime)).toBe("2025-03-12 08:00");
    expect(await cell(page, 10482, L.ordered)).toBe("6.0 m³");
    expect(await cell(page, 10482, L.poured)).toBe("5.0 m³");
    expect(await cell(page, 10482, L.returned)).toBe("1.0 m³");
    expect(await cell(page, 10482, L.returnReason)).toBe("Excess ordered");
    expect(await cell(page, 10482, L.onSiteWait)).toBe(nbsp(formatWait(1500)));
    expect(await cell(page, 10482, L.pourDuration)).toBe(nbsp(formatWait(2400)));
    expect(await cell(page, 10482, L.lastAttempt)).toBe(`INTERNET ${formatLocalTime(Date.parse("2025-03-12T12:05:00.000Z"))}`);
    expect(await cell(page, 10482, L.attempts)).toBe("1");
    expect(await cell(page, 10470, L.returned)).toBe("0.0 m³");
    expect(await cell(page, 10470, L.siteDemurrage)).toBe(nbsp(formatMoney(5000)));
    expect(await cell(page, 10470, L.siteDemurrage)).toBe("TTD 50.00");
    expect(await cell(page, 10470, L.corrected)).toBe(L.corrected);
    expect(await cell(page, 10482, L.corrected)).toBe("");
    // A ticket without a Pour Record has empty Pour Record columns, not zeros.
    expect(await cell(page, 10490, L.poured)).toBe("");
    expect(await cell(page, 10490, L.siteDemurrage)).toBe("");
    // The Corrected cell carries an icon as well as text.
    await expect(rowOf(page, 10470).getByRole("gridcell").filter({ hasText: L.corrected }).locator("svg")).toHaveCount(1);
  });

  test("number cells are right-aligned and monospace, code cells are monospace, and rows are at most 32 px", async ({ page }, testInfo) => {
    await openTickets(page, testInfo);
    const m = await ticketsPanel(page).locator('[role="row"][data-index]').first().evaluate((row) => {
      const cells = Array.from(row.querySelectorAll<HTMLElement>('[role="gridcell"]'));
      // The header clock uses the monospace token, so its family is the reference for "monospace".
      const monoFamily = getComputedStyle(document.querySelector("header time")!).fontFamily;
      const pick = (kind: string) => cells.filter((c) => c.dataset.kind === kind).map((c) => {
        const s = getComputedStyle(c);
        return { align: s.textAlign, justify: s.justifyContent, mono: s.fontFamily === monoFamily, tabular: s.fontVariantNumeric };
      });
      return { number: pick("number"), code: pick("code"), time: pick("time"), height: row.getBoundingClientRect().height };
    });
    expect(m.number.length, "number cells").toBeGreaterThanOrEqual(8);
    for (const c of m.number) {
      expect(c.align === "right" || c.align === "end" || c.justify === "flex-end", `number cell aligned right: ${JSON.stringify(c)}`).toBe(true);
      expect(c.mono, "number cell monospace").toBe(true);
      expect(c.tabular, "tabular figures").toContain("tabular-nums");
    }
    for (const c of [...m.code, ...m.time]) expect(c.mono, "code and time cells monospace").toBe(true);
    expect(m.height, "row height").toBeLessThanOrEqual(32);
  });

  test("shows the delivery state as an icon and a label, never colour alone", async ({ page }, testInfo) => {
    await openTickets(page, testInfo);
    for (const [id, tone, label] of [
      [10490, "delivery-pending", "Pending"], [10482, "delivery-delivered", "Delivered"], [10471, "delivery-undelivered", "Undelivered"],
    ] as const) {
      const badge = rowOf(page, id).locator("[data-tone]");
      await expect(badge, `ticket ${id}`).toHaveAttribute("data-tone", tone);
      await expect(badge.locator("svg"), `ticket ${id} icon`).toHaveCount(1);
      await expect(badge, `ticket ${id} label`).toHaveText(label);
    }
  });

  test("shows the UNDELIVERED alert with RESEND, and RESEND posts the resend", async ({ page }, testInfo) => {
    const stub = await openTickets(page, testInfo);
    const alerts = ticketsPanel(page).getByRole("list", { name: L.alertGroup });
    await expect(alerts.getByRole("listitem")).toHaveCount(1);
    await expect(alerts.getByRole("listitem")).toContainText(ticketUndeliveredLine(10471, "MIX-02", 5));
    // RESEND exists for the UNDELIVERED ticket only: once in the alert and once in its row.
    await expect(ticketsPanel(page).getByRole("button", { name: "RESEND", exact: false })).toHaveCount(2);
    await expect(rowOf(page, 10471).getByRole("button", { name: "Resend ticket 10471", exact: true })).toHaveCount(1);
    await expect(rowOf(page, 10482).getByRole("button", { name: /Resend/ })).toHaveCount(0);
    await alerts.getByRole("button", { name: "Resend ticket 10471", exact: true }).click();
    await expect.poll(() => stub.calls).toEqual([{ method: "POST", path: "/api/tickets/10471/resend", body: {} }]);
  });

  test("offers only the legal actions for each status", async ({ page }, testInfo) => {
    await openTickets(page, testInfo);
    expect(await menuLabels(page, 10490), "CREATED").toEqual(["Edit ticket", "Cancel ticket"]);
    expect(await menuLabels(page, 10475), "ACKNOWLEDGED").toEqual(["Edit ticket", "Mark ARRIVED/POURING", "Mark COMPLETED", "Cancel ticket"]);
    expect(await menuLabels(page, 10471), "SENT").toEqual(["Edit ticket", "Mark ARRIVED/POURING", "Mark COMPLETED", "Cancel ticket"]);
    expect(await menuLabels(page, 10482), "ARRIVED/POURING").toEqual(["Mark COMPLETED", "Cancel ticket"]);
    await expect(rowOf(page, 10470).getByRole("button", { name: /Actions for ticket/ }), "COMPLETED has no action").toHaveCount(0);
    await expect(rowOf(page, 10460).getByRole("button", { name: /Actions for ticket/ }), "CANCELLED has no action").toHaveCount(0);
  });

  test("status actions patch the status", async ({ page }, testInfo) => {
    const stub = await openTickets(page, testInfo);
    await actionsButton(page, 10471).click();
    await page.getByRole("menuitem", { name: "Mark ARRIVED/POURING", exact: true }).click();
    await expect.poll(() => stub.calls.length).toBe(1);
    await actionsButton(page, 10482).click();
    await page.getByRole("menuitem", { name: "Mark COMPLETED", exact: true }).click();
    await expect.poll(() => stub.calls.length).toBe(2);
    expect(stub.calls).toEqual([
      { method: "PATCH", path: "/api/tickets/10471/status", body: { status: "ARRIVED/POURING" } },
      { method: "PATCH", path: "/api/tickets/10482/status", body: { status: "COMPLETED" } },
    ]);
  });

  test("cancel asks for confirmation and posts only after it", async ({ page }, testInfo) => {
    const stub = await openTickets(page, testInfo);
    await actionsButton(page, 10490).click();
    await page.getByRole("menuitem", { name: "Cancel ticket", exact: true }).click();
    const d = dialog(page);
    await expect(d.getByRole("heading", { name: "CANCEL TICKET" })).toBeVisible();
    await expect(d).toContainText("Ticket 10490 for Singh Developments is sent to MIX-04.");
    expect(stub.calls, "nothing is sent before the confirmation").toEqual([]);
    await d.getByRole("button", { name: "KEEP TICKET", exact: true }).click();
    await expect(d).toHaveCount(0);
    expect(stub.calls).toEqual([]);
    await actionsButton(page, 10490).click();
    await page.getByRole("menuitem", { name: "Cancel ticket", exact: true }).click();
    await dialog(page).getByRole("button", { name: "CANCEL TICKET", exact: true }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect.poll(() => stub.calls).toEqual([{ method: "POST", path: "/api/tickets/10490/cancel", body: {} }]);
  });

  test("a failed action names the ticket and keeps the list", async ({ page }, testInfo) => {
    const stub = await openTickets(page, testInfo);
    stub.rejectTickets({ status: 409, body: { error: "Ticket 10482 is COMPLETED and cannot be cancelled. Check the ticket status and try again." } });
    await actionsButton(page, 10482).click();
    await page.getByRole("menuitem", { name: "Mark COMPLETED", exact: true }).click();
    await expect(ticketsPanel(page).getByRole("alert")).toContainText("Ticket 10482 was not changed.");
    await expect(rowsOf(page)).toHaveCount(TICKET_ORDER.length);
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("header controls", () => {
  test("TRANSMIT claims and releases the station, and shows the other browser's role", async ({ page }, testInfo) => {
    const stub = await openTickets(page, testInfo);
    await expect(lamp(page, "TX STATION: NONE")).toBeVisible();
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
    await expect(toggle(page)).toBeEnabled();
    await toggle(page).click();
    await expect(lamp(page, "TX STATION: THIS BROWSER")).toBeVisible();
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
    await toggle(page).click();
    await expect(lamp(page, "TX STATION: NONE")).toBeVisible();
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
    stub.handle.send({ type: "station", role: "other-browser" });
    await expect(lamp(page, "TX STATION: OTHER BROWSER")).toBeVisible();
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
    await toggle(page).click(); // takes the role over
    await expect(lamp(page, "TX STATION: THIS BROWSER")).toBeVisible();
    expect(stub.station).toEqual([
      { sessionId: "c1", enabled: true }, { sessionId: "c1", enabled: false }, { sessionId: "c1", enabled: true },
    ]);
  });

  test("a refused request shows a notice and leaves the state, and the toggle is disabled offline", async ({ page }, testInfo) => {
    const stub = await openTickets(page, testInfo);
    stub.failStation(true);
    await toggle(page).click();
    await expect(banner(page).getByRole("alert")).toContainText("Transmit Station request failed.");
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
    await expect(lamp(page, "TX STATION: NONE")).toBeVisible();
  });

  test("the toggle is disabled while the server is offline", async ({ page }, testInfo) => {
    await openTickets(page, testInfo, { state: "offline" });
    await expect(toggle(page)).toBeDisabled();
  });

  test("LISTEN starts the receiver, STOP LISTENING stops it, and a reload offers RESUME LISTENING", async ({ page }, testInfo) => {
    await openTickets(page, testInfo);
    const listen = banner(page).getByRole("button", { name: "LISTEN", exact: true });
    await expect(listen).toBeVisible();
    await expect(lamp(page, "RADIO OFF")).toBeVisible();
    await listen.click();
    const stop = banner(page).getByRole("button", { name: "STOP LISTENING", exact: true });
    await expect(stop).toBeVisible({ timeout: 20_000 });
    await expect(lamp(page, "RADIO LISTENING")).toBeVisible();
    await expect(micStrip(page)).toHaveCount(0);
    // The choice is remembered, but nothing starts by itself after a reload.
    await page.clock.setFixedTime(new Date(FIXED_TIME.getTime() - 60_000));
    await page.reload();
    await expect(banner(page).getByRole("button", { name: "RESUME LISTENING", exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(lamp(page, "RADIO OFF")).toBeVisible();
    await banner(page).getByRole("button", { name: "RESUME LISTENING", exact: true }).click();
    await expect(banner(page).getByRole("button", { name: "STOP LISTENING", exact: true })).toBeVisible({ timeout: 20_000 });
    await banner(page).getByRole("button", { name: "STOP LISTENING", exact: true }).click();
    await expect(banner(page).getByRole("button", { name: "LISTEN", exact: true })).toBeVisible();
    await expect(lamp(page, "RADIO OFF")).toBeVisible();
  });

  test("a blocked microphone shows the full message with RETRY under the header, without page scroll, and RETRY recovers", async ({ page }, testInfo) => {
    await openTickets(page, testInfo);
    await page.evaluate(() => { (window as unknown as { __e2eMic: string }).__e2eMic = "denied"; });
    await banner(page).getByRole("button", { name: "LISTEN", exact: true }).click();
    const strip = micStrip(page);
    await expect(strip).toBeVisible({ timeout: 20_000 });
    await expect(strip).toHaveAttribute("role", "alert");
    await expect(strip.locator("span").first()).toHaveText(MIC_DENIED_MESSAGE);
    await expect(lamp(page, "RADIO BLOCKED")).toBeVisible();
    // The header keeps no LISTEN button while the strip has RETRY.
    await expect(banner(page).getByRole("button", { name: /LISTEN/ })).toHaveCount(0);
    await expectNoScroll(page);
    const vp = page.viewportSize()!;
    const m = await page.evaluate(() => {
      const strip = document.querySelector<HTMLElement>('[data-part="mic-error"]')!;
      const text = strip.querySelector<HTMLElement>("span")!;
      const retry = strip.querySelector<HTMLElement>("button")!;
      const header = document.querySelector("header")!.getBoundingClientRect();
      const s = strip.getBoundingClientRect();
      const r = retry.getBoundingClientRect();
      const footer = document.querySelector("footer")?.getBoundingClientRect();
      return {
        textClipped: text.scrollHeight > text.clientHeight + 1 || text.scrollWidth > text.clientWidth + 1,
        stripTop: s.top, stripBottom: s.bottom, stripRight: s.right, headerBottom: header.bottom, retryRight: r.right, retryLeft: r.left,
        retryLabel: (retry.textContent ?? "").trim(), footerBottom: footer?.bottom ?? null,
      };
    });
    expect(m.textClipped, "the message is not clipped").toBe(false);
    expect(m.stripTop, "strip sits directly under the header").toBeCloseTo(m.headerBottom, 0);
    expect(m.stripRight).toBeLessThanOrEqual(vp.width + 0.5);
    expect(m.retryLeft).toBeGreaterThanOrEqual(0);
    expect(m.retryRight).toBeLessThanOrEqual(vp.width + 0.5);
    expect(m.retryLabel).toBe("RETRY");
    if (m.footerBottom !== null) expect(m.footerBottom, "footer stays in view").toBeLessThanOrEqual(vp.height + 0.5);
    // RETRY with a working microphone clears the strip.
    await page.evaluate(() => { (window as unknown as { __e2eMic: string }).__e2eMic = "ok"; });
    await strip.getByRole("button", { name: "RETRY", exact: true }).click();
    await expect(banner(page).getByRole("button", { name: "STOP LISTENING", exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(strip).toHaveCount(0);
    await expectNoScroll(page);
  });

  test("every header control is inside the viewport at the project size", async ({ page }, testInfo) => {
    await openTickets(page, testInfo);
    const vp = page.viewportSize()!;
    for (const name of ["LISTEN", "TRANSMIT", "Theme", "Keyboard shortcuts"]) {
      // The theme toggle is named with the current theme ("Theme: DARK"), so it is matched by its prefix (Req 49.1).
      const box = await banner(page).getByRole("button", name === "Theme" ? { name: /^Theme: / } : { name, exact: true }).boundingBox();
      expect(box, name).not.toBeNull();
      expect(box!.x, `${name} left`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `${name} right`).toBeLessThanOrEqual(vp.width + 0.5);
    }
    await expectNoScroll(page);
  });
});

// ---------------------------------------------------------------------------------------------------------------

test.describe("accessibility and requests", () => {
  /** axe with the strip showing, the form open and the row menu open. */
  async function axeAll(page: Page): Promise<void> {
    await checkAxe(page); // strip showing
    await openForm(page);
    await checkAxe(page);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await actionsButton(page, 10471).click();
    await expect(page.getByRole("menu")).toBeVisible();
    await checkAxe(page);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
  }

  test("axe: no serious or critical violations in the dark and the light theme, with the strip, the form and the row menu", async ({ page }, testInfo) => {
    const stub = await openTickets(page, testInfo);
    const own = themeFor(testInfo);
    await page.evaluate(() => { (window as unknown as { __e2eMic: string }).__e2eMic = "denied"; });
    await banner(page).getByRole("button", { name: "LISTEN", exact: true }).click();
    await expect(micStrip(page)).toBeVisible({ timeout: 20_000 });
    await axeAll(page);
    await page.getByRole("button", { name: "Theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", own === "dash-dark" ? "dash-light" : "dash-dark");
    await axeAll(page);
    stub.handle.assertNone();
  });

  test("no request goes to a host other than the app origin", async ({ page }, testInfo) => {
    const stub = await openTickets(page, testInfo);
    await openForm(page);
    await fillValid(page);
    await submit(page).click();
    await expect(dialog(page)).toHaveCount(0);
    await toggle(page).click();
    await expect(lamp(page, "TX STATION: THIS BROWSER")).toBeVisible();
    await banner(page).getByRole("button", { name: "LISTEN", exact: true }).click();
    await expect(banner(page).getByRole("button", { name: "STOP LISTENING", exact: true })).toBeVisible({ timeout: 20_000 });
    stub.handle.assertNone();
    expect(new Set(stub.handle.hosts()), "hosts contacted").toEqual(new Set([ORIGIN]));
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Visual regression. The project fixes the theme and the viewport, so each baseline is one of the four dashboard projects.

test.describe("visual regression", () => {
  const STATES: readonly PanelStateName[] = ["ready", "empty", "loading", "error", "offline"];

  for (const state of STATES) {
    test(`${state}: the ticket list`, async ({ page }, testInfo) => {
      await openTickets(page, testInfo, { state });
      await expect(ticketsPanel(page)).toHaveScreenshot(`tickets-${state}.png`);
    });
  }

  test("the form, empty and with an error", async ({ page }, testInfo) => {
    await openTickets(page, testInfo);
    await openForm(page);
    // The Pin Picker draws the offline basemap and the site markers. The screenshot waits until both have settled
    // (ghostlink-admin-maps Req 22.1).
    const map = dialog(page).locator("[data-pin-picker] [data-basemap]");
    await expect(map).toHaveAttribute("data-basemap", "ready", { timeout: 60_000 });
    await expect.poll(() => dialog(page).locator("[data-pin-picker] .maplibregl-marker").evaluateAll(
      (els) => els.filter((m) => !(m as HTMLElement).dataset.labelSide).length,
    ), { timeout: 30_000 }).toBe(0);
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    await expect(dialog(page)).toHaveScreenshot("form-empty.png");
    await fillValid(page, { lat: "95" });
    await submit(page).click();
    await expect(dialog(page).locator('[data-part="field-error"]')).toHaveCount(1);
    await expect(dialog(page).getByLabel("Site latitude", { exact: true })).toBeFocused();
    await expect(dialog(page)).toHaveScreenshot("form-error.png");
  });

  test("the header with the microphone error strip", async ({ page }, testInfo) => {
    await openTickets(page, testInfo);
    await page.evaluate(() => { (window as unknown as { __e2eMic: string }).__e2eMic = "denied"; });
    await banner(page).getByRole("button", { name: "LISTEN", exact: true }).click();
    await expect(micStrip(page)).toBeVisible({ timeout: 20_000 });
    await page.mouse.move(0, 0);
    const bottom = await micStrip(page).evaluate((el) => el.getBoundingClientRect().bottom);
    const width = page.viewportSize()!.width;
    await expect(page).toHaveScreenshot("header-strip.png", { clip: { x: 0, y: 0, width, height: Math.ceil(bottom) } });
  });
});
