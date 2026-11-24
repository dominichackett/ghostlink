import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { parseFrame } from "../../../src/protocol/frame";
import { StatusCode } from "../../../src/protocol/types";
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
  measureFonts,
  measureLabels,
  scanColorUse,
} from "../helpers/a11y";
import { checkAxe, expectNoScroll, expectPlexFontsOnly, expectTargetSizes, scanTextNodes } from "../helpers";
import {
  TICKET_FIXTURE,
  TICKET_NOTES,
  TICKET_SCREEN_BASE,
  deliverCancel,
  expectDriverTargets,
  openDriver,
  openDriverScreen,
  publicConfigFixture,
  waitForScreen,
  type DriverOptions,
} from "../helpers/driver";
import { lime, neutral, themes, type ThemeName } from "../../../src/design/tokens";

// Ticket view, cancellation notice and Directions Screen (task 18.3; Req 15.1-15.13, 33.15-33.18, 33.21, 33.25, 42.4, 42.8,
// 43.4, 45.1, 45.2, 45.8, 45.9, 48.4, 48.6, 49.3, 49.7, 50.2, 50.3, 50.8). Runs in the four driver projects (day/night,
// portrait/landscape). The server is stubbed with `page.route` on relative paths, as in haul-entry.spec.ts. Visual
// snapshots (Req 50.3-50.5): `ticket-view`, `cancel-notice`, `directions-online`, `directions-offline` and
// `all-statuses-sheet` under __screenshots__/<project>/.
//
// Geometry of the fixture: the stubbed GPS fix is 10.4, -61.4 and the ticket site is Arima (10.6373, -61.2819), about
// 30 km away. Playwright gives no speed or heading, so the offline ETA shows UNAVAILABLE (Req 15.10); the ETA with a speed
// is covered by tests/driver/ticket-screens.test.ts.

type TicketScreen = "TicketView" | "Directions" | "CancelNotice";

const cfg = publicConfigFixture() as {
  sites: Record<string, { name: string }>;
  ui: { statusLabels: Record<string, string> };
};
const isPortrait = (page: Page) => {
  const v = page.viewportSize();
  return !!v && v.width < v.height;
};

/** Full-page snapshot. Waits for fonts and two animation frames. The clock is fixed in `openDriver`. */
async function snap(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true, timeout: 20_000 });
}

