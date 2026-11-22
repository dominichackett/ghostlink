/**
 * MapLibre style generator for the offline Vector Basemap (Req 44.4, 47.1, 47.2).
 * Every colour comes from the `map-*` tokens and the theme `bg` token. The style has flat fills,
 * road casings and text labels only: no gradient, hillshade, or 3D buildings.
 * Layer names follow the OpenMapTiles schema that the Planetiler build writes (scripts/fetch-tiles.ts).
 */
import { scale, themes, type ThemeName } from "./tokens";

export const MAP_THEMES = ["dash-dark", "dash-light"] as const satisfies readonly ThemeName[];
export type MapTheme = (typeof MAP_THEMES)[number];

/** Style file written for each Dashboard theme, relative to `public/map/`. */
export const MAP_STYLE_FILES: Record<MapTheme, string> = {
  "dash-dark": "style-dark.json",
  "dash-light": "style-light.json",
};

export const PMTILES_URL = "pmtiles:///tiles/trinidad.pmtiles";
/** Relative so the map never names a host. The controller resolves it against the page origin. */
export const GLYPHS_URL = "/map/glyphs/{fontstack}/{range}.pbf";
export const MAP_MAX_ZOOM = 15;

export const FONT_SANS = "IBM Plex Sans Medium";
export const FONT_MONO = "IBM Plex Mono Bold";
export const HALO_WIDTH = 1.5;

const size = (k: keyof typeof scale.type) => scale.type[k][0];

type Json = Record<string, unknown>;

const MAJOR = ["motorway", "trunk", "primary", "secondary", "tertiary"];
const MINOR = ["minor", "service", "track", "path"];

export function buildMapStyle(theme: MapTheme): Json {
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
  const roadFilter = (classes: string[]): unknown[] => ["all", ["==", ["geometry-type"], "LineString"], ["in", ["get", "class"], ["literal", classes]]];

  const layers: Json[] = [
    { id: "land", type: "background", paint: { "background-color": map["map-land"] } },
    {
      id: "park", type: "fill", source: "basemap", "source-layer": "landuse",
      filter: ["in", ["get", "class"], ["literal", ["park", "cemetery", "playground", "pitch"]]],
      paint: { "fill-color": map["map-park"], "fill-antialias": false },
    },
    {
      id: "landcover-green", type: "fill", source: "basemap", "source-layer": "landcover",
      filter: ["in", ["get", "class"], ["literal", ["grass", "wood"]]],
      paint: { "fill-color": map["map-park"], "fill-antialias": false },
    },
    { id: "water", type: "fill", source: "basemap", "source-layer": "water", paint: { "fill-color": map["map-water"] } },
    {
      id: "building", type: "fill", source: "basemap", "source-layer": "building", minzoom: 13,
      paint: { "fill-color": map["map-building"] },
    },
    {
      id: "boundary", type: "line", source: "basemap", "source-layer": "boundary",
      filter: ["<=", ["get", "admin_level"], 4],
      paint: { "line-color": map["map-boundary"], "line-width": 1 },
    },
    {
      id: "road-minor-casing", type: "line", source: "basemap", "source-layer": "transportation", minzoom: 12,
      filter: roadFilter(MINOR), layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": map["map-road-casing"], "line-width": roadWidth(true, true) },
    },
    {
      id: "road-major-casing", type: "line", source: "basemap", "source-layer": "transportation",
      filter: roadFilter(MAJOR), layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": map["map-road-casing"], "line-width": roadWidth(false, true) },
    },
    {
      id: "road-minor", type: "line", source: "basemap", "source-layer": "transportation", minzoom: 12,
      filter: roadFilter(MINOR), layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": map["map-road-minor"], "line-width": roadWidth(true) },
    },
    {
      id: "road-major", type: "line", source: "basemap", "source-layer": "transportation",
      filter: roadFilter(MAJOR), layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": map["map-road-major"], "line-width": roadWidth(false) },
    },
    {
      id: "water-label", type: "symbol", source: "basemap", "source-layer": "water_name",
      layout: { "text-field": ["get", "name"], "text-font": [FONT_SANS], "text-size": size("sm") },
      paint: halo(map["map-water-label"]),
    },
    {
      id: "road-label", type: "symbol", source: "basemap", "source-layer": "transportation_name", minzoom: 13,
      layout: {
        "symbol-placement": "line", "text-field": ["get", "name"], "text-font": [FONT_SANS], "text-size": size("xs"),
      },
      paint: halo(map["map-label"]),
    },
    {
      id: "road-ref", type: "symbol", source: "basemap", "source-layer": "transportation_name", minzoom: 10,
      filter: ["has", "ref"],
      layout: {
        "symbol-placement": "line", "text-field": ["get", "ref"], "text-font": [FONT_MONO], "text-size": size("xs"),
      },
      paint: halo(map["map-label"]),
    },
    {
      id: "place-town", type: "symbol", source: "basemap", "source-layer": "place",
      filter: ["in", ["get", "class"], ["literal", ["suburb", "village", "town", "hamlet"]]],
      layout: { "text-field": ["get", "name"], "text-font": [FONT_SANS], "text-size": size("md") },
      paint: halo(map["map-label"]),
    },
    {
      id: "place-city", type: "symbol", source: "basemap", "source-layer": "place",
      filter: ["in", ["get", "class"], ["literal", ["city", "island", "country"]]],
      layout: { "text-field": ["get", "name"], "text-font": [FONT_SANS], "text-size": size("lg") },
      paint: halo(map["map-label"]),
    },
  ];

  return {
    version: 8,
    name: `ghostlink-${theme}`,
    glyphs: GLYPHS_URL,
    sources: {
      basemap: { type: "vector", url: PMTILES_URL, maxzoom: MAP_MAX_ZOOM, attribution: "\u00A9 OpenStreetMap contributors" },
    },
    layers,
  };
}

export function serializeMapStyle(theme: MapTheme): string {
  return JSON.stringify(buildMapStyle(theme), null, 2) + "\n";
}
