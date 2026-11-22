/**
 * Offline generator for MapLibre SDF glyph ranges (Req 47.1, 47.2). It reads the self-hosted IBM Plex
 * WOFF2 files from assets/fonts, rasterises each outline into a signed distance field with the same
 * parameters as fontnik (24 px em, 3 px buffer, radius 8, cutoff 0.25) and writes the PBF files that
 * MapLibre requests as `{fontstack}/{start}-{end}.pbf`. Pure TypeScript, so no native build and no network.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// @ts-expect-error opentype.js ships no type declarations
import opentype from "opentype.js";
import wawoff2 from "wawoff2";

export const GLYPH_SIZE = 24;
export const GLYPH_BUFFER = 3;
export const GLYPH_RADIUS = 8;
export const GLYPH_CUTOFF = 0.25;
export const RANGE_SIZE = 256;

export interface FontSource {
  /** Font stack name, also the directory name MapLibre requests. */
  stack: string;
  /** File under assets/fonts. */
  file: string;
}

export const GLYPH_FONTS: readonly FontSource[] = [
  { stack: "IBM Plex Sans Medium", file: "IBMPlexSans-500.woff2" },
  { stack: "IBM Plex Mono Bold", file: "IBMPlexMono-700.woff2" },
];

export interface GlyphData {
  id: number;
  bitmap: Uint8Array;
  width: number;
  height: number;
  left: number;
  top: number;
  advance: number;
}

type Point = [number, number];
type Contour = Point[];

interface OtCommand { type: string; x?: number; y?: number; x1?: number; y1?: number; x2?: number; y2?: number }
interface OtGlyph {
  advanceWidth?: number;
  getPath(x: number, y: number, size: number): { commands: OtCommand[] };
}
export interface OtFont {
  unitsPerEm: number;
  ascender: number;
  tables: { cmap: { glyphIndexMap: Record<string, number> } };
  glyphs: { get(index: number): OtGlyph };
}

export async function loadFont(path: string): Promise<OtFont> {
  const ttf = await wawoff2.decompress(readFileSync(path));
  const bytes = new Uint8Array(ttf);
  return opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)) as OtFont;
}

/** Flattens the path commands into closed polylines. */
function flatten(commands: OtCommand[]): Contour[] {
  const contours: Contour[] = [];
  let cur: Contour = [];
  let cx = 0;
  let cy = 0;
  const STEPS = 8;
  const close = () => {
    if (cur.length > 2) contours.push(cur);
    cur = [];
  };
  for (const c of commands) {
    if (c.type === "M") {
      close();
      cx = c.x!; cy = c.y!;
      cur.push([cx, cy]);
    } else if (c.type === "L") {
      cx = c.x!; cy = c.y!;
      cur.push([cx, cy]);
    } else if (c.type === "Q") {
      for (let i = 1; i <= STEPS; i++) {
        const t = i / STEPS;
        const u = 1 - t;
        cur.push([u * u * cx + 2 * u * t * c.x1! + t * t * c.x!, u * u * cy + 2 * u * t * c.y1! + t * t * c.y!]);
      }
      cx = c.x!; cy = c.y!;
    } else if (c.type === "C") {
      for (let i = 1; i <= STEPS; i++) {
        const t = i / STEPS;
        const u = 1 - t;
        cur.push([
          u * u * u * cx + 3 * u * u * t * c.x1! + 3 * u * t * t * c.x2! + t * t * t * c.x!,
          u * u * u * cy + 3 * u * u * t * c.y1! + 3 * u * t * t * c.y2! + t * t * t * c.y!,
        ]);
      }
      cx = c.x!; cy = c.y!;
    } else if (c.type === "Z") {
      close();
    }
  }
  close();
  return contours;
}

function segDistSq(px: number, py: number, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  let t = len === 0 ? 0 : ((px - a[0]) * dx + (py - a[1]) * dy) / len;
  t = Math.max(0, Math.min(1, t));
  const ex = a[0] + t * dx - px;
  const ey = a[1] + t * dy - py;
  return ex * ex + ey * ey;
}

/** Nonzero winding number of the point against all contours. */
function winding(px: number, py: number, contours: Contour[]): number {
  let w = 0;
  for (const poly of contours) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      if (a[1] <= py) {
        if (b[1] > py && (b[0] - a[0]) * (py - a[1]) - (px - a[0]) * (b[1] - a[1]) > 0) w++;
      } else if (b[1] <= py && (b[0] - a[0]) * (py - a[1]) - (px - a[0]) * (b[1] - a[1]) < 0) {
        w--;
      }
    }
  }
  return w;
}

