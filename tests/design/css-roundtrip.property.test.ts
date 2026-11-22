import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  CORE_COLOR_TOKENS,
  DASHBOARD_ONLY_COLOR_TOKENS,
  DELIVERY_ALIASES,
  THEME_NAMES,
  fonts,
  layout,
  scale,
  themes,
  toCssVariables,
} from "../../src/design/tokens";

/** Parses every `selector { name: value; ... }` rule, in source order. */
function parseCss(css: string): { selector: string; decls: Map<string, string> }[] {
  const rules: { selector: string; decls: Map<string, string> }[] = [];
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls = new Map<string, string>();
    for (const d of m[2].split(";")) {
      const i = d.indexOf(":");
      if (i > 0) decls.set(d.slice(0, i).trim(), d.slice(i + 1).trim());
    }
    rules.push({ selector: m[1].trim(), decls });
  }
  return rules;
}

const css = toCssVariables();
const rules = parseCss(css);
const rootScale = rules.find((r) => r.selector === ":root")!.decls;
const themeRule = (name: string) => rules.find((r) => r.selector === `[data-theme="${name}"]`)!.decls;

/** Expected scale tokens, read straight from the `tokens.ts` scale tables. */
function expectedScale(): Map<string, string> {
  const e = new Map<string, string>();
  e.set("--font-sans", fonts.sans);
  e.set("--font-mono", fonts.mono);
  for (const [k, [size, line]] of Object.entries(scale.type)) {
    e.set(`--text-${k}`, `${size}px`);
    e.set(`--text-${k}-lh`, `${line}px`);
  }
  for (const [k, v] of Object.entries(scale.weight)) e.set(`--weight-${k}`, String(v));
  scale.space.forEach((v, i) => e.set(`--space-${i}`, `${v}px`));
  for (const [k, v] of Object.entries(scale.radius)) e.set(`--radius-${k}`, `${v}px`);
  e.set("--radius-lamp", scale.radiusLamp);
  for (const [k, v] of Object.entries(scale.border)) e.set(`--border-${k}`, `${v}px`);
  for (const [k, v] of Object.entries(scale.motion)) e.set(`--motion-${k}`, `${v}ms`);
  for (const [k, v] of Object.entries(scale.icon)) e.set(`--icon-${k}`, `${v}px`);
  for (const [k, v] of Object.entries(layout.wide)) e.set(`--layout-${k}`, v);
  e.set("--tracking-caps", scale.tracking.caps);
  e.set("--ease-standard", scale.easing);
  return e;
}

const COLOR_NAMES = (theme: (typeof THEME_NAMES)[number]) =>
  [...CORE_COLOR_TOKENS, ...DASHBOARD_ONLY_COLOR_TOKENS].filter((k) => (themes[theme].color as Record<string, string | undefined>)[k]);

// Feature: radio-kiro, Property 60: Generated CSS round trip
// **Validates: Requirements 41.1**
describe("generated CSS round trip", () => {
  it("Property 60: each theme block round-trips to the tokens.ts colour and map tokens", () => {
    fc.assert(
      fc.property(fc.constantFrom(...THEME_NAMES), (theme) => {
        const decls = themeRule(theme);
        const expected = new Map<string, string>();
        expected.set("color-scheme", theme === "driver-day" || theme === "dash-light" ? "light" : "dark");
        for (const k of COLOR_NAMES(theme)) {
          const alias = (DELIVERY_ALIASES as Record<string, string>)[k];
          expected.set(`--color-${k}`, alias ? `var(--color-${alias})` : (themes[theme].color as Record<string, string>)[k]);
        }
        for (const [k, v] of Object.entries(themes[theme].map ?? {})) expected.set(`--${k}`, v);
        expect(Object.fromEntries(decls)).toEqual(Object.fromEntries(expected));
      }),
      { numRuns: 100 },
    );
  });

  it("Property 60: the root block round-trips to the scale tokens", () => {
    const expected = expectedScale();
    for (const [k, v] of expected) expect(rootScale.get(k), k).toBe(v);
    // Anything else in the root block is a derived token, never a stray colour.
    for (const k of rootScale.keys()) expect(k.startsWith("--color-")).toBe(false);
  });

  it("Property 60: every theme block defines the same set of core colour token names", () => {
    fc.assert(
      fc.property(fc.constantFrom(...THEME_NAMES), fc.constantFrom(...THEME_NAMES), (a, b) => {
        const core = (t: string) =>
          [...themeRule(t).keys()].filter((k) => k.startsWith("--color-")).filter((k) =>
            (CORE_COLOR_TOKENS as readonly string[]).includes(k.slice("--color-".length))).sort();
        expect(core(a)).toEqual(core(b));
        expect(core(a)).toHaveLength(CORE_COLOR_TOKENS.length);
      }),
      { numRuns: 100 },
    );
  });
});
