import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { AXE_TAGS } from "./index";

// Reusable accessibility checks for Driver and Dashboard screens (Req 44.4, 44.5, 45.2, 49.1, 49.2, 49.3, 49.5, 49.6).
// Every check measures the rendered page (computed styles and geometry). No test exclusions: a failing node is a
// defect in the component, not in the check.
// The in-page code is a plain JavaScript string so that it is not rewritten by the TypeScript transform.

export const MIN_TEXT_CONTRAST = 4.5;
export const MIN_NON_TEXT_CONTRAST = 3;
export const MIN_DRIVER_PRIMARY_CONTRAST = 7;
export const MIN_FOCUS_WIDTH_PX = 2;
export const MIN_TARGET_GAP_PX = 12;
/** Smallest size of the type scale (`--text-xs`). No text may render below it. */
export const MIN_FONT_PX = 12;
export const MIN_STATUS_LABEL_PX = 20;

const LIB = String.raw`(() => {
  if (window.__a11y) return;
  const cv = document.createElement("canvas");
  cv.width = 1; cv.height = 1;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  const parse = (css) => {
    ctx.globalCompositeOperation = "copy";
    ctx.fillStyle = "rgba(0,0,0,0)";
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  };
  const over = (f, b) => {
    const a = f[3];
    return [f[0] * a + b[0] * (1 - a), f[1] * a + b[1] * (1 - a), f[2] * a + b[2] * (1 - a), 1];
  };
  const chan = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const lum = (c) => 0.2126 * chan(c[0]) + 0.7152 * chan(c[1]) + 0.0722 * chan(c[2]);
  const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const backdrop = (el, includeSelf) => {
    const layers = [];
    let image = false;
    for (let n = includeSelf ? el : el.parentElement; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      const c = parse(cs.backgroundColor);
      if (cs.backgroundImage !== "none") image = true;
      if (c[3] > 0) layers.push(c);
      if (c[3] >= 1) break;
    }
    let base = [255, 255, 255, 1];
    for (let i = layers.length - 1; i >= 0; i -= 1) base = over(layers[i], base);
    return { color: base, image };
  };
  const opacity = (el) => {
    let o = 1;
    for (let n = el; n; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity);
    return o;
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none";
  };
  const hiddenFromUser = (el) => !!el.closest('[aria-hidden="true"], [inert]');
  const describe = (el) => {
    const label = el.getAttribute("aria-label") || el.getAttribute("data-part") || (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 28);
    const role = el.getAttribute("role");
    return el.tagName.toLowerCase() + (role ? "[" + role + "]" : "") + ' "' + label + '"';
  };
  const FOCUSABLE = 'a[href], button, input:not([type="hidden"]), select, textarea, [tabindex]';
  const TARGETS = 'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [role="radio"], [role="switch"], [role="checkbox"]';
  const root = (scope) => document.querySelector(scope) || document.body;
  const focusables = (scope) =>
    Array.from(root(scope).querySelectorAll(FOCUSABLE)).filter(
      // A Radix roving-focus group (role=group or radiogroup, tabindex=0) hands focus to its current item at once, so it is no stop.
      (el) => el.tabIndex >= 0 && !el.disabled && visible(el) && !hiddenFromUser(el) && !(["group", "radiogroup"].includes(el.getAttribute("role")) && el.tagName === "DIV"),
    );
  const targets = (scope) =>
    Array.from(root(scope).querySelectorAll(TARGETS)).filter(
      (el) => !el.disabled && el.getAttribute("aria-disabled") !== "true" && visible(el) && !hiddenFromUser(el),
    );
  const outline = (el) => {
    const cs = getComputedStyle(el);
    return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) || 0, color: cs.outlineColor, offset: parseFloat(cs.outlineOffset) || 0 };
  };
  window.__a11y = { parse, over, ratio, backdrop, opacity, visible, hiddenFromUser, describe, focusables, targets, outline, base: new WeakMap() };
})();`;

/** Installs the in-page helpers. Safe to call more than once. */
export async function installA11yLib(page: Page): Promise<void> {
  await page.evaluate(LIB);
}

// ---------------------------------------------------------------------------------------------------------------
// Contrast (Req 44.4, 44.5)

export interface ContrastSample {
  kind: "text" | "control" | "icon";
  desc: string;
  ratio: number;
  need: number;
  /** Text only: true for text that is not the muted token colour and not disabled. */
  primary?: boolean;
  backgroundImage?: boolean;
}