/** Builds one glyph. Returns an entry without bitmap for outlines with no area, such as the space. */
export function renderGlyph(font: OtFont, codePoint: number, glyphIndex: number): GlyphData {
  const glyph = font.glyphs.get(glyphIndex);
  const advance = Math.round(((glyph.advanceWidth ?? 0) * GLYPH_SIZE) / font.unitsPerEm);
  const contours = flatten(glyph.getPath(0, 0, GLYPH_SIZE).commands);
  if (contours.length === 0) return { id: codePoint, bitmap: new Uint8Array(0), width: 0, height: 0, left: 0, top: 0, advance };

  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const poly of contours) {
    for (const [x, y] of poly) {
      x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y);
    }
  }
  const originX = Math.floor(x1);
  const originY = Math.floor(y1);
  const width = Math.ceil(x2) - originX;
  const height = Math.ceil(y2) - originY;
  const outW = width + 2 * GLYPH_BUFFER;
  const outH = height + 2 * GLYPH_BUFFER;
  const bitmap = new Uint8Array(outW * outH);

  for (let j = 0; j < outH; j++) {
    for (let i = 0; i < outW; i++) {
      const px = originX - GLYPH_BUFFER + i + 0.5;
      const py = originY - GLYPH_BUFFER + j + 0.5;
      let best = Infinity;
      for (const poly of contours) {
        for (let k = 0; k < poly.length; k++) {
          const d = segDistSq(px, py, poly[k], poly[(k + 1) % poly.length]);
          if (d < best) best = d;
        }
      }
      const dist = Math.sqrt(best) * (winding(px, py, contours) !== 0 ? -1 : 1);
      const v = 255 - 255 * (dist / GLYPH_RADIUS + GLYPH_CUTOFF);
      bitmap[j * outW + i] = Math.max(0, Math.min(255, Math.round(v)));
    }
  }
  const ascender = Math.round((font.ascender * GLYPH_SIZE) / font.unitsPerEm);
  // Canvas y grows downward from the baseline, so the glyph top above the baseline is -originY.
  return { id: codePoint, bitmap, width, height, left: originX, top: -originY - ascender, advance };
}

// ---- Protocol buffer encoding (glyphs.proto: glyph, fontstack, glyphs) ----

function varint(n: number): number[] {
  const out: number[] = [];
  let v = n >>> 0;
  while (v > 0x7f) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return out;
}
const zigzag = (n: number) => ((n << 1) ^ (n >> 31)) >>> 0;
const tag = (field: number, wire: number) => varint((field << 3) | wire);
const bytesField = (field: number, data: ArrayLike<number>) => [...tag(field, 2), ...varint(data.length), ...Array.from(data)];

export function encodeGlyph(g: GlyphData): number[] {
  return [
    ...tag(1, 0), ...varint(g.id),
    ...(g.bitmap.length > 0 ? bytesField(2, g.bitmap) : []),
    ...tag(3, 0), ...varint(g.width),
    ...tag(4, 0), ...varint(g.height),
    ...tag(5, 0), ...varint(zigzag(g.left)),
    ...tag(6, 0), ...varint(zigzag(g.top)),
    ...tag(7, 0), ...varint(g.advance),
  ];
}

export function encodeRange(stack: string, range: string, glyphs: GlyphData[]): Uint8Array {
  const name = Array.from(new TextEncoder().encode(stack));
  const rangeBytes = Array.from(new TextEncoder().encode(range));
  const fontstack = [
    ...bytesField(1, name),
    ...bytesField(2, rangeBytes),
    ...glyphs.flatMap((g) => bytesField(3, encodeGlyph(g))),
  ];
  return Uint8Array.from(bytesField(1, fontstack));
}

/** Writes every 256-code-point range that holds at least one glyph of the font. Returns the file names. */
export async function writeGlyphRanges(source: FontSource, fontsDir: string, outDir: string): Promise<string[]> {
  const font = await loadFont(join(fontsDir, source.file));
  const ranges = new Map<number, GlyphData[]>();
  const entries = Object.entries(font.tables.cmap.glyphIndexMap)
    .map(([cp, idx]) => [Number(cp), idx] as const)
    .filter(([cp, idx]) => idx > 0 && cp >= 32 && cp <= 0xffff && !(cp >= 0x7f && cp <= 0x9f))
    .sort((a, b) => a[0] - b[0]);
  for (const [cp, idx] of entries) {
    const start = Math.floor(cp / RANGE_SIZE);
    const list = ranges.get(start) ?? [];
    list.push(renderGlyph(font, cp, idx));
    ranges.set(start, list);
  }
  const stackDir = join(outDir, source.stack);
  rmSync(stackDir, { recursive: true, force: true });
  mkdirSync(stackDir, { recursive: true });
  const names: string[] = [];
  for (const [start, glyphs] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const range = `${start * RANGE_SIZE}-${start * RANGE_SIZE + RANGE_SIZE - 1}`;
    writeFileSync(join(stackDir, `${range}.pbf`), encodeRange(source.stack, range, glyphs));
    names.push(`${source.stack}/${range}.pbf`);
  }
  return names;
}
