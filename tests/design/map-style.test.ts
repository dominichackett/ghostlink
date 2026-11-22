import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MAP_STYLE_FILES, MAP_THEMES, buildMapStyle, serializeMapStyle } from "../../src/design/map-style";
import { CONTRAST_PAIRS, contrastRatio, resolveToken, themes } from "../../src/design/tokens";
import { GLYPH_FONTS } from "../../scripts/map-glyphs";

// **Validates: Requirements 44.4, 47.1, 47.2**

type Layer = { id: string; type: string; paint?: Record<string, unknown>; layout?: Record<string, unknown> };

function colours(style: ReturnType<typeof buildMapStyle>): string[] {
  const out: string[] = [];
  for (const layer of style.layers as Layer[]) {
    for (const [k, v] of Object.entries(layer.paint ?? {})) {
      if (k.endsWith("-color")) out.push(v as string);
    }
  }
  return out;
}

describe.each(MAP_THEMES)("map style %s", (theme) => {
  const style = buildMapStyle(theme);
  const text = serializeMapStyle(theme);
  const t = themes[theme];

  it("names no http or https host", () => {
    expect(text).not.toMatch(/https?:\/\//i);
  });

  it("reads the tileset through the pmtiles protocol and glyphs from the origin", () => {
    expect((style.sources as Record<string, { url: string }>).basemap.url).toBe("pmtiles:///tiles/trinidad.pmtiles");
    expect(style.glyphs).toBe("/map/glyphs/{fontstack}/{range}.pbf");
  });

  it("uses only token colours", () => {
    const allowed = new Set<string>([...Object.values(t.map ?? {}), t.color.bg].map((c) => c.toLowerCase()));
    const used = colours(style);
    expect(used.length).toBeGreaterThan(10);
    for (const c of used) expect(allowed.has(c.toLowerCase()), c).toBe(true);
  });

  it("has flat fills only, with no gradient, hillshade, or 3D buildings", () => {
    const types = (style.layers as Layer[]).map((l) => l.type);
    for (const banned of ["hillshade", "fill-extrusion", "heatmap", "raster", "color-relief"]) expect(types).not.toContain(banned);
    expect(text).not.toMatch(/gradient|extrusion|hillshade/i);
  });

  it("gives labels a 1.5 px bg halo and type-scale sizes", () => {
    const labels = (style.layers as Layer[]).filter((l) => l.type === "symbol");
    expect(labels.length).toBeGreaterThan(0);
    const sizes = new Set([12, 13, 14, 16, 20, 24, 32, 44]);
    for (const l of labels) {
      expect(l.paint!["text-halo-color"]).toBe(t.color.bg);
      expect(l.paint!["text-halo-width"]).toBe(1.5);
      expect(sizes.has(l.layout!["text-size"] as number)).toBe(true);
    }
  });

  it("draws a casing under each road class", () => {
    const ids = (style.layers as Layer[]).map((l) => l.id);
    expect(ids.indexOf("road-major-casing")).toBeLessThan(ids.indexOf("road-major"));
    expect(ids.indexOf("road-minor-casing")).toBeLessThan(ids.indexOf("road-minor"));
  });

  it("meets the basemap contrast pairs for the label colours on land and water", () => {
    const pairs = CONTRAST_PAIRS.filter((p) => p.fg.startsWith("map-") && (!p.themes || p.themes.includes(theme)));
    expect(pairs.length).toBeGreaterThanOrEqual(3);
    for (const p of pairs) {
      const ratio = contrastRatio(resolveToken(theme, p.fg)!, resolveToken(theme, p.bg)!);
      expect(ratio, `${p.fg} on ${p.bg}`).toBeGreaterThanOrEqual(p.min);
    }
  });

  it("matches the generated file in public/map", () => {
    const file = join(process.cwd(), "public/map", MAP_STYLE_FILES[theme]);
    expect(existsSync(file), "run `npm run map:style`").toBe(true);
    expect(readFileSync(file, "utf8").replace(/\r\n/g, "\n")).toBe(text);
  });
});

describe("glyph ranges", () => {
  it.each(GLYPH_FONTS)("includes the Basic Latin range for $stack", ({ stack }) => {
    const file = join(process.cwd(), "public/map/glyphs", stack, "0-255.pbf");
    expect(existsSync(file), "run `npm run map:style`").toBe(true);
    const buf = readFileSync(file);
    expect(buf.length).toBeGreaterThan(1000);
    expect(buf.includes(Buffer.from(stack))).toBe(true);
  });
});