/**
 * Contrast of every visible text node, every control boundary and every icon in `scope`.
 * Text is measured against the composited ancestor backgrounds. A control boundary is the larger of its border and
 * fill contrast against the surrounding surface (WCAG 1.4.11); a control with neither is identified by its text.
 */
export async function measureContrast(page: Page, scope = "body"): Promise<ContrastSample[]> {
  await installA11yLib(page);
  return page.evaluate((scopeSel) => {
    const L = (window as unknown as { __a11y: Record<string, (...a: unknown[]) => unknown> }).__a11y as unknown as {
      parse: (c: string) => number[];
      over: (f: number[], b: number[]) => number[];
      ratio: (a: number[], b: number[]) => number;
      backdrop: (el: Element, self: boolean) => { color: number[]; image: boolean };
      opacity: (el: Element) => number;
      visible: (el: Element) => boolean;
      hiddenFromUser: (el: Element) => boolean;
      describe: (el: Element) => string;
      targets: (scope: string) => Element[];
    };
    const out: ContrastSample[] = [];
    const root = document.querySelector(scopeSel) ?? document.body;
    const probe = document.createElement("span");
    probe.style.color = "var(--color-text-muted)";
    document.body.appendChild(probe);
    const muted = L.parse(getComputedStyle(probe).color);
    probe.remove();
    const same = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 1.5);

    const seen = new Set<Element>();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || seen.has(el) || !(n.textContent ?? "").trim()) continue;
      if (el.closest("script, style, noscript") || !L.visible(el) || L.hiddenFromUser(el)) continue;
      // Visually hidden text (a live region for assistive technology) has no visual contrast.
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue;
      seen.add(el);
      const cs = getComputedStyle(el);
      const fg = L.parse(cs.color);
      const rawColor = fg.slice();
      fg[3] *= L.opacity(el);
      const bg = L.backdrop(el, true);
      const disabled = !!el.closest(":disabled, [aria-disabled='true']");
      if (disabled) continue; // inactive controls are exempt (WCAG 1.4.3)
      out.push({
        kind: "text",
        desc: L.describe(el),
        ratio: L.ratio(L.over(fg, bg.color), bg.color),
        need: 4.5,
        primary: !same(rawColor, muted),
        backgroundImage: bg.image,
      });
    }

    for (const el of L.targets(scopeSel)) {
      const cs = getComputedStyle(el);
      const surround = L.backdrop(el, false).color;
      const candidates: number[] = [];
      const fill = L.parse(cs.backgroundColor);
      if (fill[3] > 0) candidates.push(L.ratio(L.over(fill, surround), surround));
      for (const side of ["Top", "Right", "Bottom", "Left"] as const) {
        const width = parseFloat(cs[`border${side}Width` as "borderTopWidth"]);
        const style = cs[`border${side}Style` as "borderTopStyle"];
        const c = L.parse(cs[`border${side}Color` as "borderTopColor"]);
        if (width > 0 && style !== "none" && c[3] > 0) candidates.push(L.ratio(L.over(c, surround), surround));
      }
      if (candidates.length > 0) {
        out.push({ kind: "control", desc: L.describe(el), ratio: Math.max(...candidates), need: 3 });
      }
    }

    for (const svg of Array.from(root.querySelectorAll("svg"))) {
      // Icons are `aria-hidden` themselves (the text beside them is the name) but still carry meaning by shape, so
      // only hiding by an ancestor (a modal's background) skips them.
      if (!L.visible(svg) || (svg.parentElement && L.hiddenFromUser(svg.parentElement))) continue;
      const cs = getComputedStyle(svg);
      const paint = cs.stroke !== "none" ? cs.stroke : cs.fill !== "none" ? cs.fill : null;
      if (!paint) continue;
      const c = L.parse(paint);
      c[3] *= L.opacity(svg);
      const bg = L.backdrop(svg, false).color;
      const label = svg.getAttribute("data-icon") ?? svg.parentElement?.getAttribute("aria-label") ?? svg.parentElement?.textContent?.trim().slice(0, 20) ?? "";
      out.push({ kind: "icon", desc: `svg in ${svg.parentElement?.tagName.toLowerCase()} "${label}"`, ratio: L.ratio(L.over(c, bg), bg), need: 3 });
    }
    return out;
  }, scope);
}

