// Pure model of the hydration panel (Req 11.2, 11.3, 11.6). The remaining time is computed from `expires_at` and a clock
// that moves in whole minutes, so the figure changes once a minute and not every second.
import type { SeverityName } from "../../design/status";
import type { Wire } from "../../server/sync/messages";

export const MINUTE_MS = 60_000;

/** Start of the minute that contains `nowMs`. The panel is refreshed when this value changes. */
export function minuteOf(nowMs: number): number {
  return Math.floor(nowMs / MINUTE_MS) * MINUTE_MS;
}

export interface HydrationRow {
  callSign: string;
  ticketId: number | null;
  expiresMs: number;
  warnMs: number | null;
  /** Minutes left at the start of the current minute, rounded up. Zero or less means expired. */
  remainingMin: number;
  /** `critical` when expired, `warning` from the warning threshold, else null. */
  severity: SeverityName | null;
}

const str = (w: Wire, k: string): string | null => (typeof w[k] === "string" ? (w[k] as string) : null);
const num = (w: Wire, k: string): number | null => (typeof w[k] === "number" && Number.isFinite(w[k]) ? (w[k] as number) : null);
const time = (w: Wire, k: string): number | null => {
  const s = str(w, k);
  const t = s === null ? NaN : Date.parse(s);
  return Number.isNaN(t) ? null : t;
};

/**
 * Active timers, least time left first. `nowMs` is quantised to the minute, so two clocks in the same minute give the
 * same rows (Req 11.2).
 */
export function buildHydrationRows(timers: readonly Wire[], nowMs: number): HydrationRow[] {
  const at = minuteOf(nowMs);
  const rows: HydrationRow[] = [];
  for (const t of timers) {
    const callSign = str(t, "callSign");
    const expiresMs = time(t, "expiresAt");
    if (callSign === null || expiresMs === null) continue;
    const warnMs = time(t, "warnAt");
    const remainingMin = Math.ceil((expiresMs - at) / MINUTE_MS) || 0; // a part minute counts as a minute left
    const severity: SeverityName | null =
      remainingMin <= 0 ? "critical" : warnMs !== null && at >= warnMs ? "warning" : null;
    rows.push({ callSign, ticketId: num(t, "ticketId"), expiresMs, warnMs, remainingMin, severity });
  }
  return rows.sort((a, b) => a.remainingMin - b.remainingMin || (a.callSign < b.callSign ? -1 : a.callSign > b.callSign ? 1 : 0));
}

/** `47 min`, `1 h 05 min`, or `EXPIRED`. */
export function formatRemaining(remainingMin: number): string {
  if (remainingMin <= 0) return "EXPIRED";
  if (remainingMin < 60) return `${remainingMin} min`;
  return `${Math.floor(remainingMin / 60)} h ${String(remainingMin % 60).padStart(2, "0")} min`;
}
