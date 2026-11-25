// Pure model of the billing log (Req 9.4, 9.5, 9.8, 39.6). Charges are integer cents, waits are seconds.
import type { Wire } from "../../server/sync/messages";

export type DemurrageKind = "LOADING" | "SITE";

export interface BillingRow {
  /** Row key. A Site Demurrage row is keyed by its Ticket ID, a loading row by its position. */
  key: string;
  kind: DemurrageKind;
  atMs: number | null;
  callSign: string;
  /** Loading site for loading demurrage, job site name for Site Demurrage (Req 9.8). */
  site: string;
  ticketId: number | null;
  /** Free time: the loading Free Time or the Site Free Time, in minutes. */
  freeMinutes: number;
  /** Actual wait: the loading wait or the On-Site Wait, in seconds. */
  waitSeconds: number;
  excessMinutes: number;
  chargeCents: number;
}

const str = (w: Wire, k: string): string | null => (typeof w[k] === "string" ? (w[k] as string) : null);
const num = (w: Wire, k: string): number | null => (typeof w[k] === "number" && Number.isFinite(w[k]) ? (w[k] as number) : null);

/**
 * Billing rows, newest first. A row with no charge is hidden: a Site Demurrage row whose excess came back to zero is
 * kept by the server so it can be re-broadcast, and the log does not show it (design, Site Demurrage).
 */
export function buildBillingRows(events: readonly Wire[]): BillingRow[] {
  const rows: BillingRow[] = [];
  events.forEach((e, i) => {
    const callSign = str(e, "callSign");
    const charge = num(e, "chargeCents");
    if (callSign === null || charge === null || charge <= 0) return;
    const ticketId = num(e, "ticketId");
    const at = str(e, "createdAt");
    const ms = at === null ? NaN : Date.parse(at);
    rows.push({
      key: ticketId !== null ? `site-${ticketId}` : `loading-${i}`,
      kind: ticketId !== null || e.kind === "SITE" ? "SITE" : "LOADING",
      atMs: Number.isNaN(ms) ? null : ms,
      callSign,
      site: str(e, "loadingSite") ?? "",
      ticketId,
      freeMinutes: num(e, "freeMinutes") ?? 0,
      waitSeconds: num(e, "waitSeconds") ?? 0,
      excessMinutes: num(e, "excessMinutes") ?? 0,
      chargeCents: charge,
    });
  });
  return rows.reverse().sort((a, b) => (b.atMs ?? 0) - (a.atMs ?? 0));
}

/** `75 min 30 s`. */
export function formatWait(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  return s % 60 === 0 ? `${m} min` : `${m} min ${s % 60} s`;
}

export function totalChargeCents(rows: readonly BillingRow[]): number {
  return rows.reduce((sum, r) => sum + r.chargeCents, 0);
}
