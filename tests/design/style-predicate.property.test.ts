import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isAllowedDeclaration } from "../../src/design/style-predicate";

const RUNS = { numRuns: 200 };

const GOVERNED = [
  "color", "background", "background-color", "border", "border-color", "outline", "fill", "stroke",
  "font-size", "font-family", "margin", "margin-top", "padding", "padding-left", "gap", "row-gap",
  "border-radius", "box-shadow", "text-shadow", "transition",
];
const KEYWORDS = ["0", "none", "auto", "inherit", "currentColor", "transparent"];

const tokenName = fc.stringMatching(/^[a-z][a-z0-9]{0,8}(-[a-z0-9]{1,6}){0,2}$/).map((s) => `--${s}`);
const tokenSet = fc.uniqueArray(tokenName, { minLength: 1, maxLength: 12 });

const hex = fc.constantFrom(3, 4, 6, 8).chain((n) =>
  fc.stringMatching(new RegExp(`^[0-9a-fA-F]{${n}}$`)).map((h) => `#${h}`));
const rawLength = fc.tuple(fc.integer({ min: 1, max: 400 }), fc.constantFrom("px", "rem")).map(([n, u]) => `${n}${u}`);
const rgb = fc.tuple(fc.nat(255), fc.nat(255), fc.nat(255)).map(([r, g, b]) => `rgb(${r}, ${g}, ${b})`);
const hsl = fc.tuple(fc.nat(360), fc.nat(100), fc.nat(100)).map(([h, s, l]) => `hsl(${h}, ${s}%, ${l}%)`);
const gradient = fc.tuple(fc.constantFrom("linear", "radial", "conic"), hex, hex)
  .map(([k, a, b]) => `${k}-gradient(${a}, ${b})`);
const blur = fc.integer({ min: 1, max: 40 }).map((n) => `blur(${n}px)`);

describe("Feature: radio-kiro, Property 59: The style predicate accepts a declaration if and only if it uses tokens", () => {
  // **Validates: Requirements 41.3, 41.6, 50.6**
  it("accepts any governed declaration whose every value is a known token var or a neutral keyword", () => {
    fc.assert(
      fc.property(
        tokenSet,
        fc.constantFrom(...GOVERNED),
        fc.nat(),
        fc.array(fc.tuple(fc.boolean(), fc.nat(), fc.constantFrom(...KEYWORDS)), { minLength: 1, maxLength: 4 }),
        fc.constantFrom(" ", ", "),
        (names, prop, _seed, picks, sep) => {
          const terms = picks.map(([useVar, i, kw]) => (useVar ? `var(${names[i % names.length]})` : kw));
          expect(isAllowedDeclaration(prop, terms.join(sep), names)).toBe(true);
        },
      ),
      RUNS,
    );
  });

  it("rejects a governed declaration containing a raw colour, raw length, gradient or blur", () => {
    const bad = fc.oneof(hex, rawLength, rgb, hsl, gradient, blur);
    fc.assert(
      fc.property(tokenSet, fc.constantFrom(...GOVERNED), bad, fc.nat(), fc.boolean(), (names, prop, raw, i, before) => {
        const good = `var(${names[i % names.length]})`;
        const value = before ? `${good} ${raw}` : `${raw} ${good}`;
        expect(isAllowedDeclaration(prop, value, names)).toBe(false);
        expect(isAllowedDeclaration(prop, raw, names)).toBe(false);
      }),
      RUNS,
    );
  }, 30_000); // 200 runs took ~5.3 s under parallel load

  it("rejects a var() of a name that is not in the token set", () => {
    fc.assert(
      fc.property(tokenSet, tokenName, fc.constantFrom(...GOVERNED), (names, other, prop) => {
        fc.pre(!names.includes(other));
        expect(isAllowedDeclaration(prop, `var(${other})`, names)).toBe(false);
      }),
      RUNS,
    );
  });
});
