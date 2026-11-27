/**
 * Scheduler (task 9.7). One timer wheel for every time-driven server job: hydration warning and expiry
 * (Req 11.3, 11.5, 11.7), the 10-second No-Contact sweep (Req 28.8), the daily Position Retention delete
 * (Req 28.6), the Radio Frame Buffer probe while degraded (Req 14.17, 14.18) and, later, ticket retries
 * (task 14.2, through `schedule`/`cancel`).
 *
 * The wheel keeps a map of keyed jobs and one real timer aimed at the earliest job. Due jobs run one at a time.
 * Clock and timer functions are injectable. Work that writes runs in a repo transaction with connection-error
 * backoff, and events are published only after commit (tech.md), the same pattern as `IngestService`.
 *
 * Once-only hydration events: `fireHydrationTimer` flips `state` or `warningEmitted` in the same transaction as the
 * alert, so repeated ticks, early timer wake-ups and restarts write each event once. A timer that is not
 * `ACTIVE` (for example `CANCELLED` by a `POUR_COMPLETE`) is never re-armed, at startup or afterwards (Req 11.4).
 */
import type { ResolvedConfig } from "../../config/config-schema";
import { noContact, type AgentEvent } from "./agent/crew-agent";
import { fireHydrationTimer, nextHydrationEventAt } from "./agent/hydration";
import type { AgentRepoTransactions } from "./db/agent-repo";
import { withBackoff, type BackoffOptions } from "./db/retry";
import { defaultIsConnectionError, RADIO_PROBE_INTERVAL_MS } from "./ingest/radio-buffer";
import type { PublishEvents } from "./ingest/ingest-service";

export const NO_CONTACT_SWEEP_INTERVAL_MS = 10_000;
export const RETENTION_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** Delay before a hydration job is tried again after its transaction failed for good. */
export const HYDRATION_RETRY_MS = 5_000;
/** `setTimeout` cannot exceed a signed 32-bit delay. */
const MAX_TIMER_MS = 2 ** 31 - 1;
const DAY_MS = 86_400_000;

const DEFAULT_BACKOFF: BackoffOptions = { initialDelayMs: 200, maxDelayMs: 1000, maxAttempts: 3 };

/** The part of `RadioFrameBuffer` the Scheduler uses. */
export interface RadioBufferProbe {
  readonly degraded: boolean;
  tick(): Promise<void>;
}

export interface SchedulerOptions {
  repo: AgentRepoTransactions;
  config: { get(): ResolvedConfig };
  /** Post-commit publish hook, as in `IngestService`. Errors are logged and never change the outcome. */
  publish?: PublishEvents;
  radioBuffer?: RadioBufferProbe;
  now?: () => Date;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  backoff?: BackoffOptions;
  sleep?: (ms: number) => Promise<void>;
  isConnectionError?: (error: unknown) => boolean;
  log?: (message: string, error?: unknown) => void;
  noContactIntervalMs?: number;
  retentionIntervalMs?: number;
  probeIntervalMs?: number;
}

interface Job {
  at: number;
  run: () => Promise<void>;
}

export class Scheduler {
  private readonly o: SchedulerOptions;
  private readonly jobs = new Map<string, Job>();
  private readonly startHooks: Array<() => void | Promise<void>> = [];
  private readonly stopHooks: Array<() => void> = [];
  /** Call signs already announced as NO CONTACT, so the sweep announces each transition once. */
  private readonly flagged = new Set<string>();
  private handle: unknown;
  private running = false;
  private draining = false;

  constructor(opts: SchedulerOptions) {
    this.o = opts;
  }

  private now(): Date {
    return this.o.now?.() ?? new Date();
  }

