import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mapAttribution } from "../../src/copy/terms";
import { MAP_THEMES, buildMapStyle, serializeMapStyle, styleFile } from "../../src/design/map-style";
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
  const style = buildMapStyle("street", theme);
  const text = serializeMapStyle("street", theme);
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
    const file = join(process.cwd(), "public/map", styleFile("street", theme));
    expect(existsSync(file), "run `npm run map:style`").toBe(true);
    expect(readFileSync(file, "utf8").replace(/\r\n/g, "\n")).toBe(text);
  });
});

/** Layers of the Protomaps basemap v4 tileset (`pmtiles show --metadata`). */
const PROTOMAPS_LAYERS = ["boundaries", "buildings", "earth", "landcover", "landuse", "places", "pois", "roads", "water"];
const OPENMAPTILES_LAYERS = ["transportation", "transportation_name", "building", "boundary", "water_name", "place", "poi"];

describe.each(MAP_THEMES)("map style %s source layers", (theme) => {
  const layers = buildMapStyle("street", theme).layers as Array<{ id: string; "source-layer"?: string }>;
  const used = new Set(layers.flatMap((l) => (l["source-layer"] ? [l["source-layer"]] : [])));

  it("reads only layers of the Protomaps schema", () => {
    for (const name of used) expect(PROTOMAPS_LAYERS, name).toContain(name);
    for (const name of OPENMAPTILES_LAYERS) expect(used.has(name), name).toBe(false);
  });

  it("draws land, water, roads, buildings, boundaries and place labels", () => {
    for (const name of ["earth", "water", "roads", "buildings", "boundaries", "places", "landuse"]) expect(used.has(name), name).toBe(true);
  });

  it("carries the attribution from the copy module", () => {
    const source = (buildMapStyle("street", theme).sources as Record<string, { attribution: string }>).basemap;
    expect(source.attribution).toBe(mapAttribution);
    expect(mapAttribution).toBe("\u00A9 OpenStreetMap contributors \u00B7 Protomaps");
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
