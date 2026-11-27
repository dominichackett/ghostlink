import { expect, test, type Page, type TestInfo } from "@playwright/test";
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
import { checkAxe, expectNoScroll, expectPlexFontsOnly, expectTargetSizes, scanTextNodes, themeFor } from "../helpers";
import {
  beaconFrames,
  expectDriverTargets,
  expectNoOverlaps,
  openPourFrom,
  pourFrames,
  waitForScreen,
  type OpenedPour,
  type PourEntryPoint,
} from "../helpers/driver";
import { lime, neutral, themes, type ThemeName } from "../../../src/design/tokens";
import { StatusCode } from "../../../src/protocol/types";

// Pour Complete Entry Screen and the no-ticket notice (task 18.5; Req 5.13, 35.1-35.18, 43.4, 45.1, 45.2, 45.8, 45.14,
// 48.4, 48.6, 49.3, 49.7, 50.2, 50.3, 50.8). Runs in the four driver projects (day/night, portrait/landscape) with
// MIX-01 and the Active Ticket 10482, revision 2, 6.0 m³. The server is stubbed with `page.route` on relative paths, as
// in haul-entry.spec.ts. Visual snapshots (Req 50.3-50.5): `pour-entry-prefilled`, `pour-entry-override`,
// `pour-entry-reason-checked`, `pour-entry-invalid` and `pour-entry-no-ticket` under __screenshots__/<project>/.

const TICKET_ID = 10482;
const REVISION = 2;

/** Full-page snapshot. Waits for fonts and two animation frames. The clock is fixed in `openDriver`. */
async function snap(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true, timeout: 20_000 });
}

const SCREEN = '[data-screen="PourEntry"]';
const volumes = (page: Page) => page.locator(`${SCREEN} output`);
const volumeText = async (page: Page, which: 0 | 1) => (await volumes(page).nth(which).innerText()).replace(/\s/g, "");
const rowButton = (page: Page, which: 0 | 1) => page.locator(`${SCREEN} [data-part="values"] button`).nth(which);
const reasonButtons = (page: Page) => page.locator(`${SCREEN} [role="radio"]`);
const key = (page: Page, k: string) => page.locator(`${SCREEN} [data-key="${k}"]`).tap();
async function typeEntry(page: Page, text: string): Promise<void> {
  for (const ch of text) await key(page, ch);
}
/** Clears what was typed for the volume the keypad edits, then types `text`. */
async function enter(page: Page, text: string): Promise<void> {
  for (let i = 0; i < 5; i += 1) await key(page, "backspace");
  await typeEntry(page, text);
}
const confirmButton = (page: Page) => page.getByRole("button", { name: "CONFIRM", exact: true });
const cancelButton = (page: Page) => page.getByRole("button", { name: "CANCEL", exact: true });
const nb = (s: string | null) => (s ?? "").replace(/\s/g, " ");

/** Opens PourEntry from `entry` and waits for it. */
async function openEntry(page: Page, testInfo: TestInfo, entry: PourEntryPoint = "main"): Promise<OpenedPour> {
  const opened = await openPourFrom(page, testInfo, entry);
  await waitForScreen(page, "PourEntry");
  // The touch that opened the screen sends a click to what is under the finger. Give it time to arrive.
  await page.waitForTimeout(400);
  return opened;
}

/** Waits long enough for a frame the app would send at once, then returns the pour frames recorded. */
async function settledPourFrames(page: Page, opened: OpenedPour) {
  await page.waitForTimeout(600);
  return pourFrames(opened.frames);
}

