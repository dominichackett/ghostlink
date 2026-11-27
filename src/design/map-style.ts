/**
 * MapLibre style generator for the offline Vector Basemap (Req 44.4, 47.1, 47.2).
 * Every colour comes from the `map-*` tokens and the theme `bg` token. The style has flat fills,
 * road casings and text labels only: no gradient, hillshade, or 3D buildings.
 * Layer names and fields follow the Protomaps basemap schema (v4) of the tileset in public/tiles, which has the layers
 * boundaries, buildings, earth, landcover, landuse, places, pois, roads and water. Roads are filtered on `kind`
 * (highway, major_road, minor_road, path), places on `kind` and `kind_detail`, boundaries on `kind_detail` (admin level).
 * Water bodies and waterways share the `water` layer and differ by geometry type. `pois` is not drawn.
 * The satellite and hybrid styles (Req 17.3 to 17.6, 19) read the imagery tokens and are theme independent.
 */
import { mapAttribution } from "../copy/terms";
import { scale, themes, type ThemeName } from "./tokens";

export const MAP_THEMES = ["dash-dark", "dash-light"] as const satisfies readonly ThemeName[];
export type MapTheme = (typeof MAP_THEMES)[number];

export const MAP_STYLE_KINDS = ["street", "satellite", "hybrid"] as const;
export type MapStyleKind = (typeof MAP_STYLE_KINDS)[number];

/**
 * Style file for a kind and theme, relative to `public/map/` (Req 17.2 to 17.4). The street style follows the
 * Dashboard theme. The satellite and hybrid styles are theme independent, so both themes name the same file.
 */
export function styleFile(kind: MapStyleKind, theme: MapTheme): string {
  if (kind === "satellite") return "style-satellite.json";
  if (kind === "hybrid") return "style-hybrid.json";
  return theme === "dash-dark" ? "style-dark.json" : "style-light.json";
}

/** The distinct (kind, theme) pairs that have their own file: two street files, one satellite, one hybrid. */
export const MAP_STYLE_BUILDS: ReadonlyArray<{ kind: MapStyleKind; theme: MapTheme }> = [
  { kind: "street", theme: "dash-dark" },
  { kind: "street", theme: "dash-light" },
  { kind: "satellite", theme: "dash-dark" },
  { kind: "hybrid", theme: "dash-dark" },
];

/** Theme whose tokens the theme independent imagery styles read (the plate and text tokens are dark on dark here). */
export const IMAGERY_STYLE_THEME: MapTheme = "dash-dark";

export const PMTILES_URL = "pmtiles:///tiles/trinidad.pmtiles";
export const IMAGERY_PMTILES_URL = "pmtiles:///tiles/trinidad-imagery.pmtiles";
/** Imagery tiles are 256 px and the tileset ends at zoom 14. The map scales them up to MAP_MAX_ZOOM (Req 15.11, 17.3). */
export const IMAGERY_TILE_SIZE = 256;
export const IMAGERY_MAX_ZOOM = 14;
/** Halo and casing width on imagery, in CSS px (Req 17.6). */
export const IMAGERY_HALO_WIDTH = 2;
/** Relative so the map never names a host. The controller resolves it against the page origin. */
export const GLYPHS_URL = "/map/glyphs/{fontstack}/{range}.pbf";
export const MAP_MAX_ZOOM = 15;

export const FONT_SANS = "IBM Plex Sans Medium";
export const FONT_MONO = "IBM Plex Mono Bold";
export const HALO_WIDTH = 1.5;

const size = (k: keyof typeof scale.type) => scale.type[k][0];

type Json = Record<string, unknown>;

/** Protomaps `roads.kind` values. Rail and aeroway are left out: the basemap draws roads only. */
const MAJOR = ["highway", "major_road"];
const MINOR = ["minor_road", "path"];
/** Protomaps `landuse.kind` and `landcover.kind` values that read as green space. */
const GREEN_LANDUSE = [
  "park", "nature_reserve", "national_park", "forest", "wood", "grass", "meadow", "golf_course", "cemetery",
  "recreation_ground", "pitch", "grassland", "scrub",
];
const GREEN_LANDCOVER = ["forest", "grassland", "scrub"];
/** Water bodies that are labelled at a point. Rivers, canals and streams are lines and are labelled along the line. */
const WATERWAY_KINDS = ["river", "canal", "stream", "drain", "ditch"];