/** Text at 4.5:1, control boundaries and icons at 3:1; `primaryMin` (Driver: 7:1) for non-muted text and labels. */
export async function expectContrast(page: Page, opts: { scope?: string; primaryMin?: number } = {}): Promise<ContrastSample[]> {
  const samples = await measureContrast(page, opts.scope ?? "body");
  expect(samples.filter((s) => s.kind === "text").length, "text nodes measured").toBeGreaterThan(0);
  const failures: string[] = [];
  for (const s of samples) {
    const need = s.kind === "text" && s.primary && opts.primaryMin ? Math.max(s.need, opts.primaryMin) : s.need;
    if (s.ratio < need) failures.push(`${s.kind} ${s.desc}: ${s.ratio.toFixed(2)}:1 < ${need}:1${s.backgroundImage ? " (over an image)" : ""}`);
  }
  expect(failures, "contrast below the checklist thresholds").toEqual([]);
  return samples;
}

/** axe `color-contrast` (WCAG 1.4.3) on its own: zero violations of any impact. */
export async function expectAxeColorContrast(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze();
  expect(
    violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")} ${n.any[0]?.message ?? ""}`)),
    "axe color-contrast violations",
  ).toEqual([]);
}

/** axe with all WCAG 2.0 to 2.2 A and AA rules: zero violations of any impact (Req 49.1). */
export async function expectAxeNoViolations(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(
    violations.map((v) => `${v.impact}: ${v.id} (${v.nodes.length} nodes: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")})`),
    "axe violations of any impact",
  ).toEqual([]);
}

/**
 * Document-level WCAG 2.2 AA items that axe does not fail on: language (3.1.1), title (2.4.2), zoom allowed (1.4.4).
 */
export async function expectDocumentBasics(page: Page): Promise<void> {
  const d = await page.evaluate(() => ({
    lang: document.documentElement.lang,
    title: document.title.trim(),
    viewport: document.querySelector('meta[name="viewport"]')?.getAttribute("content") ?? "",
  }));
  expect(d.lang, "html lang").not.toBe("");
  expect(d.title, "document title").not.toBe("");
  expect(d.viewport, "viewport must allow pinch zoom").not.toMatch(/user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?\b/i);
}

// ---------------------------------------------------------------------------------------------------------------
// Font sizes (Req 44.5, 45.14)

export interface FontReport {
  min: { px: number; desc: string };
  statusLabels: { desc: string; px: number; weight: number }[];
}

/** Smallest rendered font size of any visible text in `scope`, and the size and weight of status button labels. */
export async function measureFonts(page: Page, scope = "body"): Promise<FontReport> {
  await installA11yLib(page);
  return page.evaluate((scopeSel) => {
    const L = (window as unknown as { __a11y: unknown }).__a11y as {
      visible: (el: Element) => boolean;
      hiddenFromUser: (el: Element) => boolean;
      describe: (el: Element) => string;
    };
    const root = document.querySelector(scopeSel) ?? document.body;
    let min = { px: Infinity, desc: "" };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || !(n.textContent ?? "").trim() || el.closest("script, style, noscript")) continue;
      if (!L.visible(el) || L.hiddenFromUser(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue;
      const px = parseFloat(getComputedStyle(el).fontSize);
      if (px < min.px) min = { px, desc: L.describe(el) };
    }
    const statusLabels: { desc: string; px: number; weight: number }[] = [];
    document.querySelectorAll('[data-part="status-buttons"] button').forEach((b) => {
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const el = n.parentElement;
        if (!el || !(n.textContent ?? "").trim()) continue;
        const cs = getComputedStyle(el);
        statusLabels.push({ desc: L.describe(el), px: parseFloat(cs.fontSize), weight: Number(cs.fontWeight) });
      }
    });
    return { min, statusLabels };
  }, scope);
}

// ---------------------------------------------------------------------------------------------------------------
// Target gaps (Req 45.2)

