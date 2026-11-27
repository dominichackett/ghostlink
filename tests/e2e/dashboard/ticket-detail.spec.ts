import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { formatLocalDateTime, formatLocalDateTimeSeconds, formatMoney } from "../../../src/copy/format";
import { ticketDetailLabels as L, ticketDetailStates as S, ticketListLabels as TL } from "../../../src/copy/terms";
import { formatWait } from "../../../src/dashboard/panels/billing-model";
import { checkAxe, expectNoScroll, parkMouse, setTheme, themeFor } from "../helpers";
import { DASHBOARD_CONFIG_BODY, TICKET_FIXTURE, TICKET_ORDER, openConsole, type ConsoleHandle } from "../helpers/dashboard";

// Ticket detail (task 20.8; Req 38.8, 39.1, 39.4, 39.5, 46.9, 46.11, 48.4, 48.5, 49.2, 49.3, 50.8, 50.9). The Ticket ID in the
// ticket list opens a dialog with the latest revision, the revision history, the delivery attempts, the Pour Record and the
// Volume Audit Entries. The server is stubbed as in the other Dashboard specs: `/ws` answers with the ticket fixture,
// `GET /api/tickets/{id}` and `GET /api/pours/{id}/audit` are answered by the test. `GET /api/config` answers the Fixture
// Configuration (`DASHBOARD_CONFIG_BODY`), so the Return Reason labels are its ones.

test.describe.configure({ timeout: 150_000 });

const ORIGIN = `127.0.0.1:${process.env.E2E_PORT ?? "3100"}`;
const nbsp = (s: string | null): string => (s ?? "").replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim();
const at = (iso: string): number => Date.parse(iso);

const ticketsPanel = (page: Page) => page.locator('[data-panel="tickets"]');
const rowLink = (page: Page, id: number) => ticketsPanel(page).getByRole("button", { name: `Open ticket ${id}`, exact: true });
const detailDialog = (page: Page) => page.getByRole("dialog", { name: /^TICKET \d+$/ });
const correctionDialog = (page: Page) => page.getByRole("dialog", { name: "CORRECT VOLUMES" });
const section = (d: Locator, name: string) => d.getByRole("region", { name, exact: true });
/** Value of one label of a definition list. */
const fieldOf = (scope: Locator, label: string) =>
  scope.locator("dt").filter({ hasText: new RegExp(`^${label}$`) }).locator("xpath=following-sibling::dd[1]");
const cellsOf = async (row: Locator): Promise<string[]> => (await row.locator("th, td, [role=gridcell]").allTextContents()).map(nbsp);

// ---------------------------------------------------------------------------------------------------------------
// Fixture. Ticket 10482 has a Pour Record that was not corrected, with a returned volume and a Return Reason, no Site
// Demurrage and no audit entry. Ticket 10470 has a corrected Pour Record, a Site Demurrage charge, two revisions, three
// delivery attempts and two audit entries. Ticket 10490 has no Pour Record.

interface Reason { code: number; label: string }

const POURS = [
  {
    ticketId: 10482, orderedTenths: 60, pouredTenths: 50, returnedTenths: 10, reasonCode: 1, signeeName: "R. Mohammed",
    arrivedAt: "2025-03-12T12:20:00.000Z", pourStartedAt: "2025-03-12T12:45:00.000Z", pourCompleteAt: "2025-03-12T13:25:00.000Z",
    returnedAt: "2025-03-12T13:50:00.000Z", onSiteWaitSec: 1500, pourDurationSec: 2400, corrected: false,
  },
  {
    ticketId: 10470, orderedTenths: 80, pouredTenths: 80, returnedTenths: 0, reasonCode: 0, signeeName: "S. Persad",
    arrivedAt: "2025-03-11T13:10:00.000Z", pourStartedAt: "2025-03-11T13:20:00.000Z", pourCompleteAt: "2025-03-11T13:50:00.000Z",
    returnedAt: null, onSiteWaitSec: 600, pourDurationSec: 1800, corrected: true,
  },
] as const;

