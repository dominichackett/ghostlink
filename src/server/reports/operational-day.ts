/**
 * Operational day (design, Operational day; Req 10.3, 39.2, 39.3, 40.7).
 * The day boundary is local midnight at `server.operationalDayOffsetMinutes` from UTC (default -240, Trinidad has
 * no daylight saving). Timestamps stay UTC everywhere. The offset is an input, never a constant in this module.
 * Volumes and bounds are plain numbers and `Date`, so every function here is pure.
 */

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

/** UTC bounds `[start, end)` of the operational day containing `at`. */
export function operationalDayBounds(at: Date, offsetMinutes: number): { start: Date; end: Date } {
  const off = offsetMinutes * MINUTE_MS;
  const startMs = Math.floor((at.getTime() + off) / DAY_MS) * DAY_MS - off;
  return { start: new Date(startMs), end: new Date(startMs + DAY_MS) };
}

/** Operational day label `YYYY-MM-DD` (the local calendar date at the configured offset) of `at`. */
export function operationalDayKey(at: Date, offsetMinutes: number): string {
  return new Date(at.getTime() + offsetMinutes * MINUTE_MS).toISOString().slice(0, 10);
}

/** UTC start of the operational day labelled `key` (`YYYY-MM-DD`). */
export function operationalDayStart(key: string, offsetMinutes: number): Date {
  return new Date(Date.parse(`${key}T00:00:00.000Z`) - offsetMinutes * MINUTE_MS);
}

/**
 * Operational day labels from the day containing `from` to the day containing `to`, inclusive, ascending.
 * Returns an empty list when `from` is later than `to`.
 */
export function operationalDayKeys(from: Date, to: Date, offsetMinutes: number): string[] {
  if (from.getTime() > to.getTime()) return [];
  const out: string[] = [];
  const last = operationalDayKey(to, offsetMinutes);
  for (let k = operationalDayKey(from, offsetMinutes); k <= last; ) {
    out.push(k);
    k = new Date(Date.parse(`${k}T00:00:00.000Z`) + DAY_MS).toISOString().slice(0, 10);
  }
  return out;
}

/**
 * UTC bounds `[start, end)` that cover every operational day touched by the inclusive range `from`..`to`
 * (Req 40.7: the report range is inclusive by date).
 */
export function operationalRangeBounds(from: Date, to: Date, offsetMinutes: number): { start: Date; end: Date } {
  return { start: operationalDayBounds(from, offsetMinutes).start, end: operationalDayBounds(to, offsetMinutes).end };
}
