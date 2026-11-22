import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { toCssVariables, scale } from "../../src/design/tokens";

interface Decl { name: string; value: string }

/** Parses every `--name: value;` declaration in the generated CSS, in all blocks. */
function parseDeclarations(css: string): Decl[] {
  const out: Decl[] = [];
  for (const m of css.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out.push({ name: m[1], value: m[2].trim() });
  return out;
}

const decls = parseDeclarations(toCssVariables());
const byPrefix = (re: RegExp) => decls.filter((d) => re.test(d.name));

const px = (v: string) => {
  const m = /^(-?[\d.]+)px$/.exec(v);
  if (!m) throw new Error(`Not a px value: ${v}`);
  return Number(m[1]);
};
const msValue = (v: string) => {
  const m = /^([\d.]+)ms$/.exec(v);
  if (!m) throw new Error(`Not an ms value: ${v}`);
  return Number(m[1]);
};

const RADII = new Set([0, 2, 4, 6]);
const TYPE_SIZES = new Set<number>(Object.values(scale.type).map(([size]) => size));
const SPACES = new Set<number>(scale.space);

// Feature: radio-kiro, Property 58: Token values stay inside the allowed sets
// **Validates: Requirements 42.6, 42.7, 43.3, 45.13**
describe("token value bounds", () => {
  it("generates tokens in every checked family", () => {
    expect(byPrefix(/^--radius-/).length).toBeGreaterThan(0);
    expect(byPrefix(/^--elevation-/).length).toBeGreaterThan(0);
    expect(byPrefix(/^--motion-/).length).toBeGreaterThan(0);
    expect(byPrefix(/^--text-(?!.*-lh$)/).length).toBeGreaterThan(0);
    expect(byPrefix(/^--space-/).length).toBeGreaterThan(0);
  });

  it("Property 58: radius tokens are 0, 2, 4 or 6 px, or the lamp radius 50%", () => {
    const radii = byPrefix(/^--radius-/);
    fc.assert(
      fc.property(fc.constantFrom(...radii), (d) => {
        if (d.name === "--radius-lamp") expect(d.value).toBe("50%");
        else expect(RADII.has(px(d.value)), `${d.name}: ${d.value}`).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it("Property 58: elevation blur is at most 8 px", () => {
    const elevations = byPrefix(/^--elevation-/);
    fc.assert(
      fc.property(fc.constantFrom(...elevations), (d) => {
        if (d.value === "none") return;
        // box-shadow: <offset-x> <offset-y> <blur> <colour>; a zero length may be unitless.
        const lengths = d.value
          .split(/\s+/)
          .filter((t) => /^-?[\d.]+(px)?$/.test(t))
          .map((t) => Number.parseFloat(t));
        expect(lengths.length, d.name).toBeGreaterThanOrEqual(3);
        expect(lengths[2], `${d.name}: ${d.value}`).toBeLessThanOrEqual(8);
      }),
      { numRuns: 100 },
    );
  });

  it("Property 58: motion durations are at most 200 ms", () => {
    const durations = byPrefix(/^--motion-/);
    fc.assert(
      fc.property(fc.constantFrom(...durations), (d) => {
        expect(msValue(d.value), `${d.name}: ${d.value}`).toBeLessThanOrEqual(200);
      }),
      { numRuns: 100 },
    );
  });

  it("Property 58: font sizes are named type scale sizes", () => {
    const sizes = byPrefix(/^--text-/).filter((d) => !d.name.endsWith("-lh"));
    fc.assert(
      fc.property(fc.constantFrom(...sizes), (d) => {
        expect(TYPE_SIZES.has(px(d.value)), `${d.name}: ${d.value}`).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it("Property 58: spacing tokens are named spacing scale values", () => {
    const spaces = byPrefix(/^--space-/);
    fc.assert(
      fc.property(fc.constantFrom(...spaces), (d) => {
        expect(SPACES.has(px(d.value)), `${d.name}: ${d.value}`).toBe(true);
      }),
      { numRuns: 100 },
    );
  });
});