/** Gap between every pair of visible touch targets in `scope` is at least `minGap` px. Nested targets are skipped. */
export async function expectTargetGaps(page: Page, scope = "body", minGap = MIN_TARGET_GAP_PX): Promise<number> {
  await installA11yLib(page);
  const r = await page.evaluate(
    ({ scopeSel, min }) => {
      const L = (window as unknown as { __a11y: unknown }).__a11y as {
        targets: (s: string) => Element[];
        describe: (el: Element) => string;
      };
      const els = L.targets(scopeSel);
      const boxes = els.map((e) => e.getBoundingClientRect());
      const problems: string[] = [];
      for (let i = 0; i < els.length; i += 1) {
        for (let j = i + 1; j < els.length; j += 1) {
          if (els[i].contains(els[j]) || els[j].contains(els[i])) continue;
          const a = boxes[i];
          const b = boxes[j];
          const dx = Math.max(a.left - b.right, b.left - a.right, 0);
          const dy = Math.max(a.top - b.bottom, b.top - a.bottom, 0);
          const gap = Math.hypot(dx, dy);
          if (gap < min - 0.5) problems.push(`${L.describe(els[i])} and ${L.describe(els[j])} are ${gap.toFixed(1)} px apart`);
        }
      }
      return { problems, count: els.length };
    },
    { scopeSel: scope, min: minGap },
  );
  expect(r.problems, `gaps between touch targets (min ${minGap} px)`).toEqual([]);
  return r.count;
}

// ---------------------------------------------------------------------------------------------------------------
// Keyboard and focus indicator (Req 49.2, 49.3)

export interface FocusStop {
  /** Index in the DOM-ordered list of focusable controls, or -1 when focus is on something else. */
  index: number;
  desc: string;
  outline: { style: string; width: number; color: string; offset: number };
  /** Outline before the control was focused, when known. */
  unfocused: { style: string; width: number; color: string; offset: number } | null;
  /** Contrast of the outline colour against the surface it is drawn on. */
  outlineRatio: number;
  /** Another element covers the centre of the focused control (WCAG 2.4.11). */
  obscured: boolean;
  /** Thinnest visible part of the outline once the viewport edge clips it (px). */
  visibleWidth: number;
  x: number;
  y: number;
}

export interface FocusableInfo {
  desc: string;
  x: number;
  y: number;
}

export async function listFocusables(page: Page, scope = "body"): Promise<FocusableInfo[]> {
  await installA11yLib(page);
  return page.evaluate((scopeSel) => {
    const L = (window as unknown as { __a11y: unknown }).__a11y as {
      focusables: (s: string) => Element[];
      describe: (el: Element) => string;
      outline: (el: Element) => { style: string; width: number; color: string; offset: number };
      base: WeakMap<Element, unknown>;
    };
    return L.focusables(scopeSel).map((el) => {
      // Unfocused state, compared with the focused state later. A control that already has focus (a dialog focuses its
      // first control on open) has no unfocused state to record.
      if (el !== document.activeElement) L.base.set(el, L.outline(el));
      const r = el.getBoundingClientRect();
      return { desc: L.describe(el), x: r.x, y: r.y };
    });
  }, scope);
}

async function focusStop(page: Page, scope: string): Promise<FocusStop> {
  return page.evaluate((scopeSel) => {
    const L = (window as unknown as { __a11y: unknown }).__a11y as {
      focusables: (s: string) => Element[];
      describe: (el: Element) => string;
      outline: (el: Element) => { style: string; width: number; color: string; offset: number };
      parse: (c: string) => number[];
      over: (f: number[], b: number[]) => number[];
      ratio: (a: number[], b: number[]) => number;
      backdrop: (el: Element, self: boolean) => { color: number[] };
      base: WeakMap<Element, { style: string; width: number; color: string; offset: number }>;
    };
    const el = document.activeElement as HTMLElement | null;
    const list = L.focusables(scopeSel);
    const empty = { style: "none", width: 0, color: "", offset: 0 };
    if (!el || el === document.body) {
      return { index: -1, desc: "body", outline: empty, unfocused: null, outlineRatio: 0, obscured: false, visibleWidth: 0, x: 0, y: 0 };
    }
    // The focus ring is drawn on the control, or on its field box when the control sits in one (TextInput and
    // NumberInput draw it on the wrapper so it surrounds the unit as well). A focused MapLibre canvas has its ring on the
    // map frame (`[data-map-frame]` or the Pin Picker frame, `:has(canvas:focus-visible)`), two or three levels up.
    const own = L.outline(el);
    let owner: Element = el;
    let outline = own;
    if (own.style === "none") {
      const limit = el.tagName === "CANVAS" ? 4 : 1;
      let n = el.parentElement;
      for (let i = 0; n && i < limit; i += 1, n = n.parentElement) {
        const o = L.outline(n);
        if (o.style !== "none") { owner = n; outline = o; break; }
      }
    }
    const surround = L.backdrop(owner, false).color;
    const c = L.parse(outline.color);
    const r = owner.getBoundingClientRect();
    const cx = Math.min(Math.max(r.x + r.width / 2, 0), window.innerWidth - 1);
    const cy = Math.min(Math.max(r.y + r.height / 2, 0), window.innerHeight - 1);
    const top = document.elementFromPoint(cx, cy);
    // Visible thickness of the outline on each side: the room between the control and the viewport edge, less the
    // offset, up to the outline width. The viewport clips whatever lies beyond it.
    // A negative offset draws the ring inside the border box, so the edge cannot clip it.
    const visibleOn = (room: number) => Math.min(outline.width, Math.max(0, room - outline.offset));
    const visibleMin = Math.min(
      visibleOn(r.left),
      visibleOn(r.top),
      visibleOn(window.innerWidth - r.right),
      visibleOn(window.innerHeight - r.bottom),
    );
    return {
      index: list.indexOf(el),
      desc: L.describe(el),
      outline,
      unfocused: L.base.get(el) ?? null,
      outlineRatio: L.ratio(L.over(c, surround), surround),
      obscured: !top || !(owner.contains(top) || top.contains(owner)),
      visibleWidth: Math.min(visibleMin, outline.width),
      x: r.x,
      y: r.y,
    };
  }, scope);
}

