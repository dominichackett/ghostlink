import { open } from "node:fs/promises";
import { gunzipSync } from "node:zlib";

/**
 * PMTiles version 3 header and metadata reader (ghostlink-admin-maps Req 15.9, 18.8).
 * Layout: https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md, chapter 3.
 */

/** Fixed size of the v3 header. */
export const PMTILES_HEADER_BYTES = 127;
/** Upper bound for the metadata block we are willing to read into memory. */
export const MAX_METADATA_BYTES = 1024 * 1024;

/** `internal_compression` values of the spec (chapter 3.3). */
export const PMTILES_COMPRESSION = { unknown: 0, none: 1, gzip: 2, brotli: 3, zstd: 4 } as const;
/** `tile_type` values of the spec (chapter 3.2). */
export const PMTILES_TILE_TYPE = { unknown: 0, mvt: 1, png: 2, jpeg: 3, webp: 4, avif: 5, mlt: 6 } as const;

const MAGIC = "PMTiles";

export type Bounds = { west: number; south: number; east: number; north: number };

export interface PmtilesHeader {
  version: number;
  metadataOffset: number;
  metadataLength: number;
  internalCompression: number;
  tileCompression: number;
  tileType: number;
  minZoom: number;
  maxZoom: number;
  bounds: Bounds;
}

export type HeaderResult = { ok: true; header: PmtilesHeader } | { ok: false; reason: string };

/** Parse the 127-byte header. Offsets follow chapter 3.1 of the spec. Never throws. */
export function parsePmtilesHeader(buf: Uint8Array): HeaderResult {
  if (buf.length < PMTILES_HEADER_BYTES) {
    return { ok: false, reason: `file is shorter than the ${PMTILES_HEADER_BYTES}-byte PMTiles header` };
  }
  const magic = Buffer.from(buf.buffer, buf.byteOffset, MAGIC.length).toString("latin1");
  if (magic !== MAGIC) return { ok: false, reason: "not a PMTiles file" };
  const v = new DataView(buf.buffer, buf.byteOffset, PMTILES_HEADER_BYTES);
  const version = v.getUint8(7);
  if (version !== 3) return { ok: false, reason: `PMTiles version ${version} is not supported, version 3 is required` };
  const u64 = (o: number) => Number(v.getBigUint64(o, true));
  const e7 = (o: number) => v.getInt32(o, true) / 1e7;
  return {
    ok: true,
    header: {
      version,
      metadataOffset: u64(24),
      metadataLength: u64(32),
      internalCompression: v.getUint8(97),
      tileCompression: v.getUint8(98),
      tileType: v.getUint8(99),
      minZoom: v.getUint8(100),
      maxZoom: v.getUint8(101),
      // Positions are lon then lat (chapter 3.4): min at 102, max at 110.
      bounds: { west: e7(102), south: e7(106), east: e7(110), north: e7(114) },
    },
  };
}

/** True for the raster tile types PNG, JPEG, WebP and AVIF. */
export function isRasterTileType(tileType: number): boolean {
  return (
    tileType === PMTILES_TILE_TYPE.png ||
    tileType === PMTILES_TILE_TYPE.jpeg ||
    tileType === PMTILES_TILE_TYPE.webp ||
    tileType === PMTILES_TILE_TYPE.avif
  );
}

export type SatelliteInfo =
  | {
      available: true;
      bytes: number;
      minZoom: number;
      maxZoom: number;
      bounds: Bounds;
      attribution?: string;
      period?: string;
      luminance?: { p02: number; p98: number };
    }
  | { available: false; reason: string };

function num(x: unknown): number | undefined {
  const n = typeof x === "string" && x.trim() !== "" ? Number(x) : x;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
}

function str(x: unknown): string | undefined {
  return typeof x === "string" && x.length > 0 ? x : undefined;
}

/** Period is stored as `start/end` text, or as an object or pair of dates. */
function periodText(x: unknown): string | undefined {
  if (Array.isArray(x) && x.length === 2 && x.every((d) => typeof d === "string")) return `${x[0]}/${x[1]}`;
  if (x && typeof x === "object") {
    const { start, end } = x as { start?: unknown; end?: unknown };
    if (typeof start === "string" && typeof end === "string") return `${start}/${end}`;
  }
  return str(x);
}

function parseMetadata(raw: Buffer, compression: number): Record<string, unknown> | null {
  try {
    const bytes = compression === PMTILES_COMPRESSION.gzip ? gunzipSync(raw) : raw;
    const json: unknown = JSON.parse(bytes.toString("utf8"));
    return json && typeof json === "object" && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Read the header and metadata of the Satellite Tileset. Reports `available: true` only for a v3 raster archive.
 * Never throws: every failure becomes `{ available: false, reason }` (Req 15.9).
 */
export async function readSatelliteInfo(filePath: string): Promise<SatelliteInfo> {
  let handle;
  try {
    handle = await open(filePath, "r");
  } catch {
    return { available: false, reason: "tileset file is missing" };
  }
  try {
    const { size } = await handle.stat();
    const head = Buffer.alloc(PMTILES_HEADER_BYTES);
    const { bytesRead } = await handle.read(head, 0, PMTILES_HEADER_BYTES, 0);
    const parsed = parsePmtilesHeader(head.subarray(0, bytesRead));
    if (!parsed.ok) return { available: false, reason: parsed.reason };
    const h = parsed.header;
    if (!isRasterTileType(h.tileType)) return { available: false, reason: "not raster" };

    let meta: Record<string, unknown> = {};
    if (h.metadataLength > 0) {
      if (h.metadataLength > MAX_METADATA_BYTES || h.metadataOffset + h.metadataLength > size) {
        return { available: false, reason: "metadata block is out of range or truncated" };
      }
      const raw = Buffer.alloc(h.metadataLength);
      const r = await handle.read(raw, 0, h.metadataLength, h.metadataOffset);
      if (r.bytesRead !== h.metadataLength) return { available: false, reason: "metadata block is truncated" };
      const parsedMeta = parseMetadata(raw, h.internalCompression);
      if (!parsedMeta) return { available: false, reason: "metadata is not valid JSON" };
      meta = parsedMeta;
    }

    const info: SatelliteInfo = {
      available: true,
      bytes: size,
      minZoom: h.minZoom,
      maxZoom: h.maxZoom,
      bounds: h.bounds,
    };
    const attribution = str(meta.attribution);
    if (attribution) info.attribution = attribution;
    const period = periodText(meta.period);
    if (period) info.period = period;
    const p02 = num(meta.luminance_p02);
    const p98 = num(meta.luminance_p98);
    if (p02 !== undefined && p98 !== undefined) info.luminance = { p02, p98 };
    return info;
  } catch {
    return { available: false, reason: "tileset could not be read" };
  } finally {
    await handle.close().catch(() => undefined);
  }
}
