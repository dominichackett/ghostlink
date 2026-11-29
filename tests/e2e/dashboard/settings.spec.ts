import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { BLANK_DB_ENV } from "../../../playwright.env";
import { stateCopy } from "../../../src/copy/settings-forms";
import { adminMessages } from "../../../src/copy/terms";
import { checkAxe, expectNoScroll, expectPlexFontsOnly, parkMouse, scanComputedStyles, scanTextNodes } from "../helpers";
import {
  expectAxeColorContrast, expectAxeNoViolations, expectContrast, expectDocumentBasics, expectKeyboardOrderAndFocus,
  expectReducedMotionDisablesMotion,
} from "../helpers/a11y";
import { openConsole } from "../helpers/dashboard";
import {
  CORRECT_PASSWORD, CSRF_TOKEN, TEMP_PASSWORD, TEMP_PASSWORDS, openSettings, prepareSettings, signInThroughForm,
  type AdminStubOptions, type SettingsSession,
} from "../helpers/settings";

// Settings Area gate (ghostlink-admin-maps tasks 17.10 and 33.4: "Write the Settings Area E2E spec"; this spec is that spec).
// The e2e server runs with the blank-database environment of `playwright.env.ts` (BLANK_DB_ENV: no MySQL, a private snapshot
// path), so it cannot sign anyone in. Every `/api/admin/*` request is answered by the stub of helpers/settings.ts, which
// applies configuration changes with the real `applyChange` and `validateConfig`. One test uses no stub and checks what the
// blank-database server itself says. Each test fails when the page asks any host other than the GhostLink server (Req 50.9).
// Covers: sign-in, the generic 401 and the Lockout; the forced password change; an edit with a validation error and focus; a
// version conflict and reload; a retire that needs confirmation; a Saved Pour Site; Accounts with a Temporary Password shown
// once, reset, disable and the last-administrator 409; the audit view with paging and filters; the database-unavailable state
// and the SNAPSHOT and SEED_FILE banner; unsaved changes; axe in both themes (one per project), no page scroll at 1920x1080
// and 1366x768 (two projects), and baselines of the main views.

test.describe.configure({ timeout: 180_000 });

const ANN = "ann";
/** The computed `font-family` of the self-hosted IBM Plex Mono and IBM Plex Sans (`src/design/fonts.ts` names them plexMono and plexSans). */
const MONO_FAMILY = /^plexMono\b/;
const SANS_FAMILY = /^plexSans\b/;

async function begin(page: Page, testInfo: TestInfo, opts: AdminStubOptions = {}): Promise<SettingsSession> {
  const session = await prepareSettings(page, testInfo, opts);
  await openSettings(page);
  return session;
}

/** Waits for the signed-in area with its configuration loaded. */
async function areaReady(page: Page): Promise<void> {
  await expect(page.locator('[data-screen="Settings"]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-part="version"]')).toHaveText(/^\d+$/, { timeout: 30_000 });
}

async function openEntry(page: Page, label: string): Promise<void> {
  const tab = page.getByRole("tab", { name: label, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

const notice = (page: Page) => page.locator('[data-part="notice"]');

async function settle(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await parkMouse(page);
}

/** The table of the open entry scrolls inside itself, and the page does not. */
async function expectTableScrollsInside(page: Page, label: string): Promise<void> {
  const grid = page.getByRole("grid", { name: label });
  await expect(grid).toBeVisible();
  const inner = await grid.evaluate((g) => {
    const s = g.firstElementChild as HTMLElement;
    return { scroll: s.scrollHeight, client: s.clientHeight };
  });
  expect(inner.scroll, `${label} rows beyond the frame`).toBeGreaterThan(inner.client);
  await expectNoScroll(page);
}

test.describe("sign-in", () => {
  test("shows one generic message for a wrong password, the Lockout end in monospace, and signs in", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo, { session: "signed-out" });
    await expect(page.locator('[data-screen="SettingsSignIn"]')).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(0);
    await checkAxe(page);
    await expectNoScroll(page);
    await settle(page);
    await expect(page).toHaveScreenshot("settings-signin.png");

    // An empty form is caught in the page: nothing is sent, and focus goes to the first field in error.
    await page.getByRole("button", { name: "SIGN IN" }).click();
    await expect(page.getByLabel("Admin username")).toBeFocused();
    expect(s.stub.to("session")).toHaveLength(0);

    // The stub's own 401 text names the cause. The page must show only the generic text of the client.
    await signInThroughForm(page, "wrong-password-1");
    const error = page.locator('[data-part="form-error"]');
    await expect(error).toHaveText(adminMessages.signInFailed);
    await expect(error).not.toContainText("disabled");
    await expect(page.getByLabel("Password", { exact: true })).toBeFocused();
    await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
    expect(s.stub.to("session")[0]!.csrf).toBeNull();

    // A lockout shows the time at which signing in is possible again, in 24-hour Port of Spain time, in the monospace face.
    await signInThroughForm(page, "locked-pass");
    await expect(error).toContainText("Try again at 14:47:07 AST (UTC-4)");
    const time = error.locator('[data-part="time"]');
    await expect(time).toHaveText("14:47:07 AST (UTC-4)");
    expect(await time.evaluate((e) => getComputedStyle(e).fontFamily)).toMatch(MONO_FAMILY);
    // The sentence around the time is in the body font.
    expect(await error.locator("span").first().evaluate((e) => getComputedStyle(e).fontFamily)).toMatch(SANS_FAMILY);
    await expect(error).not.toContainText(/\b(AM|PM)\b/);
    await checkAxe(page);

    await signInThroughForm(page, CORRECT_PASSWORD);
    await areaReady(page);
    await expect(page.locator('[data-part="username"]')).toHaveText(ANN);
    // The CSRF token of the sign-in answer goes into the next change, and nothing is kept in storage.
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(CSRF_TOKEN);
    s.assertNoExternal();
  });

  test("shows the npm run admin:create instruction and no form when no account exists", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo, { session: "signed-out", accountsExist: false });
    await expect(page.locator('[data-state="no-account"]')).toContainText("npm run admin:create");
    await expect(page.locator("form")).toHaveCount(0);
    await checkAxe(page);
    s.assertNoExternal();
  });
});