/** Site Demurrage of ticket 10470 only: TTD 50.00. */
const DEMURRAGE = [
  { id: 1, kind: "SITE", frameId: null, ticketId: 10470, callSign: "MIX-03", loadingSite: "Arima Pour Site", freeMinutes: 30, waitSeconds: 2400, excessMinutes: 10, chargeCents: 5000, createdAt: "2025-03-11T14:00:00.000Z" },
] as const;

/** Newest first, as a server may send them. The detail shows them oldest first (Req 38.8). */
const AUDIT_10470 = [
  {
    id: 11, actorKind: "DISPATCHER", actor: "A. Ramdeen", at: "2025-03-12T12:45:00.000Z",
    oldPouredTenths: 75, oldReturnedTenths: 0, oldReasonCode: 0, newPouredTenths: 80, newReturnedTenths: 0, newReasonCode: 0,
  },
  {
    id: 10, actorKind: "DRIVER", actor: "MIX-03", at: "2025-03-12T12:30:00.000Z",
    oldPouredTenths: null, oldReturnedTenths: null, oldReasonCode: null, newPouredTenths: 75, newReturnedTenths: 0, newReasonCode: 0,
  },
] as const;

const ATTEMPTS: Record<number, readonly Record<string, unknown>[]> = {
  10470: [
    { revision: 2, attemptNo: 1, transport: "INTERNET", startedAt: "2025-03-11T13:05:00.000Z", endedAt: "2025-03-11T13:05:02.000Z", result: "PUSHED" },
    { revision: 1, attemptNo: 2, transport: "VHF", startedAt: "2025-03-10T12:06:00.000Z", endedAt: "2025-03-10T12:06:19.000Z", result: "SENT" },
    { revision: 1, attemptNo: 1, transport: "INTERNET", startedAt: "2025-03-10T12:05:00.000Z", endedAt: "2025-03-10T12:05:05.000Z", result: "FAILED_TX" },
  ],
  10482: [
    { revision: 1, attemptNo: 1, transport: "INTERNET", startedAt: "2025-03-12T12:05:00.000Z", endedAt: "2025-03-12T12:05:01.000Z", result: "PUSHED" },
  ],
};

/** The fixture rows are built with a spread, so their type is widened. These are the fields the spec reads. */
interface TicketWire {
  ticketId: number; batchTime: string; volumeTenths: number; ticketStatus: string; deliveryState: string;
  customer: string; jobSite: string; mixDesign: string; revision: number;
}
const ticketOf = (id: number): TicketWire =>
  (TICKET_FIXTURE.tickets as unknown as readonly TicketWire[]).find((t) => t.ticketId === id)!;

/** Stored time of a revision: one hour apart, the latest one hour before the batch time. */
const storedAt = (t: TicketWire, revision: number): string =>
  new Date(Date.parse(t.batchTime) - (t.revision - revision + 1) * 3_600_000).toISOString();
const revisionVolume = (t: TicketWire, revision: number): number => (revision < t.revision ? t.volumeTenths - 10 : t.volumeTenths);

/** Body of `GET /api/tickets/{id}`: latest revision, every revision and every attempt. */
function historyBody(id: number) {
  const t = ticketOf(id);
  return {
    ticket: t,
    revisions: Array.from({ length: t.revision }, (_, i) => ({
      revision: i + 1,
      action: t.ticketStatus === "CANCELLED" && i + 1 === t.revision ? "CANCEL" : "ISSUE",
      ticketStatus: t.ticketStatus, deliveryState: t.deliveryState, customer: t.customer, jobSite: t.jobSite, mixDesign: t.mixDesign,
      volumeTenths: revisionVolume(t, i + 1), batchTime: t.batchTime, createdAt: storedAt(t, i + 1),
    })),
    attempts: ATTEMPTS[id] ?? [],
  };
}

