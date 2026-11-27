/**
 * Pure model of the Pin Picker Site Pin (ghostlink-admin-maps Req 21.2, 21.5, 21.9, 21.17).
 * No DOM and no MapLibre import. Positions are decimal degrees `{ lat, lon }`. Screen maths uses Web Mercator with the
 * MapLibre world size of 512 * 2^zoom pixels.
 */
import { inBounds, type MapBounds } from "../../../config/map-bounds";
import { formatLatLonDegrees } from "../../copy/format";
import { sitePinLabels } from "../../copy/terms";

export interface PinPoint {
  lat: number;
  lon: number;
}

/** Decimal places of the coordinate fields (Req 20.4, 21.2). */
export const COORD_DECIMALS = 6;
/** Arrow key step in screen pixels, and with Shift (Req 21.5). */
export const PIN_STEP_PX = 8;
export const PIN_STEP_SHIFT_PX = 64;
/** Largest latitude Web Mercator can show. */
export const MAX_MERCATOR_LAT = 85.0511287798066;
const TILE_SIZE = 512;

/** Round to 6 decimals, with -0 as 0. Uses `toFixed` so `formatCoord` and `parseCoord` agree exactly. */
export function roundCoord(n: number): number {
  const r = Number(n.toFixed(COORD_DECIMALS));
  return r === 0 ? 0 : r;
}

/** Field text: always 6 decimals, for example `10.651200` (Req 21.2). */
export function formatCoord(n: number): string {
  return roundCoord(n).toFixed(COORD_DECIMALS);
}

const COORD_TEXT = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;

/**
 * Parse field text. Returns the number rounded to 6 decimals, or `null` for empty, non-numeric or non-finite text.
 * Letters, exponents and thousands separators are not accepted.
 */
export function parseCoord(text: string): number | null {
  const t = text.trim();
  if (!COORD_TEXT.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? roundCoord(n) : null;
}

/** Keep the point inside the bounds (inclusive edges). */
export function clampToBounds(p: PinPoint, bounds: MapBounds): PinPoint {
  return {
    lat: Math.min(bounds.north, Math.max(bounds.south, p.lat)),
    lon: Math.min(bounds.east, Math.max(bounds.west, p.lon)),
  };
}

const worldSize = (zoom: number) => TILE_SIZE * 2 ** zoom;

/** Degrees to world pixels at the zoom. Origin is the top-left (west, north) of the Web Mercator square. */
export function project(p: PinPoint, zoom: number): { x: number; y: number } {
  const size = worldSize(zoom);
  const lat = Math.min(MAX_MERCATOR_LAT, Math.max(-MAX_MERCATOR_LAT, p.lat));
  const sin = Math.sin((lat * Math.PI) / 180);
  return {
    x: ((p.lon + 180) / 360) * size,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size,
  };
}

/** World pixels to degrees at the zoom. The inverse of `project`. */
export function unproject(x: number, y: number, zoom: number): PinPoint {
  const size = worldSize(zoom);
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / size))) * 180) / Math.PI;
  return { lat, lon: (x / size) * 360 - 180 };
}

export interface PinStep {
  dx: number;
  dy: number;
}

/** Screen step for an arrow key: 8 px, or 64 px with Shift. `null` for any other key (Req 21.5). */
export function pixelStep(key: string, shift: boolean): PinStep | null {
  const n = shift ? PIN_STEP_SHIFT_PX : PIN_STEP_PX;
  switch (key) {
    case "ArrowUp": return { dx: 0, dy: -n };
    case "ArrowDown": return { dx: 0, dy: n };
    case "ArrowLeft": return { dx: -n, dy: 0 };
    case "ArrowRight": return { dx: n, dy: 0 };
    default: return null;
  }
}

/** Move by a screen offset at the zoom. The result is neither clamped nor rounded. */
export function movePin(p: PinPoint, zoom: number, dx: number, dy: number): PinPoint {
  const { x, y } = project(p, zoom);
  return unproject(x + dx, y + dy, zoom);
}

/** One arrow key press: move, clamp to the bounds, round to 6 decimals. `null` when the key is not an arrow key. */
export function stepPin(p: PinPoint, zoom: number, key: string, shift: boolean, bounds: MapBounds): PinPoint | null {
  const step = pixelStep(key, shift);
  if (!step) return null;
  const moved = clampToBounds(movePin(p, zoom, step.dx, step.dy), bounds);
  return { lat: roundCoord(moved.lat), lon: roundCoord(moved.lon) };
}

export type PinKeyAction =
  | { action: "move"; pin: PinPoint }
  | { action: "escape" };

/** Key handling of a focused Site Pin: arrows move it, `Escape` returns focus to the latitude field (Req 21.5, 21.6). */
export function pinKeyAction(key: string, shift: boolean, pin: PinPoint, zoom: number, bounds: MapBounds): PinKeyAction | null {
  if (key === "Escape") return { action: "escape" };
  const next = stepPin(pin, zoom, key, shift, bounds);
  return next ? { action: "move", pin: next } : null;
}

export type PlaceResult =
  | { kind: "placed"; pin: PinPoint }
  | { kind: "rejected"; pin: PinPoint | null; announcement: string };

/**
 * A click or tap at `point` (Req 21.2, 21.9). Inside the bounds the pin is placed at the point rounded to 6 decimals.
 * Outside, the result carries the current pin unchanged and the text to announce.
 */
export function attemptPlacePin(point: PinPoint, bounds: MapBounds, current: PinPoint | null = null): PlaceResult {
  // The raw point decides, so a point a hair outside an edge is rejected and not rounded onto it. NaN and infinities fail inBounds.
  if (!inBounds(point.lat, point.lon, bounds)) {
    return { kind: "rejected", pin: current, announcement: sitePinLabels.outsideBounds };
  }
  const rounded = { lat: roundCoord(point.lat), lon: roundCoord(point.lon) };
  if (!inBounds(rounded.lat, rounded.lon, bounds)) {
    return { kind: "rejected", pin: current, announcement: sitePinLabels.outsideBounds };
  }
  return { kind: "placed", pin: rounded };
}

/** Text of the live region, for example `Pin at 10.651200 deg N, 61.412300 deg W` (Req 21.8). */
export function coordLabel(lat: number, lon: number): string {
  return sitePinLabels.announce(formatLatLonDegrees(lat, lon));
}

/** Accessible name of the Site Pin (Req 21.7). */
export function pinAccessibleName(lat: number, lon: number): string {
  return sitePinLabels.name(formatLatLonDegrees(lat, lon));
}

export interface PinSite {
  code: string;
  name: string;
  lat: number;
  lon: number;
}

/** The configured site for a Site select value. `CUSTOM` and unknown codes give `null` (Req 21.13, 21.14). */
export function siteSelection<T extends PinSite>(sites: readonly T[], code: string): T | null {
  return code === "CUSTOM" ? null : (sites.find((s) => s.code === code) ?? null);
}
