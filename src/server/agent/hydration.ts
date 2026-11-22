/**
 * Hydration countdown rules (task 9.4, Req 11.1, 11.3-11.5, 11.7-11.9, 36.4). Ready-mix trucks only.
 * Runs inside the ingest transaction. Alerts are written to the alerts table and announced through `events`,
 * which the caller publishes after commit (tech.md).
 *
 * The countdown ends only through `repo.cancelHydration(callSign)`, called by the pour tracking rule on
 * `POUR_COMPLETE` (Req 11.4, 36.4). `DUMPED_AT_HOPPER` never touches a ready-mix timer, and a `POUR_COMPLETE`
 * after the timer is `EXPIRED` leaves the expiry alert in place (cancel only changes an `ACTIVE` row).
 * The Scheduler (task 9.7) calls `fireHydrationTimer` when `nextHydrationEventAt` is reached.
 */
import type { ResolvedConfig } from "../../../config/config-schema";
import type { AgentRepo, HydrationTimer } from "../db/agent-repo";
import type { AgentEvent } from "./crew-agent";

const MIN_MS = 60_000;

/** True for a call sign whose Vehicle Class is a ready-mix class (Req 11.1). */
export function isReadyMixTruck(cfg: ResolvedConfig, callSign: string): boolean {
  const cls = cfg.callSigns[callSign]?.vehicleClass;
  return cls !== undefined && cfg.vehicleClasses[cls]?.kind === "READY_MIX";
}

export interface HydrationWindow {
  expiresAt: Date;
  warnAt: Date;
}

/** `expiresAt = base + maxConcreteAge`, `warnAt = expiresAt - warningThreshold` (Req 11.1, 11.3, 11.8, 13.4). */
export function hydrationWindow(cfg: ResolvedConfig, base: Date): HydrationWindow {
  const expiresAt = new Date(base.getTime() + cfg.hydration.maxConcreteAgeMin * MIN_MS);
  return { expiresAt, warnAt: new Date(expiresAt.getTime() - cfg.hydration.warningThresholdMin * MIN_MS) };
}

/** Whole seconds left before expiry, never negative. Used for the alert and the dashboard countdown (Req 11.2, 11.6). */
export const remainingSeconds = (t: Pick<HydrationTimer, "expiresAt">, now: Date): number =>
  Math.max(0, Math.ceil((t.expiresAt.getTime() - now.getTime()) / 1000));

async function writeAlert(
  repo: AgentRepo, type: "HYDRATION_WARNING" | "HYDRATION_EXPIRY", t: HydrationTimer, now: Date, events: AgentEvent[],
): Promise<void> {
  const alertId = await repo.insertAlert({
    type, callSign: t.callSign, ticketId: t.ticketId, remainingSeconds: remainingSeconds(t, now), createdAt: now,
  });
  events.push({ type: "alert", alertType: type, alertId, callSign: t.callSign });
}

/**
 * Ready-mix `LOADED` (Req 11.1, 11.8, 11.9). The expiry is the latest qualifying ticket batch time (status `SENT`
 * or `ACKNOWLEDGED`, batch time at or before the `LOADED` timestamp) plus the maximum concrete age, otherwise the
 * `LOADED` time plus the maximum concrete age. The timer row is persisted (Req 11.7). When the expiry is not after
 * `now` an expiry alert is written at once, and when the remaining time is above zero and within the warning
 * threshold a warning alert is written at once. Each event is written once (`state`, `warningEmitted`).
 * A late `LOADED` older than the stored timer's start does not replace it. Returns the stored timer, or undefined
 * when the frame was ignored.
 */
export async function onHydrationLoaded(
  repo: AgentRepo, cfg: ResolvedConfig, callSign: string, loadedAt: Date, now: Date, events: AgentEvent[],
): Promise<HydrationTimer | undefined> {
  const existing = await repo.getHydration(callSign);
  if (existing && existing.startedAt.getTime() > loadedAt.getTime()) return undefined;

  const ticket = await repo.findQualifyingTicket(callSign, loadedAt);
  const { expiresAt, warnAt } = hydrationWindow(cfg, ticket ? ticket.batchTime : loadedAt);
  const timer: HydrationTimer = {
    callSign, startedAt: loadedAt, expiresAt, warnAt, ticketId: ticket?.ticketId ?? null,
    warningEmitted: false, state: "ACTIVE",
  };

  const remainingMs = expiresAt.getTime() - now.getTime();
  const warnNow = remainingMs > 0 && warnAt.getTime() <= now.getTime();
  if (remainingMs <= 0) timer.state = "EXPIRED";
  else if (warnNow) timer.warningEmitted = true;

  await repo.startHydration(timer);
  if (timer.state === "EXPIRED") await writeAlert(repo, "HYDRATION_EXPIRY", timer, now, events);
  else if (warnNow) await writeAlert(repo, "HYDRATION_WARNING", timer, now, events);
  return timer;
}

/** Next instant the timer needs attention, or undefined when it is not `ACTIVE`. For the Scheduler's timer wheel. */
export function nextHydrationEventAt(t: HydrationTimer): Date | undefined {
  if (t.state !== "ACTIVE") return undefined;
  return t.warningEmitted ? t.expiresAt : t.warnAt;
}

export type HydrationFired = "WARNING" | "EXPIRY" | "NONE";

/**
 * Scheduler hook (Req 11.3, 11.5, 11.7). Reads the timer and, when `now` has reached a threshold, writes the
 * event once. A timer that is not `ACTIVE` (for example `CANCELLED` by a `POUR_COMPLETE`) fires nothing, so a
 * restart never re-arms it. Expiry wins over a pending warning. Run it in a transaction so it serialises with
 * `cancelHydration`.
 */
export async function fireHydrationTimer(
  repo: AgentRepo, callSign: string, now: Date, events: AgentEvent[],
): Promise<HydrationFired> {
  const t = await repo.getHydration(callSign);
  if (!t || t.state !== "ACTIVE") return "NONE";
  if (t.expiresAt.getTime() <= now.getTime()) {
    await repo.updateHydration(callSign, { state: "EXPIRED" });
    await writeAlert(repo, "HYDRATION_EXPIRY", t, now, events);
    return "EXPIRY";
  }
  if (!t.warningEmitted && t.warnAt.getTime() <= now.getTime()) {
    await repo.updateHydration(callSign, { warningEmitted: true });
    await writeAlert(repo, "HYDRATION_WARNING", t, now, events);
    return "WARNING";
  }
  return "NONE";
}
