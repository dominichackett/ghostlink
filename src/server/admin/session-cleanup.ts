// Periodic deletion of expired admin sessions (ghostlink-admin-maps Req 9.12).
// Runs once at start and then every 10 minutes. The timer is unref'd, so it never keeps the process alive. A session
// past a timeout is already treated as absent by `evaluateSession`, so a late or failed cleanup never extends one.
// The cleanup writes no audit entry.
import type { AccountRepo } from "./account-repo";

export const SESSION_CLEANUP_INTERVAL_MS = 10 * 60 * 1000;

export interface SessionCleanupClock {
  now(): Date;
}

export interface SessionCleanupOptions {
  intervalMs?: number;
  /** Called with a fixed message and the error, never with session data. */
  log?: (message: string, error?: unknown) => void;
}

export interface SessionCleanup {
  /** Resolves with the number deleted by the first run (0 when it failed). */
  readonly firstRun: Promise<number>;
  /** Runs one cleanup now. A failure is logged and returns 0. */
  runNow(): Promise<number>;
  stop(): void;
}

const SYSTEM_CLOCK: SessionCleanupClock = { now: () => new Date() };

export function startSessionCleanup(
  repo: AccountRepo,
  clock: SessionCleanupClock = SYSTEM_CLOCK,
  opts: SessionCleanupOptions = {},
): SessionCleanup {
  let stopped = false;
  const runNow = async (): Promise<number> => {
    try {
      return await repo.transaction((tx) => tx.deleteExpired(clock.now()));
    } catch (error) {
      opts.log?.("Admin session cleanup failed", error);
      return 0;
    }
  };
  const firstRun = runNow();
  const timer = setInterval(() => {
    if (!stopped) void runNow();
  }, opts.intervalMs ?? SESSION_CLEANUP_INTERVAL_MS);
  timer.unref();
  return {
    firstRun,
    runNow,
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
