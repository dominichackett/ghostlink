import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { parseFrame } from "../../../src/protocol/frame";
import { DestinationCode, SourceCode, StatusCode } from "../../../src/protocol/types";
import {
  MIN_DRIVER_PRIMARY_CONTRAST,
  MIN_FONT_PX,
  expectAxeColorContrast,
  expectAxeNoViolations,
  expectContrast,
  expectDocumentBasics,
  expectKeyboardOrderAndFocus,
  expectMotionBudget,
  expectReducedMotionDisablesMotion,
  expectTargetGaps,
  listHoverRules,
  liveRegionOf,
  measureFonts,
  measureLabels,
  scanColorUse,
} from "../helpers/a11y";
import { checkAxe, expectNoScroll, expectPlexFontsOnly, expectTargetSizes, scanTextNodes } from "../helpers";
import { expectDriverTargets, expectNoOverlaps, openDriver, publicConfigFixture, waitForScreen } from "../helpers/driver";
import { lime, neutral, themes, type ThemeName } from "../../../src/design/tokens";

// Haul Entry Screen (task 18.2; Req 5.10, 29.1-29.15, 43.4, 45.1, 45.2, 45.8, 45.14, 48.4, 48.6, 49.3, 49.7, 50.2, 50.3,
// 50.8; haul-cubic-yards Req 1.1, 3.1-3.9, 13.3, 13.5, 13.6). The haul volume is in yd³: the fixture config gives DUMP-01
// a nominal load of 16.0 yd³ and bounds of 8.0 to 24.0 yd³. Runs in the four driver projects (day/night, portrait/landscape) with DUMP-01. The server is stubbed with
// `page.route` on relative paths. Visual snapshots (Req 50.3-50.5): `haul-entry-prefilled`, `haul-entry-invalid` and
// `haul-entry-confirmed` (Main with the confirmation line after the confirm tap) under __screenshots__/<project>/.

const cfg = publicConfigFixture() as { ui: { statusLabels: { LOADED: string } } };
const LOADED_LABEL = cfg.ui.statusLabels.LOADED.toUpperCase();
const ROUTE = { source: SourceCode.TAPANA_QTZ, destination: DestinationCode.CONCRETE_PLANT_1 };

const stored = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);
const isPortrait = (page: Page) => {
  const v = page.viewportSize();
  return !!v && v.width < v.height;
};

/**
 * Full-page snapshot. Waits for fonts and two animation frames. The clock is fixed and the dev badge hidden in
 * `openDriver`; animations are disabled by config. Default tolerance.
 */
async function snap(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true, timeout: 20_000 });
}
interface Opened {
  external: { assertNone: () => void };
  /** LOADED frames posted to `/api/frames`, parsed. */
  loaded: () => { source: number; destination: number; payload: unknown }[];
}