  private isConnErr(e: unknown): boolean {
    return (this.o.isConnectionError ?? defaultIsConnectionError)(e);
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** Keys of the jobs that are waiting. For tests and diagnostics. */
  pendingKeys(): string[] {
    return [...this.jobs.keys()].sort();
  }

  /** When the job under `key` is due, or undefined. */
  dueAt(key: string): Date | undefined {
    const j = this.jobs.get(key);
    return j && new Date(j.at);
  }

  /** Extension point (task 14.2 ticket retries): runs once at `at`, replacing any job with the same key. */
  schedule(key: string, at: Date, run: () => Promise<void>): void {
    this.jobs.set(key, { at: at.getTime(), run });
    this.arm();
  }

  cancel(key: string): void {
    if (this.jobs.delete(key)) this.arm();
  }

  /** Extension point: a hook awaited by `start()` after the built-in jobs are armed (ticket retry restore, task 14.2). */
  onStart(hook: () => void | Promise<void>): void {
    this.startHooks.push(hook);
  }

  /**
   * Reloads `ACTIVE` hydration timers and arms them with their remaining time (Req 11.7), starts the periodic
   * jobs and runs the start hooks. Calling it again while running does nothing.
   */
  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    for (const t of await this.o.repo.transaction((r) => r.listActiveHydration())) this.armHydration(t.callSign, nextHydrationEventAt(t));
    this.every("noContact", this.o.noContactIntervalMs ?? NO_CONTACT_SWEEP_INTERVAL_MS, 0, () => this.sweepNoContact());
    this.every("retention", this.o.retentionIntervalMs ?? RETENTION_INTERVAL_MS, 0, () => this.deleteOldPositions());
    if (this.o.radioBuffer) {
      this.every("radioProbe", this.o.probeIntervalMs ?? RADIO_PROBE_INTERVAL_MS, this.o.probeIntervalMs ?? RADIO_PROBE_INTERVAL_MS, () => this.probeRadioBuffer());
    }
    for (const hook of this.startHooks) await hook();
    this.arm();
  }

  /** Extension point: a hook run by `stop()`, for resources a start hook created (admin session cleanup). */
  onStop(hook: () => void): void {
    this.stopHooks.push(hook);
  }

  stop(): void {
    this.running = false;
    for (const hook of this.stopHooks) {
      try {
        hook();
      } catch (error) {
        this.o.log?.("Scheduler stop hook failed", error);
      }
    }
    if (this.handle !== undefined) (this.o.clearTimer ?? clearTimeout)(this.handle as never);
    this.handle = undefined;
    this.jobs.clear();
    this.flagged.clear();
  }

  /**
   * Arms the hydration job of `callSign` for the timer stored in the repo. Call it after a `LOADED` frame
   * starts a timer (ingest, later wiring). Cancelled, expired or missing timers drop their job (Req 11.4, 11.7).
   */
  async rearmHydration(callSign: string): Promise<void> {
    const t = await this.o.repo.transaction((r) => r.getHydration(callSign));
    this.armHydration(callSign, t && nextHydrationEventAt(t));
  }

  private armHydration(callSign: string, at: Date | undefined): void {
    const key = `hydration:${callSign}`;
    if (!at) this.cancel(key);
    else this.schedule(key, at, () => this.runHydration(callSign));
  }

  /** `fireHydrationTimer` in one transaction. Events publish after commit, then the next event is armed. */
  private async runHydration(callSign: string): Promise<void> {
    const events: AgentEvent[] = [];
    let next: Date | undefined;
    try {
      next = await this.inTransaction(events, async (repo) => {
        await fireHydrationTimer(repo, callSign, this.now(), events);
        const t = await repo.getHydration(callSign);
        return t && nextHydrationEventAt(t);
      });
    } catch (error) {
      this.o.log?.(`Hydration job for ${callSign} failed`, error);
      if (this.running) this.armHydration(callSign, new Date(this.now().getTime() + HYDRATION_RETRY_MS));
      return;
    }
    await this.publish(events);
    if (this.running) this.armHydration(callSign, next);
  }

  /** Announces trucks whose last frame is older than the No-Contact Timeout, once per transition (Req 28.8). */
  async sweepNoContact(): Promise<void> {
    const now = this.now();
    const timeoutSec = this.o.config.get().beacon.noContactTimeoutSec;
    const trucks = await this.o.repo.transaction((r) => r.listTrucks());
    const events: AgentEvent[] = [];
    for (const t of trucks) {
      if (noContact(t.lastSeenAt, now, timeoutSec)) {
        if (!this.flagged.has(t.callSign)) {
          this.flagged.add(t.callSign);
          events.push({ type: "noContact", callSign: t.callSign, flag: true });
        }
      } else {
        this.flagged.delete(t.callSign); // a new frame already published the clear (Req 28.9)
      }
    }
    await this.publish(events);
  }

