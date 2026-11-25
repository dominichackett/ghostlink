/**
 * Volume report service (task 11.6, Req 39.2, 39.3, 39.4, 40.7).
 * Read-side queries for Pour Records and Returned Concrete Records, and the daily sums of ordered volume,
 * Volume Poured and Volume Returned per Batching Plant and per customer name, plus the Site Demurrage charge.
 *
 * Volumes are integer tenths of a cubic metre and charges are integer cents. Units appear only in the
 * formatting layer (`src/copy/format.ts`). A Pour Record counts in the operational day of its pour complete time.
 * The Pour Record already holds the current values, so a Volume Correction replaces the driver value (Req 38.1).
 */
import type {
  AgentRepo, PourQuery, PourRecord, ReturnedConcrete, ReturnedQuery, TicketRow,
} from "../db/agent-repo";
import { summarizeVolumes, type DailyVolumeSummary, type VolumeEntry, type VolumeReport } from "./volume-summary";
import {
  operationalDayBounds, operationalDayKey, operationalDayKeys, operationalRangeBounds,
} from "./operational-day";

// The pure aggregation lives in `volume-summary.ts`, shared with the Dashboard client (task 20.10).
export { UNASSIGNED_PLANT, UNKNOWN_CUSTOMER, summarizeVolumes } from "./volume-summary";
export type { DailyVolumeSummary, VolumeEntry, VolumeReport, VolumeRow, VolumeSums } from "./volume-summary";

export class VolumeReportService {
  /** `getOffsetMinutes` is read on every call, so a hot-reloaded `server.operationalDayOffsetMinutes` applies at once. */
  constructor(private readonly repo: AgentRepo, private readonly getOffsetMinutes: () => number) {}

  /** Pour Records, pour complete time descending (Req 40.1). */
  listPours(q: PourQuery = {}): Promise<PourRecord[]> {
    return this.repo.listPours(q);
  }

  /** Returned Concrete Records, return time descending (Req 40.5). */
  listReturnedConcrete(q: ReturnedQuery = {}): Promise<ReturnedConcrete[]> {
    return this.repo.listReturnedConcrete(q);
  }

  /**
   * Sums per operational day for every day touched by the inclusive range `from`..`to`, with a row for
   * each day even when it has no pours (Req 40.7). `from` later than `to` gives no days.
   */
  async report(from: Date, to: Date): Promise<VolumeReport> {
    const offset = this.getOffsetMinutes();
    const days = operationalDayKeys(from, to, offset);
    if (days.length === 0) return { days: [], siteDemurrageCents: 0 };
    const { start, end } = operationalRangeBounds(from, to, offset);
    return summarizeVolumes(await this.entries({ from: start, to: new Date(end.getTime() - 1) }), offset, days);
  }

  /** Summary of the operational day containing `at` (Req 39.2, 39.3). Always returns the day, with zeros when empty. */
  async summaryForDay(at: Date): Promise<DailyVolumeSummary> {
    const offset = this.getOffsetMinutes();
    const { start, end } = operationalDayBounds(at, offset);
    const day = operationalDayKey(at, offset);
    const report = summarizeVolumes(await this.entries({ from: start, to: new Date(end.getTime() - 1) }), offset, [day]);
    return report.days.find((d) => d.day === day)!;
  }

  /** Summary of the current operational day, for the `SyncHub` snapshot (Req 39.5). */
  summaryToday(now: Date = new Date()): Promise<DailyVolumeSummary> {
    return this.summaryForDay(now);
  }

  private async entries(range: { from: Date; to: Date }): Promise<VolumeEntry[]> {
    const pours = await this.repo.listPours(range);
    const demurrage = new Map<number, number>();
    for (const d of await this.repo.listDemurrage()) {
      if (d.kind === "SITE" && d.ticketId != null) demurrage.set(d.ticketId, d.chargeCents);
    }
    const tickets = new Map<number, TicketRow | undefined>();
    for (const p of pours) tickets.set(p.ticketId, await this.repo.getTicketLatest(p.ticketId));
    return pours.map((p) => {
      const t = tickets.get(p.ticketId);
      return {
        pourCompleteAt: p.pourCompleteAt, orderedTenths: p.orderedTenths, pouredTenths: p.pouredTenths,
        returnedTenths: p.returnedTenths, plant: t?.batchingPlant ?? null, customer: t?.customer ?? null,
        siteDemurrageCents: demurrage.get(p.ticketId) ?? 0,
      };
    });
  }
}