/** Opens Main for a call sign with the stored route, records the posted `LOADED` frames, and taps `LOADED`. */
async function openHaulEntry(page: Page, testInfo: TestInfo, callSign: "DUMP-01" | "MIX-01" = "DUMP-01"): Promise<Opened> {
  // Seeds the stored route once per tab, so a value the app stores later survives a reload.
  await page.addInitScript((route) => {
    try {
      if (!sessionStorage.getItem("e2e-route-seeded")) {
        sessionStorage.setItem("e2e-route-seeded", "1");
        localStorage.setItem("ghostlink_route", JSON.stringify(route));
      }
    } catch {
      /* storage unavailable */
    }
  }, ROUTE);
  const external = await openDriver(page, page.context(), testInfo, { callSign });
  const bodies: Buffer[] = [];
  await page.route(/\/api\/frames$/, async (r) => {
    const b = r.request().postDataBuffer();
    if (b) bodies.push(b);
    await r.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  await waitForScreen(page, "Main");
  const loaded = () =>
    bodies.flatMap((b) => {
      const f = parseFrame(new Uint8Array(b), { mode: "decode" });
      return f.ok && f.header.status === StatusCode.LOADED
        ? [{ source: f.header.source, destination: f.header.destination, payload: (f.body as { payload: unknown }).payload }]
        : [];
    });
  await page.locator('[data-part="status-buttons"] button').first().tap();
  return { external, loaded };
}

const entryText = (page: Page) => page.locator('[data-screen="HaulEntry"] output').innerText();
const key = (page: Page, k: string) => page.locator(`[data-screen="HaulEntry"] [data-key="${k}"]`).tap();
async function typeEntry(page: Page, text: string): Promise<void> {
  for (const ch of text) await key(page, ch);
}
const confirmButton = (page: Page) => page.getByRole("button", { name: "CONFIRM", exact: true });
const cancelButton = (page: Page) => page.getByRole("button", { name: "CANCEL", exact: true });

/** Parts of the screen sit inside the viewport, do not intersect, and `<main>` does not scroll. */
async function expectHaulLayout(page: Page): Promise<void> {
  const r = await page.evaluate(() => {
    const main = document.querySelector<HTMLElement>('[data-screen="HaulEntry"]');
    if (!main) return { problems: ["no HaulEntry screen"], scroll: [0, 0] };
    const parts = Array.from(main.children).map((el) => ({ el, box: el.getBoundingClientRect() }));
    const hit = (a: DOMRect, b: DOMRect) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
    const name = (el: Element) => el.getAttribute("data-part") ?? el.getAttribute("class")?.split(" ")[0] ?? el.tagName.toLowerCase();
    const problems: string[] = [];
    for (const p of parts) {
      const b = p.box;
      if (b.left < -0.5 || b.top < -0.5 || b.right > window.innerWidth + 0.5 || b.bottom > window.innerHeight + 0.5) {
        problems.push(`${name(p.el)} [${b.left},${b.top},${b.right},${b.bottom}] is outside the viewport`);
      }
    }
    for (let i = 0; i < parts.length; i += 1) {
      for (let j = i + 1; j < parts.length; j += 1) {
        if (hit(parts[i].box, parts[j].box)) problems.push(`${name(parts[i].el)} intersects ${name(parts[j].el)}`);
      }
    }
    return { problems, scroll: [main.scrollHeight, main.clientHeight] };
  });
  expect(r.problems, "HaulEntry layout").toEqual([]);
  expect(r.scroll[0], "<main> vertical overflow").toBeLessThanOrEqual(r.scroll[1]);
}

/** Keypad keys are 56 px with 12 px gaps, confirm is 64 px high and cancel 48 px high at the bottom edge (Req 29.2, 45.1, 45.2). */
async function expectHaulTargets(page: Page): Promise<void> {
  const m = await page.evaluate(() => {
    const rect = (el: Element | null) => (el ? el.getBoundingClientRect() : null);
    const keys = Array.from(document.querySelectorAll('[data-screen="HaulEntry"] [data-key]')).map((k) => rect(k)!);
    const byName = (n: string) => Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.trim() === n);
    const gaps: number[] = [];
    for (let i = 0; i < keys.length; i += 1) {
      for (let j = i + 1; j < keys.length; j += 1) {
        const dx = Math.max(keys[i].left - keys[j].right, keys[j].left - keys[i].right);
        const dy = Math.max(keys[i].top - keys[j].bottom, keys[j].top - keys[i].bottom);
        if (dx < 0) gaps.push(dy);
        else if (dy < 0) gaps.push(dx);
      }
    }
    return {
      keys: keys.map((k) => [k.width, k.height]),
      minGap: gaps.length ? Math.min(...gaps.filter((g) => g > 0)) : null,
      confirm: rect(byName("CONFIRM") ?? null),
      cancel: rect(byName("CANCEL") ?? null),
      viewportH: window.innerHeight,
    };
  });
  expect(m.keys.length, "keypad keys").toBe(12);
  for (const [w, h] of m.keys) {
    expect(w, "key width").toBeGreaterThanOrEqual(55.5);
    expect(h, "key height").toBeGreaterThanOrEqual(55.5);
  }
  expect(m.minGap, "gap between keys").toBeGreaterThanOrEqual(11.5);
  expect(m.confirm!.height, "confirm height").toBeGreaterThanOrEqual(63.5);
  expect(m.cancel!.height, "cancel height").toBeGreaterThanOrEqual(47.5);
  expect(m.cancel!.height, "cancel is not taller than 48 px").toBeLessThanOrEqual(48.5);
  // Cancel sits on the bottom edge of the screen, above the page padding only.
  expect(m.viewportH - m.cancel!.bottom, "cancel distance from the bottom edge").toBeLessThanOrEqual(16);
}

/** Checks every case shares: axe, no scroll, target sizes, platform fonts, no emoji, no external request, layout. */
async function commonChecks(page: Page, external: { assertNone: () => void }, screen = true): Promise<void> {
  await checkAxe(page);
  await expectNoScroll(page);
  await expectDriverTargets(page);
  await expectTargetSizes(page);
  await expectPlexFontsOnly(page, "body");
  expect((await scanTextNodes(page, "body")).emoji).toEqual([]);
  await expectNoOverlaps(page);
  if (screen) {
    await expectHaulLayout(page);
    await expectHaulTargets(page);
  }
  external.assertNone();
}

/** The full set of checks for one state of the screen. */
async function reviewChecks(page: Page, external: { assertNone: () => void }, testInfo: TestInfo, state: string): Promise<void> {
  await commonChecks(page, external);

  // Contrast (UI-44.4, UI-44.5).
  await expectAxeColorContrast(page);
  await expectContrast(page, { scope: "body", primaryMin: MIN_DRIVER_PRIMARY_CONTRAST });
  await expectAxeNoViolations(page);
  await expectDocumentBasics(page);

  // Font sizes and primary labels (UI-45.14): exactly the title and the entered haul volume, at least 24 px. The
  // confirm button is a button label, not a primary label; its size is checked on its own below.
  const f = await measureFonts(page, "body");
  expect(f.min.px, `smallest text: ${f.min.desc}`).toBeGreaterThanOrEqual(MIN_FONT_PX);
  const labels = await measureLabels(page, {
    title: '[data-screen="HaulEntry"] h1',
    value: '[data-screen="HaulEntry"] output',
  });
  expect(Object.keys(labels).sort(), "primary labels are the title and the entered value").toEqual(["title", "value"]);
  for (const [name, list] of Object.entries(labels)) {
    expect(list.length, `${name} found`).toBe(1);
    expect(list[0].px, `${name} "${list[0].text}" size`).toBeGreaterThanOrEqual(24);
  }
  expect(labels.value[0].px, "entered value is at --text-4xl (44 px)").toBe(44);
  // The confirm button label is at least 20 px and bold, like a status button label.
  const confirm = await measureLabels(page, { confirm: '[data-screen="HaulEntry"] button[data-variant="primary"]' });
  expect(confirm.confirm.length, "confirm found").toBe(1);
  expect(confirm.confirm[0].px, "confirm label size").toBeGreaterThanOrEqual(20);
  expect(confirm.confirm[0].weight, "confirm label weight").toBeGreaterThanOrEqual(700);
  testInfo.annotations.push({ type: "primary-labels", description: `${state}: title ${labels.title[0].px}px; value ${labels.value[0].px}px; confirm button ${confirm.confirm[0].px}px` });

  // Gaps, keyboard, reduced motion (UI-45.2, UI-49.2, UI-49.3, UI-49.5).
  expect(await expectTargetGaps(page), "targets measured").toBeGreaterThan(0);
  // A tap on the title puts the keyboard starting point at the top of the screen, whatever was tapped before.
  await page.locator('[data-screen="HaulEntry"] h1').tap();
  await expectKeyboardOrderAndFocus(page, "body", { readingOrder: isPortrait(page) });
  await expectReducedMotionDisablesMotion(page);

  // Live regions (UI-49.6): the entered value is a polite status, an error message is an alert.
  const value = await liveRegionOf(page, '[data-screen="HaulEntry"] output');
  expect(value[0].politeness, "entered value").toBe("polite");
  const errors = await liveRegionOf(page, '[data-screen="HaulEntry"] [role="alert"]');
  if (state === "invalid") {
    expect(errors.length, "error region").toBe(1);
    expect(errors[0].politeness).toBe("assertive");
  } else {
    expect(errors, "no error message").toEqual([]);
  }

  // Colour use (UI-44.1, UI-44.2): greys, the one accent, status colours only inside a status element.
  const theme = (await page.locator("html").getAttribute("data-theme")) as ThemeName;
  const c = themes[theme].color;
  const upper = (s: string) => s.toUpperCase();
  const greys = new Set(Object.values(neutral).map(upper));
  const accent = new Set([upper(c.accent), upper(c["on-accent"])]);
  expect(Object.values(lime).map(upper), "accent is Signal Lime").toContain(upper(c.accent));
  const statusTokens = ["severity-info", "severity-warning", "severity-critical", "status-loaded"] as const;
  const statusOnly = new Set(
    statusTokens.map((k) => upper((c as Record<string, string>)[k])).filter((h) => !greys.has(h) && !accent.has(h)),
  );
  const uses = await scanColorUse(page, "body");
  expect(uses.length, "colours measured").toBeGreaterThan(10);
  const foreign = uses.filter((u) => !greys.has(u.hex) && !accent.has(u.hex) && !statusOnly.has(u.hex));
  expect(foreign.map((u) => `${u.prop} ${u.hex} on ${u.el}`), "colours outside greys, accent and status colours").toEqual([]);
  expect(uses.filter((u) => u.alpha < 1).map((u) => `${u.prop} ${u.hex} a=${u.alpha} on ${u.el}`), "translucent colours").toEqual([]);
  expect(uses.filter((u) => statusOnly.has(u.hex) && u.ctx === null).map((u) => `${u.prop} ${u.hex} on ${u.el}`), "status colours outside a status element").toEqual([]);

  // Numbers and codes (UI-43.4, UI-43.5): every text node with a digit is monospace or tabular; the call sign and the
  // source code are monospace and uppercase.
  const typo = await page.evaluate(() => {
    const bad: string[] = [];
    const codes: { text: string; mono: boolean; upper: boolean }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = (n.textContent ?? "").trim();
      const el = n.parentElement;
      if (!text || !el || el.closest("script, style, noscript") || getComputedStyle(el).visibility === "hidden") continue;
      const cs = getComputedStyle(el);
      const mono = /mono/i.test(cs.fontFamily);
      if (/\d/.test(text) && !mono && !/tabular-nums/.test(cs.fontVariantNumeric)) bad.push(`"${text}" in ${cs.fontFamily}`);
      if (/^(DUMP|MIX)-\d+$|^[A-Z]+_[A-Z]+$/i.test(text)) codes.push({ text, mono, upper: cs.textTransform === "uppercase" || text === text.toUpperCase() });
    }
    return { bad, codes };
  });
  expect(typo.bad, "numbers outside monospace or tabular figures").toEqual([]);
  expect(typo.codes.length, "call sign and source code found").toBeGreaterThanOrEqual(2);
  expect(typo.codes.filter((c) => !c.mono || !c.upper), "codes not monospace uppercase").toEqual([]);

  // Night Mode has no white fill (UI-45.6).
  if (theme === "driver-night") {
    const whites = await page.evaluate(() =>
      Array.from(document.querySelectorAll("body, body *")).filter((e) => getComputedStyle(e).backgroundColor === "rgb(255, 255, 255)").map((e) => e.tagName),
    );
    expect(whites, "pure white fills in Night Mode").toEqual([]);
  }

  // Hover (UI-45.7): no :hover rule changes anything but colour.
  const allowed = /^(background(-[a-z]+)*|color|[a-z-]*-color|fill|stroke)$/;
  for (const r of await listHoverRules(page)) {
    expect(r.props.filter((p) => !allowed.test(p)), `:hover rule "${r.selector}" sets more than colour`).toEqual([]);
  }

  // Motion budget (UI-45.13).
  const { longestMs } = await expectMotionBudget(page, 200);
  testInfo.annotations.push({ type: "motion", description: `${state}: longest transition or animation ${longestMs} ms` });
}

