// Operational formatting (Req 43.5, 48.4, 48.5). Pure functions, no locale surprises.

export const TIME_ZONE = "America/Port_of_Spain";
/** Zone label shown beside the dashboard clock (Req 46.1, 48.5). */
export const TIME_ZONE_LABEL = "AST (UTC-4)";
const NBSP = "\u00A0";

/** Tonnage and volume are integer tenths: 185 -> `18.5 t`, 60 -> `6.0 m³` (Req 48.4). */
export function formatQuantity(tenths: number, unit: "t" | "m³"): string {
  const n = Math.round(tenths);
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  return `${sign}${Math.floor(abs / 10)}.${abs % 10}${NBSP}${unit}`;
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

/** Header line of every report and export (Req 48.5). */
export function reportTimeZoneHeader(): string {
  return `Time zone: ${TIME_ZONE} (UTC-04:00)`;
}

