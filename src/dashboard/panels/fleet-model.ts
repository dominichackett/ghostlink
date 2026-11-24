// Pure model of the fleet table (Req 6.2, 6.3, 27.1, 27.2, 28.8, 28.9, 43.6, 46.4, 48.4, 48.5). No React and no browser
// dependency, so Node tests drive it directly.
import { formatQuantity } from "../../copy/format";
import { LOAD_STATUSES, type LoadStatusName } from "../../design/status";
import { StatusCode } from "../../protocol/types";
import type { Wire } from "../../server/sync/messages";
import type { FleetSnapshot, TruckView } from "../fleet-state";

const STATUS_BY_CODE = new Map<number, LoadStatusName>(LOAD_STATUSES.map((n) => [StatusCode[n], n]));

/** Load status of a status code, or null for a beacon, an ACK or an unknown code. */
export function loadStatusOf(code: number | null | undefined): LoadStatusName | null {
  return code == null ? null : STATUS_BY_CODE.get(code) ?? null;
}

/**
 * Status urgency, most urgent first. A `NO CONTACT` truck comes before any status, because the dispatcher cannot see
 * it. A truck on site accrues Site Demurrage, a truck that started a pour runs a hydration clock, and the plant
 * statuses need no action (Req 46.4). A truck with no status comes last.
 */
export const URGENCY_ORDER = [
  "NO_CONTACT", "ARRIVED_ON_SITE", "POUR_STARTED", "POUR_COMPLETE", "LOADED", "EN_ROUTE",
  "DUMPED_AT_HOPPER", "RETURNING", "RETURNED_TO_PLANT",
] as const;
export type UrgencyKey = (typeof URGENCY_ORDER)[number];
const NO_STATUS_RANK = URGENCY_ORDER.length;

export function urgencyRank(status: LoadStatusName | null, noContact: boolean): number {
  if (noContact) return 0;
  return status === null ? NO_STATUS_RANK : URGENCY_ORDER.indexOf(status);
}

export interface FleetRow {
  callSign: string;
  status: LoadStatusName | null;
  noContact: boolean;
  urgency: number;
  lastSeenMs: number | null;
  /** Whole minutes since the last frame or beacon. */
  ageMin: number | null;
  /** Latest hauled tonnage of today, else the volume of the open ticket, in integer tenths. */
  loadTenths: number | null;
  loadUnit: "t" | "m³" | null;
}

const str = (w: Wire, k: string): string | null => (typeof w[k] === "string" ? (w[k] as string) : null);
const num = (w: Wire, k: string): number | null => (typeof w[k] === "number" && Number.isFinite(w[k]) ? (w[k] as number) : null);

const CLOSED_TICKET = new Set(["COMPLETED", "CANCELLED"]);

/** Latest tonnage entry per call sign (highest `id`, then latest `ts`). */
function latestTonnage(entries: readonly Wire[]): Map<string, number> {
  const best = new Map<string, { id: number; tenths: number }>();
  for (const e of entries) {
    const cs = str(e, "callSign");
    const tenths = num(e, "tonnageTenths");
    if (cs === null || tenths === null) continue;
    const id = num(e, "id") ?? 0;
    const prev = best.get(cs);
    if (!prev || id >= prev.id) best.set(cs, { id, tenths });
  }
  return new Map([...best].map(([k, v]) => [k, v.tenths]));
}

/** Volume of the newest open ticket per call sign. */
function openTicketVolume(tickets: readonly Wire[]): Map<string, number> {
  const best = new Map<string, { id: number; tenths: number }>();
  for (const t of tickets) {
    const cs = str(t, "callSign");
    const tenths = num(t, "volumeTenths");
    const id = num(t, "ticketId");
    if (cs === null || tenths === null || id === null) continue;
    if (CLOSED_TICKET.has(str(t, "ticketStatus") ?? "")) continue;
    const prev = best.get(cs);
    if (!prev || id > prev.id) best.set(cs, { id, tenths });
  }
  return new Map([...best].map(([k, v]) => [k, v.tenths]));
}

function rowOf(t: TruckView, nowMs: number, tonnage: Map<string, number>, volume: Map<string, number>): FleetRow {
  const status = loadStatusOf(t.lastStatus);
  const tons = tonnage.get(t.callSign);
  const vol = volume.get(t.callSign);
  return {
    callSign: t.callSign,
    status,
    noContact: t.noContact,
    urgency: urgencyRank(status, t.noContact),
    lastSeenMs: t.lastSeenMs,
    ageMin: t.lastSeenMs === null ? null : Math.max(0, Math.floor((nowMs - t.lastSeenMs) / 60_000)),
    loadTenths: tons ?? vol ?? null,
    loadUnit: tons !== undefined ? "t" : vol !== undefined ? "m³" : null,
  };
}

const byCallSign = (a: FleetRow, b: FleetRow) => (a.callSign < b.callSign ? -1 : a.callSign > b.callSign ? 1 : 0);

/** Rows in the default order: status urgency, then call sign (design.md, Table conventions). */
export function sortFleet(rows: readonly FleetRow[]): FleetRow[] {
  return [...rows].sort((a, b) => a.urgency - b.urgency || byCallSign(a, b));
}

export function buildFleetRows(snapshot: Pick<FleetSnapshot, "trucks" | "tonnageToday" | "tickets">, nowMs: number): FleetRow[] {
  const tonnage = latestTonnage(snapshot.tonnageToday);
  const volume = openTicketVolume(snapshot.tickets);
  return sortFleet(snapshot.trucks.map((t) => rowOf(t, nowMs, tonnage, volume)));
}

/** Keeps rows whose call sign, status code or `NO CONTACT` text contains the query, ignoring case. */
export function filterFleet(rows: readonly FleetRow[], query: string, labelOf: (s: LoadStatusName) => string): FleetRow[] {
  const q = query.trim().toLowerCase();
  if (q === "") return [...rows];
  return rows.filter((r) => {
    const status = r.noContact ? "no contact" : r.status ? `${r.status} ${labelOf(r.status)}`.toLowerCase().replace(/_/g, " ") : "";
    return r.callSign.toLowerCase().includes(q) || status.includes(q);
  });
}

/** Quantity text split into the number and its unit, for `Num`. */
export function loadParts(row: Pick<FleetRow, "loadTenths" | "loadUnit">): { value: string; unit: string } | null {
  if (row.loadTenths === null || row.loadUnit === null) return null;
  const [value, unit] = formatQuantity(row.loadTenths, row.loadUnit).split("\u00A0");
  return { value: value!, unit: unit! };
}

export interface FilterKeyEvent {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  /** Tag name of the event target, upper case. */
  targetTag?: string;
  targetEditable?: boolean;
  /** True while a dialog or overlay is open. */
  dialogOpen?: boolean;
}

/** `/` focuses the fleet filter, except while typing in a field or while a dialog is open (Req 46.8, 49.2). */
export function isFilterShortcut(e: FilterKeyEvent): boolean {
  if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || e.dialogOpen || e.targetEditable) return false;
  return !["INPUT", "SELECT", "TEXTAREA"].includes(e.targetTag ?? "");
}
