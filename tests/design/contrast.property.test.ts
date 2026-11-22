import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { CONTRAST_PAIRS, THEME_NAMES, contrastRatio, resolveToken } from "../../src/design/tokens";

// Feature: radio-kiro, Property 56: Every theme token pair meets its contrast ratio
// **Validates: Requirements 44.4, 44.5, 49.3**
describe("theme contrast", () => {
  const combos = THEME_NAMES.flatMap((theme) =>
    CONTRAST_PAIRS.filter((p) => !p.themes || p.themes.includes(theme)).map((pair) => ({ theme, pair })),
  );

  it("has pairs for every theme", () => {
    for (const theme of THEME_NAMES) expect(combos.some((c) => c.theme === theme)).toBe(true);
  });

  it("Property 56: every applicable pair in every theme meets its minimum ratio", () => {
    fc.assert(
      fc.property(fc.constantFrom(...combos), ({ theme, pair }) => {
        const fg = resolveToken(theme, pair.fg);
        const bg = resolveToken(theme, pair.bg);
        // A pair is only checked in themes that define both tokens.
        if (fg === undefined || bg === undefined) {
          expect(pair.themes).toBeUndefined();
          return;
        }
        expect(contrastRatio(fg, bg), `${theme}: ${pair.fg} on ${pair.bg} (min ${pair.min})`).toBeGreaterThanOrEqual(pair.min);
      }),
      { numRuns: Math.max(500, combos.length * 2) },
    );
  });

  it("checks every pair exhaustively", () => {
    const failures = combos.flatMap(({ theme, pair }) => {
      const fg = resolveToken(theme, pair.fg);
      const bg = resolveToken(theme, pair.bg);
      if (fg === undefined || bg === undefined) return [];
      const ratio = contrastRatio(fg, bg);
      return ratio >= pair.min ? [] : [`${theme}: ${pair.fg} on ${pair.bg} ${ratio.toFixed(2)} < ${pair.min}`];
    });
    expect(failures).toEqual([]);
  });
});