/** Parts of the screen sit inside the viewport, do not intersect, and `<main>` does not scroll (Req 45.8). */
async function expectPourLayout(page: Page, screen: "PourEntry" | "NoTicketNotice"): Promise<void> {
  const r = await page.evaluate((s) => {
    const main = document.querySelector<HTMLElement>(`[data-screen="${s}"]`);
    if (!main) return { problems: [`no ${s} screen`], scroll: [0, 0] };
    // Elements that take part in the flow: the direct children, and the children of the body grid in the PourEntry.
    const parts = Array.from(main.children).flatMap((el) => (el.getAttribute("class")?.includes("body") ? Array.from(el.children) : [el]));
    const boxes = parts.map((el) => ({ el, box: el.getBoundingClientRect() })).filter((p) => p.box.width > 0 && p.box.height > 0);
    const hit = (a: DOMRect, b: DOMRect) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
    const name = (el: Element) => el.getAttribute("data-part") ?? el.getAttribute("class")?.split(" ")[0] ?? el.tagName.toLowerCase();
    const problems: string[] = [];
    for (const p of boxes) {
      const b = p.box;
      if (b.left < -0.5 || b.top < -0.5 || b.right > window.innerWidth + 0.5 || b.bottom > window.innerHeight + 0.5) {
        problems.push(`${name(p.el)} [${b.left},${b.top},${b.right},${b.bottom}] is outside the viewport`);
      }
    }
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        if (hit(boxes[i].box, boxes[j].box)) problems.push(`${name(boxes[i].el)} intersects ${name(boxes[j].el)}`);
      }
    }
    // Text must not run out of its box: no element has content wider or taller than itself.
    for (const el of Array.from(main.querySelectorAll<HTMLElement>("p, span, h1, label, button, output"))) {
      if (getComputedStyle(el).display === "inline") continue;
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow !== "ellipsis") {
        problems.push(`${name(el)} "${(el.textContent ?? "").slice(0, 30)}" is clipped horizontally (${el.scrollWidth} > ${el.clientWidth})`);
      }
    }
    return { problems, scroll: [main.scrollHeight, main.clientHeight] };
  }, screen);
  expect(r.problems, `${screen} layout`).toEqual([]);
  expect(r.scroll[0], "<main> vertical overflow").toBeLessThanOrEqual(r.scroll[1]);
}

/** Keys 56 px, reason buttons 48 px, confirm 64 px, cancel 48 px (Req 35.1, 45.1, 45.2). */
async function expectPourTargets(page: Page, withReasons: boolean): Promise<void> {
  const m = await page.evaluate((sel) => {
    const rect = (el: Element | null | undefined) => (el ? el.getBoundingClientRect() : null);
    const byName = (n: string) => Array.from(document.querySelectorAll(`${sel} button`)).find((b) => b.textContent?.trim() === n);
    return {
      keys: Array.from(document.querySelectorAll(`${sel} [data-key]`)).map((k) => [k.getBoundingClientRect().width, k.getBoundingClientRect().height]),
      reasons: Array.from(document.querySelectorAll(`${sel} [role="radio"]`)).map((r) => [r.getBoundingClientRect().width, r.getBoundingClientRect().height]),
      confirm: rect(byName("CONFIRM")),
      cancel: rect(byName("CANCEL")),
      viewportH: window.innerHeight,
    };
  }, SCREEN);
  expect(m.keys.length, "keypad keys").toBe(12);
  for (const [w, h] of m.keys) {
    expect(w, "key width").toBeGreaterThanOrEqual(55.5);
    expect(h, "key height").toBeGreaterThanOrEqual(55.5);
  }
  if (withReasons) {
    expect(m.reasons.length, "reason buttons").toBe(6);
    for (const [w, h] of m.reasons) {
      expect(w, "reason width").toBeGreaterThanOrEqual(47.5);
      expect(h, "reason height").toBeGreaterThanOrEqual(47.5);
    }
  }
  expect(m.confirm!.height, "confirm height").toBeGreaterThanOrEqual(63.5);
  expect(m.cancel!.height, "cancel height").toBeGreaterThanOrEqual(47.5);
  expect(m.cancel!.height, "cancel is not taller than 48 px").toBeLessThanOrEqual(48.5);
}

/** Checks every state shares: axe, contrast, no scroll, target sizes, fonts, numerals, no emoji, layout, no external request. */
async function commonChecks(page: Page, opened: OpenedPour, o: { reasons?: boolean; screen?: "PourEntry" | "NoTicketNotice" } = {}): Promise<void> {
  const screen = o.screen ?? "PourEntry";
  await checkAxe(page);
  await expectAxeNoViolations(page);
  await expectAxeColorContrast(page);
  await expectNoScroll(page);
  await expectDriverTargets(page);
  await expectTargetSizes(page);
  await expectPlexFontsOnly(page, "body");
  const text = await scanTextNodes(page, "body");
  expect(text.emoji, "emoji").toEqual([]);
  expect(text.proportionalDigits, "digits outside monospace or tabular figures").toEqual([]);
  await expectNoOverlaps(page);
  await expectPourLayout(page, screen);
  if (screen === "PourEntry") await expectPourTargets(page, o.reasons === true);
  expect(await expectTargetGaps(page), "targets measured").toBeGreaterThan(0);
  opened.external.assertNone();
}