/**
 * Presses Tab `presses` times and records each stop. Call `listFocusables` first so the unfocused outlines are known.
 * `reverse` presses Shift+Tab.
 */
export async function tabThrough(page: Page, scope: string, presses: number, reverse = false): Promise<FocusStop[]> {
  const stops: FocusStop[] = [];
  for (let i = 0; i < presses; i += 1) {
    await page.keyboard.press(reverse ? "Shift+Tab" : "Tab");
    stops.push(await focusStop(page, scope));
  }
  return stops;
}

/**
 * Tab order and focus indicator of every control in `scope` (Req 49.2, 49.3):
 * - every focusable control is reached, in DOM order (cyclic from wherever focus started), with no positive tabindex;
 * - in a portrait layout the order also follows the reading order of the screen (rows top to bottom, left to right);
 * - each focused control has a solid outline of at least 2 px, 3:1 against its surface, different from unfocused,
 *   and is not covered by another element.
 * Returns the stops so a caller can assert more.
 */
export async function expectKeyboardOrderAndFocus(
  page: Page,
  scope = "body",
  opts: { readingOrder?: boolean } = {},
): Promise<{ controls: FocusableInfo[]; stops: FocusStop[] }> {
  const controls = await listFocusables(page, scope);
  expect(controls.length, "focusable controls in scope").toBeGreaterThan(0);
  const positive = await page.evaluate(() => Array.from(document.querySelectorAll("[tabindex]")).filter((e) => (e as HTMLElement).tabIndex > 0).length);
  expect(positive, "elements with a positive tabindex").toBe(0);

  const n = controls.length;
  const stops = await tabThrough(page, scope, n);
  const indexes = stops.map((s) => s.index);
  expect(indexes.every((i) => i >= 0), `focus stays on listed controls: ${stops.map((s) => s.desc).join(" > ")}`).toBe(true);
  expect(new Set(indexes).size, `every control is reached once: ${stops.map((s) => s.desc).join(" > ")}`).toBe(n);
  const start = indexes[0];
  indexes.forEach((idx, i) => expect(idx, `tab stop ${i} follows DOM order (${stops[i].desc})`).toBe((start + i) % n));

  if (opts.readingOrder) {
    for (let i = 1; i < n; i += 1) {
      const a = controls[(start + i - 1) % n];
      const b = controls[(start + i) % n];
      if ((start + i) % n === 0) continue; // wrapped around
      const sameRow = Math.abs(a.y - b.y) <= 4;
      const ok = sameRow ? b.x >= a.x - 0.5 : b.y > a.y;
      expect(ok, `reading order: ${a.desc} (${a.x},${a.y}) before ${b.desc} (${b.x},${b.y})`).toBe(true);
    }
  }

  const problems: string[] = [];
  for (const s of stops) {
    const o = s.outline;
    if (o.style === "none" || o.style === "hidden") problems.push(`${s.desc}: no outline when focused`);
    if (o.width < MIN_FOCUS_WIDTH_PX) problems.push(`${s.desc}: outline ${o.width}px < ${MIN_FOCUS_WIDTH_PX}px`);
    if (s.outlineRatio < MIN_NON_TEXT_CONTRAST) problems.push(`${s.desc}: outline contrast ${s.outlineRatio.toFixed(2)}:1 < 3:1`);
    if (s.unfocused && s.unfocused.style === o.style && s.unfocused.width === o.width && s.unfocused.color === o.color) {
      problems.push(`${s.desc}: focused outline equals unfocused outline`);
    }
    if (s.obscured) problems.push(`${s.desc}: covered by another element when focused`);
    if (s.visibleWidth < MIN_FOCUS_WIDTH_PX) problems.push(`${s.desc}: viewport edge clips the outline to ${s.visibleWidth}px`);
  }
  expect(problems, "focus indicator").toEqual([]);
  return { controls, stops };
}

