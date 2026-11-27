// Per-account sign-in lockout state machine (Req 9.16, 9.17, 9.18, 9.19, 9.20).
// Pure: the clock is a parameter and nothing here performs I/O. The state has
// the shape of the `failed_count` and `locked_until` columns of `admin_accounts`
// (src/server/db/schema.ts), so the account repo stores it unchanged (Req 9.18).

/** Consecutive failures that start a Lockout (Req 9.16). */
export const LOCKOUT_THRESHOLD = 5;
/** Length of a Lockout in milliseconds: 15 minutes (Req 9.16). */
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

export interface LockoutState {
  readonly failedCount: number;
  readonly lockedUntil: Date | null;
}

export const INITIAL_LOCKOUT_STATE: LockoutState = { failedCount: 0, lockedUntil: null };

export type LockoutOutcome =
  /** Password was correct and the account was not locked. Count reset. */
  | "success"
  /** Password was wrong. Count increased, no Lockout started. */
  | "failure"
  /** Password was wrong and this failure started a Lockout. */
  | "locked-now"
  /** A Lockout was already active. The password must not be compared (Req 9.17). */
  | "locked";

export interface LockoutResult {
  readonly outcome: LockoutOutcome;
  readonly state: LockoutState;
  /** Seconds for the `Retry-After` header. Set for `locked` and `locked-now`, otherwise 0. */
  readonly retryAfterSeconds: number;
}

/** True while a Lockout is active at `now`. The end instant itself is unlocked. */
export function isLocked(state: LockoutState, now: Date): boolean {
  return state.lockedUntil !== null && state.lockedUntil.getTime() > now.getTime();
}

/** Whole seconds until the Lockout ends, rounded up. Zero when not locked. */
export function retryAfterSeconds(state: LockoutState, now: Date): number {
  if (!isLocked(state, now)) return 0;
  return Math.ceil((state.lockedUntil!.getTime() - now.getTime()) / 1000);
}

/**
 * Applies one sign-in attempt. `ok` is whether the submitted password was
 * correct; callers must check `isLocked` first and skip the password
 * comparison while it is true (Req 9.17). If they do pass `ok` while locked,
 * the attempt is rejected and the state is unchanged, so a correct password
 * does not end a Lockout early.
 *
 * An expired Lockout is discarded first, so the count starts again from zero.
 */
export function attempt(state: LockoutState, ok: boolean, now: Date): LockoutResult {
  if (isLocked(state, now)) {
    return { outcome: "locked", state, retryAfterSeconds: retryAfterSeconds(state, now) };
  }
  // Not locked: an expired Lockout no longer counts (lock expiry).
  const failedCount = state.lockedUntil === null ? state.failedCount : 0;

  if (ok) {
    return { outcome: "success", state: INITIAL_LOCKOUT_STATE, retryAfterSeconds: 0 };
  }

  const next = failedCount + 1;
  if (next >= LOCKOUT_THRESHOLD) {
    const lockedUntil = new Date(now.getTime() + LOCKOUT_DURATION_MS);
    return {
      outcome: "locked-now",
      state: { failedCount: next, lockedUntil },
      retryAfterSeconds: Math.ceil(LOCKOUT_DURATION_MS / 1000),
    };
  }
  return { outcome: "failure", state: { failedCount: next, lockedUntil: null }, retryAfterSeconds: 0 };
}