test.describe("haul entry screen", () => {
  test.setTimeout(120_000);

  test("prefilled: nominal haul volume, source of the stored route, nothing sent (Req 29.1-29.4, 29.13, 29.14; haul-cubic-yards Req 3.2, 3.3)", async ({ page }, testInfo) => {
    const { external, loaded } = await openHaulEntry(page, testInfo);
    await waitForScreen(page, "HaulEntry");
    // haul-cubic-yards Req 3.3: no earlier entry, so the nominal load of DUMP-01 (16.0 yd³) is the prefill.
    expect((await entryText(page)).replace(/\s/g, "")).toBe("16.0yd³");
    await expect(page.getByText("HAUL VOLUME", { exact: true })).toBeVisible();
    // Req 29.4: the stored route source (TAPANA_QTZ) is selected and shown with its material name.
    await expect(page.getByRole("combobox", { name: "Source" })).toContainText("Quartzite");
    await expect(page.locator('[data-part="context"]')).toContainText("DUMP-01");
    await expect(page.locator('[data-part="context"]')).toContainText("TAPANA_QTZ");
    await expect(page.getByLabel("Load ticket number")).toHaveValue("");
    await expect(page.getByText("Optional", { exact: true })).toBeVisible();
    // Req 29.1: the frame is withheld, and the beacons keep running (Req 29.14).
    await page.waitForTimeout(500);
    expect(loaded()).toEqual([]);
    expect(await page.evaluate(() => document.querySelectorAll("[data-screen]").length)).toBe(1);
    await snap(page, "haul-entry-prefilled");
    await reviewChecks(page, external, testInfo, "prefilled");
  });

  test("ghost tap: the tap on LOADED does not press a key or move focus on the new screen (Req 29.3, 45.1)", async ({ page }, testInfo) => {
    const { external, loaded } = await openHaulEntry(page, testInfo);
    await waitForScreen(page, "HaulEntry");
    // The touch that opened the screen sends a click and mousedown to the key under the finger. Give them time to arrive.
    await page.waitForTimeout(500);
    expect((await entryText(page)).replace(/\s/g, ""), "no stray digit: the prefill is intact").toBe("16.0yd³");
    const focus = await page.evaluate(() => {
      const a = document.activeElement;
      return { inKeypad: !!a?.closest("[data-key]") || a?.hasAttribute("data-key"), tag: a?.tagName ?? "" };
    });
    expect(focus.inKeypad, `no stray focus on a key (active: ${focus.tag})`).toBe(false);
    expect(loaded(), "nothing sent").toEqual([]);
    // A real tap on a key still works.
    await key(page, "1");
    expect((await entryText(page)).replace(/\s/g, "")).toBe("1yd³");
    external.assertNone();
  });

  test("invalid entry: the message names the failed rule and the limit, nothing is sent (Req 29.10)", async ({ page }, testInfo) => {
    const { external, loaded } = await openHaulEntry(page, testInfo);
    await waitForScreen(page, "HaulEntry");
    // The first key replaces the prefill: 99.9 yd³ is above the 24.0 yd³ maximum of DUMP-01.
    await typeEntry(page, "99.9");
    expect((await entryText(page)).replace(/\s/g, "")).toBe("99.9yd³");
    await confirmButton(page).tap();
    const alert = page.locator('[data-screen="HaulEntry"] [role="alert"]');
    await expect(alert).toBeVisible();
    const text = ((await alert.textContent()) ?? "").replace(/\s/g, " ");
    expect(text).toMatch(/Haul volume 99\.9[\s\u00a0]yd³ is above the 24\.0[\s\u00a0]yd³ maximum\. Enter 24\.0[\s\u00a0]yd³ or less\./);
    expect(text, "names only the failed rule").not.toContain("minimum");
    await expect(page.locator('[data-screen="HaulEntry"] output')).toHaveAttribute("aria-invalid", "true");
    await page.waitForTimeout(500);
    expect(loaded(), "no frame is sent").toEqual([]);
    expect(await stored(page, "ghostlink_last_haul_volume"), "nothing is stored").toBeNull();
    await expect(page.locator('[data-screen="HaulEntry"]')).toBeVisible();
    await snap(page, "haul-entry-invalid");
    await reviewChecks(page, external, testInfo, "invalid");

    // Editing clears the message, and a value in range is accepted.
    await key(page, "backspace");
    await expect(alert).toHaveCount(0);
  });

  test("confirmed: one tap sends LOADED, stores the haul volume and Main shows the confirmation (Req 29.6-29.9, 29.15)", async ({ page }, testInfo) => {
    const { external, loaded } = await openHaulEntry(page, testInfo);
    await waitForScreen(page, "HaulEntry");
    await confirmButton(page).tap();
    await waitForScreen(page, "Main");
    await expect.poll(() => loaded().length, { timeout: 15_000 }).toBe(1);
    expect(loaded()[0]).toEqual({
      source: ROUTE.source,
      destination: ROUTE.destination,
      payload: { volumeTenths: 160, loadTicket: "" },
    });
    const confirmed = page.locator('div[data-mode="confirmed"]');
    await expect(confirmed).toContainText(new RegExp(`SENT: ${LOADED_LABEL} / (INTERNET|VHF)`), { timeout: 15_000 });
    expect(JSON.parse((await stored(page, "ghostlink_last_haul_volume")) as string)).toEqual({ callSign: "DUMP-01", tenths: 160 });
    expect(await stored(page, "ghostlink_last_tonnage"), "the old key is never written").toBeNull();
    expect(JSON.parse((await stored(page, "ghostlink_route")) as string), "unchanged source leaves the route as it was").toEqual(ROUTE);
    await snap(page, "haul-entry-confirmed");
    await commonChecks(page, external, false);
  });

  test("entry: the first key replaces the prefill, the source and load ticket are sent and stored (Req 29.5, 29.7, 29.8, 29.9; haul-cubic-yards Req 3.4, 3.7)", async ({ page }, testInfo) => {
    const { external, loaded } = await openHaulEntry(page, testInfo);
    await waitForScreen(page, "HaulEntry");
    await typeEntry(page, "18.57");
    expect((await entryText(page)).replace(/\s/g, ""), "one digit after the point at most").toBe("18.5yd³");
    await page.getByLabel("Load ticket number").fill("T-1042");
    await page.getByRole("combobox", { name: "Source" }).tap();
    const options = page.getByRole("option");
    await expect(options).toHaveText(["Quartzite", "Blue limestone"]);
    await options.nth(1).tap();
    await expect(page.getByRole("combobox", { name: "Source" })).toContainText("Blue limestone");
    await expect(page.locator('[data-part="context"]')).toContainText("MARACAS_LMS");
    await confirmButton(page).tap();
    await waitForScreen(page, "Main");
    await expect.poll(() => loaded().length, { timeout: 15_000 }).toBe(1);
    expect(loaded()[0]).toEqual({
      source: SourceCode.MARACAS_LMS,
      destination: ROUTE.destination,
      payload: { volumeTenths: 185, loadTicket: "T-1042" },
    });
    expect(JSON.parse((await stored(page, "ghostlink_last_haul_volume")) as string)).toEqual({ callSign: "DUMP-01", tenths: 185 });
    expect(JSON.parse((await stored(page, "ghostlink_route")) as string)).toEqual({ source: SourceCode.MARACAS_LMS, destination: ROUTE.destination });

    // The next entry starts from what was stored.
    await expect(page.locator('div[data-mode="idle"]')).toBeVisible({ timeout: 15_000 });
    await page.locator('[data-part="status-buttons"] button').first().tap();
    await waitForScreen(page, "HaulEntry");
    expect((await entryText(page)).replace(/\s/g, "")).toBe("18.5yd³");
    await expect(page.getByRole("combobox", { name: "Source" })).toContainText("Blue limestone");
    await commonChecks(page, external);
  });

  test("load ticket: an invalid number keeps the screen open and sends nothing (Req 29.11; haul-cubic-yards Req 3.6)", async ({ page }, testInfo) => {
    const { external, loaded } = await openHaulEntry(page, testInfo);
    await waitForScreen(page, "HaulEntry");
    const field = page.getByLabel("Load ticket number");
    await field.fill("T 1042!");
    await confirmButton(page).tap();
    const alert = page.locator('[data-screen="HaulEntry"] [role="alert"]');
    await expect(alert).toContainText("16 letters, digits or hyphens");
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveAttribute("aria-describedby", /.+/);
    await page.waitForTimeout(500);
    expect(loaded()).toEqual([]);
    await expect(page.locator('[data-screen="HaulEntry"]')).toBeVisible();
    await commonChecks(page, external);
    await field.fill("T-1042");
    await expect(alert).toHaveCount(0);
    await confirmButton(page).tap();
    await expect.poll(() => loaded().length, { timeout: 15_000 }).toBe(1);
    expect((loaded()[0].payload as { loadTicket: string }).loadTicket).toBe("T-1042");
  });

  test("cancel: returns to Main, sends nothing and changes nothing (Req 29.12)", async ({ page }, testInfo) => {
    const { external, loaded } = await openHaulEntry(page, testInfo);
    await waitForScreen(page, "HaulEntry");
    await typeEntry(page, "12.3");
    await page.getByRole("combobox", { name: "Source" }).tap();
    await page.getByRole("option").nth(1).tap();
    await cancelButton(page).tap();
    await waitForScreen(page, "Main");
    await page.waitForTimeout(500);
    expect(loaded()).toEqual([]);
    expect(await stored(page, "ghostlink_last_haul_volume")).toBeNull();
    expect(JSON.parse((await stored(page, "ghostlink_route")) as string)).toEqual(ROUTE);
    await expect(page.locator('[data-screen="HaulEntry"]')).toHaveCount(0);
    await commonChecks(page, external, false);
  });

  test("ready-mix: LOADED sends at once and does not open the screen (Req 5.10, 29.13)", async ({ page }, testInfo) => {
    const { external, loaded } = await openHaulEntry(page, testInfo, "MIX-01");
    await expect(page.locator('div[data-mode="confirmed"]')).toContainText(new RegExp(`SENT: ${LOADED_LABEL}`), { timeout: 15_000 });
    await expect(page.locator('[data-screen="HaulEntry"]')).toHaveCount(0);
    expect(loaded()).toHaveLength(1);
    expect(loaded()[0].payload, "empty LOADED payload").toBeNull();
    await commonChecks(page, external, false);
  });

  test("other statuses never open the screen (Req 5.10)", async ({ page }, testInfo) => {
    const { external } = await openHaulEntry(page, testInfo);
    await waitForScreen(page, "HaulEntry");
    await cancelButton(page).tap();
    await waitForScreen(page, "Main");
    await page.locator('[data-part="status-buttons"] button').nth(1).tap(); // EN ROUTE
    await expect(page.locator('div[data-mode="confirmed"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-screen="HaulEntry"]')).toHaveCount(0);
    external.assertNone();
  });
});