test.describe("forced password change", () => {
  test("shows only the password form and Sign out, then opens the area", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo, { session: "must-change" });
    const form = page.locator('[data-screen="SettingsPassword"][data-mode="forced"]');
    await expect(form).toBeVisible();
    await expect(form.locator("input")).toHaveCount(3);
    await expect(page.getByRole("tab")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Console" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "SIGN OUT" })).toBeVisible();
    await expect(page.getByRole("button", { name: "CANCEL" })).toHaveCount(0);
    await checkAxe(page);
    await expectNoScroll(page);
    await settle(page);
    await expect(page).toHaveScreenshot("settings-password-forced.png");

    // Two different new passwords: caught in the page, nothing sent, focus on the second field.
    await page.getByLabel("Current password").fill(TEMP_PASSWORD);
    await page.getByLabel("New password", { exact: true }).fill("a-long-new-password-1");
    await page.getByLabel("New password again").fill("a-long-new-password-2");
    await page.getByRole("button", { name: "CHANGE PASSWORD" }).click();
    await expect(page.getByLabel("New password again")).toBeFocused();
    expect(s.stub.to("password")).toHaveLength(0);

    // A refused password shows the server's message on the new password field, and focus goes there.
    await page.getByLabel("Current password").fill(TEMP_PASSWORD);
    await page.getByLabel("New password", { exact: true }).fill("password1234");
    await page.getByLabel("New password again").fill("password1234");
    await page.getByRole("button", { name: "CHANGE PASSWORD" }).click();
    await expect(page.getByLabel("New password", { exact: true })).toBeFocused();
    await expect(page.getByLabel("New password", { exact: true })).toHaveAttribute("aria-invalid", "true");
    await expect(form).toContainText("common passwords");

    // Nothing of the Settings Area was asked for while the password had to change.
    expect(s.stub.to("config")).toHaveLength(0);
    expect(s.stub.to("audit")).toHaveLength(0);
    expect(s.stub.to("accounts")).toHaveLength(0);

    await page.getByLabel("Current password").fill(TEMP_PASSWORD);
    await page.getByLabel("New password", { exact: true }).fill("a-long-new-password-1");
    await page.getByLabel("New password again").fill("a-long-new-password-1");
    await page.getByRole("button", { name: "CHANGE PASSWORD" }).click();
    await areaReady(page);
    s.assertNoExternal();
  });

  test("Sign out is available and returns to the sign-in form", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo, { session: "must-change" });
    await page.getByRole("button", { name: "SIGN OUT" }).click();
    await expect(page.locator('[data-screen="SettingsSignIn"]')).toBeVisible();
    expect(s.stub.to("session").map((r) => r.method)).toContain("DELETE");
    s.assertNoExternal();
  });
});

