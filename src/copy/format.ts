// Operational formatting (Req 43.5, 48.4, 48.5). Pure functions, no locale surprises.

export const TIME_ZONE = "America/Port_of_Spain";
/** Zone label shown beside the dashboard clock (Req 46.1, 48.5). */
export const TIME_ZONE_LABEL = "AST (UTC-4)";
const NBSP = "\u00A0";

/** Units of a quantity: cubic yards for a dump truck haul or a stockpile, cubic metres for ready-mix. */
export type QuantityUnit = "yd³" | "m³";

/** Haul volume and ready-mix volume are integer tenths: 185 -> `18.5 yd³`, 60 -> `6.0 m³` (haul-cubic-yards Req 1.1, 1.3). */
export function formatQuantity(tenths: number, unit: QuantityUnit): string {
  const n = Math.round(tenths);
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  return `${sign}${Math.floor(abs / 10)}.${abs % 10}${NBSP}${unit}`;
}

const QUANTITY_TEXT = /^(-?)(\d+)\.(\d)[\s\u00A0](yd³|m³)$/;

/** Reads the text of `formatQuantity` back into integer tenths and its unit, or `null` when it is not that text. */
export function parseHaulVolume(text: string): { tenths: number; unit: QuantityUnit } | null {
  const m = QUANTITY_TEXT.exec(text);
  if (!m) return null;
  const tenths = Number(m[2]) * 10 + Number(m[3]);
  return { tenths: m[1] === "-" ? -tenths : tenths, unit: m[4] as QuantityUnit };
}

const timeParts = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function partsOf(utcMs: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of timeParts.formatToParts(new Date(utcMs))) out[p.type] = p.value;
  return out;
}

/** `HH:mm:ss` in 24-hour America/Port_of_Spain time, never AM or PM (Req 48.5). */
export function formatLocalTime(utcMs: number): string {
  const p = partsOf(utcMs);
  return `${p.hour}:${p.minute}:${p.second}`;
}

/** `HH:mm` in 24-hour America/Port_of_Spain time, for a batch time given in Unix seconds (Req 33.15, 48.5). */
export function formatBatchTime(unixSeconds: number): string {
  const p = partsOf(unixSeconds * 1000);
  return `${p.hour}:${p.minute}`;
}

/** `YYYY-MM-DD HH:mm` in 24-hour America/Port_of_Spain time: a ticket batch time (Req 31.12, 48.5). */
export function formatLocalDateTime(utcMs: number): string {
  const p = partsOf(utcMs);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** `YYYY-MM-DD HH:mm:ss` in 24-hour America/Port_of_Spain time: a Pour Record time or an audit time (Req 38.8, 48.5). */
export function formatLocalDateTimeSeconds(utcMs: number): string {
  const p = partsOf(utcMs);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

const LOCAL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/;

/**
 * Reads `YYYY-MM-DD HH:mm` as America/Port_of_Spain time (UTC-4, no daylight saving) and returns it as an ISO 8601 UTC
 * string, or `null` when the text is not a real date and time. The inverse of `formatLocalDateTime`.
 */
export function parseLocalDateTime(text: string): string | null {
  const m = LOCAL_DATE_TIME.exec(text.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const ms = Date.UTC(y, mo - 1, d, h + 4, mi);
  const back = new Date(ms - 4 * 3_600_000);
  const real = back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d
    && back.getUTCHours() === h && back.getUTCMinutes() === mi;
  return real ? new Date(ms).toISOString() : null;
}

/** Distance in metres below 1 km (`850 m`), else kilometres with one decimal (`12.4 km`) (Req 15.8, 48.4). */
export function formatDistance(metres: number): string {
  const m = Math.max(0, Math.round(metres));
  if (m < 1000) return `${m}${NBSP}m`;
  return `${(m / 1000).toFixed(1)}${NBSP}km`;
}

/** Whole minutes (`7 min`), or `1 h 05 min` from 60 minutes. Undefined means the speed is zero or unknown: `UNAVAILABLE` (Req 15.10). */
export function formatEta(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds)) return "UNAVAILABLE";
  const min = Math.max(1, Math.round(seconds / 60));
  if (min < 60) return `${min}${NBSP}min`;
  return `${Math.floor(min / 60)}${NBSP}h ${String(min % 60).padStart(2, "0")}${NBSP}min`;
}

/**
 * A latitude and longitude pair with six decimals, the unit and the hemisphere: `10.651200 deg N, 61.412300 deg W`
 * (ghostlink-admin-maps Req 21.7, 21.8). The sign is carried by the letter, so the text never starts with a minus.
 */
export function formatLatLonDegrees(lat: number, lon: number): string {
  const part = (v: number, pos: string, neg: string) => {
    const n = Number(v.toFixed(6));
    return `${Math.abs(n).toFixed(6)}${NBSP}deg ${n < 0 ? neg : pos}`;
  };
  return `${part(lat, "N", "S")}, ${part(lon, "E", "W")}`;
}

/** Compass bearing in whole degrees, `0` to `359` (Req 15.8). */
export function formatBearing(degrees: number): string {
  return `${Math.round(((degrees % 360) + 360) % 360) % 360}${NBSP}deg`;
}

/** `14:32:07 AST (UTC-4)`: the header clock, 24-hour with the time zone (Req 46.1, 48.5). */
export function formatClockWithZone(utcMs: number): string {
  return `${formatLocalTime(utcMs)} ${TIME_ZONE_LABEL}`;
}

/** `YYYY-MM-DD` in America/Port_of_Spain. */
export function formatLocalDate(utcMs: number): string {
  const p = partsOf(utcMs);
  return `${p.year}-${p.month}-${p.day}`;
}

/** Upper-case display for call signs and codes. Idempotent. */
export function formatCode(s: string): string {
  return s.toUpperCase();
}

/** Money from integer cents: `TTD 12.50` (Req 43.5). */
export function formatMoney(cents: number): string {
  const n = Math.round(cents);
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  return `${sign}TTD ${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** Whole count with a comma every three digits: `1204` -> `1,204` (Req 43.5). */
export function formatCount(n: number): string {
  const v = Math.max(0, Math.trunc(Number.isFinite(n) ? n : 0));
  return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Header line of every report and export (Req 48.5). */
export function reportTimeZoneHeader(): string {
  return `Time zone: ${TIME_ZONE} (UTC-04:00)`;
}

