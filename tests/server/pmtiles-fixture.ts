import { deflateSync, gzipSync } from "node:zlib";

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
  /**
   * One raster tile that every tile id up to `maxZoom` resolves to, through a single directory entry with a run length.
   * A browser then draws a real, uniform raster at any zoom without a large file. Sets the tile type to PNG.
   */
  uniformTile?: Buffer;
}

/** Number of tile ids of zoom levels 0 to `z` in a PMTiles archive: (4^(z+1) - 1) / 3. */
export function tileIdCount(z: number): number {
  return (4 ** (z + 1) - 1) / 3;
}

function varint(n: number): number[] {
  const out: number[] = [];
  let v = n;
  while (v >= 128) {
    out.push((v % 128) | 128);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return out;
}

/** Serialized root directory of one entry: tile id 0, `run` tiles, the data at offset 0. */
function uniformDirectory(run: number, length: number): Buffer {
  return Buffer.from([
    ...varint(1), // entries
    ...varint(0), // tile id delta
    ...varint(run), // run length
    ...varint(length), // length
    ...varint(1), // offset 0, stored as offset + 1
  ]);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** A `size` by `size` PNG of one colour, 8-bit RGB. */
export function solidPng(size: number, [r, g, b]: [number, number, number]): Buffer {
  const row = Buffer.alloc(1 + size * 3);
  for (let x = 0; x < size; x += 1) row.set([r, g, b], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8-bit, RGB, deflate, no filter, no interlace
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function buildPmtiles(o: FixtureOptions = {}): Buffer {
  const compression = o.internalCompression ?? 2;
  const metaJson = o.metadata === null ? "" : typeof o.metadata === "string" ? o.metadata : JSON.stringify(o.metadata ?? {});
  const metaRaw = Buffer.from(metaJson, "utf8");
  const meta = compression === 2 && metaRaw.length > 0 ? gzipSync(metaRaw) : metaRaw;
  const maxZoom = o.maxZoom ?? 14;
  const tiles = o.uniformTile ?? Buffer.alloc(64, 0xab);
  const dirRaw = o.uniformTile ? uniformDirectory(tileIdCount(maxZoom), o.uniformTile.length) : Buffer.alloc(0);
  const dir = compression === 2 && dirRaw.length > 0 ? gzipSync(dirRaw) : dirRaw;

  const head = Buffer.alloc(127);
  head.write(o.magic ?? "PMTiles", 0, "latin1");
  head.writeUInt8(o.version ?? 3, 7);
  head.writeBigUInt64LE(127n, 8); // root directory offset
  head.writeBigUInt64LE(BigInt(dir.length), 16); // root directory length
  head.writeBigUInt64LE(BigInt(127 + dir.length), 24); // metadata offset
  head.writeBigUInt64LE(BigInt(meta.length), 32); // metadata length
  head.writeBigUInt64LE(BigInt(127 + dir.length + meta.length), 40); // leaf directories offset
  head.writeBigUInt64LE(0n, 48);
  head.writeBigUInt64LE(BigInt(127 + dir.length + meta.length), 56); // tile data offset
  head.writeBigUInt64LE(BigInt(tiles.length), 64);
  head.writeUInt8(1, 96); // clustered
  head.writeUInt8(compression, 97);
  head.writeUInt8(1, 98); // tile compression: none (PNG and JPEG are already compressed)
  head.writeUInt8(o.tileType ?? (o.uniformTile ? 2 : 3), 99);
  head.writeUInt8(o.minZoom ?? 0, 100);
  head.writeUInt8(maxZoom, 101);
  const [w, s, e, n] = o.bounds ?? [-61.95, 10.03, -60.89, 10.85];
  head.writeInt32LE(Math.round(w * 1e7), 102);
  head.writeInt32LE(Math.round(s * 1e7), 106);
  head.writeInt32LE(Math.round(e * 1e7), 110);
  head.writeInt32LE(Math.round(n * 1e7), 114);
  return Buffer.concat([head, dir, meta, tiles]);
}