/** Builds the style of `kind`. The `theme` only matters for `street`. */
export function buildMapStyle(kind: MapStyleKind, theme: MapTheme): Json {
  if (kind === "satellite") return buildSatelliteStyle();
  if (kind === "hybrid") return buildHybridStyle();
  return buildStreetStyle(theme);
}

function imageryBase(): { bg: string; layers: Json[]; source: Json } {
  const bg = themes[IMAGERY_STYLE_THEME].color.bg;
  return {
    bg,
    // No `attribution`: the year differs between builds, so the controller sets it at runtime (Req 16.3).
    source: { type: "raster", url: IMAGERY_PMTILES_URL, tileSize: IMAGERY_TILE_SIZE, maxzoom: IMAGERY_MAX_ZOOM },
    layers: [
      { id: "background", type: "background", paint: { "background-color": bg } },
      { id: "imagery", type: "raster", source: "imagery" },
    ],
  };
}

function buildSatelliteStyle(): Json {
  const { source, layers } = imageryBase();
  return { version: 8, name: "ghostlink-satellite", glyphs: GLYPHS_URL, sources: { imagery: source }, layers };
}

function buildHybridStyle(): Json {
  const { source, layers: base } = imageryBase();
  const t = themes[IMAGERY_STYLE_THEME].color;
  const light = t["marker-outline-imagery-light"] as string;
  const dark = t["marker-outline-imagery-dark"] as string;
  const text = t["map-label-on-imagery"] as string;
  const label = { "text-color": text, "text-halo-color": dark, "text-halo-width": IMAGERY_HALO_WIDTH };
  const lineFilter = (kinds: string[]): unknown[] => ["all", ["==", ["geometry-type"], "LineString"], ["in", ["get", "kind"], ["literal", kinds]]];
  const lineLayout = { "line-cap": "round", "line-join": "round" };
  /** Width of the light line, and of its dark casing, which extends 2 px beyond it on each side (Req 17.6). */
  const major: unknown[] = ["interpolate", ["linear"], ["zoom"], 8, 1, 15, 4];
  const minor: unknown[] = ["interpolate", ["linear"], ["zoom"], 10, 0.5, 15, 2];
  const widened = (stops: Array<[number, number]>): unknown[] =>
    ["interpolate", ["linear"], ["zoom"], ...stops.flatMap(([z, w]) => [z, w + 2 * IMAGERY_HALO_WIDTH])];

  const layers: Json[] = [
    ...base,
    {
      id: "boundaries-casing", type: "line", source: "basemap", "source-layer": "boundaries",
      filter: ["<=", ["get", "kind_detail"], 4],
      paint: { "line-color": dark, "line-width": 1 + 2 * IMAGERY_HALO_WIDTH },
    },
    {
      id: "boundaries", type: "line", source: "basemap", "source-layer": "boundaries",
      filter: ["<=", ["get", "kind_detail"], 4],
      paint: { "line-color": light, "line-width": 1 },
    },
    {
      id: "road-minor-casing", type: "line", source: "basemap", "source-layer": "roads", minzoom: 12,
      filter: lineFilter(MINOR), layout: lineLayout,
      paint: { "line-color": dark, "line-width": widened([[10, 0.5], [15, 2]]) },
    },
    {
      id: "road-major-casing", type: "line", source: "basemap", "source-layer": "roads",
      filter: lineFilter(MAJOR), layout: lineLayout,
      paint: { "line-color": dark, "line-width": widened([[8, 1], [15, 4]]) },
    },
    {
      id: "road-minor", type: "line", source: "basemap", "source-layer": "roads", minzoom: 12,
      filter: lineFilter(MINOR), layout: lineLayout,
      paint: { "line-color": light, "line-width": minor },
    },
    {
      id: "road-major", type: "line", source: "basemap", "source-layer": "roads",
      filter: lineFilter(MAJOR), layout: lineLayout,
      paint: { "line-color": light, "line-width": major },
    },
    {
      id: "water-label", type: "symbol", source: "basemap", "source-layer": "water",
      filter: ["all", ["==", ["geometry-type"], "Polygon"], ["has", "name"]],
      layout: { "text-field": ["get", "name"], "text-font": [FONT_SANS], "text-size": size("sm") },
      paint: label,
    },
    {
      id: "place-town", type: "symbol", source: "basemap", "source-layer": "places", minzoom: 10,
      filter: ["all", ["==", ["get", "kind"], "locality"], inList("kind_detail", ["village", "hamlet", "suburb", "quarter", "neighbourhood"])],
      layout: {
        "text-field": ["get", "name"], "text-font": [FONT_SANS], "text-size": size("md"),
        "symbol-sort-key": ["-", 0, ["coalesce", ["get", "population_rank"], 0]],
      },
      paint: label,
    },
    {
      id: "place-city", type: "symbol", source: "basemap", "source-layer": "places",
      filter: ["any", inList("kind", ["country"]), ["all", ["==", ["get", "kind"], "locality"], inList("kind_detail", ["city", "town"])]],
      layout: {
        "text-field": ["get", "name"], "text-font": [FONT_SANS], "text-size": size("lg"),
        "symbol-sort-key": ["-", 0, ["coalesce", ["get", "population_rank"], 0]],
      },
      paint: label,
    },
  ];
  return {
    version: 8,
    name: "ghostlink-hybrid",
    glyphs: GLYPHS_URL,
    sources: {
      imagery: source,
      basemap: { type: "vector", url: PMTILES_URL, maxzoom: MAP_MAX_ZOOM, attribution: mapAttribution },
    },
    layers,
  };
}

