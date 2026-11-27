import { gzipSync } from "node:zlib";

/** Builds a minimal PMTiles v3 file in memory for tests. No binary is committed. */
export interface FixtureOptions {
  tileType?: number;
  /** 1 none, 2 gzip. */
  internalCompression?: number;
  metadata?: Record<string, unknown> | string | null;
  minZoom?: number;
  maxZoom?: number;
  bounds?: [number, number, number, number];
  version?: number;
  magic?: string;
}

export function buildPmtiles(o: FixtureOptions = {}): Buffer {
  const compression = o.internalCompression ?? 2;
  const metaJson = o.metadata === null ? "" : typeof o.metadata === "string" ? o.metadata : JSON.stringify(o.metadata ?? {});
  const metaRaw = Buffer.from(metaJson, "utf8");
  const meta = compression === 2 && metaRaw.length > 0 ? gzipSync(metaRaw) : metaRaw;
  const tiles = Buffer.alloc(64, 0xab);

  const head = Buffer.alloc(127);
  head.write(o.magic ?? "PMTiles", 0, "latin1");
  head.writeUInt8(o.version ?? 3, 7);
  head.writeBigUInt64LE(127n, 8); // root directory offset
  head.writeBigUInt64LE(0n, 16); // root directory length
  head.writeBigUInt64LE(127n, 24); // metadata offset
  head.writeBigUInt64LE(BigInt(meta.length), 32); // metadata length
  head.writeBigUInt64LE(BigInt(127 + meta.length), 40); // leaf directories offset
  head.writeBigUInt64LE(0n, 48);
  head.writeBigUInt64LE(BigInt(127 + meta.length), 56); // tile data offset
  head.writeBigUInt64LE(BigInt(tiles.length), 64);
  head.writeUInt8(1, 96); // clustered
  head.writeUInt8(compression, 97);
  head.writeUInt8(1, 98); // tile compression: none (JPEG)
  head.writeUInt8(o.tileType ?? 3, 99);
  head.writeUInt8(o.minZoom ?? 0, 100);
  head.writeUInt8(o.maxZoom ?? 14, 101);
  const [w, s, e, n] = o.bounds ?? [-61.95, 10.03, -60.89, 10.85];
  head.writeInt32LE(Math.round(w * 1e7), 102);
  head.writeInt32LE(Math.round(s * 1e7), 106);
  head.writeInt32LE(Math.round(e * 1e7), 110);
  head.writeInt32LE(Math.round(n * 1e7), 114);
  return Buffer.concat([head, meta, tiles]);
}
