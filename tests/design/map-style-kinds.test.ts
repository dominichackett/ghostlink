import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mapAttribution } from "../../src/copy/terms";
import {
  IMAGERY_HALO_WIDTH, IMAGERY_MAX_ZOOM, IMAGERY_STYLE_THEME, IMAGERY_TILE_SIZE, MAP_STYLE_BUILDS, MAP_STYLE_KINDS, MAP_THEMES,
  buildMapStyle, serializeMapStyle, styleFile,
} from "../../src/design/map-style";
import { themes } from "../../src/design/tokens";

// **Validates: Requirements 17.2, 17.3, 17.4, 17.5, 17.6, 17.10**

type Layer = { id: string; type: string; source?: string; paint?: Record<string, unknown>; layout?: Record<string, unknown> };
type Source = { type: string; url: string; tileSize?: number; maxzoom?: number; attribution?: string };
const sourcesOf = (kind: "street" | "satellite" | "hybrid", theme: (typeof MAP_THEMES)[number]) =>
  buildMapStyle(kind, theme).sources as Record<string, Source>;
const layersOf = (kind: "street" | "satellite" | "hybrid", theme: (typeof MAP_THEMES)[number]) =>
  buildMapStyle(kind, theme).layers as Layer[];

describe("styleFile", () => {
  it("names the street file by theme and one theme independent file for each imagery kind", () => {
    expect(styleFile("street", "dash-dark")).toBe("style-dark.json");
    expect(styleFile("street", "dash-light")).toBe("style-light.json");
    for (const theme of MAP_THEMES) {
      expect(styleFile("satellite", theme)).toBe("style-satellite.json");
      expect(styleFile("hybrid", theme)).toBe("style-hybrid.json");
    }
  });

  it("builds exactly four distinct files", () => {
    const names = MAP_STYLE_BUILDS.map((b) => styleFile(b.kind, b.theme));
    expect(new Set(names).size).toBe(4);
    expect(MAP_STYLE_KINDS).toHaveLength(3);
  });
});

describe.each(MAP_THEMES)("styles for %s", (theme) => {
  it("street: the vector basemap only, with no imagery source", () => {
    expect(Object.keys(sourcesOf("street", theme))).toEqual(["basemap"]);
    expect(layersOf("street", theme).some((l) => l.type === "raster")).toBe(false);
  });

  it("satellite: one 256 px raster source of the imagery tileset capped at zoom 14, no label layer, no attribution", () => {
    const sources = sourcesOf("satellite", theme);
    expect(sources).toEqual({
      imagery: { type: "raster", url: "pmtiles:///tiles/trinidad-imagery.pmtiles", tileSize: IMAGERY_TILE_SIZE, maxzoom: IMAGERY_MAX_ZOOM },
    });
    expect(IMAGERY_TILE_SIZE).toBe(256);
    expect(IMAGERY_MAX_ZOOM).toBe(14);
    expect(sources.imagery).not.toHaveProperty("attribution");
    const layers = layersOf("satellite", theme);
    expect(layers.map((l) => [l.id, l.type])).toEqual([["background", "background"], ["imagery", "raster"]]);
    expect(layers[0].paint!["background-color"]).toBe(themes[IMAGERY_STYLE_THEME].color.bg);
    expect(layers[1].source).toBe("imagery");
  });

  it("hybrid: imagery below the road, boundary, place and water layers of the vector basemap", () => {
    const sources = sourcesOf("hybrid", theme);
    expect(Object.keys(sources).sort()).toEqual(["basemap", "imagery"]);
    expect(sources.basemap.url).toBe("pmtiles:///tiles/trinidad.pmtiles");
    expect(sources.basemap.attribution).toBe(mapAttribution);
    expect(sources.imagery).not.toHaveProperty("attribution");
    const layers = layersOf("hybrid", theme);
    const ids = layers.map((l) => l.id);
    expect(ids.slice(0, 2)).toEqual(["background", "imagery"]);
    for (const id of ["boundaries", "road-major", "road-minor", "water-label", "place-town", "place-city"]) expect(ids, id).toContain(id);
    // No fill layer, so the imagery is never covered (design.md, Styles).
    expect(layers.map((l) => l.type)).not.toContain("fill");
    expect(layers.slice(2).every((l) => l.source === "basemap")).toBe(true);
  });

  it("hybrid: every road and boundary line has a casing under it, and every label a halo of at least 2 px (Req 17.6)", () => {
    const layers = layersOf("hybrid", theme);
    const ids = layers.map((l) => l.id);
    for (const id of ["boundaries", "road-major", "road-minor"]) {
      expect(ids.indexOf(`${id}-casing`), id).toBeGreaterThanOrEqual(0);
      expect(ids.indexOf(`${id}-casing`), id).toBeLessThan(ids.indexOf(id));
    }
    const t = themes[IMAGERY_STYLE_THEME].color;
    const labels = layers.filter((l) => l.type === "symbol");
    expect(labels.length).toBeGreaterThan(0);
    for (const l of labels) {
      expect(l.paint!["text-halo-width"]).toBeGreaterThanOrEqual(2);
      expect(l.paint!["text-halo-color"]).toBe(t["marker-outline-imagery-dark"]);
      expect(l.paint!["text-color"]).toBe(t["map-label-on-imagery"]);
    }
    expect(IMAGERY_HALO_WIDTH).toBeGreaterThanOrEqual(2);
    const line = (id: string) => layers.find((l) => l.id === id)!.paint!["line-width"];
    expect(line("boundaries-casing")).toBe(1 + 2 * IMAGERY_HALO_WIDTH);
    expect(line("road-major-casing")).toEqual(["interpolate", ["linear"], ["zoom"], 8, 1 + 4, 15, 4 + 4]);
  });
});

describe.each(["satellite", "hybrid"] as const)("%s style", (kind) => {
  it("is the same for both Dashboard themes", () => {
    expect(serializeMapStyle(kind, "dash-dark")).toBe(serializeMapStyle(kind, "dash-light"));
  });

  it("names no http or https host and uses only token colours", () => {
    const text = serializeMapStyle(kind, "dash-dark");
    expect(text).not.toMatch(/https?:\/\//i);
    expect(JSON.parse(text).glyphs).toBe("/map/glyphs/{fontstack}/{range}.pbf");
    const t = themes[IMAGERY_STYLE_THEME];
    const allowed = new Set<string>([...Object.values(t.color), ...Object.values(t.map ?? {})].map((c) => c.toLowerCase()));
    for (const layer of layersOf(kind, "dash-dark")) {
      for (const [k, v] of Object.entries(layer.paint ?? {})) {
        if (k.endsWith("-color")) expect(allowed.has((v as string).toLowerCase()), `${layer.id} ${k} ${String(v)}`).toBe(true);
      }
    }
  });
});

describe("generated files in public/map", () => {
  it.each(MAP_STYLE_BUILDS)("$kind style for $theme matches the committed file", ({ kind, theme }) => {
    const file = join(process.cwd(), "public/map", styleFile(kind, theme));
    expect(existsSync(file), "run `npm run map:style`").toBe(true);
    expect(readFileSync(file, "utf8").replace(/\r\n/g, "\n")).toBe(serializeMapStyle(kind, theme));
  });

  it("regenerating the styles changes no committed file (Req 17.10)", () => {
    // `--check` runs the generator and compares each file, so it detects the diff `npm run map:style` would make without writing.
    expect(() =>
      execFileSync(process.execPath, ["--import", "tsx", "scripts/build-map-style.ts", "--check"], { cwd: process.cwd(), stdio: "pipe" }),
    ).not.toThrow();
  }, 60_000);
});