/** Return reasons of the configuration the page reads. Takes `page` so the call sites read as before. */
async function configuredReasons(_page: Page): Promise<Reason[]> {
  return (DASHBOARD_CONFIG_BODY as unknown as { pour: { returnReasons: Reason[] } }).pour.returnReasons;
}

/** Wraps `WebSocket` so the page records when a `pour` message arrived. Passed as a string for tsx. */
const POUR_CLOCK = `(function () {
  var Orig = window.WebSocket;
  window.__pourAt = null;
  function Wrapped(url, protocols) {
    var ws = protocols === undefined ? new Orig(url) : new Orig(url, protocols);
    ws.addEventListener("message", function (e) {
      if (typeof e.data === "string" && e.data.indexOf('"type":"pour"') >= 0) window.__pourAt = performance.now();
    });
    return ws;
  }
  Wrapped.prototype = Orig.prototype;
  Wrapped.CONNECTING = Orig.CONNECTING; Wrapped.OPEN = Orig.OPEN; Wrapped.CLOSING = Orig.CLOSING; Wrapped.CLOSED = Orig.CLOSED;
  window.WebSocket = Wrapped;
})();`;

interface Detail {
  handle: ConsoleHandle;
  d: Locator;
  /** Requests the stub answered, per route. */
  reads: { history: number[]; audit: number[] };
}

/** Console with the ticket fixture and the detail of `id` open. `failReads` answers both detail routes with 503. */
async function openDetail(
  page: Page, testInfo: TestInfo, id: number, opts: { failReads?: boolean; pourClock?: boolean } = {},
): Promise<Detail> {
  const reads = { history: [] as number[], audit: [] as number[] };
  const unavailable = { status: 503, contentType: "application/json", body: JSON.stringify({ error: "The database is unavailable." }) };
  const handle = await openConsole(page, testInfo, {
    state: "ready",
    ticketData: { tickets: TICKET_FIXTURE.tickets, pours: POURS, demurrage: DEMURRAGE },
    before: async (p) => {
      if (opts.pourClock) await p.addInitScript({ content: POUR_CLOCK });
      await p.route(/\/api\/tickets\/\d+$/, (r) => {
        const n = Number(/tickets\/(\d+)/.exec(r.request().url())![1]);
        reads.history.push(n);
        if (opts.failReads) return r.fulfill(unavailable);
        return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(historyBody(n)) });
      });
      await p.route(/\/api\/pours\/\d+\/audit$/, (r) => {
        const n = Number(/pours\/(\d+)/.exec(r.request().url())![1]);
        reads.audit.push(n);
        if (opts.failReads) return r.fulfill(unavailable);
        return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ audit: n === 10470 ? AUDIT_10470 : [] }) });
      });
    },
  });
  await expect(ticketsPanel(page).locator('[role="row"][data-index]')).toHaveCount(TICKET_ORDER.length, { timeout: 30_000 });
  await rowLink(page, id).click();
  const d = detailDialog(page);
  await expect(d).toBeVisible();
  await expect(d.getByRole("heading", { name: `TICKET ${id}`, exact: true })).toBeVisible();
  return { handle, d, reads };
}

/** Waits until the history, the attempts and the audit are read (no loading placeholder is left). */
async function settled(d: Locator): Promise<void> {
  await expect(d.getByText(/: loading the /)).toHaveCount(0, { timeout: 20_000 });
}

// ---------------------------------------------------------------------------------------------------------------