// ---------------------------------------------------------------------------------------------------------------
// Reduced motion (Req 49.5)

/**
 * Under `prefers-reduced-motion: reduce` every element and pseudo-element has zero transition and animation duration
 * and no animation is running. Also checks that the media query is what switches motion off: with `no-preference`
 * the motion tokens are non-zero.
 */
export async function expectReducedMotionDisablesMotion(page: Page): Promise<void> {
  const tokens = async () =>
    page.evaluate(() => {
      const probe = document.createElement("span");
      document.body.appendChild(probe);
      const px = (name: string) => {
        probe.style.transitionDuration = `var(${name})`;
        return getComputedStyle(probe).transitionDuration;
      };
      const r = { fast: px("--motion-fast"), base: px("--motion-base"), slow: px("--motion-slow") };
      probe.remove();
      return r;
    });

  await page.emulateMedia({ reducedMotion: "no-preference" });
  const normal = await tokens();
  expect(Object.values(normal).every((v) => v !== "0s"), `motion tokens are non-zero without the preference: ${JSON.stringify(normal)}`).toBe(true);

  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches), "reduce is emulated").toBe(true);
  const reduced = await tokens();
  expect(Object.values(reduced), "motion tokens under reduce").toEqual(["0s", "0s", "0s"]);

  const offenders = await page.evaluate(() => {
    const seconds = (v: string) => v.split(",").map((x) => (x.trim().endsWith("ms") ? parseFloat(x) / 1000 : parseFloat(x)) || 0);
    const out: string[] = [];
    const check = (el: Element, pseudo: string | null) => {
      const cs = getComputedStyle(el, pseudo);
      const t = seconds(cs.transitionDuration).some((d) => d > 0) || seconds(cs.transitionDelay).some((d) => d > 0);
      const a = cs.animationName !== "none" && (seconds(cs.animationDuration).some((d) => d > 0) || seconds(cs.animationDelay).some((d) => d > 0));
      if (t || a) {
        const id = `${el.tagName.toLowerCase()}${(el as HTMLElement).dataset?.part ? `[${(el as HTMLElement).dataset.part}]` : ""}${pseudo ?? ""}`;
        out.push(`${id}: transition ${cs.transitionDuration} animation ${cs.animationName} ${cs.animationDuration}`);
      }
    };
    document.querySelectorAll("*").forEach((el) => {
      check(el, null);
      check(el, "::before");
      check(el, "::after");
    });
    const running = document.getAnimations().filter((x) => x.playState === "running").map((x) => x.constructor.name);
    return { out, running };
  });
  expect(offenders.out, "elements with motion under prefers-reduced-motion: reduce").toEqual([]);
  expect(offenders.running, "running animations under prefers-reduced-motion: reduce").toEqual([]);
}

// ---------------------------------------------------------------------------------------------------------------
// Live regions (Req 49.6)

export interface LiveRegionInfo {
  tag: string;
  role: string | null;
  ariaLive: string | null;
  tone: string | null;
  text: string;
}

/**
 * Elements under `selector` and the live region each one sits in (the element itself or the nearest ancestor with
 * `aria-live`, `role=status`, `role=alert` or `role=log`). `politeness` is `assertive`, `polite` or `none`.
 */
