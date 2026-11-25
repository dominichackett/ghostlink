import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type TestInfo } from "@playwright/test";

// Shared Playwright helpers (Req 42.2, 42.4, 42.10, 42.11, 43.4, 49.7, 50.3-50.5, 50.8, 50.9).

export type ThemeName = "driver-day" | "driver-night" | "dash-dark" | "dash-light";

export const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"];
export const ALLOWED_FONTS = ["IBM Plex Sans", "IBM Plex Mono"];
export const MIN_TARGET_PX = 44;
export const MIN_STATUS_TARGET_PX = 64;

/** Theme assigned to the running Playwright project in `playwright.config.ts`. */
export function themeFor(testInfo: TestInfo): ThemeName {
  return testInfo.project.metadata.theme as ThemeName;
}

/** Sets `data-theme` on `<html>` and stores the choice for the app's head script. */
export async function setTheme(page: Page, theme: ThemeName): Promise<void> {
  await page.evaluate((t) => {
    document.documentElement.setAttribute("data-theme", t);
    const key = t.startsWith("driver") ? "ghostlink_theme_mode" : "ghostlink_dash_theme";
    const value = t === "driver-day" ? "day" : t === "driver-night" ? "night" : t;
    try {
      localStorage.setItem(key, value);
    } catch {
      /* storage unavailable */
    }
  }, theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}


/**
 * Moves the pointer to the top-left corner of the viewport, where no row, button or table can be under it. A click that
 * opened a dialog leaves the pointer over the dialog, and a row under it takes its hover colour into the screenshot.
 * Call it before every `toHaveScreenshot` of a page that was clicked.
 */
export async function parkMouse(page: Page): Promise<void> {
  await page.mouse.move(0, 0);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
}

/** Runs axe-core and fails on any `serious` or `critical` violation. */
export async function checkAxe(page: Page, options: { exclude?: string[] } = {}): Promise<void> {
  let builder = new AxeBuilder({ page }).withTags(AXE_TAGS);
  for (const selector of options.exclude ?? []) builder = builder.exclude(selector);
  const { violations } = await builder.analyze();
  const blocking = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(
    blocking.map((v) => `${v.impact}: ${v.id} (${v.nodes.length} nodes) ${v.helpUrl}`),
    "axe serious or critical violations",
  ).toEqual([]);
}

/** The document must not scroll in either axis (Req 50.8). */
export async function expectNoScroll(page: Page): Promise<void> {
  const m = await page.evaluate(() => {
    const el = document.documentElement;
    return {
      sw: el.scrollWidth,
      cw: el.clientWidth,
      sh: el.scrollHeight,
      ch: el.clientHeight,
    };
  });
  expect(m.sw, "horizontal overflow").toBeLessThanOrEqual(m.cw);
  expect(m.sh, "vertical overflow").toBeLessThanOrEqual(m.ch);
}

/**
 * Interactive elements must be at least 44 px square, and `[data-status-button]`
 * at least 64 px (Req 42.2, 42.4). Elements with `data-target-exempt` are skipped.
 */
export async function expectTargetSizes(page: Page, scope = "body"): Promise<void> {
  const small = await page.evaluate(
    ({ scopeSel, min, minStatus }) => {
      const sel =
        'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="menuitem"], [role="switch"], [data-status-button]';
      const out: string[] = [];
      document.querySelectorAll(`${scopeSel} :is(${sel})`).forEach((node) => {
        const el = node as HTMLElement;
        if (el.closest("[data-target-exempt]")) return;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return;
        const need = el.hasAttribute("data-status-button") ? minStatus : min;
        if (r.width < need || r.height < need) {
          const id = el.id ? `#${el.id}` : "";
          out.push(`${el.tagName.toLowerCase()}${id} ${Math.round(r.width)}x${Math.round(r.height)} < ${need}`);
        }
      });
      return out;
    },
    { scopeSel: scope, min: MIN_TARGET_PX, minStatus: MIN_STATUS_TARGET_PX },
  );
  expect(small, "targets below minimum size").toEqual([]);
}

/** Elements whose computed `backdrop-filter` is not `none` (Req 43.4). */
export async function scanComputedStyles(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    document.querySelectorAll("*").forEach((el) => {
      const cs = getComputedStyle(el);
      const bf = cs.getPropertyValue("backdrop-filter") || cs.getPropertyValue("-webkit-backdrop-filter");
      if (bf && bf !== "none") out.push(`${el.tagName.toLowerCase()}: ${bf}`);
    });
    return out;
  });
}