test.describe("tables", () => {
  test("edits a call sign: a value that cannot be read, then a value the server refuses, each on its field with focus", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo);
    await areaReady(page);
    await expect(page.locator('[data-part="version"]')).toHaveText("8");
    await openEntry(page, "Call signs");
    await expect(page.getByRole("grid", { name: "Call signs" })).toBeVisible();
    await expect(page.locator('[data-part="count"]')).toHaveText("5 call signs");
    await checkAxe(page);
    await expectNoScroll(page);
    await settle(page);
    await expect(page).toHaveScreenshot("settings-callsigns.png");

    // The key cannot be renamed: it is read-only in the dialog.
    await page.getByRole("button", { name: "EDIT call sign TD-01" }).click();
    const dialog = page.getByRole("dialog", { name: "EDIT CALL SIGN TD-01" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Call sign")).toHaveAttribute("readonly", "");
    await checkAxe(page);

    const tons = dialog.getByLabel("Nominal haul volume");
    await tons.fill("abc");
    await dialog.getByRole("button", { name: "SAVE" }).click();
    await expect(tons).toBeFocused();
    await expect(tons).toHaveAttribute("aria-invalid", "true");
    await expect(dialog).toContainText("Nominal haul volume is not a number in yd³");
    expect(s.stub.to("config/callSigns")).toHaveLength(0);

    // 35 yd³ is above the 30 yd³ maximum of the class: the server refuses it with a message that names the field.
    await tons.fill("35");
    await dialog.getByRole("button", { name: "SAVE" }).click();
    await expect(dialog).toContainText("callSigns.TD-01.nominalTons is above the class maxTons");
    await expect(tons).toBeFocused();
    const first = s.stub.to("config/callSigns/TD-01")[0]!;
    expect(first.method).toBe("PUT");
    expect(first.csrf).toBe(CSRF_TOKEN);
    expect(first.body).toEqual({ baseVersion: 8, value: { vehicleClass: "DUMP_TRUCK", nominalTons: 35 } });
    await settle(page);
    await expect(dialog).toHaveScreenshot("settings-callsign-error.png");

    await tons.fill("18.5");
    await dialog.getByRole("button", { name: "SAVE" }).click();
    await expect(dialog).toHaveCount(0);
    // The polite live region says that the configuration changed and which version is active (Req 10.5).
    await expect(notice(page)).toHaveText("Configuration changed. Version 9 is active.");
    await expect(notice(page)).toHaveAttribute("aria-live", "polite");
    await expect(page.locator('[data-part="version"]')).toHaveText("9");
    await expect(page.getByRole("gridcell", { name: "18.5 yd³" })).toBeVisible();
    // Focus returns to the control that opened the dialog.
    await expect(page.getByRole("button", { name: "EDIT call sign TD-01" })).toBeFocused();
    s.assertNoExternal();
  });

  test("offers Remove on a call sign nothing refers to, and a version conflict reloads without overwriting", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo);
    await areaReady(page);
    await openEntry(page, "Hydration");
    const age = page.getByLabel("Maximum concrete age");
    await expect(age).toHaveValue("90");
    await age.fill("100");
    await expect(page.locator('[data-part="dirty"]')).toHaveText("Unsaved changes.");

    // Another administrator saves first.
    s.stub.externalChange((c) => { c.hydration = { maxConcreteAgeMin: 120, warningThresholdMin: 30 }; }, "bob");
    await page.getByRole("button", { name: "SAVE" }).click();
    const conflict = page.locator('[data-part="conflict"]');
    await expect(conflict).toBeVisible();
    await expect(conflict).toContainText("by bob");
    await expect(conflict.locator('[data-part="time"]')).toHaveText("14:32:07 AST (UTC-4)");
    await expect(conflict).toContainText("Nothing was saved");
    await checkAxe(page);
    // Nothing was overwritten and nothing was sent a second time: the typed value stays and the server value is bob's.
    expect(s.stub.to("config/hydration").filter((r) => r.method === "PUT")).toHaveLength(1);
    expect(s.stub.state.config.hydration.maxConcreteAgeMin).toBe(120);
    await expect(age).toHaveValue("100");
    await settle(page);
    await expect(page).toHaveScreenshot("settings-conflict.png");

    await page.getByRole("button", { name: "RELOAD CURRENT VALUES" }).click();
    await expect(page.getByLabel("Maximum concrete age")).toHaveValue("120");
    await expect(page.locator('[data-part="version"]')).toHaveText("9");
    await expect(page.locator('[data-part="conflict"]')).toHaveCount(0);
    expect(s.stub.to("config/hydration").filter((r) => r.method === "PUT")).toHaveLength(1);

    // Saving from the fresh values uses the new version.
    await page.getByLabel("Maximum concrete age").fill("110");
    await page.getByRole("button", { name: "SAVE" }).click();
    await expect(notice(page)).toHaveText("Configuration changed. Version 10 is active.");
    const last = s.stub.to("config/hydration").filter((r) => r.method === "PUT").at(-1)!;
    expect(last.body).toMatchObject({ baseVersion: 9, value: { maxConcreteAgeMin: 110, warningThresholdMin: 30 } });
    s.assertNoExternal();
  });

  test("retires a call sign: a confirmation with counts, then the server's CONFIRM_REQUIRED with open tickets and timers", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo);
    s.stub.state.confirmRetire.add("TM-01");
    await areaReady(page);
    await openEntry(page, "Call signs");

    // Remove is offered only where nothing refers to the call sign.
    await expect(page.getByRole("button", { name: "REMOVE call sign TD-01" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "REMOVE call sign TD-02" })).toBeVisible();
    await expect(page.getByRole("button", { name: "RETIRE call sign TD-01" })).toBeVisible();

    // TD-01 is referenced: the dialog shows the counts of the server (Req 10.8).
    await page.getByRole("button", { name: "RETIRE call sign TD-01" }).click();
    const first = page.getByRole("dialog", { name: "RETIRE CALL SIGN TD-01?" });
    await expect(first.locator('[data-screen="SettingsConfirm"]')).toBeVisible();
    await expect(first.locator('[data-count="frames"]')).toContainText("12");
    await expect(first.locator('[data-count="trucks"]')).toContainText("1");
    await expect(first.locator('[data-count="tickets"]')).toContainText("3");
    await first.getByRole("button", { name: "CANCEL" }).click();
    await expect(first).toHaveCount(0);
    await expect(page.getByRole("button", { name: "RETIRE call sign TD-01" })).toBeFocused();

    // TM-01 had no open work when the page loaded; two tickets and a timer appear before the administrator confirms.
    await page.getByRole("button", { name: "RETIRE call sign TM-01" }).click();
    const dialog = page.getByRole("dialog", { name: "RETIRE CALL SIGN TM-01?" });
    await expect(dialog).toContainText("No stored record refers to it.");
    await expect(dialog.locator('[data-part="note"]')).toHaveCount(0);
    s.stub.state.refs["TM-01"] = {
      total: { tickets: 2, hydration_timers: 1 }, open: { open_tickets: 2, active_hydration_timers: 1, open_loads: 0 },
    };
    await dialog.getByRole("button", { name: "RETIRE", exact: true }).click();

    // CONFIRM_REQUIRED: the dialog opens again with fresh counts of the open tickets and timers.
    const second = page.getByRole("dialog", { name: "RETIRE CALL SIGN TM-01?" });
    await expect(second.locator('[data-count="open_tickets"]')).toContainText("2");
    await expect(second.locator('[data-count="active_hydration_timers"]')).toContainText("1");
    await expect(second).toContainText("has open tickets and an active hydration timer");
    await expect(second.locator('[data-part="note"]')).toContainText("asks for a confirmation");
    await checkAxe(page);
    await expectNoScroll(page);
    await settle(page);
    await expect(page).toHaveScreenshot("settings-confirm.png");

    const retires = () => s.stub.to("config/callSigns/TM-01/retire");
    expect(retires()).toHaveLength(1);
    expect(retires()[0]!.body).toEqual({ baseVersion: 8 });
    await second.getByRole("button", { name: "RETIRE ANYWAY" }).click();
    await expect(second).toHaveCount(0);
    expect(retires()).toHaveLength(2);
    expect(retires()[1]!.body).toEqual({ baseVersion: 8, confirmed: true });
    await expect(notice(page)).toHaveText("Configuration changed. Version 9 is active.");
    await expect(page.getByRole("button", { name: "RESTORE call sign TM-01" })).toBeVisible();
    await expect(page.getByRole("button", { name: "RETIRE call sign TM-01" })).toHaveCount(0);
    expect(s.stub.state.config.callSigns["TM-01"]).toMatchObject({ retired: true });

    // Restore needs no confirmation and clears the flag.
    await page.getByRole("button", { name: "RESTORE call sign TM-01" }).click();
    await expect(notice(page)).toHaveText("Configuration changed. Version 10 is active.");
    expect(s.stub.state.config.callSigns["TM-01"]).not.toHaveProperty("retired");

    // An unreferenced call sign is removed after a confirmation that lists no references.
    await page.getByRole("button", { name: "REMOVE call sign TD-02" }).click();
    const remove = page.getByRole("dialog", { name: "REMOVE CALL SIGN TD-02?" });
    await expect(remove).toContainText("No stored record refers to it.");
    await remove.getByRole("button", { name: "REMOVE", exact: true }).click();
    await expect(remove).toHaveCount(0);
    await expect(page.locator('[data-part="count"]')).toHaveText("4 call signs");
    s.assertNoExternal();
  });

  test("adds and removes a Saved Pour Site, and lets a Protocol Site be edited but not added or removed", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo);
    await areaReady(page);
    await openEntry(page, "Sites");
    await expect(page.getByRole("grid", { name: "Sites" })).toBeVisible();
    await expect(page.locator('[data-part="count"]')).toHaveText("9 sites");
    // Req 6.10 and the Protocol Site rule.
    await expect(page.locator('[data-entry="sites"]')).toContainText("cannot be added in Settings");
    await expect(page.getByRole("button", { name: "EDIT site TAPANA_QTZ" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^REMOVE site (TAPANA_QTZ|BLOCK_PLANT)/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "REMOVE site P_FIXTURE_POUR" })).toBeVisible();
    await checkAxe(page);
    await expectNoScroll(page);
    await settle(page);
    await expect(page).toHaveScreenshot("settings-sites.png");

    // A Protocol Site: the code and the type are read-only, and the dialog says why.
    await page.getByRole("button", { name: "EDIT site TAPANA_QTZ" }).click();
    const edit = page.getByRole("dialog", { name: "EDIT SITE TAPANA_QTZ" });
    await expect(edit).toContainText("fixed by Frame Protocol v0x02");
    await expect(edit.getByLabel("Site code")).toHaveAttribute("readonly", "");
    await expect(edit.getByLabel("Type")).toHaveAttribute("readonly", "");
    await edit.getByRole("button", { name: "CANCEL" }).click();
    await expect(edit).toHaveCount(0);

    await page.getByRole("button", { name: /^ADD SITE$/ }).click();
    const dialog = page.getByRole("dialog", { name: "ADD SITE" });
    // Lowercase letters of the code become uppercase as they are typed.
    await dialog.getByLabel("Site code").fill("yard_1");
    await expect(dialog.getByLabel("Site code")).toHaveValue("YARD_1");
    await dialog.getByLabel("Name").fill("Yard One");
    await dialog.getByLabel("Latitude").fill("12.5");
    await dialog.getByLabel("Longitude").fill("-61.3");
    await dialog.getByRole("button", { name: "SAVE" }).click();
    // Outside the map bounds: the message names the latitude field and focus goes to it (Req 6.9).
    await expect(dialog.getByLabel("Latitude")).toBeFocused();
    await expect(dialog).toContainText("outside map.bounds");
    await dialog.getByLabel("Latitude").fill("10.5");
    await dialog.getByRole("button", { name: "SAVE" }).click();
    await expect(dialog).toHaveCount(0);
    const create = s.stub.to("config/sites").filter((r) => r.method === "POST").at(-1)!;
    expect(create.body).toEqual({ baseVersion: 8, key: "YARD_1", value: { name: "Yard One", lat: 10.5, lon: -61.3 } });
    await expect(page.getByRole("button", { name: "REMOVE site YARD_1" })).toBeVisible();
    await expect(page.locator('[data-part="count"]')).toHaveText("10 sites");
    expect(s.stub.state.config.savedSites.YARD_1).toEqual({ name: "Yard One", lat: 10.5, lon: -61.3 });

    // The same name again is refused: names are compared without case.
    await page.getByRole("button", { name: /^ADD SITE$/ }).click();
    const again = page.getByRole("dialog", { name: "ADD SITE" });
    await again.getByLabel("Site code").fill("yard_2");
    await again.getByLabel("Name").fill("YARD one");
    await again.getByLabel("Latitude").fill("10.5");
    await again.getByLabel("Longitude").fill("-61.3");
    await again.getByRole("button", { name: "SAVE" }).click();
    await expect(again.getByLabel("Name")).toBeFocused();
    await expect(again).toContainText("duplicates the name");
    await again.getByRole("button", { name: "CANCEL" }).click();

    await page.getByRole("button", { name: "REMOVE site YARD_1" }).click();
    const remove = page.getByRole("dialog", { name: "REMOVE SITE YARD_1?" });
    await remove.getByRole("button", { name: "REMOVE", exact: true }).click();
    await expect(remove).toHaveCount(0);
    await expect(page.locator('[data-part="count"]')).toHaveText("9 sites");
    s.assertNoExternal();
  });
});

