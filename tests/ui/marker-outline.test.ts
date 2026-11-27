import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MAP_TYPES, hasImageryOutline, isImagery, styleKindFor } from "../../src/ui/map/map-types";

// Two-ring marker outline on imagery (ghostlink-admin-maps Req 19.1). The e2e spec checks the computed styles.

const css = readFileSync("src/ui/map/Markers.module.css", "utf8");

describe("marker outline by map type", () => {
  it("draws the two rings on satellite and hybrid and not on street", () => {
    expect(MAP_TYPES.map((t) => [styleKindFor(t), hasImageryOutline(styleKindFor(t))])).toEqual([
      ["street", false],
      ["satellite", true],
      ["hybrid", true],
    ]);
  });

  it("agrees with isImagery for every map type", () => {
    for (const t of MAP_TYPES) expect(hasImageryOutline(styleKindFor(t))).toBe(isImagery(t));
  });

  it("selects the rings only on the satellite and hybrid attribute values, with the two tokens and no raw values", () => {
    const rule = (selector: string) => {
      const at = css.indexOf(selector);
      expect(at, selector).toBeGreaterThanOrEqual(0);
      return css.slice(at, css.indexOf("}", at));
    };
    for (const kind of ["satellite", "hybrid"]) {
      expect(css).toContain(`[data-map-type="${kind}"] .casing`);
      expect(css).toContain(`[data-map-type="${kind}"] .shape .outline`);
    }
    expect(css).not.toContain('[data-map-type="street"]');
    expect(rule('[data-map-type="hybrid"] .casing')).toContain("var(--color-marker-outline-imagery-dark)");
    expect(rule('[data-map-type="hybrid"] .shape .outline')).toContain("var(--color-marker-outline-imagery-light)");
    expect(rule(".casing {")).toContain("display: none");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i);
  });
});