export interface TextNodeScan {
  emoji: string[];
  /** Text nodes with digits whose font is neither monospace nor `tabular-nums`. */
  proportionalDigits: string[];
}

/** Scans text nodes for emoji and for digits outside monospace or tabular-nums (Req 49.7, 42.10). */
export async function scanTextNodes(page: Page, scope = "body"): Promise<TextNodeScan> {
  return page.evaluate((scopeSel) => {
    const emojiRe = /\p{Extended_Pictographic}/u;
    const out: TextNodeScan = { emoji: [], proportionalDigits: [] };
    const root = document.querySelector(scopeSel);
    if (!root) return out;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = (n.textContent ?? "").trim();
      const parent = n.parentElement;
      if (!text || !parent) continue;
      if (parent.closest("script, style, noscript, [data-num-exempt]")) continue;
      // (c), (r) and TM are Extended_Pictographic but plain text symbols unless followed by the emoji selector. The
      // map attribution "© OpenStreetMap contributors" is required by the licence (Req 47.1).
      if (emojiRe.test(text.replace(/[\u00A9\u00AE\u2122](?!\uFE0F)/gu, ""))) out.emoji.push(text);
      if (/\d/.test(text)) {
        const cs = getComputedStyle(parent);
        const mono = /mono|monospace/i.test(cs.fontFamily);
        const tabular = /tabular-nums/.test(cs.fontVariantNumeric);
        if (!mono && !tabular) out.proportionalDigits.push(text);
      }
    }
    return out;
  }, scope);
}

/** Platform fonts used to render a node, via CDP `CSS.getPlatformFontsForNode`. */
export async function platformFonts(page: Page, selector = "body"): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
    const { nodeIds } = await cdp.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector: `${selector}, ${selector} *` });
    const families = new Set<string>();
    for (const nodeId of nodeIds) {
      try {
        const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
        for (const f of fonts) if (f.glyphCount > 0) families.add(f.familyName);
      } catch {
        // The node was removed or replaced since the query (React re-render). Skip it.
      }
    }
    return [...families];
  } finally {
    await cdp.detach();
  }
}

/** Asserts every rendered platform font is IBM Plex Sans or IBM Plex Mono (Req 42.11). */
export async function expectPlexFontsOnly(page: Page, selector = "body"): Promise<void> {
  const fonts = await platformFonts(page, selector);
  // Chromium reports weight variants as separate families, for example "IBM Plex Sans SemiBold".
  const bad = fonts.filter((f) => !ALLOWED_FONTS.some((a) => f === a || f.startsWith(`${a} `)));
  expect(bad, "platform fonts other than IBM Plex").toEqual([]);
}

/**
 * Records requests to any host other than the GhostLink server (Req 50.9).
 * Call `assertNone()` at the end of the test.
 */