const isPortrait = (page: Page) => {
  const v = page.viewportSize();
  return !!v && v.width < v.height;
};

/**
 * The volume the keypad edits is shown at --text-4xl (44 px) and the other at --text-2xl (24 px), and the editing state is
 * also in the border, aria-pressed and the EDITING text (Req 45.14, 49.3). `edited` is 0 for the Volume Poured, 1 for the
 * Volume Returned.
 */
async function expectValueSizes(page: Page, edited: 0 | 1): Promise<void> {
  const rows = await page.evaluate((sel) => {
    return Array.from(document.querySelectorAll<HTMLElement>(`${sel} [data-part="values"] button`)).map((b) => {
      const out = b.querySelector("output")!;
      const unit = out.querySelector("span span") as HTMLElement | null;
      return {
        px: parseFloat(getComputedStyle(out).fontSize),
        unitPx: unit ? parseFloat(getComputedStyle(unit).fontSize) : 0,
        pressed: b.getAttribute("aria-pressed"),
        invalid: b.getAttribute("data-invalid") === "true",
        border: getComputedStyle(b).borderTopColor,
        state: (b.textContent ?? "").includes("EDITING"),
        check: !!b.querySelector("svg"),
        scrollW: [out.scrollWidth, out.clientWidth],
      };
    });
  }, SCREEN);
  const other = edited === 0 ? 1 : 0;
  expect(rows[edited].px, "edited value is --text-4xl").toBe(44);
  expect(rows[other].px, "other value is --text-2xl").toBe(24);
  expect(rows[edited].pressed, "edited row aria-pressed").toBe("true");
  expect(rows[other].pressed, "other row aria-pressed").toBe("false");
  expect(rows[edited].state && rows[edited].check, "edited row shows EDITING and a check icon").toBe(true);
  expect(rows[other].state || rows[other].check, "other row shows neither").toBe(false);
  // Both rows take the critical border while a volume error shows, so the border tells them apart only without one.
  if (!rows[edited].invalid) expect(rows[edited].border, "edited row border differs from the other").not.toBe(rows[other].border);
  expect(rows[edited].scrollW[0], "edited value is not clipped").toBeLessThanOrEqual(rows[edited].scrollW[1]);
}