const inList = (key: string, values: readonly string[]): unknown[] => ["in", ["get", key], ["literal", values]];

function buildStreetStyle(theme: MapTheme): Json {
  const map = themes[theme].map;
  if (!map) throw new Error(`Theme ${theme} has no map tokens`);
  const bg = themes[theme].color.bg;

  const halo = (color: string) => ({ "text-halo-color": bg, "text-halo-width": HALO_WIDTH, "text-color": color });
  /** Zoom expressions must be top level, so the casing is a second interpolate that is wider. */
  const roadWidth = (minor: boolean, casing = false): unknown[] => {
    const extra = casing ? (minor ? 1 : 2) : 0;
    return minor
      ? ["interpolate", ["linear"], ["zoom"], 10, 0.5 + extra, 15, 3 + extra]
      : ["interpolate", ["linear"], ["zoom"], 8, 1 + extra, 15, 6 + extra];
  };
  const roadFilter = (kinds: string[]): unknown[] => ["all", ["==", ["geometry-type"], "LineString"], ["in", ["get", "kind"], ["literal", kinds]]];

  const layers: Json[] = [
    { id: "land", type: "background", paint: { "background-color": map["map-land"] } },
    {
      id: "earth", type: "fill", source: "basemap", "source-layer": "earth",
      paint: { "fill-color": map["map-land"], "fill-antialias": false },
    },
    {
      id: "landcover-green", type: "fill", source: "basemap", "source-layer": "landcover",
      filter: inList("kind", GREEN_LANDCOVER),
      paint: { "fill-color": map["map-park"], "fill-antialias": false },
    },
    {
      id: "park", type: "fill", source: "basemap", "source-layer": "landuse",
      filter: inList("kind", GREEN_LANDUSE),
      paint: { "fill-color": map["map-park"], "fill-antialias": false },
    },
    {
      id: "water", type: "fill", source: "basemap", "source-layer": "water",
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: { "fill-color": map["map-water"] },
    },
    {
      id: "waterway", type: "line", source: "basemap", "source-layer": "water", minzoom: 9,
      filter: ["all", ["==", ["geometry-type"], "LineString"], inList("kind", WATERWAY_KINDS)],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": map["map-water"], "line-width": ["interpolate", ["linear"], ["zoom"], 9, 0.5, 15, 3] },
    },
    {
      id: "buildings", type: "fill", source: "basemap", "source-layer": "buildings", minzoom: 13,
      paint: { "fill-color": map["map-building"] },
    },
    {
      id: "boundaries", type: "line", source: "basemap", "source-layer": "boundaries",
      filter: ["<=", ["get", "kind_detail"], 4],
      paint: { "line-color": map["map-boundary"], "line-width": 1 },
    },
    {
      id: "road-minor-casing", type: "line", source: "basemap", "source-layer": "roads", minzoom: 12,
      filter: roadFilter(MINOR), layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": map["map-road-casing"], "line-width": roadWidth(true, true) },
    },
    {
      id: "road-major-casing", type: "line", source: "basemap", "source-layer": "roads",
      filter: roadFilter(MAJOR), layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": map["map-road-casing"], "line-width": roadWidth(false, true) },
    },
    {
      id: "road-minor", type: "line", source: "basemap", "source-layer": "roads", minzoom: 12,
      filter: roadFilter(MINOR), layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": map["map-road-minor"], "line-width": roadWidth(true) },
    },
    {
      id: "road-major", type: "line", source: "basemap", "source-layer": "roads",
      filter: roadFilter(MAJOR), layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": map["map-road-major"], "line-width": roadWidth(false) },
    },
    {
      id: "water-label", type: "symbol", source: "basemap", "source-layer": "water",
      filter: ["all", ["==", ["geometry-type"], "Polygon"], ["has", "name"]],
      layout: { "text-field": ["get", "name"], "text-font": [FONT_SANS], "text-size": size("sm") },
      paint: halo(map["map-water-label"]),
    },
    {
      id: "waterway-label", type: "symbol", source: "basemap", "source-layer": "water", minzoom: 11,
      filter: ["all", ["==", ["geometry-type"], "LineString"], ["has", "name"], inList("kind", WATERWAY_KINDS)],
      layout: { "symbol-placement": "line", "text-field": ["get", "name"], "text-font": [FONT_SANS], "text-size": size("xs") },
      paint: halo(map["map-water-label"]),
    },
    {
      id: "road-label", type: "symbol", source: "basemap", "source-layer": "roads", minzoom: 13,
      filter: ["all", ["==", ["geometry-type"], "LineString"], ["has", "name"]],
      layout: {
        "symbol-placement": "line", "text-field": ["get", "name"], "text-font": [FONT_SANS], "text-size": size("xs"),
      },
      paint: halo(map["map-label"]),
    },
    {
      id: "road-ref", type: "symbol", source: "basemap", "source-layer": "roads", minzoom: 10,
      filter: ["all", ["==", ["geometry-type"], "LineString"], ["has", "ref"]],
      layout: {
        "symbol-placement": "line", "text-field": ["get", "ref"], "text-font": [FONT_MONO], "text-size": size("xs"),
      },
      paint: halo(map["map-label"]),
    },
    {
      id: "place-town", type: "symbol", source: "basemap", "source-layer": "places", minzoom: 10,
      filter: ["all", ["==", ["get", "kind"], "locality"], inList("kind_detail", ["village", "hamlet", "suburb", "quarter", "neighbourhood"])],
      layout: {
        "text-field": ["get", "name"], "text-font": [FONT_SANS], "text-size": size("md"),
        "symbol-sort-key": ["-", 0, ["coalesce", ["get", "population_rank"], 0]],
      },
      paint: halo(map["map-label"]),
    },
    {
      id: "place-city", type: "symbol", source: "basemap", "source-layer": "places",
      filter: ["any", inList("kind", ["country"]), ["all", ["==", ["get", "kind"], "locality"], inList("kind_detail", ["city", "town"])]],
      layout: {
        "text-field": ["get", "name"], "text-font": [FONT_SANS], "text-size": size("lg"),
        "symbol-sort-key": ["-", 0, ["coalesce", ["get", "population_rank"], 0]],
      },
      paint: halo(map["map-label"]),
    },
  ];
  return {
    version: 8,
    name: `ghostlink-${theme}`,
    glyphs: GLYPHS_URL,
    sources: {
      basemap: { type: "vector", url: PMTILES_URL, maxzoom: MAP_MAX_ZOOM, attribution: mapAttribution },
    },
    layers,
  };
}

export function serializeMapStyle(kind: MapStyleKind, theme: MapTheme): string {
  return JSON.stringify(buildMapStyle(kind, theme), null, 2) + "\n";
}