export async function liveRegionOf(page: Page, selector: string): Promise<{ desc: string; politeness: "assertive" | "polite" | "none"; text: string }[]> {
  return page.evaluate((sel) => {
    const politenessOf = (el: Element): "assertive" | "polite" | "none" => {
      for (let n: Element | null = el; n; n = n.parentElement) {
        const live = n.getAttribute("aria-live");
        const role = n.getAttribute("role");
        if (live === "assertive" || role === "alert") return "assertive";
        if (live === "polite" || role === "status" || role === "log") return "polite";
        if (live === "off") return "none";
      }
      return "none";
    };
    return Array.from(document.querySelectorAll(sel)).map((el) => ({
      desc: `${el.tagName.toLowerCase()}${el.getAttribute("data-key") ? `[${el.getAttribute("data-key")}]` : ""}`,
      politeness: politenessOf(el),
      text: (el.textContent ?? "").trim().replace(/\s+/g, " "),
    }));
  }, selector);
}

// ---------------------------------------------------------------------------------------------------------------
// UI review checks (task 18.1 step 6b): colour use, hover rules, motion budget, label sizes

export interface ColorUse {
  hex: string;
  alpha: number;
  prop: string;
  el: string;
  /** Nearest ancestor (or self) that marks a status context: data-tone, data-severity, data-warning, alert or status role. */
  ctx: string | null;
}

/** Every colour painted by a visible element under `scope`: text, background, borders, outline, SVG stroke and fill. */
export async function scanColorUse(page: Page, scope = "body"): Promise<ColorUse[]> {
  return page.evaluate((sel) => {
    const out: { hex: string; alpha: number; prop: string; el: string; ctx: string | null }[] = [];
    const root = document.querySelector(sel);
    if (!root) return out;
    const hex2 = (n: number) => Math.round(n).toString(16).padStart(2, "0");
    const parse = (v: string): { hex: string; alpha: number } | null => {
      const m = /^rgba?\(([^)]+)\)$/.exec(v.trim());
      if (!m) return null;
      const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      return { hex: `#${hex2(p[0])}${hex2(p[1])}${hex2(p[2])}`.toUpperCase(), alpha: p.length > 3 ? p[3] : 1 };
    };
    const describe = (el: Element) => {
      const h = el as HTMLElement;
      const d = h.dataset ?? {};
      const bits = Object.entries(d).slice(0, 2).map(([k, v]) => `[data-${k}=${v}]`).join("");
      const txt = (el.textContent ?? "").trim().slice(0, 18);
      return `${el.tagName.toLowerCase()}${bits}${txt ? ` "${txt}"` : ""}`;
    };
    const ctxOf = (el: Element) => {
      const c = el.closest('[data-tone],[data-severity],[data-warning="true"],[role="alert"],[role="status"]');
      if (!c) return null;
      const d = (c as HTMLElement).dataset;
      return `${c.tagName.toLowerCase()}[${d.tone ? `tone=${d.tone}` : d.severity ? `severity=${d.severity}` : d.warning ? "warning" : `role=${c.getAttribute("role")}`}]`;
    };
    const push = (el: Element, prop: string, value: string) => {
      if (value === "none" || value === "transparent") return;
      const c = parse(value);
      if (!c) {
        out.push({ hex: `unparsed:${value}`, alpha: 1, prop, el: describe(el), ctx: ctxOf(el) });
        return;
      }
      if (c.alpha === 0) return;
      out.push({ hex: c.hex, alpha: c.alpha, prop, el: describe(el), ctx: ctxOf(el) });
    };
    const els = [root, ...Array.from(root.querySelectorAll("*"))];
    for (const el of els) {
      if (el.closest("nextjs-portal, script, style")) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      const isSvgShape = el instanceof SVGElement && !(el instanceof SVGSVGElement);
      if (!isSvgShape && el.getClientRects().length === 0) continue;
      const ownText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? "").trim() !== "");
      if (ownText) push(el, "color", cs.color);
      if (!isSvgShape) push(el, "background-color", cs.backgroundColor);
      for (const side of ["top", "right", "bottom", "left"] as const) {
        const w = parseFloat(cs.getPropertyValue(`border-${side}-width`));
        const s = cs.getPropertyValue(`border-${side}-style`);
        if (w > 0 && s !== "none") push(el, `border-${side}-color`, cs.getPropertyValue(`border-${side}-color`));
      }
      if (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) push(el, "outline-color", cs.outlineColor);
      if (isSvgShape) {
        push(el, "stroke", cs.stroke);
        push(el, "fill", cs.fill);
      }
    }
    return out;
  }, scope);
}