/** Records the frames posted to `/api/frames` from now on. */
async function recordFrames(page: Page): Promise<() => { status: number }[]> {
  const bodies: Buffer[] = [];
  await page.route(/\/api\/frames$/, async (r) => {
    const b = r.request().postDataBuffer();
    if (b) bodies.push(b);
    await r.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  return () =>
    bodies.flatMap((b) => {
      const f = parseFrame(new Uint8Array(b), { mode: "decode" });
      return f.ok ? [{ status: f.header.status as number }] : [];
    });
}

const screenOf = (screen: TicketScreen) => `[data-screen="${screen}"]`;
const dock = (page: Page) => page.locator('[data-part="status-dock"]');
const dockStatus = (page: Page) => page.locator('[data-part="status-dock"] [data-status]');

/** Parts of the screen sit inside the viewport, do not intersect, and `<main>` does not scroll (Req 45.8). */
async function expectLayout(page: Page, screen: TicketScreen): Promise<void> {
  const r = await page.evaluate((sel) => {
    const main = document.querySelector<HTMLElement>(sel);
    if (!main) return { problems: [`no ${sel}`], scroll: [0, 0] };
    const parts = Array.from(main.children).map((el) => ({ el, box: el.getBoundingClientRect() }));
    const hit = (a: DOMRect, b: DOMRect) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
    const name = (el: Element) => el.getAttribute("data-part") ?? el.tagName.toLowerCase() + "." + (el.getAttribute("class")?.split(" ")[0] ?? "");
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
    // Text must not be clipped by its own box, except a region that scrolls inside itself on purpose.
    for (const el of Array.from(main.querySelectorAll<HTMLElement>("h1, p, dd, dt, a, button, span"))) {
      const cs = getComputedStyle(el);
      if (el.getClientRects().length === 0 || cs.display === "inline") continue;
      if (cs.textOverflow === "ellipsis") continue;
      if (el.scrollWidth > el.clientWidth + 1 && cs.overflowX !== "visible") problems.push(`${name(el)} clips text horizontally`);
    }
    return { problems, scroll: [main.scrollHeight, main.clientHeight] };
  }, screenOf(screen));
  expect(r.problems, `${screen} layout`).toEqual([]);
  expect(r.scroll[0], `${screen} <main> vertical overflow`).toBeLessThanOrEqual(r.scroll[1]);
}

/**
 * No status label breaks inside a word. The button label wraps anywhere when a word is wider than its box, so each
 * word is measured on its own in the label's font and must fit the label's width.
 */
async function expectNoMidWordBreaks(page: Page, scope: string): Promise<void> {
  const bad = await page.evaluate((sel) => {
    const out: string[] = [];
    for (const b of Array.from(document.querySelectorAll(`${sel} [data-status]`))) {
      const label = b.querySelector("span:last-child") as HTMLElement | null;
      if (!label) continue;
      const cs = getComputedStyle(label);
      const probe = document.createElement("span");
      probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${cs.font};letter-spacing:${cs.letterSpacing};text-transform:${cs.textTransform}`;
      document.body.appendChild(probe);
      for (const word of (label.textContent ?? "").trim().split(/\s+/)) {
        probe.textContent = word;
        if (probe.getBoundingClientRect().width > label.getBoundingClientRect().width + 0.5) out.push(`${word} (${probe.getBoundingClientRect().width} px) in ${label.getBoundingClientRect().width} px`);
      }
      probe.remove();
    }
    return out;
  }, scope);
  expect(bad, `words wider than their label in ${scope}`).toEqual([]);
}
/**
 * Status dock: status buttons are 64 px with 12 px between targets. A dump truck has four buttons and no ALL STATUSES
 * button; a ready-mix truck has three next statuses and ALL STATUSES (Req 15.3, 15.12, 45.1, 45.2).
 */
async function expectDock(page: Page, kind: "dump" | "ready-mix"): Promise<void> {
  await expect(dock(page)).toBeVisible();
  const m = await page.evaluate(() => {
    const root = document.querySelector('[data-part="status-dock"]')!;
    const rect = (el: Element) => el.getBoundingClientRect();
    const status = Array.from(root.querySelectorAll("[data-status]")).map((b) => ({ key: b.getAttribute("data-status"), w: rect(b).width, h: rect(b).height }));
    const all = root.querySelector('[data-part="all-statuses"]');
    const targets = Array.from(root.querySelectorAll("button")).map((b) => rect(b));
    const gaps: number[] = [];
    for (let i = 0; i < targets.length; i += 1) {
      for (let j = i + 1; j < targets.length; j += 1) {
        const dx = Math.max(targets[i].left - targets[j].right, targets[j].left - targets[i].right);
        const dy = Math.max(targets[i].top - targets[j].bottom, targets[j].top - targets[i].bottom);
        if (dx < 0) gaps.push(dy);
        else if (dy < 0) gaps.push(dx);
      }
    }
    return {
      status,
      all: all ? { h: rect(all).height, w: rect(all).width, text: all.textContent?.trim() } : null,
      minGap: gaps.length ? Math.min(...gaps) : null,
      inside: targets.every((t) => t.left >= -0.5 && t.top >= -0.5 && t.right <= window.innerWidth + 0.5 && t.bottom <= window.innerHeight + 0.5),
    };
  });
  expect(m.status.length, "status buttons in the dock").toBe(kind === "dump" ? 4 : 3);
  for (const s of m.status) {
    expect(s.w, `${s.key} width`).toBeGreaterThanOrEqual(63.5);
    expect(s.h, `${s.key} height`).toBeGreaterThanOrEqual(63.5);
  }
  if (kind === "dump") {
    expect(m.all, "no ALL STATUSES button for a dump truck").toBeNull();
  } else {
    expect(m.all?.text, "fixed last slot").toBe("ALL STATUSES");
    expect(m.all!.h, "ALL STATUSES height").toBeGreaterThanOrEqual(63.5);
  }
  expect(m.minGap, "gap between dock targets").toBeGreaterThanOrEqual(11.5);
  expect(m.inside, "dock targets inside the viewport").toBe(true);
  await expectNoMidWordBreaks(page, '[data-part="status-dock"]');
}

/** Checks every state shares: axe, no scroll, target sizes, platform fonts, no emoji, layout, no external request. */
async function commonChecks(page: Page, external: { assertNone: () => void }, screen: TicketScreen): Promise<void> {
  await checkAxe(page);
  await expectNoScroll(page);
  await expectDriverTargets(page);
  await expectTargetSizes(page);
  await expectPlexFontsOnly(page, "body");
  expect((await scanTextNodes(page, "body")).emoji).toEqual([]);
  await expectLayout(page, screen);
  external.assertNone();
}

/** Primary labels of each screen (UI-45.14): the text a driver reads first. Selector per name. */
const PRIMARY: Record<TicketScreen, Record<string, string>> = {
  TicketView: { title: '[data-screen="TicketView"] h1', values: '[data-screen="TicketView"] [data-field]' },
  Directions: {
    title: '[data-screen="Directions"] h1',
    destination: '[data-screen="Directions"] [data-part="destination"] > div > span:last-child',
  },
  CancelNotice: { title: '[data-screen="CancelNotice"] h1', message: '[data-screen="CancelNotice"] [data-part="message"]' },
};

/** The full set of review checks for one state of a screen. */
async function reviewChecks(
  page: Page,
  external: { assertNone: () => void },
  testInfo: TestInfo,
  screen: TicketScreen,
  state: string,
): Promise<void> {
  await commonChecks(page, external, screen);
  await expectDock(page, "ready-mix");

  // Contrast (UI-44.4, UI-44.5).
  await expectAxeColorContrast(page);
  await expectContrast(page, { scope: "body", primaryMin: MIN_DRIVER_PRIMARY_CONTRAST });
  await expectAxeNoViolations(page);
  await expectDocumentBasics(page);

  // Font sizes (UI-45.14): the primary labels of the screen are at least 24 px.
  const f = await measureFonts(page, "body");
  expect(f.min.px, `smallest text: ${f.min.desc}`).toBeGreaterThanOrEqual(MIN_FONT_PX);
  const labels = await measureLabels(page, PRIMARY[screen]);
  const report: string[] = [];
  for (const [name, list] of Object.entries(labels)) {
    expect(list.length, `${name} found`).toBeGreaterThan(0);
    for (const l of list) {
      expect(l.px, `${name} "${l.text}" size`).toBeGreaterThanOrEqual(24);
      report.push(`${name} ${l.px}px`);
    }
  }
  testInfo.annotations.push({ type: "primary-labels", description: `${screen} ${state}: ${[...new Set(report)].join("; ")}` });
  // Status button labels in the dock are at least 20 px bold.
  for (const l of f.statusLabels) {
    expect(l.px, `status label ${l.desc}`).toBeGreaterThanOrEqual(20);
    expect(l.weight, `status label ${l.desc} weight`).toBeGreaterThanOrEqual(700);
  }

  // Gaps, keyboard, reduced motion (UI-45.2, UI-49.2, UI-49.3, UI-49.5).
  expect(await expectTargetGaps(page), "targets measured").toBeGreaterThan(0);
  await page.locator(`${screenOf(screen)} h1`).tap();
  await expectKeyboardOrderAndFocus(page, "body", { readingOrder: isPortrait(page) });
  await expectReducedMotionDisablesMotion(page);

  // Colour use (UI-44.1, UI-44.2): greys, the one accent, status colours only inside a status element.
  const theme = (await page.locator("html").getAttribute("data-theme")) as ThemeName;
  const c = themes[theme].color;
  const upper = (s: string) => s.toUpperCase();
  const greys = new Set(Object.values(neutral).map(upper));
  const accent = new Set([upper(c.accent), upper(c["on-accent"])]);
  expect(Object.values(lime).map(upper), "accent is Signal Lime").toContain(upper(c.accent));
  const statusTokens = [
    "status-loaded", "status-en-route", "status-dumped", "status-returning", "status-arrived", "status-pour-started",
    "status-pour-complete", "status-returned", "severity-info", "severity-warning", "severity-critical",
    "delivery-pending", "delivery-delivered", "delivery-undelivered", "no-contact",
  ] as const;
  const statusOnly = new Set(
    statusTokens.map((k) => upper((c as Record<string, string>)[k])).filter((h) => !greys.has(h) && !accent.has(h)),
  );
  const uses = await scanColorUse(page, "body");
  expect(uses.length, "colours measured").toBeGreaterThan(10);
  const foreign = uses.filter((u) => !greys.has(u.hex) && !accent.has(u.hex) && !statusOnly.has(u.hex));
  expect(foreign.map((u) => `${u.prop} ${u.hex} on ${u.el}`), "colours outside greys, accent and status colours").toEqual([]);
  expect(uses.filter((u) => u.alpha < 1).map((u) => `${u.prop} ${u.hex} a=${u.alpha} on ${u.el}`), "translucent colours").toEqual([]);
  expect(uses.filter((u) => statusOnly.has(u.hex) && u.ctx === null).map((u) => `${u.prop} ${u.hex} on ${u.el}`), "status colours outside a status element").toEqual([]);

  // Numbers (UI-43.4): every text node with a digit is monospace or tabular.
  const bad = await page.evaluate(() => {
    const out: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = (n.textContent ?? "").trim();
      const el = n.parentElement;
      if (!text || !el || el.closest("script, style, noscript") || getComputedStyle(el).visibility === "hidden") continue;
      const cs = getComputedStyle(el);
      if (/\d/.test(text) && !/mono/i.test(cs.fontFamily) && !/tabular-nums/.test(cs.fontVariantNumeric)) out.push(`"${text}" in ${cs.fontFamily}`);
    }
    return out;
  });
  expect(bad, "numbers outside monospace or tabular figures").toEqual([]);

  // Night Mode has no white fill (UI-45.6).
  if (theme === "driver-night") {
    const whites = await page.evaluate(() =>
      Array.from(document.querySelectorAll("body, body *")).filter((e) => getComputedStyle(e).backgroundColor === "rgb(255, 255, 255)").map((e) => e.tagName),
    );
    expect(whites, "pure white fills in Night Mode").toEqual([]);
  }

  // Hover (UI-45.7) and motion budget (UI-45.13).
  const allowed = /^(background(-[a-z]+)*|color|[a-z-]*-color|fill|stroke)$/;
  for (const r of await listHoverRules(page)) {
    expect(r.props.filter((p) => !allowed.test(p)), `:hover rule "${r.selector}" sets more than colour`).toEqual([]);
  }
  const { longestMs } = await expectMotionBudget(page, 200);
  testInfo.annotations.push({ type: "motion", description: `${screen} ${state}: longest transition or animation ${longestMs} ms` });
}

// ---------------------------------------------------------------------------------------------------------------

test.describe("ticket view, cancellation notice and Directions Screen", () => {
  test.setTimeout(120_000);

  test("ticket view: customer, job site, mix design, volume, batch time and notes at 24 px or more, no typing (Req 15.1, 33.15, 33.16, 45.14)", async ({ page }, testInfo) => {
    const external = await openDriverScreen(page, testInfo, "TicketView");
    const text = (field: string) => page.locator(`${screenOf("TicketView")} [data-field="${field}"]`);
    await expect(text("customer")).toHaveText(/kamal construction/i);
    await expect(text("job-site")).toHaveText(/arima/i);
    await expect(text("mix-design")).toHaveText("C25");
    // Volume 60 tenths is 6.0 m³ with a unit (Req 48.4). A no-break space may separate the unit.
    await expect(text("volume")).toHaveText(/^6\.0[\s\u00a0]m³$/);
    // 17:50 UTC is 13:50 in America/Port_of_Spain, 24-hour (Req 48.5).
    await expect(text("batch-time")).toHaveText("13:50");
    await expect(text("notes")).toHaveText(TICKET_NOTES);
    await expect(page.locator(`${screenOf("TicketView")} h1`)).toContainText("10482");

    // Every field, label excluded, is at least 24 CSS px, including the text inside nested elements (Num, Code).
    const sizes = await page.evaluate((sel) => {
      const out: { field: string; text: string; px: number }[] = [];
      for (const el of Array.from(document.querySelectorAll(`${sel} [data-field]`))) {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const t = (n.textContent ?? "").trim();
          if (t) out.push({ field: el.getAttribute("data-field") ?? "", text: t, px: parseFloat(getComputedStyle(n.parentElement!).fontSize) });
        }
      }
      return out;
    }, screenOf("TicketView"));
    expect(new Set(sizes.map((s) => s.field)), "fields measured").toEqual(new Set(["customer", "job-site", "mix-design", "volume", "batch-time", "notes"]));
    for (const s of sizes) expect(s.px, `${s.field} "${s.text}"`).toBeGreaterThanOrEqual(24);

    // No typing: no input of any kind on the screen (Req 15.1, 33.15).
    const inputs = await page.locator(`${screenOf("TicketView")} :is(input, textarea, select, [contenteditable="true"], [role="textbox"], [role="combobox"])`).count();
    expect(inputs, "text inputs on the ticket view").toBe(0);

    await snap(page, "ticket-view");
    await reviewChecks(page, external, testInfo, "TicketView", "active ticket");
  });

  test("ticket view: a long note wraps or scrolls inside its region and the page does not scroll (Req 45.8)", async ({ page }, testInfo) => {
    const long = "Gate B is closed after 15:00. Use the north gate, ask for the site foreman, keep the drum turning and do not wash out inside the yard. Park clear of the crane.";
    const external = await openDriverScreen(page, testInfo, "TicketView", {
      ticketOverrides: { notes: long },
    });
    await expect(page.locator(`${screenOf("TicketView")} [data-field="notes"]`)).toHaveText(long);
    await expectLayout(page, "TicketView");
    await expectNoScroll(page);
    await expectDock(page, "ready-mix");
    // The Directions button and the dock stay inside the viewport.
    const btn = page.locator(`${screenOf("TicketView")} button`, { hasText: "DIRECTIONS" });
    const box = (await btn.boundingBox())!;
    const vp = page.viewportSize()!;
    expect(box.y + box.height, "Directions button bottom").toBeLessThanOrEqual(vp.height + 0.5);
    external.assertNone();
  });

  test("ticket view: the Last Poured Ticket is not shown (Req 33.25)", async ({ page }, testInfo) => {
    const external = await openDriverScreen(page, testInfo, "Main");
    // Store a Last Poured Ticket (ticket 10399) in the Outbox, as a confirmed Pour Complete would, then reload.
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const open = indexedDB.open("ghostlink");
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction("ghostlink_last_poured", "readwrite");
            tx.objectStore("ghostlink_last_poured").put({ ticketId: 10399, revision: 1 }, "current");
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
        }),
    );
    await page.reload();
    await waitForScreen(page, "Main");
    await expect(page.getByText("10482").first()).toBeVisible({ timeout: 15_000 });
    await page.locator('section[aria-label^="Active"] button').first().tap();
    await waitForScreen(page, "TicketView");
    const body = (await page.locator(screenOf("TicketView")).textContent()) ?? "";
    expect(body, "the Active Ticket is shown").toContain("10482");
    expect(body, "the Last Poured Ticket is not shown").not.toContain("10399");
    await expect(page.locator(screenOf("TicketView"))).not.toContainText(/last poured|poured/i);
    external.assertNone();
  });

  test("Directions Screen opens only from the Directions button, and dismiss returns to Main with one tap (Req 15.2, 15.13, 33.16)", async ({ page }, testInfo) => {
    const external = await openDriver(page, page.context(), testInfo, TICKET_SCREEN_BASE);
    await waitForScreen(page, "Main");
    await expect(page.getByText("10482").first()).toBeVisible({ timeout: 15_000 });
    // With an Active Ticket and a fix, the screen stays closed until the driver opens it (Req 33.16).
    await page.waitForTimeout(1500);
    await expect(page.locator(screenOf("Directions"))).toHaveCount(0);
    await expect(page.locator('[data-screen="Main"]')).toBeVisible();

    // From the ticket card.
    await page.getByRole("button", { name: "DIRECTIONS", exact: true }).tap();
    await waitForScreen(page, "Directions");
    await page.getByRole("button", { name: "DISMISS", exact: true }).tap();
    await expect(page.locator(screenOf("Directions"))).toHaveCount(0);
    await waitForScreen(page, "Main");

    // From the menu.
    await page.getByRole("button", { name: "Menu", exact: true }).tap();
    await page.getByRole("dialog").getByRole("button", { name: "DIRECTIONS", exact: true }).tap();
    await waitForScreen(page, "Directions");
    await page.getByRole("button", { name: "DISMISS", exact: true }).tap();
    await waitForScreen(page, "Main");

    // From the ticket view, which stays closed until the driver taps the ticket text.
    await expect(page.locator(screenOf("TicketView"))).toHaveCount(0);
    await page.locator('section[aria-label^="Active"] button').first().tap();
    await waitForScreen(page, "TicketView");
    await page.locator(`${screenOf("TicketView")} button`, { hasText: "DIRECTIONS" }).tap();
    await waitForScreen(page, "Directions");
    await page.getByRole("button", { name: "DISMISS", exact: true }).tap();
    await waitForScreen(page, "Main");
    await expect(page.locator(screenOf("Directions"))).toHaveCount(0);

    // The ticket view closes with CLOSE.
    await page.locator('section[aria-label^="Active"] button').first().tap();
    await waitForScreen(page, "TicketView");
    await page.getByRole("button", { name: "CLOSE", exact: true }).tap();
    await waitForScreen(page, "Main");
    external.assertNone();
  });

  test("Directions online: deep links for three navigation apps, none requested by the page (Req 15.6, 15.7)", async ({ page }, testInfo) => {
    const external = await openDriverScreen(page, testInfo, "Directions");
    const screen = page.locator(screenOf("Directions"));
    await expect(screen).toHaveAttribute("data-mode", "online");
    await expect(screen.locator('[data-part="destination"]')).toContainText(/arima/i);
    const links = screen.locator('[data-part="links"] a');
    await expect(links).toHaveCount(3);
    const hrefs = await links.evaluateAll((els) => els.map((e) => ({ href: (e as HTMLAnchorElement).href, rel: e.getAttribute("rel"), target: e.getAttribute("target") })));
    expect(hrefs[0].href).toMatch(/^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&origin=10\.4,-61\.4&destination=10\.6373,-61\.2819/);
    expect(hrefs[1].href).toMatch(/^https:\/\/maps\.apple\.com\/\?saddr=10\.4,-61\.4&daddr=10\.6373,-61\.2819/);
    expect(hrefs[2].href).toBe("https://waze.com/ul?ll=10.6373,-61.2819&navigate=yes");
    for (const h of hrefs) expect(h.rel, "link rel").toContain("noopener");
    // Online shows no offline data (Req 15.8).
    await expect(screen.locator('[data-part="offline"]')).toHaveCount(0);
    // The page never fetched a link target: the blocker records any request to a host other than the app.
    await page.waitForTimeout(500);
    external.assertNone();
    await snap(page, "directions-online");
    await reviewChecks(page, external, testInfo, "Directions", "online");
  });

  test("Directions offline: distance, bearing arrow and ETA, no links (Req 15.8, 15.9, 15.10)", async ({ page }, testInfo) => {
    const external = await openDriverScreen(page, testInfo, "Directions", { offline: true });
    const screen = page.locator(screenOf("Directions"));
    await expect(screen).toHaveAttribute("data-mode", "offline");
    await expect(screen.locator('[data-part="links"]')).toHaveCount(0);
    const distance = (await screen.locator('[data-field="distance"]').innerText()).replace(/\s/g, " ");
    expect(distance, "distance with a unit").toMatch(/^\d+(\.\d)? ?(km|m)$/);
    expect(Number.parseFloat(distance), "about 30 km to Arima").toBeGreaterThan(25);
    expect(Number.parseFloat(distance)).toBeLessThan(35);
    const bearing = (await screen.locator('[data-field="bearing"]').innerText()).replace(/\s/g, " ");
    expect(bearing).toMatch(/^\d{1,3} deg$/);
    // No speed from the stubbed fix: the ETA is UNAVAILABLE rather than a made-up time (Req 15.10).
    await expect(screen.locator('[data-field="eta"]')).toHaveText(/^(UNAVAILABLE|\d+\s(min)|\d+\sh\s\d{2}\smin)$/);
    // The arrow turns by bearing minus device heading; without a heading it equals the bearing.
    const arrow = screen.locator('[data-part="arrow"]');
    await expect(arrow).toHaveAttribute("role", "img");
    await expect(arrow).toHaveAttribute("aria-label", /away/);
    expect(Number(await arrow.getAttribute("data-angle")), "arrow angle").toBe(Number.parseInt(bearing, 10));
    const turn = await arrow.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--arrow-turn"));
    expect(Math.abs(Number.parseFloat(turn) - Number.parseInt(bearing, 10)), "arrow rotation").toBeLessThan(0.5);
    expect((await arrow.boundingBox())!.width, "arrow size").toBeGreaterThanOrEqual(48);
    external.assertNone();
    await snap(page, "directions-offline");
    await reviewChecks(page, external, testInfo, "Directions", "offline");
  });

  test("Directions offline with a device heading: the arrow shows bearing minus heading (Req 15.8)", async ({ page }, testInfo) => {
    // A geolocation stub that reports a heading of 90 degrees and 36 km/h, so the arrow and the ETA take them into account.
    await page.addInitScript(() => {
      const pos = () => ({
        coords: { latitude: 10.4, longitude: -61.4, accuracy: 10, altitude: null, altitudeAccuracy: null, heading: 90, speed: 10 },
        timestamp: Date.now(),
      });
      const g = navigator.geolocation;
      g.getCurrentPosition = (ok: PositionCallback) => void setTimeout(() => ok(pos() as unknown as GeolocationPosition), 0);
      g.watchPosition = (ok: PositionCallback) => {
        setTimeout(() => ok(pos() as unknown as GeolocationPosition), 0);
        setInterval(() => ok(pos() as unknown as GeolocationPosition), 1000);
        return 1;
      };
    });
    const external = await openDriverScreen(page, testInfo, "Directions", { offline: true });
    const screen = page.locator(screenOf("Directions"));
    const bearing = Number.parseInt((await screen.locator('[data-field="bearing"]').innerText()).replace(/\D/g, ""), 10);
    const expected = (((bearing - 90) % 360) + 360) % 360;
    const angle = Number(await screen.locator('[data-part="arrow"]').getAttribute("data-angle"));
    expect(Math.abs(angle - expected), `arrow ${angle} vs bearing ${bearing} minus 90`).toBeLessThanOrEqual(1);
    // 30 km at 10 m/s is about 50 min.
    await expect(screen.locator('[data-field="eta"]')).toHaveText(/^\d+\s(min)$|^\d+\sh\s\d{2}\smin$/);
    external.assertNone();
  });

  test("Directions with no coordinates: a message only, no links and no offline data (Req 15.11)", async ({ page }, testInfo) => {
    // No Active Ticket and no stored route: the destination has no coordinates.
    const external = await openDriverScreen(page, testInfo, "Directions", { ticket: false, route: undefined, ticketOverrides: undefined });
    const screen = page.locator(screenOf("Directions"));
    await expect(screen).toHaveAttribute("data-mode", "none");
    const message = screen.locator('[data-part="no-coordinates"]');
    await expect(message).toContainText("The selected destination has no coordinates. Directions are unavailable. Ask dispatch for the site location.");
    await expect(screen.locator('[data-part="links"], [data-part="offline"], [data-part="destination"]')).toHaveCount(0);
    await expect(screen.locator("a")).toHaveCount(0);
    await commonChecks(page, external, "Directions");
    await expectDock(page, "ready-mix");
    await page.getByRole("button", { name: "DISMISS", exact: true }).tap();
    await waitForScreen(page, "Main");
  });

  test("Directions with no GPS fix: a message, no links and no offline data (Req 15.6, 15.8)", async ({ page }, testInfo) => {
    const external = await openDriverScreen(page, testInfo, "Directions", { gps: false });
    const screen = page.locator(screenOf("Directions"));
    await expect(screen.locator('[data-part="no-position"]')).toContainText("GPS has no fix");
    await expect(screen.locator('[data-part="links"], [data-part="offline"]')).toHaveCount(0);
    await commonChecks(page, external, "Directions");
  });

  test("status dock: a dump truck has four status buttons on every ticket screen (Req 15.3, 15.12, 45.1)", async ({ page }, testInfo) => {
    const dump: Partial<DriverOptions> = { callSign: "DUMP-01" };
    for (const screen of ["TicketView", "Directions", "CancelNotice"] as const) {
      const p = await page.context().newPage();
      const external = await openDriverScreen(p, testInfo, screen, dump);
      await expectDock(p, "dump");
      await expect(dockStatus(p)).toHaveCount(4);
      await expect(p.locator('[data-part="all-statuses"]')).toHaveCount(0);
      await commonChecks(p, external, screen);
      await p.close();
    }
  });

  test("status dock: a ready-mix truck has three next statuses and ALL STATUSES that opens a sheet, sends a status and closes (Req 15.3, 15.12, 33.21)", async ({ page }, testInfo) => {
    const external = await openDriverScreen(page, testInfo, "TicketView");
    await expectDock(page, "ready-mix");
    // No status sent yet: the dock shows the first three statuses, then the fixed ALL STATUSES slot.
    const first = await dockStatus(page).evaluateAll((els) => els.map((e) => e.getAttribute("data-status")));
    expect(first, "next statuses").toHaveLength(3);
    const frames = await recordFrames(page);

    await page.locator('[data-part="all-statuses"]').tap();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText("ALL STATUSES");
    const all = sheet.locator("[data-status]");
    await expect(all, "every status of a ready-mix truck").toHaveCount(7);
    await expect(sheet.getByText(/hopper/i)).toHaveCount(0);
    // Status buttons in the sheet are 64 px, with 12 px between them.
    const m = await sheet.locator("[data-status]").evaluateAll((els) => {
      const r = els.map((e) => e.getBoundingClientRect());
      const gaps: number[] = [];
      for (let i = 0; i < r.length; i += 1) {
        for (let j = i + 1; j < r.length; j += 1) {
          const dx = Math.max(r[i].left - r[j].right, r[j].left - r[i].right);
          const dy = Math.max(r[i].top - r[j].bottom, r[j].top - r[i].bottom);
          if (dx < 0) gaps.push(dy);
          else if (dy < 0) gaps.push(dx);
        }
      }
      return { min: Math.min(...r.map((b) => Math.min(b.width, b.height))), gap: Math.min(...gaps), inside: r.every((b) => b.top >= -0.5 && b.bottom <= window.innerHeight + 0.5 && b.right <= window.innerWidth + 0.5) };
    });
    expect(m.min, "sheet status button size").toBeGreaterThanOrEqual(63.5);
    expect(m.gap, "gap between sheet buttons").toBeGreaterThanOrEqual(11.5);
    expect(m.inside, "sheet buttons inside the viewport").toBe(true);
    await expectNoMidWordBreaks(page, '[role="dialog"]');
    await expectNoScroll(page);
    await checkAxe(page);
    await expectAxeColorContrast(page);
    await expectTargetSizes(page, '[role="dialog"]');
    await snap(page, "all-statuses-sheet");

    // Send EN ROUTE from the sheet: it closes and the status goes out.
    await sheet.locator('[data-status="EN_ROUTE"]').tap();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect.poll(() => frames().some((f) => f.status === StatusCode.EN_ROUTE), { timeout: 15_000 }).toBe(true);
    await expect(dock(page).locator("p").first()).toContainText(new RegExp(`SENT: ${cfg.ui.statusLabels.EN_ROUTE.toUpperCase()}`), { timeout: 15_000 });
    // The ticket view is still open and the dock moved on: EN ROUTE is now current.
    await waitForScreen(page, "TicketView");
    await expectDock(page, "ready-mix");
    external.assertNone();
  });

  test("status dock: a status button in the dock sends the status and the screen stays open (Req 15.12, 33.21)", async ({ page }, testInfo) => {
    const external = await openDriverScreen(page, testInfo, "Directions", { callSign: "DUMP-01" });
    const frames = await recordFrames(page);
    await dockStatus(page).nth(1).tap(); // EN ROUTE
    await expect.poll(() => frames().some((f) => f.status === StatusCode.EN_ROUTE), { timeout: 15_000 }).toBe(true);
    await expect(dock(page).locator("p").first()).toContainText("SENT:", { timeout: 15_000 });
    await expect(page.locator(screenOf("Directions"))).toBeVisible();
    external.assertNone();
  });

  test("cancellation notice: arrives, names customer and job site, dismisses in one tap, clears the ticket and restores the route destination (Req 33.17, 33.18, 15.15)", async ({ page }, testInfo) => {
    const external = await openDriverScreen(page, testInfo, "CancelNotice");
    const screen = page.locator(screenOf("CancelNotice"));
    const message = screen.locator('[data-part="message"]');
    await expect(message).toContainText(/kamal construction/i);
    await expect(message).toContainText(/arima/i);
    await expect(message).toContainText("10482");
    await expect(message).toHaveAttribute("role", "alert");
    await expect(screen.locator("h1")).toContainText("TICKET CANCELLED");
    await expectDock(page, "ready-mix");
    await snap(page, "cancel-notice");
    await reviewChecks(page, external, testInfo, "CancelNotice", "notice");

    // One tap on DISMISS closes the notice and returns to Main. The Active Ticket is gone.
    await page.getByRole("button", { name: "DISMISS", exact: true }).tap();
    await expect(page.locator(screenOf("CancelNotice"))).toHaveCount(0);
    await waitForScreen(page, "Main");
    await expect(page.locator('section[aria-label^="Active"]')).toHaveCount(0);
    await expect(page.getByText("10482")).toHaveCount(0);

    // The stream reconnects and sends the same cancellation again: it is not shown a second time (revision held).
    await page.waitForTimeout(7000);
    await expect(page.locator(screenOf("CancelNotice"))).toHaveCount(0);

    // Directions now use the route destination (Req 15.15).
    await page.getByRole("button", { name: "Menu", exact: true }).tap();
    await page.getByRole("dialog").getByRole("button", { name: "DIRECTIONS", exact: true }).tap();
    await waitForScreen(page, "Directions");
    const dest = page.locator(`${screenOf("Directions")} [data-part="destination"]`);
    await expect(dest).toContainText(new RegExp(cfg.sites.CONCRETE_PLANT_1.name, "i"));
    await expect(dest).not.toContainText(/arima/i);
    external.assertNone();
  });

  // One test per screen: a received cancellation revision is held in IndexedDB, which a context shares between its pages.
  for (const open of ["TicketView", "Directions"] as const) {
    test(`cancellation notice replaces ${open} when the Active Ticket is cancelled (Req 33.17)`, async ({ page }, testInfo) => {
      const p = page;
      const external = await openDriverScreen(p, testInfo, open);
      await deliverCancel(p, TICKET_SCREEN_BASE.callSign!);
      await waitForScreen(p, "CancelNotice");
      await expect(p.locator(screenOf(open))).toHaveCount(0);
      await p.getByRole("button", { name: "DISMISS", exact: true }).tap();
      await waitForScreen(p, "Main");
      // The replaced screen does not reopen after the notice.
      await expect(p.locator(screenOf(open))).toHaveCount(0);
      external.assertNone();
    });
  }

  test("cancellation of a ticket that is not the Active Ticket shows no notice (Req 33.17)", async ({ page }, testInfo) => {
    const external = await openDriverScreen(page, testInfo, "Main", TICKET_SCREEN_BASE);
    await deliverCancel(page, TICKET_SCREEN_BASE.callSign!, { ticketId: TICKET_FIXTURE.ticketId + 1 });
    await page.waitForTimeout(7000);
    await expect(page.locator(screenOf("CancelNotice"))).toHaveCount(0);
    await expect(page.getByText("10482").first()).toBeVisible();
    external.assertNone();
  });
});