  /** Deletes Positions Table rows older than Position Retention. Returns the number deleted (Req 28.6). */
  async deleteOldPositions(): Promise<number> {
    const days = this.o.config.get().beacon.positionRetentionDays;
    const cutoff = new Date(this.now().getTime() - days * DAY_MS);
    const events: AgentEvent[] = [];
    const n = await this.inTransaction(events, (repo) => repo.deletePositionsBefore(cutoff));
    if (n > 0) this.o.log?.(`Position retention deleted ${n} rows older than ${days} days.`);
    return n;
  }

  /** Probes MySQL and flushes the Radio Frame Buffer while it holds frames (Req 14.17, 14.18). */
  async probeRadioBuffer(): Promise<void> {
    const b = this.o.radioBuffer;
    if (b?.degraded) await b.tick();
  }

  /** Periodic job: runs `fn`, then waits a full interval from the end of the run. Errors are logged. */
  private every(key: string, intervalMs: number, firstDelayMs: number, fn: () => Promise<unknown>): void {
    const run = async (): Promise<void> => {
      try {
        await fn();
      } catch (error) {
        this.o.log?.(`Scheduler job ${key} failed`, error);
      }
      if (this.running) this.jobs.set(key, { at: this.now().getTime() + intervalMs, run });
    };
    this.jobs.set(key, { at: this.now().getTime() + firstDelayMs, run });
  }

  private async inTransaction<T>(events: AgentEvent[], fn: (repo: Parameters<Parameters<AgentRepoTransactions["transaction"]>[0]>[0]) => Promise<T>): Promise<T> {
    return withBackoff(
      () => {
        events.length = 0; // a rolled-back attempt leaves no events behind
        return this.o.repo.transaction(fn);
      },
      this.o.backoff ?? DEFAULT_BACKOFF,
      { sleep: this.o.sleep, onRetry: (e) => { if (!this.isConnErr(e)) throw e; } },
    );
  }

  private async publish(events: readonly AgentEvent[]): Promise<void> {
    if (events.length === 0) return;
    try {
      await this.o.publish?.(events);
    } catch (error) {
      this.o.log?.("Publishing scheduler events failed", error);
    }
  }

  private arm(): void {
    if (!this.running || this.draining) return;
    if (this.handle !== undefined) (this.o.clearTimer ?? clearTimeout)(this.handle as never);
    this.handle = undefined;
    let earliest = Infinity;
    for (const j of this.jobs.values()) earliest = Math.min(earliest, j.at);
    if (earliest === Infinity) return;
    const delay = Math.min(MAX_TIMER_MS, Math.max(0, earliest - this.now().getTime()));
    const set = this.o.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    this.handle = set(() => void this.drain(), delay);
    (this.handle as { unref?: () => void } | undefined)?.unref?.();
  }

  /** Runs every due job in order of due time. A job that is not yet due (early wake-up) stays in the wheel. */
  private async drain(): Promise<void> {
    this.handle = undefined;
    if (this.draining || !this.running) return;
    this.draining = true;
    try {
      for (;;) {
        const nowMs = this.now().getTime();
        let dueKey: string | undefined;
        let dueAt = Infinity;
        for (const [k, j] of this.jobs) if (j.at <= nowMs && j.at < dueAt) { dueKey = k; dueAt = j.at; }
        if (dueKey === undefined) break;
        const job = this.jobs.get(dueKey)!;
        this.jobs.delete(dueKey);
        try {
          await job.run();
        } catch (error) {
          this.o.log?.(`Scheduler job ${dueKey} failed`, error);
        }
        if (!this.running) return;
      }
    } finally {
      this.draining = false;
      this.arm();
    }
  }
}