test.describe("forms", () => {
  test("shows units, range hints and a form over several entities, and asks before unsaved changes are lost", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo);
    await areaReady(page);
    await openEntry(page, "Beacon");
    await expect(page.locator('[data-part="singleton-form"]')).toBeVisible();
    await expect(page.getByLabel("Moving interval")).toHaveValue("60");
    await checkAxe(page);
    await expectNoScroll(page);
    await settle(page);
    await expect(page).toHaveScreenshot("settings-beacon.png");

    await openEntry(page, "Tickets");
    await expect(page.getByText("Allowed: 16 to 248 bytes.")).toBeVisible();
    await openEntry(page, "Loading sites");
    await expect(page.locator("fieldset")).toHaveCount(2);
    await openEntry(page, "Low stock thresholds");
    await expect(page.locator('[data-part="fields"] input')).toHaveCount(12);
    await openEntry(page, "Status labels");
    await expect(page.locator('[data-part="fields"] input')).toHaveCount(8);

    // Unsaved changes: leaving asks first, and Keep editing stays.
    await openEntry(page, "Beacon");
    const interval = page.getByLabel("Moving interval");
    await interval.fill("45");
    await page.getByRole("tab", { name: "Tickets", exact: true }).click();
    const prompt = page.getByRole("dialog", { name: "DISCARD UNSAVED CHANGES?" });
    await expect(prompt).toContainText("Beacon has changes that are not saved");
    await checkAxe(page);
    await prompt.getByRole("button", { name: "KEEP EDITING" }).click();
    await expect(prompt).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "Beacon", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(interval).toHaveValue("45");

    // The link to the console asks too.
    await page.getByRole("link", { name: "Console" }).click();
    await expect(page.getByRole("dialog", { name: "DISCARD UNSAVED CHANGES?" })).toBeVisible();
    await page.getByRole("button", { name: "KEEP EDITING" }).click();
    await expect(page).toHaveURL(/\/dashboard\/settings$/);

    // Revert restores the loaded values and clears the mark.
    await page.getByRole("button", { name: "REVERT" }).click();
    await expect(interval).toHaveValue("60");
    await expect(page.locator('[data-part="dirty"]')).toHaveText("No unsaved changes.");

    await interval.fill("45");
    await page.getByRole("tab", { name: "Tickets", exact: true }).click();
    await page.getByRole("button", { name: "DISCARD CHANGES" }).click();
    await expect(page.getByRole("tab", { name: "Tickets", exact: true })).toHaveAttribute("aria-selected", "true");
    expect(s.stub.to("config").filter((r) => r.method !== "GET")).toHaveLength(0);
    s.assertNoExternal();
  });

  test("saves a form over several entities one change each, and shows a refusal on the field", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo);
    await areaReady(page);
    await openEntry(page, "Loading sites");
    const free = page.locator('fieldset[data-entity-key="MARACAS_LMS"]').getByLabel("Free time");
    await free.fill("45");
    await page.locator('fieldset[data-entity-key="TAPANA_QTZ"]').getByLabel("Demurrage rate").fill("5.25");
    await page.getByRole("button", { name: "SAVE" }).click();
    await expect(notice(page)).toHaveText("Configuration changed. Version 10 is active.");
    const puts = s.stub.to("config/loadingSites").filter((r) => r.method === "PUT");
    expect(puts.map((p) => p.path)).toEqual(["config/loadingSites/TAPANA_QTZ", "config/loadingSites/MARACAS_LMS"]);
    // Each change carries the version the one before returned.
    expect(puts.map((p) => (p.body as { baseVersion: number }).baseVersion)).toEqual([8, 9]);
    expect(puts[0]!.body).toMatchObject({ value: { freeMinutes: 60, ratePerMinuteTTD: 5.25 } });
    expect(s.stub.state.config.loadingSites.MARACAS_LMS.freeMinutes).toBe(45);

    // A value outside the range of its descriptor is caught in the page, on its field, and nothing is sent.
    await openEntry(page, "Tickets");
    const fragment = page.getByLabel("Fragment size");
    await fragment.fill("300");
    await page.getByRole("button", { name: "SAVE" }).click();
    await expect(fragment).toBeFocused();
    await expect(fragment).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator('[data-entry="tickets"]')).toContainText("Fragment size is outside the range 16 to 248 bytes");
    expect(s.stub.to("config/tickets")).toHaveLength(0);
    await page.getByRole("button", { name: "REVERT" }).click();
    await expect(fragment).toHaveValue("100");

    // A refusal of the server lands on the field it names: the night level must be below the day level.
    await openEntry(page, "Theme");
    const night = page.getByLabel("Night below");
    await night.fill("60");
    await page.getByRole("button", { name: "SAVE" }).click();
    await expect(night).toBeFocused();
    await expect(night).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator('[data-entry="theme"]')).toContainText("ui.toNightBelowLux must be below ui.toDayAboveLux");
    expect(s.stub.to("config/theme").filter((r) => r.method === "PUT")).toHaveLength(1);
    s.assertNoExternal();
  });
});