test.describe("ticket detail", () => {
  test("the Ticket ID link opens the detail of that ticket", async ({ page }, testInfo) => {
    const { d, reads } = await openDetail(page, testInfo, 10482);
    await settled(d);
    await expect(d).toContainText("Ticket 10482 for Maharaj Homes at Couva Pour Site, call sign MIX-01.");
    expect(reads.history, "GET /api/tickets/{id}").toContain(10482);
    expect(reads.audit, "GET /api/pours/{id}/audit").toContain(10482);
    // The row link shows the Ticket ID and is named for what it does. The modal hides it from the accessibility tree.
    await expect(ticketsPanel(page).locator('button[aria-label="Open ticket 10482"]')).toHaveText("10482");
  });

  test("shows the latest revision, the revision history and the delivery attempts", async ({ page }, testInfo) => {
    const { d } = await openDetail(page, testInfo, 10470);
    await settled(d);
    const t = ticketOf(10470);

    const latest = section(d, L.latest);
    expect(nbsp(await fieldOf(latest, L.status).textContent())).toBe("COMPLETED");
    expect(nbsp(await fieldOf(latest, L.delivery).textContent()).toUpperCase()).toBe("DELIVERED");
    expect(nbsp(await fieldOf(latest, L.revision).textContent())).toBe("2");
    expect(nbsp(await fieldOf(latest, L.callSign).textContent())).toBe("MIX-03");
    expect(nbsp(await fieldOf(latest, L.customer).textContent())).toBe("Baptiste Contracting");
    expect(nbsp(await fieldOf(latest, L.jobSite).textContent())).toBe("Arima Pour Site");
    expect(nbsp(await fieldOf(latest, L.mix).textContent())).toBe("C30");
    expect(nbsp(await fieldOf(latest, L.volume).textContent())).toBe("8.0 m³");
    expect(nbsp(await fieldOf(latest, L.batchTime).textContent())).toBe(nbsp(formatLocalDateTime(at(t.batchTime))));
    expect(nbsp(await fieldOf(latest, L.plant).textContent())).toBe(L.unassigned);

    // Revisions, newest first. The older revision had 7.0 m³.
    const history = section(d, L.history).getByRole("region", { name: L.historyTable });
    const rev = history.locator("tbody tr");
    await expect(rev).toHaveCount(2);
    expect(await cellsOf(rev.nth(0))).toEqual([
      "2", "ISSUE", nbsp(formatLocalDateTimeSeconds(at(storedAt(t, 2)))), "Baptiste Contracting", "Arima Pour Site", "C30", "8.0 m³",
      nbsp(formatLocalDateTime(at(t.batchTime))),
    ]);
    expect(await cellsOf(rev.nth(1))).toEqual([
      "1", "ISSUE", nbsp(formatLocalDateTimeSeconds(at(storedAt(t, 1)))), "Baptiste Contracting", "Arima Pour Site", "C30", "7.0 m³",
      nbsp(formatLocalDateTime(at(t.batchTime))),
    ]);

    // Attempts, oldest first by revision then number.
    const attempts = section(d, L.attempts).getByRole("region", { name: L.attemptsTable }).locator("tbody tr");
    await expect(attempts).toHaveCount(3);
    const time = (iso: string) => nbsp(formatLocalDateTimeSeconds(at(iso)));
    const end = (iso: string) => nbsp(formatLocalDateTimeSeconds(at(iso)).slice(11));
    expect(await cellsOf(attempts.nth(0))).toEqual(["1", "1", "INTERNET", time("2025-03-10T12:05:00.000Z"), end("2025-03-10T12:05:05.000Z"), "FAILED TX"]);
    expect(await cellsOf(attempts.nth(1))).toEqual(["1", "2", "VHF", time("2025-03-10T12:06:00.000Z"), end("2025-03-10T12:06:19.000Z"), "SENT"]);
    expect(await cellsOf(attempts.nth(2))).toEqual(["2", "1", "INTERNET", time("2025-03-11T13:05:00.000Z"), end("2025-03-11T13:05:02.000Z"), "PUSHED"]);
  });

  test("a long name is cut to one line with its whole text in the title, so revision rows keep 28 px (UI-46.4)", async ({ page }, testInfo) => {
    // "Chaguanas Concrete Works" (24 characters) is longer than the 16-character cell.
    const { d } = await openDetail(page, testInfo, 10471);
    await settled(d);
    const rows = section(d, L.history).getByRole("region", { name: L.historyTable }).locator("tbody tr");
    await expect(rows).toHaveCount(1);
    const heights = await rows.evaluateAll((trs) => trs.map((tr) => tr.getBoundingClientRect().height));
    for (const h of heights) expect(h, "revision row height").toBeCloseTo(28, 0);
    const name = rows.first().locator("td").nth(3).locator("span");
    await expect(name).toHaveAttribute("title", "Chaguanas Concrete Works");
    await expect(name).toHaveText("Chaguanas Concrete Works");
    const cut = await name.evaluate((el) => el.scrollWidth > el.clientWidth);
    expect(cut, "the name is cut, not wrapped").toBe(true);
    const lines = await name.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
    expect(lines, "lines of the name").toBe(1);
  });

  test("shows every Pour Record field with its unit, and the audit entries in ascending time order", async ({ page }, testInfo) => {
    const reasons = await configuredReasons(page);
    const { d } = await openDetail(page, testInfo, 10482);
    await settled(d);
    const pour = section(d, L.pour);
    const p = POURS[0];
    const time = (iso: string) => nbsp(formatLocalDateTimeSeconds(at(iso)));
    const expected: [string, string][] = [
      [TL.ordered, "6.0 m³"],
      [L.poured, "5.0 m³"],
      [L.returned, "1.0 m³"],
      [TL.returnReason, reasons.find((r) => r.code === p.reasonCode)!.label],
      [L.signee, "R. Mohammed"],
      [L.arrived, time(p.arrivedAt)],
      [L.pourStarted, time(p.pourStartedAt)],
      [L.pourComplete, time(p.pourCompleteAt)],
      [L.returnedAt, time(p.returnedAt)],
      [TL.onSiteWait, nbsp(formatWait(p.onSiteWaitSec))],
      [TL.pourDuration, nbsp(formatWait(p.pourDurationSec))],
      [TL.siteDemurrage, L.noReason],
    ];
    for (const [label, value] of expected) expect(nbsp(await fieldOf(pour, label).textContent()), label).toBe(value);
    await expect(pour.getByText(TL.corrected), "not corrected").toHaveCount(0);
    await expect(d.getByText(S.noAudit(10482))).toBeVisible();

    // Ticket 10470: corrected, with a Site Demurrage charge and two audit entries.
    await page.keyboard.press("Escape");
    await expect(d).toHaveCount(0);
    await rowLink(page, 10470).click();
    await expect(d.getByRole("heading", { name: "TICKET 10470", exact: true })).toBeVisible();
    await settled(d);
    expect(nbsp(await fieldOf(section(d, L.pour), TL.siteDemurrage).textContent())).toBe(nbsp(formatMoney(5000)));
    expect(nbsp(await fieldOf(section(d, L.pour), TL.siteDemurrage).textContent())).toBe("TTD 50.00");
    expect(nbsp(await fieldOf(section(d, L.pour), L.returnedAt).textContent())).toBe(L.noValue);
    await expect(section(d, L.pour).getByText(TL.corrected), "corrected indicator text").toBeVisible();
    await expect(section(d, L.pour).getByText(TL.corrected).locator("svg"), "corrected indicator icon").toHaveCount(1);

    const rows = section(d, L.audit).getByRole("grid", { name: L.auditTable }).locator('[role="row"][data-index]');
    await expect(rows).toHaveCount(2);
    expect(await cellsOf(rows.nth(0))).toEqual([
      time("2025-03-12T12:30:00.000Z"), "MIX-03 (DRIVER)", L.notSet, "7.5 m³", L.notSet, "0.0 m³", L.notSet, L.noReason,
    ]);
    expect(await cellsOf(rows.nth(1))).toEqual([
      time("2025-03-12T12:45:00.000Z"), "A. Ramdeen (DISPATCHER)", "7.5 m³", "8.0 m³", "0.0 m³", "0.0 m³", L.noReason, L.noReason,
    ]);
  });

  test("a ticket without a Pour Record shows the empty state and no correction control", async ({ page }, testInfo) => {
    const { d } = await openDetail(page, testInfo, 10490);
    await settled(d);
    await expect(section(d, L.pour).getByText(S.noPour(10490))).toBeVisible();
    await expect(d.getByRole("button", { name: L.correct, exact: true })).toHaveCount(0);
    await expect(section(d, L.pour).getByText(TL.corrected)).toHaveCount(0);
    await expect(section(d, L.attempts).getByText(S.noAttempts(10490))).toBeVisible();
    await expect(section(d, L.audit).getByText(S.noAudit(10490))).toBeVisible();
    expect(nbsp(await fieldOf(section(d, L.latest), L.status).textContent())).toBe("CREATED");
    expect(nbsp(await fieldOf(section(d, L.latest), L.volume).textContent())).toBe("4.0 m³");
  });

  test("offline: the sections name the ticket and the condition, and ticket data stays on screen", async ({ page }, testInfo) => {
    const { handle, d } = await openDetail(page, testInfo, 10482, { failReads: true });
    // Connected, the failed reads show their error with RETRY (Req 46.9).
    await expect(section(d, L.history).getByText(/TICKET 10482: the revision history could not be read\. The database is unavailable\. Press RETRY\./)).toBeVisible({ timeout: 20_000 });
    await expect(section(d, L.history).getByRole("button", { name: L.retry, exact: true })).toBeVisible();

    // A polite region inside the dialog is present before the drop, so the offline line is announced. The console's own
    // announcement is hidden from the reader behind the modal, and NVDA said nothing before (UI-49.1, TD-9).
    const live = d.locator('[data-part="detail-connection"]');
    await expect(live).toHaveAttribute("role", "status");
    await expect(live).toHaveText("");
    handle.disconnect();
    await expect(d.getByText(/^TICKET 10482: no connection to the server\. Showing ticket data from \d\d:\d\d:\d\d\./)).toBeVisible({ timeout: 20_000 });
    await expect(live).toContainText(/^TICKET 10482: no connection to the server\. Showing ticket data from \d\d:\d\d:\d\d\./);
    await expect(section(d, L.history).getByText(S.offline(10482, S.sections.history))).toBeVisible();
    await expect(section(d, L.attempts).getByText(S.offline(10482, S.sections.attempts))).toBeVisible();
    await expect(section(d, L.audit).getByText(S.offline(10482, S.sections.audit))).toBeVisible();
    // The latest revision and the Pour Record come from the last snapshot and stay (Req 46.11).
    expect(nbsp(await fieldOf(section(d, L.pour), L.poured).textContent())).toBe("5.0 m³");
    expect(nbsp(await fieldOf(section(d, L.latest), L.customer).textContent())).toBe("Maharaj Homes");
  });

  test("a pour message updates the open detail and the list within 200 ms", async ({ page }, testInfo) => {
    const { handle, d } = await openDetail(page, testInfo, 10490, { pourClock: true });
    await settled(d);
    await expect(section(d, L.pour).getByText(S.noPour(10490))).toBeVisible();

    // Page-side stopwatch: the first time "4.7 m³" is in the detail and in the ticket list, against the arrival of the message.
    await page.evaluate(() => {
      const w = window as unknown as { __shown: { detail?: number; list?: number } };
      w.__shown = {};
      const has = (el: Element | null) => (el?.textContent ?? "").replace(/\u00A0/g, " ").includes("4.7 m³");
      new MutationObserver(() => {
        if (w.__shown.detail === undefined && has(document.querySelector('[role="dialog"]'))) w.__shown.detail = performance.now();
        if (w.__shown.list === undefined && has(document.querySelector('[data-panel="tickets"]'))) w.__shown.list = performance.now();
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    handle.send({
      type: "pour",
      ticket: null,
      pour: {
        ticketId: 10490, orderedTenths: 40, pouredTenths: 47, returnedTenths: 0, reasonCode: 0, signeeName: "T. Singh",
        arrivedAt: "2025-03-12T20:10:00.000Z", pourStartedAt: "2025-03-12T20:20:00.000Z", pourCompleteAt: "2025-03-12T20:40:00.000Z",
        returnedAt: null, onSiteWaitSec: 300, pourDurationSec: 900, corrected: false,
      },
    });
    await page.waitForFunction(() => {
      const s = (window as unknown as { __shown: { detail?: number; list?: number } }).__shown;
      return s.detail !== undefined && s.list !== undefined;
    }, undefined, { timeout: 10_000 });
    const t = await page.evaluate(() => {
      const w = window as unknown as { __pourAt: number | null; __shown: { detail: number; list: number } };
      return { arrived: w.__pourAt, detail: w.__shown.detail, list: w.__shown.list };
    });
    expect(t.arrived, "the page saw the pour message").not.toBeNull();
    expect(t.detail - t.arrived!, "ms from message to detail").toBeLessThanOrEqual(200);
    expect(t.list - t.arrived!, "ms from message to list").toBeLessThanOrEqual(200);
    testInfo.annotations.push({ type: "pour-latency-ms", description: `detail ${(t.detail - t.arrived!).toFixed(1)}, list ${(t.list - t.arrived!).toFixed(1)}` });

    expect(nbsp(await fieldOf(section(d, L.pour), L.poured).textContent())).toBe("4.7 m³");
    expect(nbsp(await fieldOf(section(d, L.pour), L.signee).textContent())).toBe("T. Singh");
    await expect(d.getByRole("button", { name: L.correct, exact: true }), "the correction control appears with the record").toBeVisible();
    await expect(section(d, L.pour).getByText(S.noPour(10490))).toHaveCount(0);
  });

  test("CORRECT VOLUMES opens the volume correction, and focus returns to it on close", async ({ page }, testInfo) => {
    const { d } = await openDetail(page, testInfo, 10482);
    await settled(d);
    const correct = d.getByRole("button", { name: L.correct, exact: true });
    await correct.click();
    const c = correctionDialog(page);
    await expect(c).toBeVisible();
    await expect(c.getByLabel("NEW VOLUME POURED")).toBeVisible({ timeout: 20_000 });
    await expect(c).toContainText("Ticket 10482 of MIX-01. Ordered 6.0 m³");
    await expect(c, "has the Pour Record").not.toContainText("It has no pour record yet.");

    await c.getByRole("button", { name: "CANCEL", exact: true }).click();
    await expect(c).toHaveCount(0);
    await expect(d, "the detail stays open").toBeVisible();
    await expect(correct, "focus returns to CORRECT VOLUMES").toBeFocused();

    await correct.click();
    await expect(c.getByLabel("NEW VOLUME POURED")).toBeVisible({ timeout: 20_000 });
    await page.keyboard.press("Escape");
    await expect(c).toHaveCount(0);
    await expect(d).toBeVisible();
    await expect(correct, "focus returns to CORRECT VOLUMES after Escape").toBeFocused();
  });

  test("focus is trapped in the detail and restored to the row link on Escape and on Close", async ({ page }, testInfo) => {
    const { d } = await openDetail(page, testInfo, 10470);
    await settled(d);
    const inside = async () => expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')), "focus stays in the dialog").toBe(true);
    await inside();
    for (let i = 0; i < 16; i += 1) { await page.keyboard.press("Tab"); await inside(); }
    for (let i = 0; i < 16; i += 1) { await page.keyboard.press("Shift+Tab"); await inside(); }
    // The list behind the dialog is out of the accessibility tree.
    await expect(rowLink(page, 10470)).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(d).toHaveCount(0);
    await expect(rowLink(page, 10470)).toBeFocused();

    await rowLink(page, 10470).click();
    await expect(d).toBeVisible();
    await d.getByRole("button", { name: "Close", exact: true }).click();
    await expect(d).toHaveCount(0);
    await expect(rowLink(page, 10470)).toBeFocused();
  });

  test("axe: no serious or critical violations in the dark and the light theme", async ({ page }, testInfo) => {
    const { handle, d } = await openDetail(page, testInfo, 10470);
    await settled(d);
    const own = themeFor(testInfo);
    await checkAxe(page);
    await setTheme(page, own === "dash-dark" ? "dash-light" : "dash-dark");
    await checkAxe(page);
    await setTheme(page, own);
    await page.keyboard.press("Escape");
    await rowLink(page, 10490).click(); // no Pour Record
    await expect(d.getByRole("heading", { name: "TICKET 10490", exact: true })).toBeVisible();
    await settled(d);
    await checkAxe(page);
    handle.assertNone();
  });

  test("the page does not scroll with the detail open and the dialog fits the viewport", async ({ page }, testInfo) => {
    const { d } = await openDetail(page, testInfo, 10470);
    await settled(d);
    await expectNoScroll(page);
    const vp = page.viewportSize()!;
    const box = (await d.boundingBox())!;
    expect(box.x, "dialog left inside the viewport").toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, "dialog right inside the viewport").toBeLessThanOrEqual(vp.width);
    expect(box.y, "dialog top inside the viewport").toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, "dialog bottom inside the viewport").toBeLessThanOrEqual(vp.height);
    // Nothing inside the dialog is cut off horizontally.
    const clipped = await d.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(clipped, "horizontal overflow of the dialog").toBeLessThanOrEqual(0);
  });

  test("no request goes to a host other than the app origin", async ({ page }, testInfo) => {
    const { handle, d } = await openDetail(page, testInfo, 10482);
    await settled(d);
    await d.getByRole("button", { name: L.correct, exact: true }).click();
    await expect(correctionDialog(page).getByLabel("NEW VOLUME POURED")).toBeVisible({ timeout: 20_000 });
    handle.assertNone();
    expect(new Set(handle.hosts()), "hosts contacted").toEqual(new Set([ORIGIN]));
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Visual regression of the detail with a Pour Record, without one, and offline. The project fixes the theme and the
// viewport, so the baselines are the four dashboard projects (dark and light, wide and compact).

test.describe("visual regression", () => {
  test("with a Pour Record, without one, and offline", async ({ page }, testInfo) => {
    const { d } = await openDetail(page, testInfo, 10470);
    await settled(d);
    await page.evaluate(() => document.fonts.ready);
    // The click on the Ticket ID leaves the pointer over the dialog. A hovered audit row has the hover fill in the image.
    await parkMouse(page);
    await expect(d.locator('[role="row"]:hover'), "no row is hovered in a screenshot").toHaveCount(0);
    await expect(d).toHaveScreenshot("detail-pour.png");

    await page.keyboard.press("Escape");
    await expect(d).toHaveCount(0);
    await rowLink(page, 10490).click();
    await expect(d.getByRole("heading", { name: "TICKET 10490", exact: true })).toBeVisible();
    await settled(d);
    await parkMouse(page);
    await expect(d).toHaveScreenshot("detail-no-pour.png");
  });

  test("offline", async ({ page }, testInfo) => {
    const { handle, d } = await openDetail(page, testInfo, 10482, { failReads: true });
    await expect(d.getByText(/the revision history could not be read/)).toBeVisible({ timeout: 20_000 });
    handle.disconnect();
    await expect(d.getByText(/^TICKET 10482: no connection to the server\. Showing ticket data/)).toBeVisible({ timeout: 20_000 });
    await expect(section(d, L.audit).getByText(S.offline(10482, S.sections.audit))).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await parkMouse(page);
    await expect(d).toHaveScreenshot("detail-offline.png");
  });
});
