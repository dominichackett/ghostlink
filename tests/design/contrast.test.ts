import { describe, expect, it } from "vitest";
import {
  CONTRAST_PAIRS, DASHBOARD_THEMES, IMAGERY_LUMINANCE, contrastAgainstLuminance, contrastRatio, resolveToken, type ThemeName,
} from "../../src/design/tokens";

// **Validates: Requirements 19.2, 19.3, 19.6, 19.8**
// One assertion for each imagery token pair in both Dashboard themes. The limits are not loosened: a token that
// misses one end of the luminance range needs a plate behind it instead.
const tokenOf = (theme: ThemeName, key: string): string => {
  const v = resolveToken(theme, key);
  if (v === undefined) throw new Error(`${theme} does not define ${key}`);
  return v;
};

describe("imagery luminance range", () => {
  it("is the design worst case of 0.01 to 0.65", () => {
    expect(IMAGERY_LUMINANCE).toEqual({ min: 0.01, max: 0.65 });
  });

  it("agrees with contrastRatio for a grey of the same luminance", () => {
    // #FFFFFF has luminance 1 and #000000 has 0, so the two helpers must give the same ratio.
    expect(contrastAgainstLuminance("#FFFFFF", 0)).toBeCloseTo(contrastRatio("#FFFFFF", "#000000"), 10);
    expect(contrastAgainstLuminance("#000000", 1)).toBeCloseTo(21, 10);
  });
});

describe.each(DASHBOARD_THEMES)("imagery tokens in %s", (theme) => {
  it("light marker ring reaches 3:1 against the darkest imagery (Req 19.2)", () => {
    const ratio = contrastAgainstLuminance(tokenOf(theme, "marker-outline-imagery-light"), IMAGERY_LUMINANCE.min);
    expect(ratio).toBeGreaterThanOrEqual(3);
  });

  it("dark marker ring reaches 3:1 against the lightest imagery (Req 19.2)", () => {
    const ratio = contrastAgainstLuminance(tokenOf(theme, "marker-outline-imagery-dark"), IMAGERY_LUMINANCE.max);
    expect(ratio).toBeGreaterThanOrEqual(3);
  });

  it("the two rings reach 3:1 against each other, so the pair reads wherever the imagery sits in the range", () => {
    expect(contrastRatio(tokenOf(theme, "marker-outline-imagery-light"), tokenOf(theme, "marker-outline-imagery-dark"))).toBeGreaterThanOrEqual(3);
  });

  it("label text reaches 4.5:1 against the plate (Req 19.3, 19.6)", () => {
    expect(contrastRatio(tokenOf(theme, "map-label-on-imagery"), tokenOf(theme, "map-label-plate"))).toBeGreaterThanOrEqual(4.5);
    expect(CONTRAST_PAIRS.some((p) => p.fg === "map-label-on-imagery" && p.bg === "map-label-plate" && p.min === 4.5)).toBe(true);
  });

  it("the plate is opaque, so its text contrast does not depend on the imagery", () => {
    expect(tokenOf(theme, "map-label-plate")).toMatch(/^#[0-9a-f]{6}$/i);
    expect(tokenOf(theme, "map-label-on-imagery")).toMatch(/^#[0-9a-f]{6}$/i);
  });
});
