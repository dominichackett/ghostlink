import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { checkAxe, expectNoScroll, setTheme, themeFor } from "../helpers";
import { DASHBOARD_CONFIG_BODY, OPS_ALERT_ORDER, openConsole, type ConsoleHandle } from "../helpers/dashboard";

// Volume correction dialog (task 20.7; Req 36.7, 38.1, 38.4, 38.6, 48.4, 49.2, 49.3, 50.8, 50.9). OPEN on the Volume
// Review Alert of ticket 10482 opens the dialog. The server is stubbed as in the other Dashboard specs: `/ws` answers with
// the operations fixture and `POST /api/pours/10482/corrections` is answered by the test. `GET /api/config` answers the
// Fixture Configuration (`DASHBOARD_CONFIG_BODY`), so the Volume Tolerance (0.5 m³) and the return reasons are its ones.

test.describe.configure({ timeout: 150_000 });

const ORIGIN = `127.0.0.1:${process.env.E2E_PORT ?? "3100"}`;
const POST_URL = /\/api\/pours\/10482\/corrections$/;
const NBSP = /\u00A0/g;

const alertRow = (page: Page, id: string) => page.locator(`[data-panel="alerts"] li[data-alert-id="${id}"]`);
const openButton = (page: Page) => alertRow(page, "alert-3").getByRole("button", { name: /^Open: / });
const dialog = (page: Page) => page.getByRole("dialog");
const apply = (d: Locator) => d.getByRole("button", { name: "APPLY", exact: true });
const poured = (d: Locator) => d.getByLabel("NEW VOLUME POURED");
const returned = (d: Locator) => d.getByLabel("NEW VOLUME RETURNED");
const dispatcher = (d: Locator) => d.getByLabel("DISPATCHER NAME");
const reasonSelect = (d: Locator) => d.getByRole("combobox", { name: "RETURN REASON" });

interface Reason { code: number; label: string }
interface Posted { correctionId: string; newPoured: number; newReturned: number; reasonCode: number; dispatcher: string }

/** Return reasons of the configuration the page reads. Takes `page` so the call sites read as before. */
async function configuredReasons(_page: Page): Promise<Reason[]> {
  const body = DASHBOARD_CONFIG_BODY as unknown as { pour: { returnReasons: Reason[]; volumeToleranceM3: number } };
  expect(body.pour.volumeToleranceM3, "Volume Tolerance the fixture alert was raised with").toBe(0.5);
  return body.pour.returnReasons;
}

/** Console with the operations fixture and the dialog open on ticket 10482. */
async function openDialog(page: Page, testInfo: TestInfo): Promise<{ handle: ConsoleHandle; d: Locator }> {
  const handle = await openConsole(page, testInfo, { state: "ready", ops: true });
  await expect(page.locator('[data-panel="alerts"] ul[aria-label="Active alerts"] > li')).toHaveCount(OPS_ALERT_ORDER.length, { timeout: 30_000 });
  await openButton(page).click();
  const d = dialog(page);
  await expect(d).toBeVisible();
  await expect(poured(d)).toBeVisible({ timeout: 20_000 }); // the form mounts once the config is read
  return { handle, d };
}

/** Stubs the route: `answer` gets the 1-based call number and the posted body. */
async function stubPost(
  page: Page,
  answer: (n: number, body: Posted) => { status: number; body: unknown },
): Promise<Posted[]> {
  const posted: Posted[] = [];
  await page.route(POST_URL, (r) => {
    const body = JSON.parse(r.request().postData() ?? "{}") as Posted;
    posted.push(body);
    const a = answer(posted.length, body);
    return r.fulfill({ status: a.status, contentType: "application/json", body: JSON.stringify(a.body) });
  });
  return posted;
}

/** Valid values for ticket 10482 (ordered 6.0 m³, tolerance 0.5 m³): poured 5.0 m³, nothing returned, no reason. */
async function fillValid(d: Locator): Promise<void> {
  await poured(d).fill("5.0");
  await returned(d).fill("0.0");
  await dispatcher(d).fill("A. Ramdeen");
}

/** The messages shown in the form, whitespace normalised. */
async function messages(d: Locator): Promise<string[]> {
  // Field errors and the general message. The error of the focused field is not a live alert (UI-49.1, VC-4).
  return (await d.locator('p[role="alert"], p[data-part="field-error"]').allTextContents()).map((t) => t.replace(NBSP, " ").replace(/\s+/g, " ").trim());
}

const pourRecord = { ticketId: 10482, orderedTenths: 60, pouredTenths: 55, returnedTenths: 10, reasonCode: 1, onSiteWaitSec: 0, pourDurationSec: 0, corrected: true };

// ---------------------------------------------------------------------------------------------------------------