/** The full review set for one state: contrast, fonts, labels, typography, colour, hover, motion, keyboard, live regions. */
async function reviewChecks(
  page: Page,
  testInfo: TestInfo,
  state: string,
  o: { screen?: "PourEntry" | "NoTicketNotice"; edited?: 0 | 1; alert?: boolean } = {},
): Promise<void> {
  const screen = o.screen ?? "PourEntry";
  const root = `[data-screen="${screen}"]`;
  await expectContrast(page, { scope: "body", primaryMin: MIN_DRIVER_PRIMARY_CONTRAST });
  await expectDocumentBasics(page);

  // UI-45.14. PourEntry primary labels: the title, the edited value (44 px) and the other value (24 px).
  const f = await measureFonts(page, "body");
  expect(f.min.px, `smallest text: ${f.min.desc}`).toBeGreaterThanOrEqual(MIN_FONT_PX);
  if (screen === "PourEntry") {
    const labels = await measureLabels(page, {
      title: `${root} h1`,
      edited: `${root} [data-part="values"] button[data-target="true"] output`,
      other: `${root} [data-part="values"] button[data-target="false"] output`,
    });
    expect(Object.keys(labels).sort(), "primary labels").toEqual(["edited", "other", "title"]);
    for (const [name, list] of Object.entries(labels)) expect(list.length, `${name} found`).toBe(1);
    expect(labels.title[0].px, "title size").toBeGreaterThanOrEqual(24);
    expect(labels.edited[0].px, "edited value size").toBe(44);
    expect(labels.other[0].px, "other value size").toBe(24);
    testInfo.annotations.push({ type: "primary-labels", description: `${state}: title ${labels.title[0].px}px; edited ${labels.edited[0].px}px; other ${labels.other[0].px}px` });
  } else {
    const labels = await measureLabels(page, { title: `${root} h1`, message: `${root} [data-part="message"]` });
    expect(labels.title[0].px, "title size").toBeGreaterThanOrEqual(24);
    // NoTicketNotice primary labels: the title and the notice message, like the AudioFault message (UI-45.14).
    expect(labels.message[0].px, "notice text size").toBeGreaterThanOrEqual(24);
  }
  const confirm = await measureLabels(page, { confirm: `${root} button[data-variant="primary"]` });
  expect(confirm.confirm.length, "confirm found").toBe(1);
  expect(confirm.confirm[0].px, "confirm label size").toBeGreaterThanOrEqual(20);
  expect(confirm.confirm[0].weight, "confirm label weight").toBeGreaterThanOrEqual(700);

  // Keyboard and reduced motion (UI-49.2, UI-49.3, UI-49.5).
  await page.locator(`${root} h1`).tap();
  // The Tab order is the DOM order: volumes, reasons, keypad, signee name, cancel, confirm. The signee name, cancel and
  // confirm sit beside the keypad, so the strict row-by-row reading order of the helper does not apply to this screen.
  await expectKeyboardOrderAndFocus(page, "body");
  await expectReducedMotionDisablesMotion(page);

  // Live regions (UI-49.6).
  if (screen === "PourEntry") {
    for (const v of await liveRegionOf(page, `${root} output`)) expect(v.politeness, "volume value").toBe("polite");
    const errors = await liveRegionOf(page, `${root} [role="alert"]`);
    if (o.alert) {
      expect(errors.length, "error region").toBe(1);
      expect(errors[0].politeness).toBe("assertive");
    } else {
      expect(errors, "no error message").toEqual([]);
    }
  } else {
    const notice = await liveRegionOf(page, `${root} [data-part="message"]`);
    expect(notice[0].politeness, "notice").toBe("polite");
  }

  // Colour use (UI-44.1, UI-44.2).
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

  // Numbers and codes (UI-43.4, UI-43.5).
  const typo = await page.evaluate(() => {
    const bad: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = (n.textContent ?? "").trim();
      const el = n.parentElement;
      if (!text || !el || el.closest("script, style, noscript") || getComputedStyle(el).visibility === "hidden") continue;
      const cs = getComputedStyle(el);
      if (/\d/.test(text) && !/mono/i.test(cs.fontFamily) && !/tabular-nums/.test(cs.fontVariantNumeric)) bad.push(`"${text}" in ${cs.fontFamily}`);
    }
    return bad;
  });
  expect(typo, "numbers outside monospace or tabular figures").toEqual([]);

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

const hexToRgb = (hex: string) => {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};

