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

/** The metadata inputs that `composite-report.json` (written by scripts/imagery/build_composite.py) supplies. */
export interface CompositeReport {
  /** Acquisition dates of the scenes used (`sensing_dates`). */
  sceneDates: string[];
  sceneCount: number;
  stacUrl: string;
  collection: string;
  periodStart: string;
  periodEnd: string;
  /** Licence name recorded by the pipeline. Defaults to `IMAGERY_LICENCE` (Req 16.6, 16.7). */
  licence?: string;
}

/** `composite-report.json` after validation, with the parts that go into `BuildInfo` as well. */
export interface ParsedCompositeReport {
  report: CompositeReport;
  stretch: Record<string, number>;
  toolVersions: Record<string, string>;
  luminanceP02: number;
  luminanceP98: number;
  /** Share of pixels with no valid observation in any scene, in percent (Req 26.12). */
  residualGapPercent: number;
  skippedScenes: number;
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

function requireString(o: Record<string, unknown>, key: string): string {
  const v = o[key];
  if (typeof v !== "string" || v.length === 0) throw new Error(`composite-report.json has no text value "${key}".`);
  return v;
}

function requireNumber(o: unknown, key: string, label = key): number {
  const v = isRecord(o) ? o[key] : undefined;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`composite-report.json has no number "${label}".`);
  return v;
}

/**
 * Validate the JSON of `composite-report.json` and map its snake_case fields (Req 26.12, 26.16).
 * Throws an Error with a message for the maintainer when the report is missing a field or has `status` other than `ok`.
 */
export function parseCompositeReport(raw: unknown): ParsedCompositeReport {
  if (!isRecord(raw)) throw new Error("composite-report.json is not a JSON object.");
  if (raw.status !== "ok") {
    const why = typeof raw.error === "string" ? ` ${raw.error}` : "";
    throw new Error(`The composite build did not finish (status "${String(raw.status)}").${why}`);
  }
  const dates = raw.sensing_dates;
  if (!Array.isArray(dates) || !dates.every((d) => typeof d === "string")) {
    throw new Error('composite-report.json has no list "sensing_dates".');
  }
  const period = raw.period;
  if (!isRecord(period)) throw new Error('composite-report.json has no "period".');
  const stretch = raw.stretch;
  if (!isRecord(stretch)) throw new Error('composite-report.json has no "stretch".');
  const stretchOut: Record<string, number> = {};
  for (const k of Object.keys(stretch)) stretchOut[k] = requireNumber(stretch, k, `stretch.${k}`);
  const versions = raw.tool_versions;
  if (!isRecord(versions)) throw new Error('composite-report.json has no "tool_versions".');
  const versionsOut: Record<string, string> = {};
  for (const [k, v] of Object.entries(versions)) versionsOut[k] = String(v);
  const lum = raw.luminance;
  const shares = raw.class_share_percent;
  const skipped = raw.skipped_scenes;
  const report: CompositeReport = {
    sceneDates: dates as string[],
    sceneCount: requireNumber(raw, "scene_count"),
    stacUrl: requireString(raw, "stac_url"),
    collection: requireString(raw, "collection"),
    periodStart: requireString(period, "start"),
    periodEnd: requireString(period, "end"),
  };
  if (typeof raw.licence === "string" && raw.licence.length > 0) report.licence = raw.licence;
  return {
    report,
    stretch: stretchOut,
    toolVersions: versionsOut,
    luminanceP02: requireNumber(lum, "p02", "luminance.p02"),
    luminanceP98: requireNumber(lum, "p98", "luminance.p98"),
    residualGapPercent: requireNumber(shares, "residual_gap", "class_share_percent.residual_gap"),
    skippedScenes: Array.isArray(skipped) ? skipped.length : 0,
  };
}

/** What the build wrapper knows after tiling. */
export interface BuildInfo {
  name: string;
  /** west, south, east, north in degrees. */
  bounds: [number, number, number, number];
  minZoom: number;
  maxZoom: number;
  /** Byte size of the tile archive when the rows are written (the MBTiles file). The server reports the real file size from the file system. */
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
    licence: report.licence ?? IMAGERY_LICENCE,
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