test.describe("volume correction dialog", () => {
  test("OPEN on the Volume Review Alert shows both volumes in m³ in 0.1 steps, the reasons of the config and the dispatcher name", async ({ page }, testInfo) => {
    const reasons = await configuredReasons(page);
    const { handle, d } = await openDialog(page, testInfo);
    await expect(d.getByRole("heading", { name: "CORRECT VOLUMES" })).toBeVisible();
    await expect(d).toContainText("Ticket 10482 of MIX-01. Ordered 6.0 m³, tolerance 0.5 m³. It has no pour record yet.");

    await expect(poured(d)).toHaveValue("");
    await expect(returned(d)).toHaveValue("");
    await expect(d).toContainText("In steps of 0.1 m³.");
    await expect(d.getByText("m³", { exact: true })).toHaveCount(2); // one unit suffix per volume field
    await expect(dispatcher(d)).toHaveValue("");

    // The reason list is NONE followed by the configured reasons, in config order.
    await expect(reasonSelect(d)).toContainText("NONE");
    await reasonSelect(d).click();
    expect(await page.getByRole("option").allTextContents()).toEqual(["NONE", ...reasons.map((r) => r.label)]);
    await page.getByRole("option", { name: reasons[0]!.label, exact: true }).click();
    await expect(reasonSelect(d)).toContainText(reasons[0]!.label);
    await expect(d.locator(":focus"), "focus is inside the dialog").toHaveCount(1);

    // Every control ends at the same right edge, inside the dialog: the two volume fields do not overflow their row.
    const dBox = (await d.boundingBox())!;
    const fieldOf = (l: Locator) => l.locator("xpath=ancestor::div[label][1]");
    const rights = [returned(d), reasonSelect(d), dispatcher(d)].map(async (l) => { const b = (await fieldOf(l).boundingBox())!; return b.x + b.width; });
    const [rRet, rReason, rName] = await Promise.all(rights);
    expect(Math.abs(rRet! - rName!), "returned field right edge matches the name field").toBeLessThanOrEqual(1);
    expect(Math.abs(rReason! - rName!), "reason right edge matches the name field").toBeLessThanOrEqual(1);
    expect(rName!, "fields end inside the dialog").toBeLessThan(dBox.x + dBox.width);
    handle.assertNone();
  });

  test("each Req 38.6 rule fails alone, names only that rule and focuses its field", async ({ page }, testInfo) => {
    const reasons = await configuredReasons(page);
    const { d } = await openDialog(page, testInfo);
    const posted = await stubPost(page, () => ({ status: 200, body: pourRecord }));
    const reason = reasons[0]!.label;
    const choose = async (label: string) => {
      await reasonSelect(d).click();
      await page.getByRole("option", { name: label, exact: true }).click();
    };

    interface Case { name: string; set: () => Promise<void>; field: () => Locator; message: RegExp }
    const cases: Case[] = [
      { name: "poured is not a number", set: async () => { await poured(d).fill("abc"); }, field: () => poured(d), message: /^New volume poured is not a number\. Enter a volume in m³ such as 5\.5\.$/ },
      { name: "poured is negative", set: async () => { await poured(d).fill("-1.0"); }, field: () => poured(d), message: /^New volume poured is negative\. Enter 0\.0 m³ or more\.$/ },
      { name: "poured is not a multiple of 0.1", set: async () => { await poured(d).fill("5.55"); }, field: () => poured(d), message: /^New volume poured 5\.55 m³ is not a multiple of 0\.1 m³\. Enter at most one decimal digit\.$/ },
      { name: "returned is not a multiple of 0.1", set: async () => { await returned(d).fill("0.25"); }, field: () => returned(d), message: /^New volume returned 0\.25 m³ is not a multiple of 0\.1 m³\./ },
      {
        name: "poured plus returned is above the ticket volume plus tolerance",
        set: async () => { await poured(d).fill("6.0"); await returned(d).fill("1.0"); await choose(reason); },
        field: () => poured(d),
        message: /^Poured 6\.0 m³ plus returned 1\.0 m³ is above the ticket volume plus tolerance of 6\.5 m³\. Lower one of the volumes\.$/,
      },
      {
        name: "returned volume with reason NONE",
        set: async () => { await returned(d).fill("1.0"); },
        field: () => reasonSelect(d),
        message: /^Return reason is not set with 1\.0 m³ returned\. Choose a reason from the list\.$/,
      },
      {
        name: "a reason with nothing returned",
        set: async () => { await choose(reason); },
        field: () => reasonSelect(d),
        message: /^Return reason is set with 0\.0 m³ returned\. Choose NONE or enter a returned volume\.$/,
      },
      { name: "dispatcher name is empty", set: async () => { await dispatcher(d).fill(""); }, field: () => dispatcher(d), message: /^Dispatcher name is empty\. Enter the name of the dispatcher/ },
      { name: "dispatcher name is too long", set: async () => { await dispatcher(d).fill("x".repeat(65)); }, field: () => dispatcher(d), message: /^Dispatcher name has 65 characters\. Enter 64 characters or fewer\.$/ },
    ];

    for (const c of cases) {
      // Back to the valid baseline, then break one rule.
      await choose("NONE");
      await fillValid(d);
      await c.set();
      await apply(d).click();
      const shown = await messages(d);
      expect(shown, `${c.name}: exactly one message`).toHaveLength(1);
      expect(shown[0], c.name).toMatch(c.message);
      await expect(c.field(), `${c.name}: field is invalid and focused`).toHaveAttribute("aria-invalid", "true");
      await expect(c.field(), `${c.name}: focus`).toBeFocused();
      await expect(d.locator('[aria-invalid="true"]'), `${c.name}: only that field is marked`).toHaveCount(1);
      // The focused field reads its error as its description, so the error is not also live (UI-49.1, VC-4).
      await expect(c.field(), `${c.name}: description`).toHaveAccessibleDescription(new RegExp(c.message.source.replace(/^\^/, "").replace(/\$$/, "").replace(/ /g, "\\s")));
      await expect(d.getByRole("alert"), `${c.name}: no live copy of the focused field's error`).toHaveCount(0);
    }
    expect(posted, "no request for invalid input").toHaveLength(0);
  });

  test("APPLY posts the volumes in m³ to /api/pours/{ticketId}/corrections and closes on success", async ({ page }, testInfo) => {
    const reasons = await configuredReasons(page);
    const { handle, d } = await openDialog(page, testInfo);
    const posted = await stubPost(page, () => ({ status: 200, body: pourRecord }));
    await poured(d).fill("5.5");
    await returned(d).fill("1.0");
    await reasonSelect(d).click();
    await page.getByRole("option", { name: reasons[0]!.label, exact: true }).click();
    await dispatcher(d).fill("A. Ramdeen");
    await apply(d).click();
    await expect(d).toHaveCount(0);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toEqual({
      correctionId: expect.stringMatching(/\S{8,}/), newPoured: 5.5, newReturned: 1, reasonCode: reasons[0]!.code, dispatcher: "A. Ramdeen",
    });
    expect(handle.urls().filter((u) => POST_URL.test(u))).toHaveLength(1);
    await expect(openButton(page), "focus returns to OPEN").toBeFocused();
  });

  test("a server 400 is shown under its field and focuses it", async ({ page }, testInfo) => {
    const { d } = await openDialog(page, testInfo);
    await stubPost(page, () => ({ status: 400, body: { error: "Volume poured must be a multiple of 0.1 m³ and not negative.", field: "newPoured" } }));
    await fillValid(d);
    await apply(d).click();
    await expect(d.getByText("Volume poured must be a multiple of 0.1 m³ and not negative.")).toBeVisible();
    await expect(poured(d)).toHaveAttribute("aria-invalid", "true");
    await expect(poured(d)).toBeFocused();
    await expect(d, "the dialog stays open").toBeVisible();
    await expect(apply(d)).toBeEnabled();
  });

  test("a failed request keeps the dialog open and the retry sends the same Correction ID", async ({ page }, testInfo) => {
    const { d } = await openDialog(page, testInfo);
    const posted = await stubPost(page, (n) => (n === 1
      ? { status: 503, body: { error: "The database is unavailable." } }
      : { status: 200, body: pourRecord }));
    await fillValid(d);
    // APPLY is pressed from the keyboard and keeps focus through the failed request: it is aria-disabled, not disabled,
    // while busy. With `disabled` focus fell to the page and NVDA said "document" (UI-49.1, VC-5).
    await apply(d).focus();
    await page.keyboard.press("Enter");
    await expect(d.getByText(/Ticket 10482 volumes were not corrected\. The database is unavailable\./)).toBeVisible();
    await expect(d).toBeVisible();
    await expect(apply(d)).toBeFocused();
    await apply(d).click();
    await expect(d).toHaveCount(0);
    expect(posted).toHaveLength(2);
    expect(posted[1]!.correctionId, "the retry reuses the Correction ID").toBe(posted[0]!.correctionId);
    expect(posted[1]).toEqual(posted[0]);
  });

  test("a 409 takes a new Correction ID for the next APPLY", async ({ page }, testInfo) => {
    const { d } = await openDialog(page, testInfo);
    const posted = await stubPost(page, (n) => (n === 1
      ? { status: 409, body: { error: "Correction ID was first recorded for ticket 10470." } }
      : { status: 200, body: pourRecord }));
    await fillValid(d);
    await apply(d).click();
    await expect(d.getByText(/Correction ID was first recorded for ticket 10470\. Press APPLY to send the correction again with a new Correction ID\./)).toBeVisible();
    await apply(d).click();
    await expect(d).toHaveCount(0);
    expect(posted[1]!.correctionId, "a new ID after a 409").not.toBe(posted[0]!.correctionId);
  });

  test("a second opening of the dialog makes its own Correction ID", async ({ page }, testInfo) => {
    const { d } = await openDialog(page, testInfo);
    const posted = await stubPost(page, (n) => ({ status: n <= 2 ? 503 : 200, body: n <= 2 ? { error: "Down." } : pourRecord }));
    await fillValid(d);
    await apply(d).click();
    await expect(d.getByText(/Down\./)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(d).toHaveCount(0);
    await openButton(page).click();
    await expect(poured(dialog(page))).toBeVisible();
    await fillValid(dialog(page));
    await apply(dialog(page)).click();
    await expect(dialog(page).getByText(/Down\./)).toBeVisible();
    expect(posted).toHaveLength(2);
    expect(posted[1]!.correctionId, "each opening has its own Correction ID").not.toBe(posted[0]!.correctionId);
  });

  test("focus is trapped while the dialog is open and restored to OPEN on Escape and on CANCEL", async ({ page }, testInfo) => {
    const { d } = await openDialog(page, testInfo);
    const inside = async () => expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')), "focus stays in the dialog").toBe(true);
    await inside();
    for (let i = 0; i < 12; i += 1) { await page.keyboard.press("Tab"); await inside(); }
    for (let i = 0; i < 12; i += 1) { await page.keyboard.press("Shift+Tab"); await inside(); }
    // The page behind the dialog is out of the accessibility tree and cannot be clicked through.
    await expect(page.locator('[data-panel="alerts"]').getByRole("button", { name: /^Acknowledge: / })).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(d).toHaveCount(0);
    await expect(openButton(page)).toBeFocused();

    await openButton(page).click();
    await expect(poured(dialog(page))).toBeVisible();
    await dialog(page).getByRole("button", { name: "CANCEL", exact: true }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(openButton(page)).toBeFocused();
  });

  test("axe: no serious or critical violations in the dark and the light theme, empty and invalid", async ({ page }, testInfo) => {
    const { handle, d } = await openDialog(page, testInfo);
    const own = themeFor(testInfo);
    await checkAxe(page);
    await apply(d).click(); // three fields are invalid
    await expect(d.locator('[aria-invalid="true"]')).toHaveCount(3);
    await checkAxe(page);
    await setTheme(page, own === "dash-dark" ? "dash-light" : "dash-dark");
    await checkAxe(page);
    await setTheme(page, own);
    handle.assertNone();
  });

  test("the page does not scroll with the dialog open, empty or with errors", async ({ page }, testInfo) => {
    const { d } = await openDialog(page, testInfo);
    await expectNoScroll(page);
    await apply(d).click();
    await expect(d.locator('[aria-invalid="true"]')).toHaveCount(3);
    await expectNoScroll(page);
    const vp = page.viewportSize()!;
    const box = (await d.boundingBox())!;
    expect(box.y, "dialog top inside the viewport").toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, "dialog bottom inside the viewport").toBeLessThanOrEqual(vp.height);
  });

  test("no request goes to a host other than the app origin", async ({ page }, testInfo) => {
    const { handle, d } = await openDialog(page, testInfo);
    await stubPost(page, () => ({ status: 200, body: pourRecord }));
    await fillValid(d);
    await apply(d).click();
    await expect(d).toHaveCount(0);
    handle.assertNone();
    expect(new Set(handle.hosts()), "hosts contacted").toEqual(new Set([ORIGIN]));
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Visual regression of the empty, invalid and server-error states. The project fixes the theme and the viewport, so the
// baselines are the four dashboard projects (dark and light, wide and compact).

test.describe("visual regression", () => {
  test("empty, invalid and server-error states", async ({ page }, testInfo) => {
    const { d } = await openDialog(page, testInfo);
    await page.evaluate(() => document.fonts.ready);
    await expect(d).toHaveScreenshot("volume-empty.png");

    await apply(d).click();
    await expect(d.locator('[aria-invalid="true"]')).toHaveCount(3);
    await expect(d).toHaveScreenshot("volume-invalid.png");

    await stubPost(page, () => ({ status: 400, body: { error: "Ticket 10482 is locked by another dispatcher." } }));
    await fillValid(d);
    await apply(d).click();
    await expect(d.getByText("Ticket 10482 is locked by another dispatcher.")).toBeVisible();
    await expect(apply(d)).toBeEnabled();
    await expect(d).toHaveScreenshot("volume-server-error.png");
  });
});