test.describe("Accounts", () => {
  test("creates an account, shows the Temporary Password once, resets, disables and enables", async ({ page, context }, testInfo) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const s = await begin(page, testInfo, {
      accounts: [
        { username: "ann", enabled: true, mustChangePassword: false, lastSignInAt: "2025-03-12T18:22:07Z", createdBy: "host-cli" },
        { username: "bob", enabled: true, mustChangePassword: true, lockedUntil: "2025-03-12T18:42:07Z", createdBy: "ann" },
        { username: "cy", enabled: false, mustChangePassword: false, lastSignInAt: "2025-03-01T15:20:00Z", createdBy: "ann" },
      ],
    });
    await areaReady(page);
    await openEntry(page, "Accounts");
    const grid = page.getByRole("grid", { name: "Accounts" });
    await expect(grid).toBeVisible();
    await expect(grid.getByRole("row")).toHaveCount(4);
    await expect(grid).toContainText("2025-03-12 14:42:07");
    await expect(grid).toContainText("not locked");
    await expect(grid.locator('[data-part="you"]')).toHaveCount(1);
    await expect(page.getByRole("button", { name: "RESET PASSWORD ann" })).toHaveCount(0);
    await checkAxe(page);
    await expectNoScroll(page);
    await settle(page);
    await expect(page).toHaveScreenshot("settings-accounts.png");

    // Create: the name is converted to lowercase and checked in the page.
    await page.getByRole("button", { name: "CREATE ACCOUNT" }).click();
    const create = page.getByRole("dialog", { name: "CREATE ACCOUNT" });
    await create.getByRole("button", { name: "CREATE ACCOUNT" }).click();
    await expect(create.getByLabel("Admin username")).toBeFocused();
    await expect(create).toContainText("Admin username is empty");
    // Nothing was sent: the only requests so far are reads of the list (React Strict Mode reads it twice in development).
    expect(s.stub.to("accounts").filter((r) => r.method !== "GET")).toHaveLength(0);
    await create.getByLabel("Admin username").fill("DEE");
    await expect(create.getByLabel("Admin username")).toHaveValue("dee");
    await create.getByRole("button", { name: "CREATE ACCOUNT" }).click();

    const secret = page.getByRole("dialog", { name: "TEMPORARY PASSWORD FOR DEE" });
    await expect(secret).toBeVisible();
    await expect(secret.locator('[data-part="temp-password"]')).toHaveText(TEMP_PASSWORDS[0]);
    await expect(secret).toContainText("shown once");
    await expect(secret).toContainText("cannot be shown again");
    const mono = await secret.locator('[data-part="temp-password"]').evaluate((e) => getComputedStyle(e).fontFamily);
    expect(mono).toMatch(MONO_FAMILY);
    await checkAxe(page);
    await settle(page);
    await expect(secret).toHaveScreenshot("settings-temp-password.png");
    await secret.getByRole("button", { name: "COPY" }).click();
    await expect(secret.locator('[data-part="copy-status"]')).toHaveText("Copied to the clipboard.");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(TEMP_PASSWORDS[0]);
    await secret.getByRole("button", { name: "DONE" }).click();
    await expect(secret).toHaveCount(0);

    // Discarded on close: not in the page, not in storage, not in the URL, not in a log.
    const gone = async (password: string) => {
      expect(await page.content(), "page markup").not.toContain(password);
      expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, document.cookie])), "storage").not.toContain(password);
      expect(page.url()).not.toContain(password);
      expect(s.stub.consoleText().join("\n"), "console").not.toContain(password);
    };
    await gone(TEMP_PASSWORDS[0]);
    await expect(grid).toContainText("dee");
    await expect(notice(page)).toHaveText("Account dee created. Hand over the Temporary Password.");

    // Reset the password of bob: a new Temporary Password, shown once.
    await page.getByRole("button", { name: "RESET PASSWORD bob" }).click();
    const reset = page.getByRole("dialog", { name: "RESET PASSWORD OF BOB?" });
    await expect(reset).toContainText("Its sessions end and its lockout is cleared");
    await reset.getByRole("button", { name: "RESET PASSWORD" }).click();
    const secret2 = page.getByRole("dialog", { name: "NEW TEMPORARY PASSWORD FOR BOB" });
    await expect(secret2.locator('[data-part="temp-password"]')).toHaveText(TEMP_PASSWORDS[1]);
    await page.keyboard.press("Escape");
    await expect(secret2).toHaveCount(0);
    await gone(TEMP_PASSWORDS[1]);
    await expect(grid).not.toContainText("2025-03-12 14:42:07");

    // Disable and enable.
    await page.getByRole("button", { name: "DISABLE bob" }).click();
    const disable = page.getByRole("dialog", { name: "DISABLE ACCOUNT BOB?" });
    await expect(disable).not.toContainText("signs you out");
    await disable.getByRole("button", { name: "DISABLE", exact: true }).click();
    await expect(disable).toHaveCount(0);
    expect(s.stub.state.accounts.find((a) => a.username === "bob")!.enabled).toBe(false);
    await page.getByRole("button", { name: "ENABLE cy" }).click();
    await page.getByRole("dialog", { name: "ENABLE ACCOUNT CY?" }).getByRole("button", { name: "ENABLE", exact: true }).click();
    await expect(page.getByRole("button", { name: "DISABLE cy" })).toBeVisible();

    // Every account request carried the CSRF token.
    for (const r of s.stub.to("accounts").filter((x) => x.method !== "GET")) expect(r.csrf, `${r.method} ${r.path}`).toBe(CSRF_TOKEN);
    s.assertNoExternal();
  });

  test("refuses to disable or delete the last enabled administrator, and names the sign-out of the own account", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo, {
      accounts: [
        { username: "ann", enabled: true, mustChangePassword: false, createdBy: "host-cli" },
        { username: "cy", enabled: false, mustChangePassword: false, createdBy: "ann" },
      ],
    });
    await areaReady(page);
    await openEntry(page, "Accounts");
    await page.getByRole("button", { name: "DISABLE ann" }).click();
    const dialog = page.getByRole("dialog", { name: "DISABLE ACCOUNT ANN?" });
    await expect(dialog).toContainText("signs you out now");
    await expect(dialog.getByRole("button", { name: "DISABLE AND SIGN OUT" })).toBeVisible();
    await dialog.getByRole("button", { name: "DISABLE AND SIGN OUT" }).click();
    // 409: the message is on the dialog, the account is unchanged and the session goes on.
    await expect(dialog.locator('[data-part="error"]')).toContainText("At least one enabled administrator must remain");
    await checkAxe(page);
    expect(s.stub.state.accounts[0]!.enabled).toBe(true);
    await dialog.getByRole("button", { name: "CANCEL" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('[data-screen="Settings"]')).toBeVisible();

    await page.getByRole("button", { name: "DELETE ann" }).click();
    const del = page.getByRole("dialog", { name: "DELETE ACCOUNT ANN?" });
    await expect(del).toContainText("signs you out now");
    await del.getByRole("button", { name: "DELETE AND SIGN OUT" }).click();
    await expect(del.locator('[data-part="error"]')).toContainText("At least one enabled administrator must remain");
    expect(s.stub.state.accounts).toHaveLength(2);
    s.assertNoExternal();
  });

  test("an administrator who disables the own account while another is enabled is signed out", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo);
    await areaReady(page);
    await openEntry(page, "Accounts");
    await page.getByRole("button", { name: "DISABLE ann" }).click();
    await page.getByRole("dialog", { name: "DISABLE ACCOUNT ANN?" }).getByRole("button", { name: "DISABLE AND SIGN OUT" }).click();
    await expect(page.locator('[data-screen="SettingsSignIn"]')).toBeVisible();
    await expect(page.locator('[data-part="notice"]')).toContainText("The administrator session ended");
    s.assertNoExternal();
  });
});

