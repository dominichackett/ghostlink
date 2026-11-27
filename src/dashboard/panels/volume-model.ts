// Pure model of the volumes panel (task 20.10; Req 39.2, 39.3, 39.4, 39.5). The panel does not keep its own sums. It
// builds `VolumeEntry` rows from the Pour Records and tickets the client already holds and calls the server's own
// `summarizeVolumes` and operational-day functions (shared module `src/server/reports/volume-summary.ts`), so the client
// and the server compute the same totals. The client state applies every `pour` message at once, so the summary follows
// the broadcast with no refetch (Req 39.5). Volumes are integer tenths of a cubic metre.
import type { Wire } from "../../server/sync/messages";
import { operationalDayKey } from "../../server/reports/operational-day";
import {
  summarizeVolumes, UNASSIGNED_PLANT, type VolumeEntry, type VolumeRow, type VolumeSums,
} from "../../server/reports/volume-summary";

/** The configuration blocks the model reads. The caller passes the active configuration (ghostlink-admin-maps Req 13.15). */
export interface VolumeConfig {
  sites: Readonly<Record<string, { name: string }>>;
}

export { UNASSIGNED_PLANT };

export interface VolumeViewRow extends VolumeRow {
  /** Text shown in the first column: the plant name, `UNASSIGNED`, or the customer name. */
  label: string;
}

export interface VolumeView {
  /** Operational day, `YYYY-MM-DD`. */
  day: string;
  byPlant: VolumeViewRow[];
  byCustomer: VolumeViewRow[];
  totals: VolumeSums;
  /** True when at least one Pour Record falls in the operational day. */
  hasData: boolean;
}

/** The view of a panel that holds no configuration yet. It is never shown as data. */
export const EMPTY_VOLUME_VIEW: VolumeView = Object.freeze({
  day: "",
  byPlant: [],
  byCustomer: [],
  totals: Object.freeze({ pours: 0, orderedTenths: 0, pouredTenths: 0, returnedTenths: 0 }),
  hasData: false,
});

export interface VolumeInput {
  pours: readonly Wire[];
  tickets: readonly Wire[];
  offsetMinutes: number;
}

const str = (w: Wire, k: string): string | null => (typeof w[k] === "string" ? (w[k] as string) : null);
const num = (w: Wire, k: string): number | null => (typeof w[k] === "number" && Number.isFinite(w[k]) ? (w[k] as number) : null);

/** One entry per Pour Record with a pour complete time. The ticket supplies the plant and the customer name. */
export function volumeEntries(pours: readonly Wire[], tickets: readonly Wire[]): VolumeEntry[] {
  const byTicket = new Map<number, Wire>();
  for (const t of tickets) {
    const id = num(t, "ticketId");
    if (id !== null) byTicket.set(id, t);
  }
  const out: VolumeEntry[] = [];
  for (const p of pours) {
    const at = str(p, "pourCompleteAt");
    const when = at === null ? NaN : Date.parse(at);
    if (Number.isNaN(when)) continue;
    const ticketId = num(p, "ticketId");
    const ticket = ticketId === null ? undefined : byTicket.get(ticketId);
    out.push({
      pourCompleteAt: new Date(when),
      orderedTenths: num(p, "orderedTenths") ?? 0,
      pouredTenths: num(p, "pouredTenths"),
      returnedTenths: num(p, "returnedTenths"),
      plant: ticket ? str(ticket, "batchingPlant") : null,
      customer: ticket ? str(ticket, "customer") : null,
    });
  }
  return out;
}

/** Plant name for a plant code. `UNASSIGNED` and unknown codes are shown as they are. */
export const plantLabel = (config: VolumeConfig, key: string): string => config.sites[key]?.name ?? key;

/** The summary of the operational day that contains `nowMs`, for the plant and the customer breakdown (Req 39.2, 39.3). */
export function buildVolumeView(config: VolumeConfig, input: VolumeInput, nowMs: number): VolumeView {
  const day = operationalDayKey(new Date(nowMs), input.offsetMinutes);
  const report = summarizeVolumes(volumeEntries(input.pours, input.tickets), input.offsetMinutes, [day]);
  const d = report.days.find((x) => x.day === day)!;
  return {
    day,
    byPlant: d.byPlant.map((r) => ({ ...r, label: plantLabel(config, r.key) })),
    byCustomer: d.byCustomer.map((r) => ({ ...r, label: r.key })),
    totals: d.totals,
    hasData: d.totals.pours > 0,
  };
}
