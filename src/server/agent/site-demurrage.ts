/**
 * Site Demurrage (task 9.21, Req 9.7, 9.8, 36.8, 36.9). Called by the pour tracking rule (task 9.23) after
 * `onSiteWaitSec` is recomputed, inside the ingest transaction. One row per Ticket ID, charges in integer cents.
 */
import type { ResolvedConfig } from "../../../config/config-schema";
import type { AgentRepo } from "../db/agent-repo";
import { computeDemurrage } from "./demurrage";
import type { AgentEvent } from "./crew-agent";

export const UNKNOWN_SITE = "UNKNOWN";

/**
 * Compute and persist Site Demurrage for a ticket. Settings are read from `cfg.pour` (Req 13.27).
 * - Wait within the Site Free Time and no row yet: nothing is written (Req 9.7).
 * - Excess above zero: upsert the one row for the Ticket ID and collect a `demurrage` event (Req 9.8, 36.9).
 * - A row exists and a later out-of-order frame brings the excess to zero: the row is updated in place with a
 *   zero charge and re-broadcast, so the billing log can hide it (design Site Demurrage).
 * Returns true when a row was written.
 */
export async function applySiteDemurrage(
  repo: AgentRepo, cfg: ResolvedConfig, ticketId: number, callSign: string, onSiteWaitSec: number | null | undefined,
  at: Date, events: AgentEvent[],
): Promise<boolean> {
  if (onSiteWaitSec === null || onSiteWaitSec === undefined) return false;
  const freeMinutes = cfg.pour.siteFreeMinutes;
  const c = computeDemurrage(onSiteWaitSec, freeMinutes, cfg.pour.siteRatePerMinuteTTD);
  if (c.excessMin <= 0) {
    const existing = (await repo.listDemurrage()).find((r) => r.kind === "SITE" && r.ticketId === ticketId);
    if (!existing || (existing.excessMinutes === 0 && existing.chargeCents === 0 && existing.waitSeconds === onSiteWaitSec)) {
      return false;
    }
  }
  const ticket = await repo.getTicketLatest(ticketId);
  const site = ticket?.jobSite ?? UNKNOWN_SITE;
  await repo.upsertSiteDemurrage({
    ticketId, callSign, loadingSite: site, freeMinutes, waitSeconds: onSiteWaitSec,
    excessMinutes: c.excessMin, chargeCents: c.chargeCents, at,
  });
  events.push({
    type: "demurrage", ticketId, callSign, loadingSite: site, freeMinutes,
    waitSeconds: onSiteWaitSec, excessMinutes: c.excessMin, chargeCents: c.chargeCents,
  });
  return true;
}