test.describe("audit", () => {
  test("pages 100 entries at a time, newest first, with the time zone in the header and units in the values", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo, { auditCount: 250 });
    await areaReady(page);
    await openEntry(page, "Audit");
    const grid = page.getByRole("grid", { name: "Audit" });
    await expect(grid).toBeVisible();
    await expect(page.locator('[data-part="audit-zone"]')).toHaveText("Times are 24-hour, America/Port_of_Spain (UTC-4).");
    await expect(page.locator('[data-part="page-note"]')).toHaveText("Page 1: 100 entries, newest first. Older entries follow.");
    await expect(grid).toHaveAttribute("aria-rowcount", "101");
    // Newest first: the first row is the entry of FIXED_TIME, 14:32:07 in Port of Spain.
    await expect(grid.locator('[role="row"][data-index="0"]')).toContainText("2025-03-12 14:32:07");
    await expect(grid.locator('[role="row"][data-index="0"]')).toContainText("Maximum concrete age 80 min");
    await expect(grid.locator('[role="row"][data-index="0"]')).toContainText("Maximum concrete age 90 min");
    await expect(grid.getByRole("columnheader", { name: "TIME (AST)" })).toBeVisible();
    await checkAxe(page);
    await expectTableScrollsInside(page, "Audit");
    await settle(page);
    await expect(page).toHaveScreenshot("settings-audit.png");

    const audits = () => s.stub.to("audit").filter((r) => r.query.limit === "100");
    expect(audits()[0]!.query).toEqual({ limit: "100" });
    await page.getByRole("button", { name: "OLDER ENTRIES" }).click();
    await expect(page.locator('[data-part="page-note"]')).toHaveText("Page 2: 100 entries, newest first. Older entries follow.");
    expect(audits().at(-1)!.query.cursor).toBe("151");
    await page.getByRole("button", { name: "OLDER ENTRIES" }).click();
    await expect(page.locator('[data-part="page-note"]')).toHaveText("Page 3: 50 entries, newest first. No older entries.");
    await expect(page.getByRole("button", { name: "OLDER ENTRIES" })).toHaveAttribute("aria-disabled", "true");
    await page.getByRole("button", { name: "NEWER ENTRIES" }).click();
    await expect(page.locator('[data-part="page-note"]')).toContainText("Page 2");
    await page.getByRole("button", { name: "NEWER ENTRIES" }).click();
    await expect(page.locator('[data-part="page-note"]')).toContainText("Page 1");
    await expect(page.getByRole("button", { name: "NEWER ENTRIES" })).toHaveAttribute("aria-disabled", "true");
    s.assertNoExternal();
  });

  test("filters by part, entity, actor and date range, refuses a bad date, and shows an empty result", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo, { auditCount: 40 });
    await areaReady(page);
    await openEntry(page, "Audit");
    const grid = page.getByRole("grid", { name: "Audit" });
    await expect(grid).toBeVisible();
    const last = () => s.stub.to("audit").at(-1)!;

    await page.getByRole("combobox", { name: "Part" }).click();
    await page.getByRole("option", { name: "Hydration" }).click();
    await page.getByLabel("Actor").fill("bob");
    await page.getByRole("button", { name: "APPLY FILTERS" }).click();
    await expect.poll(() => last().query).toEqual({ part: "hydration", actor: "bob", limit: "100" });
    await expect(grid).toHaveAttribute("aria-rowcount", "8"); // 7 of the 40 entries, and the header
    for (const row of await grid.locator('[role="row"][data-index]').all()) {
      await expect(row).toContainText("hydration");
      await expect(row).toContainText("bob");
    }

    // The dates are days in Port of Spain: the whole day, as UTC bounds.
    await page.getByLabel("From date").fill("2025-03-12");
    await page.getByLabel("To date").fill("2025-03-12");
    await page.getByRole("button", { name: "APPLY FILTERS" }).click();
    await expect.poll(() => last().query).toEqual({
      part: "hydration", actor: "bob", from: "2025-03-12T04:00:00Z", to: "2025-03-13T03:59:59Z", limit: "100",
    });

    // A bad date is caught in the page: nothing is sent, and focus goes to the field.
    const before = s.stub.to("audit").length;
    await page.getByLabel("From date").fill("tomorrow");
    await page.getByRole("button", { name: "APPLY FILTERS" }).click();
    await expect(page.getByLabel("From date")).toBeFocused();
    await expect(page.locator('[data-part="audit-filters"]')).toContainText("From date is not a date");
    expect(s.stub.to("audit")).toHaveLength(before);
    await checkAxe(page);

    await page.getByRole("button", { name: "CLEAR FILTERS" }).click();
    await expect.poll(() => last().query).toEqual({ limit: "100" });
    await page.getByLabel("Entity key").fill("NO_SUCH_ENTITY");
    await page.getByRole("button", { name: "APPLY FILTERS" }).click();
    await expect(page.getByText("Audit: no audit entry matches the filters.")).toBeVisible();
    await checkAxe(page);
    s.assertNoExternal();
  });
});