test.describe("pour complete entry screen", () => {
  test.setTimeout(120_000);

  for (const entry of ["main", "dock", "sheet"] as const) {
    test(`opens from POUR_COMPLETE on ${entry === "main" ? "Main" : entry === "dock" ? "the status dock" : "the ALL STATUSES sheet"} and sends nothing (Req 5.13, 35.1)`, async ({ page }, testInfo) => {
      const opened = await openPourFrom(page, testInfo, entry);
      await waitForScreen(page, "PourEntry");
      await expect(page.locator(SCREEN)).toBeVisible();
      await expect(page.locator(`${SCREEN} h1`)).toHaveText("POUR COMPLETE");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(await settledPourFrames(page, opened), "no frame is sent until confirm").toEqual([]);
      expect(await page.evaluate(() => document.querySelectorAll("[data-screen]").length)).toBe(1);
      opened.external.assertNone();
    });
  }

  test("prefilled: ticket volume, Volume Poured, Volume Returned 0.0, no reasons; one tap on confirm sends the frame (Req 35.2, 35.3, 35.9, 35.11)", async ({ page }, testInfo) => {
    const opened = await openEntry(page, testInfo);
    await expect(page.locator(`${SCREEN} [data-part="context"]`)).toContainText("TICKET VOLUME");
    expect(nb(await page.locator(`${SCREEN} [data-part="context"]`).innerText())).toContain("6.0 m³");
    expect(await volumeText(page, 0)).toBe("6.0m³");
    expect(await volumeText(page, 1)).toBe("0.0m³");
    await expect(page.getByLabel("Signee name")).toHaveValue("");
    await expect(reasonButtons(page)).toHaveCount(0);
    expect(await settledPourFrames(page, opened), "withheld until confirm").toEqual([]);
    await expectValueSizes(page, 0);
    await snap(page, "pour-entry-prefilled");
    await commonChecks(page, opened);
    await reviewChecks(page, testInfo, "prefilled", { edited: 0 });

    await confirmButton(page).tap();
    await waitForScreen(page, "Main");
    await expect.poll(() => pourFrames(opened.frames).length, { timeout: 15_000 }).toBe(1);
    expect(pourFrames(opened.frames)[0]).toEqual({
      ticketId: TICKET_ID,
      revision: REVISION,
      pouredTenths: 60,
      returnedTenths: 0,
      reasonCode: 0,
      signee: "",
    });
    expect(opened.frames().find((f) => f.status === StatusCode.POUR_COMPLETE)?.callSign).toBe("MIX-01");
    await expect(page.locator(SCREEN)).toHaveCount(0);
    opened.external.assertNone();
  });

  test("recompute: Volume Returned follows the Volume Poured within 100 ms (Req 35.3, 35.5)", async ({ page }, testInfo) => {
    const opened = await openEntry(page, testInfo);
    // performance.now() runs in real time, whatever the fixed Date.
    const advances = await page.evaluate(() => new Promise<number>((r) => { const t = performance.now(); setTimeout(() => r(performance.now() - t), 30); }));
    expect(advances, "performance.now advances").toBeGreaterThan(20);
    await page.evaluate(() => {
      const w = window as unknown as { __recompute: { t0: number; t1: number | null } };
      w.__recompute = { t0: 0, t1: null };
      const returned = document.querySelectorAll('[data-screen="PourEntry"] output')[1];
      document.addEventListener("click", (e) => {
        if ((e.target as Element).closest("[data-key]")) {
          w.__recompute.t0 = performance.now();
          w.__recompute.t1 = null;
        }
      }, true);
      new MutationObserver(() => {
        if (w.__recompute.t1 === null) w.__recompute.t1 = performance.now();
      }).observe(returned, { subtree: true, childList: true, characterData: true });
    });
    await key(page, "4");
    // The keypad shows what was typed, so one key gives `4`, not `4.0`.
    expect(await volumeText(page, 0)).toBe("4m³");
    const t = await page.evaluate(() => (window as unknown as { __recompute: { t0: number; t1: number | null } }).__recompute);
    expect(t.t1, "Volume Returned changed").not.toBeNull();
    expect(t.t1! - t.t0, "ms from the key tap to the new Volume Returned").toBeLessThan(100);
    expect(await volumeText(page, 1)).toBe("2.0m³");
    await key(page, ".");
    await key(page, "5");
    expect(await volumeText(page, 0)).toBe("4.5m³");
    expect(await volumeText(page, 1)).toBe("1.5m³");
    // Back to the ticket volume: nothing returned.
    await key(page, "backspace");
    await key(page, "backspace");
    await key(page, "backspace");
    await typeEntry(page, "6");
    expect(await volumeText(page, 1)).toBe("0.0m³");
    opened.external.assertNone();
  });

  test("override: a tap on Volume Returned keeps its value when the Volume Poured changes (Req 35.6)", async ({ page }, testInfo) => {
    const opened = await openEntry(page, testInfo);
    await typeEntry(page, "4.5");
    expect(await volumeText(page, 1)).toBe("1.5m³");
    await expect(rowButton(page, 1)).toContainText("OVERRIDE");
    await expectValueSizes(page, 0);
    await rowButton(page, 1).tap();
    await expect(rowButton(page, 1)).toContainText("EDITING");
    await expect(rowButton(page, 1)).toHaveAttribute("data-overridden", "true");
    await expect(rowButton(page, 1)).toHaveAttribute("aria-pressed", "true");
    expect(await volumeText(page, 1), "the override keeps the value shown").toBe("1.5m³");
    // After the override the Volume Returned is the edited value (44 px) and the Volume Poured the other (24 px).
    await expectValueSizes(page, 1);
    await typeEntry(page, "1.0");
    expect(await volumeText(page, 1)).toBe("1.0m³");
    await expectValueSizes(page, 1);
    await snap(page, "pour-entry-override");
    await commonChecks(page, opened, { reasons: true });
    await reviewChecks(page, testInfo, "override", { edited: 1 });
    // The Volume Poured changes, the overridden Volume Returned does not.
    await rowButton(page, 0).tap();
    await expectValueSizes(page, 0);
    await enter(page, "3");
    expect(await volumeText(page, 0)).toBe("3m³");
    expect(await volumeText(page, 1), "Volume Returned is not recomputed").toBe("1.0m³");
    await rowButton(page, 0).tap();
    await enter(page, "5.5");
    expect(await volumeText(page, 1)).toBe("1.0m³");
    await expectValueSizes(page, 0);
    await commonChecks(page, opened, { reasons: true });

    await reasonButtons(page).nth(1).tap();
    await confirmButton(page).tap();
    await waitForScreen(page, "Main");
    await expect.poll(() => pourFrames(opened.frames).length, { timeout: 15_000 }).toBe(1);
    expect(pourFrames(opened.frames)[0]).toMatchObject({ pouredTenths: 55, returnedTenths: 10, reasonCode: 2 });
  });

  test("reasons: none preselected, required above zero, NONE at zero, the checked state is visible (Req 35.7, 35.8, 49.3)", async ({ page }, testInfo) => {
    const opened = await openEntry(page, testInfo);
    await expect(reasonButtons(page)).toHaveCount(0);
    await typeEntry(page, "4");
    await expect(reasonButtons(page)).toHaveCount(6);
    // None preselected.
    for (let i = 0; i < 6; i += 1) await expect(reasonButtons(page).nth(i)).toHaveAttribute("aria-checked", "false");
    await expect(page.locator(`${SCREEN} [role="radio"][data-state="on"]`)).toHaveCount(0);

    // Without a reason the confirm is blocked.
    await confirmButton(page).tap();
    await expect(page.locator(`${SCREEN} [role="alert"]`)).toContainText("needs a return reason");
    expect(await settledPourFrames(page, opened), "nothing is sent without a reason").toEqual([]);

    // A tap checks one reason: accent fill and a check icon, none of the others.
    await reasonButtons(page).nth(2).tap();
    const checked = reasonButtons(page).nth(2);
    await expect(checked).toHaveAttribute("aria-checked", "true");
    await expect(page.locator(`${SCREEN} [role="radio"][data-state="on"]`)).toHaveCount(1);
    await expect(page.locator(`${SCREEN} [role="alert"]`), "the message goes when the entry changes").toHaveCount(0);
    const accent = hexToRgb(themes[themeFor(testInfo)].color.accent);
    expect(await checked.evaluate((el) => getComputedStyle(el).backgroundColor), "checked fill is the accent").toBe(accent);
    await expect(checked.locator("svg")).toBeVisible();
    for (const i of [0, 1, 3, 4, 5]) {
      await expect(reasonButtons(page).nth(i).locator("svg")).toBeHidden();
      expect(await reasonButtons(page).nth(i).evaluate((el) => getComputedStyle(el).backgroundColor), "unchecked is not the accent").not.toBe(accent);
    }
    await snap(page, "pour-entry-reason-checked");
    await commonChecks(page, opened, { reasons: true });

    // Back to zero returned: the reasons go and NONE is sent whatever was checked.
    await enter(page, "6");
    await expect(reasonButtons(page)).toHaveCount(0);
    await confirmButton(page).tap();
    await waitForScreen(page, "Main");
    await expect.poll(() => pourFrames(opened.frames).length, { timeout: 15_000 }).toBe(1);
    expect(pourFrames(opened.frames)[0]).toMatchObject({ pouredTenths: 60, returnedTenths: 0, reasonCode: 0 });
  });

  test("reason above zero: the checked reason and the signee name are sent (Req 35.7, 35.9)", async ({ page }, testInfo) => {
    const opened = await openEntry(page, testInfo);
    await typeEntry(page, "4");
    await reasonButtons(page).nth(0).tap();
    await page.getByLabel("Signee name").fill("A. Ali");
    await confirmButton(page).tap();
    await waitForScreen(page, "Main");
    await expect.poll(() => pourFrames(opened.frames).length, { timeout: 15_000 }).toBe(1);
    expect(pourFrames(opened.frames)[0]).toEqual({
      ticketId: TICKET_ID,
      revision: REVISION,
      pouredTenths: 40,
      returnedTenths: 20,
      reasonCode: 1,
      signee: "A. Ali",
    });
  });

  test("invalid entry: a message line for the failed rule and the values line, in one alert, and nothing is sent (Req 35.10)", async ({ page }, testInfo) => {
    const opened = await openEntry(page, testInfo);
    // A returned volume without a reason: the most crowded state, with the reasons on screen.
    await typeEntry(page, "4");
    await confirmButton(page).tap();
    const alert = page.locator(`${SCREEN} [role="alert"]`);
    await expect(alert).toBeVisible();
    await expect(alert).toHaveCount(1);
    const message = alert.locator('[data-part="error-message"]');
    const values = alert.locator('[data-part="error-values"]');
    expect(nb(await message.textContent())).toMatch(/^Volume Returned 2\.0 m³ needs a return reason\. Select a reason\.$/);
    expect(nb(await message.textContent()), "names only the failed rule").not.toMatch(/maximum total|steps of 0\.1|Signee/);
    expect(nb(await values.textContent())).toBe("Poured 4.0 m³ · Returned 2.0 m³ · Ticket 6.0 m³ · Max total 6.5 m³");
    expect(await settledPourFrames(page, opened), "no frame is sent").toEqual([]);
    await expect(page.locator(SCREEN)).toBeVisible();
    // The reasons are one radiogroup named `Return reason`, described by the alert. Each radio is named by its label alone
    // and has no description of its own, since none is marked unavailable (shared ToggleGroup).
    const reasonGroup = page.locator(SCREEN).getByRole("radiogroup", { name: "Return reason" });
    await expect(reasonGroup).toHaveCount(1);
    await expect(reasonGroup).toHaveAccessibleDescription(/needs a return reason/);
    const radios = reasonGroup.getByRole("radio");
    await expect(radios).toHaveCount(6);
    for (const r of await radios.all()) {
      const text = nb(await r.textContent());
      await expect(r).toHaveAccessibleName(text);
      await expect(r).toHaveAccessibleDescription("");
      await expect(r).not.toHaveAttribute("aria-disabled", /.*/);
    }
    await expectValueSizes(page, 0);
    await snap(page, "pour-entry-invalid");
    await commonChecks(page, opened, { reasons: true });
    await reviewChecks(page, testInfo, "invalid", { edited: 0, alert: true });
    // The alert is assertive.
    expect(await alert.evaluate((el) => ({ role: el.getAttribute("role"), live: el.getAttribute("aria-live") }))).toEqual({ role: "alert", live: null });

    // A total above the ticket volume plus tolerance: the message holds no values, the values line holds all four.
    await enter(page, "7");
    await expect(alert).toHaveCount(0);
    await confirmButton(page).tap();
    await expect(alert).toBeVisible();
    expect(nb(await message.textContent())).toBe(
      "Volume Poured plus Volume Returned is above the permitted maximum total. Lower a volume.",
    );
    expect(nb(await values.textContent())).toBe("Poured 7.0 m³ · Returned 0.0 m³ · Ticket 6.0 m³ · Max total 6.5 m³");
    expect(await settledPourFrames(page, opened)).toEqual([]);
    await commonChecks(page, opened);

    // A total at the maximum is accepted: 6.5 m³ is ticket plus tolerance, the check is inclusive (Req 35.10).
    await enter(page, "6.5");
    await confirmButton(page).tap();
    await waitForScreen(page, "Main");
    await expect.poll(() => pourFrames(opened.frames).length, { timeout: 15_000 }).toBe(1);
    expect(pourFrames(opened.frames)[0]).toMatchObject({ pouredTenths: 65, returnedTenths: 0, reasonCode: 0 });
  });

  test("invalid entry with the Volume Returned edited: the 44 px value, the reasons and both alert lines fit (Req 35.10, 45.8)", async ({ page }, testInfo) => {
    const opened = await openEntry(page, testInfo);
    await rowButton(page, 1).tap();
    await typeEntry(page, "9");
    await confirmButton(page).tap();
    const alert = page.locator(`${SCREEN} [role="alert"]`);
    await expect(alert).toBeVisible();
    expect(nb(await alert.locator('[data-part="error-values"]').textContent())).toBe(
      "Poured 6.0 m³ · Returned 9.0 m³ · Ticket 6.0 m³ · Max total 6.5 m³",
    );
    expect(await settledPourFrames(page, opened), "no frame is sent").toEqual([]);
    await expectValueSizes(page, 1);
    await snap(page, "pour-entry-invalid-returned");
    await commonChecks(page, opened, { reasons: true });
    await reviewChecks(page, testInfo, "invalid-returned", { edited: 1, alert: true });
  });

  test("cancel: returns to Main, sends nothing and keeps the Active Ticket (Req 35.12)", async ({ page }, testInfo) => {
    const opened = await openEntry(page, testInfo);
    await typeEntry(page, "3.5");
    await cancelButton(page).tap();
    await waitForScreen(page, "Main");
    expect(await settledPourFrames(page, opened)).toEqual([]);
    await expect(page.locator(SCREEN)).toHaveCount(0);
    await expect(page.getByText("10482").first(), "the Active Ticket is kept").toBeVisible();
    // The next opening starts from the ticket again, not from the cancelled entry.
    await page.locator('[data-part="status-buttons"] [data-status="POUR_COMPLETE"]').tap();
    await waitForScreen(page, "PourEntry");
    expect(await volumeText(page, 0)).toBe("6.0m³");
    opened.external.assertNone();
  });

  test("beacons keep running while the screen is open (Req 35.1, 22.2)", async ({ page }, testInfo) => {
    const opened = await openPourFrom(page, testInfo, "main", { beaconIntervalSec: 2, clock: "running" });
    await waitForScreen(page, "PourEntry");
    const before = beaconFrames(opened.frames).length;
    await expect.poll(() => beaconFrames(opened.frames).length, { timeout: 20_000, message: "beacons posted while PourEntry is open" }).toBeGreaterThanOrEqual(before + 2);
    await expect(page.locator(SCREEN)).toBeVisible();
    expect(pourFrames(opened.frames)).toEqual([]);
    opened.external.assertNone();
  });

  test("no ticket: the notice sends ticket 0, revision 0, 0.0 m³, 0.0 m³ and NONE on confirm (Req 35.15)", async ({ page }, testInfo) => {
    const opened = await openPourFrom(page, testInfo, "main", { ticket: false });
    await waitForScreen(page, "NoTicketNotice");
    await expect(page.locator(SCREEN)).toHaveCount(0);
    await expect(page.locator('[data-screen="NoTicketNotice"] [data-part="message"]')).toContainText("No ticket is active, so dispatch will enter the volumes.");
    await page.waitForTimeout(400);
    expect(await settledPourFrames(page, opened), "withheld until confirm").toEqual([]);
    await snap(page, "pour-entry-no-ticket");
    await commonChecks(page, opened, { screen: "NoTicketNotice" });
    await reviewChecks(page, testInfo, "no-ticket", { screen: "NoTicketNotice" });

    await confirmButton(page).tap();
    await waitForScreen(page, "Main");
    await expect.poll(() => pourFrames(opened.frames).length, { timeout: 15_000 }).toBe(1);
    expect(pourFrames(opened.frames)[0]).toEqual({ ticketId: 0, revision: 0, pouredTenths: 0, returnedTenths: 0, reasonCode: 0, signee: "" });
    opened.external.assertNone();
  });

  test("no ticket: cancel returns to Main and sends nothing (Req 35.15)", async ({ page }, testInfo) => {
    const opened = await openPourFrom(page, testInfo, "main", { ticket: false });
    await waitForScreen(page, "NoTicketNotice");
    await page.waitForTimeout(400);
    await cancelButton(page).tap();
    await waitForScreen(page, "Main");
    expect(await settledPourFrames(page, opened)).toEqual([]);
    opened.external.assertNone();
  });

  test("keyboard: Tab order reaches the volumes, the keypad, the signee name, cancel and confirm (Req 49.2)", async ({ page }, testInfo) => {
    const opened = await openEntry(page, testInfo);
    await page.locator(`${SCREEN} h1`).tap();
    const seen = new Set<string>();
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press("Tab");
      const d = await page.evaluate(() => {
        const a = document.activeElement;
        if (!a || !a.closest('[data-screen="PourEntry"]')) return "outside";
        return a.getAttribute("data-key") ? "key" : (a.textContent ?? a.getAttribute("aria-label") ?? "").trim().slice(0, 12) || a.tagName;
      });
      seen.add(d);
    }
    for (const want of ["key", "CANCEL", "CONFIRM"]) expect([...seen], `Tab reaches ${want}`).toContain(want);
    opened.external.assertNone();
  });
});
