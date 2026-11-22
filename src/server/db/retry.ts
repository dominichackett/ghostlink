// Pure exponential backoff for MySQL connection attempts (Req 14.12, 13.8).

export interface BackoffOptions {
  initialDelayMs: number;
  maxDelayMs: number;
  maxAttempts: number;
}

/**
 * Delays to wait between attempts. `maxAttempts` counts total tries, so there are
 * `maxAttempts - 1` waits. Wait n is `initialDelayMs * 2^n`, capped at `maxDelayMs`.
 */
export function backoffSchedule(opts: BackoffOptions): number[] {
  const { initialDelayMs, maxDelayMs, maxAttempts } = opts;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) throw new RangeError("maxAttempts must be an integer >= 1");
  if (!(initialDelayMs >= 0) || !(maxDelayMs >= initialDelayMs)) {
    throw new RangeError("Require 0 <= initialDelayMs <= maxDelayMs");
  }
  const out: number[] = [];
  for (let n = 0; n < maxAttempts - 1; n++) {
    out.push(Math.min(maxDelayMs, initialDelayMs * 2 ** n));
  }
  return out;
}

export interface RetryHooks {
  sleep?: (ms: number) => Promise<void>;
  onRetry?: (error: unknown, attempt: number, delayMs: number) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Runs `fn` until it succeeds or the schedule is exhausted, then rethrows the last error. */
export async function withBackoff<T>(
  fn: (attempt: number) => Promise<T>,
  opts: BackoffOptions,
  hooks: RetryHooks = {},
): Promise<T> {
  const delays = backoffSchedule(opts);
  const sleep = hooks.sleep ?? defaultSleep;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (error) {
      const delay = delays[attempt - 1];
      if (delay === undefined) throw error;
      hooks.onRetry?.(error, attempt, delay);
      await sleep(delay);
    }
  }
}