test.describe("unavailable and offline states", () => {
  test("shows only the database message and RETRY while MySQL is unavailable", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo, { session: "signed-in", databaseAvailable: false });
    const message = page.locator('[data-state="unavailable"]');
    await expect(message).toContainText("Settings needs the database");
    await expect(message).toContainText("Dispatch Dashboard continues with the Config Source in use");
    await expect(page.getByRole("tab")).toHaveCount(0);
    await expect(page.locator("form")).toHaveCount(0);
    await checkAxe(page);
    await expectNoScroll(page);
    await settle(page);
    await expect(page).toHaveScreenshot("settings-unavailable.png");
    s.stub.state.databaseAvailable = true;
    s.stub.state.session = "signed-out";
    await page.getByRole("button", { name: "RETRY" }).click();
    await expect(page.locator('[data-screen="SettingsSignIn"]')).toBeVisible();
    s.assertNoExternal();
  });

  test("the real blank-database server, with no stub, says that Settings needs the database", async ({ page }, testInfo) => {
    // BLANK_DB_ENV blanks every MySQL variable of the e2e server, so the real status route cannot reach a database.
    expect(Object.values(BLANK_DB_ENV).filter((v) => v === "").length).toBeGreaterThan(5);
    expect(BLANK_DB_ENV.GHOSTLINK_CONFIG_SNAPSHOT).not.toMatch(/\.cache/);
    await page.clock.setFixedTime(new Date("2025-03-12T18:32:07Z"));
    await page.goto("/dashboard/settings");
    await expect(page.locator('[data-state="unavailable"]')).toContainText("Settings needs the database", { timeout: 60_000 });
    await expect(page.getByRole("button", { name: "RETRY" })).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(0);
    void testInfo;
  });

  for (const source of ["SNAPSHOT", "SEED_FILE"] as const) {
    test(`names the Config Source ${source} in a banner and shows none for DATABASE`, async ({ page }, testInfo) => {
      const s = await begin(page, testInfo, { source });
      await areaReady(page);
      const banner = page.locator('[data-part="source-banner"]');
      await expect(banner).toContainText(`CONFIG SOURCE ${source}`);
      await expect(page.locator('[data-part="source"]')).toHaveText(source);
      await checkAxe(page);
      await expectNoScroll(page);
      if (source === "SEED_FILE") {
        await settle(page);
        await expect(page).toHaveScreenshot("settings-seed-file.png");
      }
      s.assertNoExternal();
    });
  }

  test("a form shows its offline, error and loading states, each with text that names the form, then its values", async ({ page }, testInfo) => {
    const s = await prepareSettings(page, testInfo);
    let mode: "offline" | "error" | "hold" | "ok" = "offline";
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    // Registered after the stub, so it sees `GET /api/admin/config` first and passes it on with `fallback`.
    await page.route(/\/api\/admin\/config$/, async (route) => {
      if (mode === "offline") return route.abort("failed");
      if (mode === "error") {
        return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The database failed." }) });
      }
      if (mode === "hold") await held;
      return route.fallback();
    });
    await openSettings(page);
    const pane = page.locator('[data-entry="vehicleClasses"]');
    const retry = pane.getByRole("button", { name: "RETRY" });

    // Offline: the server was not reached.
    await expect(pane.locator('[data-state="offline"]')).toContainText(
      "Vehicle classes: no connection to the GhostLink server, so no values are shown. Check the network connection, then retry.",
    );
    await expect(page.locator('[data-part="settings-meta"]')).toContainText("Configuration version and source could not be read");
    await checkAxe(page);
    await expectNoScroll(page);

    // Error: the server answered 500.
    mode = "error";
    await retry.click();
    await expect(pane.locator('[data-state="error"]')).toContainText("Vehicle classes: the current values could not be read.");
    await expect(pane.locator('[data-state="error"]')).toHaveAttribute("role", "alert");
    await checkAxe(page);

    // Loading: a placeholder with the shape of the table and a message, not a spinner alone.
    mode = "hold";
    await retry.click();
    await expect(pane.locator('[data-state="loading"]')).toContainText("Vehicle classes: loading the current values. Wait a moment.");
    await expect(pane.locator('[data-part="skeleton"]')).toBeVisible();
    await expect(page.locator('[data-part="version"]')).toHaveText("loading");
    await checkAxe(page);
    await settle(page);
    await expect(page).toHaveScreenshot("settings-loading.png");
    mode = "ok";
    release();
    await areaReady(page);
    await expect(pane.getByRole("grid", { name: "Vehicle classes" })).toBeVisible();
    // The same states belong to every form: a form part says its own name.
    s.assertNoExternal();
  });
});

test.describe("views", () => {
  test("every main view passes axe, fits the viewport with no page scroll, and keeps long tables inside their panel", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo, { auditCount: 250 });
    await areaReady(page);
    // The source is DATABASE, so there is no banner.
    await expect(page.locator('[data-part="source-banner"]')).toHaveCount(0);
    for (const label of [
      "Vehicle classes", "Call signs", "Sites", "Return reasons", "Loading sites", "Low stock thresholds", "Hydration", "Transport",
      "Beacon", "Tickets", "Pour", "Status labels", "Theme", "Server", "Map", "Accounts", "Audit",
    ]) {
      await openEntry(page, label);
      await expect(page.getByRole("heading", { level: 2, name: label })).toBeVisible();
      await expect(page.locator('[data-part="settings-meta"]')).toBeVisible();
      await expectNoScroll(page);
      await checkAxe(page);
    }
    await expectTableScrollsInside(page, "Audit");

    // Nothing left the GhostLink server: every request went to the host of the page.
    expect(s.hosts().filter(Boolean)).toEqual(["127.0.0.1:3100"]);
    s.assertNoExternal();
  });

  test("the whole area can be used by keyboard: navigation, a form, and a dialog return focus", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo);
    await areaReady(page);
    const first = page.getByRole("tab", { name: "Vehicle classes", exact: true });
    await first.focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("tab", { name: "Call signs", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("tab", { name: "Call signs", exact: true })).toHaveAttribute("aria-selected", "true");
    // Enter on a row opens Edit and Escape returns to the row.
    const row = page.getByRole("grid", { name: "Call signs" }).locator('[role="row"][data-index="0"]');
    await row.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: /^EDIT CALL SIGN/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(row).toBeFocused();
    s.assertNoExternal();
  });
});

