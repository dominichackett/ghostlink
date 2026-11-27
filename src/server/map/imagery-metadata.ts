import { imageryAttribution } from "../../copy/terms";

/** Pure helpers of the Imagery Pipeline (ghostlink-admin-maps Req 15.3, 16.7, 26.16, 26.17). */

/** The build fails above this size (Req 15.3, 26.17). 150 MB is taken as 150 x 1024 x 1024 bytes. */
export const MAX_TILESET_BYTES = 150 * 1024 * 1024;

export const IMAGERY_LICENCE = "Copernicus Sentinel data, free, full and open";

/** Keys of the design Metadata table, in the order the pipeline writes them. */
export const TILESET_METADATA_KEYS = [
  "name",
  "format",
  "bounds",
  "minzoom",
  "maxzoom",
  "attribution",
  "licence",
  "source",
  "collection",
  "period",
  "sensing_years",
  "scene_count",
  "build_date",
  "bytes",
  "stretch",
  "tool_versions",
  "luminance_p02",
  "luminance_p98",
] as const;

export type TilesetMetadataKey = (typeof TILESET_METADATA_KEYS)[number];

/** Distinct sensing years of ISO dates (`2025-01-31` or full timestamps), ascending. Unparseable dates are ignored. */
export function sensingYears(sceneDates: readonly string[]): number[] {
  const years = new Set<number>();
  for (const d of sceneDates) {
    const m = /^(\d{4})-\d{2}-\d{2}/.exec(d.trim());
    if (m) years.add(Number(m[1]));
  }
  return [...years].sort((a, b) => a - b);
}

/** What `composite-report.json` supplies. */
export interface CompositeReport {
  /** Acquisition dates of the scenes used. */
  sceneDates: string[];
  sceneCount: number;
  stacUrl: string;
  collection: string;
  periodStart: string;
  periodEnd: string;
}

/** What the build wrapper knows after tiling. */
export interface BuildInfo {
  name: string;
  /** west, south, east, north in degrees. */
  bounds: [number, number, number, number];
  minZoom: number;
  maxZoom: number;
  bytes: number;
  buildDate: string;
  /** The fixed stretch constants, written as JSON. */
  stretch: Record<string, number>;
  toolVersions: Record<string, string>;
  /** 2nd and 98th percentile of relative luminance of the zoom 10 tiles. */
  luminanceP02: number;
  luminanceP98: number;
}

/**
 * MBTiles `metadata` rows (all values are text) for the Satellite Tileset (Req 16.7, 26.16).
 * Throws when the report holds no valid scene date, because the attribution needs a year.
 */
export function buildTilesetMetadata(report: CompositeReport, build: BuildInfo): Record<TilesetMetadataKey, string> {
  const years = sensingYears(report.sceneDates);
  if (years.length === 0) {
    throw new Error("Composite report holds no valid scene date. Rebuild the composite before writing metadata.");
  }
  return {
    name: build.name,
    format: "jpg",
    bounds: build.bounds.join(","),
    minzoom: String(build.minZoom),
    maxzoom: String(build.maxZoom),
    attribution: imageryAttribution(years),
    licence: IMAGERY_LICENCE,
    source: report.stacUrl,
    collection: report.collection,
    period: `${report.periodStart}/${report.periodEnd}`,
    sensing_years: years.join(","),
    scene_count: String(report.sceneCount),
    build_date: build.buildDate,
    bytes: String(build.bytes),
    stretch: JSON.stringify(build.stretch),
    tool_versions: JSON.stringify(build.toolVersions),
    luminance_p02: String(build.luminanceP02),
    luminance_p98: String(build.luminanceP98),
  };
}

export type SizeCheck = { ok: true } | { ok: false; message: string };

/** The size gate: fails above 150 MB (Req 15.3, 26.17). */
export function checkTilesetSize(bytes: number): SizeCheck {
  if (bytes <= MAX_TILESET_BYTES) return { ok: true };
  const mb = (bytes / (1024 * 1024)).toFixed(1);
  return {
    ok: false,
    message: `Satellite tileset is ${mb} MB, above the 150 MB limit. Lower the JPEG quality or the maximum zoom and rebuild.`,
  };
}