export async function blockExternalRequests(
  page: Page,
  baseURL: string = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${process.env.E2E_PORT ?? 3100}`,
): Promise<{ blocked: string[]; assertNone: () => void }> {
  const blocked: string[] = [];
  const baseHost = new URL(baseURL).host;
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    const local = ["data:", "blob:", "about:"].includes(url.protocol) || url.host === baseHost;
    if (local) return route.continue();
    blocked.push(route.request().url());
    return route.abort("blockedbyclient");
  });
  return {
    blocked,
    assertNone: () => expect(blocked, "requests to hosts other than the GhostLink server").toEqual([]),
  };
}

/**
 * Overlap guard for map controls: every "Map controls" group must sit inside its map container
 * (`[data-map-frame]`). Controls are absolutely positioned, so without a positioned container they
 * land at the page's top-left and cover other content.
 */
export async function expectMapControlsInsideMap(page: Page): Promise<void> {
  const result = await page.evaluate(() => {
    const groups = Array.from(document.querySelectorAll('[role="group"][aria-label="Map controls"]'));
    const problems: string[] = [];
    groups.forEach((g, i) => {
      const frame = g.closest("[data-map-frame]");
      if (!frame) {
        problems.push(`map controls ${i} have no [data-map-frame] container`);
        return;
      }
      const f = frame.getBoundingClientRect();
      const outside = [g, ...Array.from(g.querySelectorAll("button"))].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.left < f.left - 0.5 || r.top < f.top - 0.5 || r.right > f.right + 0.5 || r.bottom > f.bottom + 0.5;
      });
      if (outside.length > 0) problems.push(`map controls ${i} extend outside their map container`);
    });
    return { count: groups.length, problems };
  });
  expect(result.count, "map controls on the page").toBeGreaterThan(0);
  expect(result.problems, "map control placement").toEqual([]);
}

/**
 * Overlap guard for type samples: each `[data-size]` sample must use its token line-height, and its
 * rendered lines must be at least one line-height apart, so a wrapped second line never draws over
 * the first. The sample height must equal lines times line-height.
 */
export async function expectTypeSamplesIntact(page: Page, scope = "section[aria-labelledby=sg-tokens]"): Promise<void> {
  const result = await page.evaluate((scopeSel) => {
    const problems: string[] = [];
    const probe = document.createElement("div");
    probe.style.position = "absolute";
    probe.style.visibility = "hidden";
    document.body.appendChild(probe);
    const samples = Array.from(document.querySelectorAll<HTMLElement>(`${scopeSel} [data-size]`));
    for (const el of samples) {
      const key = el.dataset.size ?? "";
      probe.style.height = `var(--text-${key}-lh)`;
      const lh = probe.getBoundingClientRect().height;
      const label = `--text-${key} "${(el.textContent ?? "").trim().slice(0, 30)}"`;
      const computed = parseFloat(getComputedStyle(el).lineHeight);
      if (Math.abs(computed - lh) > 0.5) {
        problems.push(`${label} line-height ${computed} px, token ${lh} px`);
        continue;
      }
      const range = document.createRange();
      range.selectNodeContents(el);
      const mids = Array.from(range.getClientRects())
        .filter((r) => r.width > 0)
        .map((r) => (r.top + r.bottom) / 2)
        .sort((a, b) => a - b);
      const lines: number[] = [];
      for (const m of mids) {
        if (lines.length === 0 || m - lines[lines.length - 1] > lh / 2) lines.push(m);
      }
      for (let i = 1; i < lines.length; i += 1) {
        if (lines[i] - lines[i - 1] < lh - 1) problems.push(`${label} lines ${i - 1} and ${i} overlap`);
      }
      const h = el.getBoundingClientRect().height;
      if (Math.abs(h - lines.length * lh) > 1) {
        problems.push(`${label} height ${h} px for ${lines.length} line(s) of ${lh} px`);
      }
      // The row must contain the sample, and the next row must start below it.
      const row = el.parentElement;
      const next = row?.nextElementSibling;
      if (row && el.getBoundingClientRect().bottom > row.getBoundingClientRect().bottom + 0.5) {
        problems.push(`${label} extends below its row`);
      }
      if (row && next && next.getBoundingClientRect().top < row.getBoundingClientRect().bottom - 0.5) {
        problems.push(`${label} row overlaps the next element`);
      }
    }
    probe.remove();
    return { count: samples.length, problems };
  }, scope);
  expect(result.count, "type samples").toBeGreaterThan(0);
  expect(result.problems, "type sample overlaps").toEqual([]);
}

/** Fails when the bounding boxes of any two marker labels in the Style Guide marker samples intersect. */
export async function expectMarkerLabelsApart(page: Page): Promise<void> {
  const overlaps = await page.evaluate(() => {
    const labels = Array.from(document.querySelectorAll('[data-map="on"] [role="img"] > span')).map((el) => ({
      text: el.textContent ?? "",
      box: el.getBoundingClientRect(),
    }));
    const found: string[] = [];
    for (let i = 0; i < labels.length; i++) {
      for (let j = i + 1; j < labels.length; j++) {
        const a = labels[i].box;
        const b = labels[j].box;
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
          found.push(`${labels[i].text} / ${labels[j].text}`);
        }
      }
    }
    return { count: labels.length, found };
  });
  expect(overlaps.count, "marker labels found").toBeGreaterThan(1);
  expect(overlaps.found, "overlapping marker labels").toEqual([]);
}