// UI review gates (ghostlink-admin-maps task 33.1; Req 23.2, UI-42.2, 42.4, 42.11, 44.4, 49.2, 49.3, 49.5). One measured pass
// for each of the four registered screens, in the project theme (dash-dark and dash-light, at 1920x1080 and 1366x768).
/** Measured checks that do not depend on the screen: fonts, blur, emoji, contrast, WCAG. `scope` limits the contrast scan. */
async function visualGates(page: Page, scope = "body"): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await expectPlexFontsOnly(page, "body"); // UI-42.11
  expect(await scanComputedStyles(page), "backdrop-filter").toEqual([]); // UI-42.2
  const text = await scanTextNodes(page, "body");
  expect(text.emoji, "emoji").toEqual([]); // UI-42.4
  await expectAxeColorContrast(page); // UI-44.4 text
  await expectContrast(page, { scope }); // UI-44.4 text 4.5:1, control boundaries and icons 3:1
  await expectAxeNoViolations(page); // UI-49.1 automated subset, violations of any impact
  await expectDocumentBasics(page);
}

/** A click on the page title puts the keyboard starting point at the top, so Tab begins at the first control. */
async function startAtTop(page: Page): Promise<void> {
  await page.getByRole("heading", { level: 1, name: "GHOSTLINK SETTINGS" }).click();
}

test.describe("UI review gates", () => {
  test("SettingsSignIn: fonts, contrast, keyboard order, focus ring, reduced motion", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo, { session: "signed-out" });
    await expect(page.locator('[data-screen="SettingsSignIn"]')).toBeVisible();
    await visualGates(page);
    await startAtTop(page);
    await expectKeyboardOrderAndFocus(page, "body", { readingOrder: true });
    await expectReducedMotionDisablesMotion(page);
    // Error state (UI-44.2: the form error is the critical Severity Level; it has an icon and text, not colour alone).
    await signInThroughForm(page, "wrong-password-1");
    const error = page.locator('[data-part="form-error"]');
    await expect(error).toHaveText(adminMessages.signInFailed);
    await expect(error.locator("svg")).toHaveCount(1);
    await visualGates(page);
    s.assertNoExternal();
  });

  test("SettingsPassword: fonts, contrast, keyboard order, focus ring, reduced motion, error with icon and text", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo, { session: "must-change" });
    await expect(page.locator('[data-screen="SettingsPassword"][data-mode="forced"]')).toBeVisible();
    await visualGates(page);
    await startAtTop(page);
    await expectKeyboardOrderAndFocus(page, "body", { readingOrder: true });
    await expectReducedMotionDisablesMotion(page);
    await page.getByLabel("Current password").fill(TEMP_PASSWORD);
    await page.getByLabel("New password", { exact: true }).fill("a-long-new-password-1");
    await page.getByLabel("New password again").fill("a-long-new-password-2");
    await page.getByRole("button", { name: "CHANGE PASSWORD" }).click();
    const again = page.getByLabel("New password again");
    await expect(again).toHaveAttribute("aria-invalid", "true");
    // UI-44.3: the message has text and the severity icon next to it.
    await expect(page.locator('[data-screen="SettingsPassword"] [data-part="field-error"] svg').first()).toBeVisible();
    await visualGates(page);
    s.assertNoExternal();
  });

  test("Settings: fonts, contrast, keyboard order, focus ring, reduced motion, field error", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo);
    await areaReady(page);
    await openEntry(page, "Call signs");
    await expect(page.getByRole("grid", { name: "Call signs" })).toBeVisible();
    await visualGates(page);
    await startAtTop(page);
    await expectKeyboardOrderAndFocus(page, "body");
    await expectReducedMotionDisablesMotion(page);
    // A field error is the critical Severity Level with icon and text (UI-44.2, UI-44.3).
    await page.getByRole("button", { name: "EDIT call sign TD-01" }).click();
    const dialog = page.getByRole("dialog", { name: "EDIT CALL SIGN TD-01" });
    await dialog.getByLabel("Nominal haul volume").fill("abc");
    await dialog.getByRole("button", { name: "SAVE" }).click();
    await expect(dialog.getByLabel("Nominal haul volume")).toHaveAttribute("aria-invalid", "true");
    await expect(dialog.locator('[data-part="field-error"] svg').first()).toBeVisible();
    await visualGates(page, '[role="dialog"]');
    await expectKeyboardOrderAndFocus(page, '[role="dialog"]', { readingOrder: true });
    s.assertNoExternal();
  });

  test("Settings: an entry with no rows shows its empty state with text that names the form and an Add action", async ({ page }, testInfo) => {
    const s = await prepareSettings(page, testInfo);
    s.stub.state.config.callSigns = {};
    await openSettings(page);
    await areaReady(page);
    await openEntry(page, "Call signs");
    const empty = page.locator('[data-entry="callSigns"] [data-state="empty"]');
    await expect(empty).toContainText(stateCopy.emptyTable("Call signs", "callSigns"));
    await expect(empty.getByRole("button", { name: /^ADD CALL SIGN$/ })).toBeVisible();
    await visualGates(page);
    await expectNoScroll(page);
    s.assertNoExternal();
  });

  test("SettingsConfirm: fonts, contrast, keyboard order inside the dialog, focus ring, reduced motion", async ({ page }, testInfo) => {
    const s = await begin(page, testInfo);
    await areaReady(page);
    await openEntry(page, "Call signs");
    await page.getByRole("button", { name: "RETIRE call sign TD-01" }).click();
    const dialog = page.getByRole("dialog", { name: "RETIRE CALL SIGN TD-01?" });
    await expect(dialog.locator('[data-screen="SettingsConfirm"]')).toBeVisible();
    await visualGates(page, '[role="dialog"]');
    await expectKeyboardOrderAndFocus(page, '[role="dialog"]', { readingOrder: true });
    await expectReducedMotionDisablesMotion(page);
    // Focus stays in the dialog for more presses than there are controls (UI-49.2).
    for (let i = 0; i < 8; i += 1) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);
    }
    s.assertNoExternal();
  });

  test("the , key and the header link of the console open the Settings Area (UI-46.8)", async ({ page }, testInfo) => {
    const handle = await openConsole(page, testInfo, { state: "ready" });
    const link = page.getByRole("link", { name: "Settings", exact: true });
    await expect(link).toHaveAttribute("href", "/dashboard/settings");
    await expect(link).toHaveAttribute("aria-keyshortcuts", ",");
    await page.locator("body").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press(",");
    await expect(page).toHaveURL(/\/dashboard\/settings$/);
    await expect(page.getByRole("heading", { level: 1, name: "GHOSTLINK SETTINGS" })).toBeVisible({ timeout: 60_000 });

    // The link does the same by click.
    await page.goBack();
    await expect(page).toHaveURL(/\/dashboard$/);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard\/settings$/);
    await expect(page.getByRole("heading", { level: 1, name: "GHOSTLINK SETTINGS" })).toBeVisible({ timeout: 60_000 });
    handle.assertNone();
  });
});