export interface HoverRule {
  selector: string;
  props: string[];
}

/** Every `:hover` rule in the loaded style sheets, with the properties it sets. */
export async function listHoverRules(page: Page): Promise<HoverRule[]> {
  return page.evaluate(() => {
    const out: { selector: string; props: string[] }[] = [];
    const visit = (rules: CSSRuleList) => {
      for (const r of Array.from(rules)) {
        if (r instanceof CSSStyleRule) {
          if (/:hover/.test(r.selectorText)) out.push({ selector: r.selectorText, props: Array.from(r.style) });
        } else if ("cssRules" in r) {
          visit((r as CSSGroupingRule).cssRules);
        }
      }
    };
    for (const s of Array.from(document.styleSheets)) {
      try {
        visit(s.cssRules);
      } catch {
        // Cross-origin sheet: the apps load none.
      }
    }
    return out;
  });
}

/**
 * Motion budget (Req 45.13): with motion allowed, every transition and animation, on elements and on `::before` and
 * `::after`, lasts at most `maxMs` including delay, nothing loops, and no loaded rule loops.
 */
export async function expectMotionBudget(page: Page, maxMs = 200): Promise<{ longestMs: number }> {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const r = await page.evaluate((max) => {
    const ms = (v: string) => v.split(",").map((x) => (x.trim().endsWith("ms") ? parseFloat(x) : parseFloat(x) * 1000) || 0);
    const problems: string[] = [];
    let longest = 0;
    const check = (el: Element, pseudo: string | null) => {
      const cs = getComputedStyle(el, pseudo);
      const td = ms(cs.transitionDuration);
      const tl = ms(cs.transitionDelay);
      td.forEach((d, i) => {
        const total = d + tl[i % tl.length];
        longest = Math.max(longest, total);
        if (total > max) problems.push(`${el.tagName.toLowerCase()}${pseudo ?? ""}: transition ${total} ms`);
      });
      if (cs.animationName !== "none") {
        const ad = ms(cs.animationDuration);
        const al = ms(cs.animationDelay);
        ad.forEach((d, i) => {
          const total = d + al[i % al.length];
          longest = Math.max(longest, total);
          if (total > max) problems.push(`${el.tagName.toLowerCase()}${pseudo ?? ""}: animation ${cs.animationName} ${total} ms`);
        });
        if (cs.animationIterationCount.split(",").some((c) => c.trim() === "infinite")) {
          problems.push(`${el.tagName.toLowerCase()}${pseudo ?? ""}: animation ${cs.animationName} loops`);
        }
      }
    };
    document.querySelectorAll("*").forEach((el) => {
      check(el, null);
      check(el, "::before");
      check(el, "::after");
    });
    const loops = document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations === Infinity).length;
    const rules: string[] = [];
    const visit = (list: CSSRuleList) => {
      for (const rule of Array.from(list)) {
        if (rule instanceof CSSStyleRule && /infinite/.test(rule.style.animationIterationCount)) rules.push(rule.selectorText);
        else if ("cssRules" in rule) visit((rule as CSSGroupingRule).cssRules);
      }
    };
    for (const s of Array.from(document.styleSheets)) {
      try {
        visit(s.cssRules);
      } catch {
        // Cross-origin sheet: the apps load none.
      }
    }
    return { problems, loops, rules, longest };
  }, maxMs);
  expect(r.problems, `transitions and animations over ${maxMs} ms`).toEqual([]);
  expect(r.loops, "running animations that loop forever").toBe(0);
  expect(r.rules, "rules with animation-iteration-count: infinite").toEqual([]);
  return { longestMs: r.longest };
}

/** Computed font size and weight of every element matching each selector. Fails when a selector matches nothing. */
export async function measureLabels(
  page: Page,
  selectors: Record<string, string>,
): Promise<Record<string, { px: number; weight: number; text: string }[]>> {
  return page.evaluate((sels) => {
    const out: Record<string, { px: number; weight: number; text: string }[]> = {};
    for (const [name, sel] of Object.entries(sels)) {
      out[name] = Array.from(document.querySelectorAll(sel)).map((el) => {
        const cs = getComputedStyle(el);
        return { px: parseFloat(cs.fontSize), weight: Number(cs.fontWeight), text: (el.textContent ?? "").trim().slice(0, 30) };
      });
    }
    return out;
  }, selectors);
}
