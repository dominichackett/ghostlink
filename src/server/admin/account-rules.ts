// Pure account change rules, the single place that holds the last-administrator rule (Req 8.5, 25.2, 25.8).
// `planAccountChange` takes the current accounts and one request, and returns the new list or a refusal. It never
// mutates its input and performs no I/O. The service calls it on the list read under `lockEnabledAccounts()`, so
// the rule holds under concurrency (Req 25.9).
import { RESERVED_USERNAMES, normaliseUsername } from "./username";

/** The part of an account the rules look at. */
export interface RuleAccount {
  id: number;
  /** Compared without case (Req 8.3). */
  username: string;
  enabled: boolean;
}

export type AccountOp =
  /** `id` is the id the new account will get. `enabled` defaults to true. */
  | { kind: "create"; id: number; username: string; enabled?: boolean }
  | { kind: "enable"; id: number }
  | { kind: "disable"; id: number }
  | { kind: "delete"; id: number };

export type AccountRefusal =
  /** The change would leave no enabled account (Req 25.8). */
  | "LAST_ENABLED_ADMIN"
  /** The username, or the id, is already taken (Req 8.3). */
  | "DUPLICATE"
  /** No account has this id. */
  | "NOT_FOUND"
  /** The username is reserved for audit actors (Req 8.4). */
  | "RESERVED";

export type AccountPlan<T extends RuleAccount> =
  | { ok: true; accounts: T[] }
  | { ok: false; refusal: AccountRefusal };

const enabledCount = (accounts: readonly RuleAccount[]): number => accounts.filter((a) => a.enabled).length;

/**
 * Applies `op` to `accounts`. A refusal leaves the caller with the list it passed in. A change that leaves no
 * enabled account is refused when the list had one, so a list that already has none (a fresh install) can still
 * create or enable one. Enabling an enabled account and disabling a disabled one succeed without changes.
 *
 * `create` builds a `RuleAccount`, so callers that carry richer records re-apply the result by id.
 */
export function planAccountChange<T extends RuleAccount>(accounts: readonly T[], op: AccountOp): AccountPlan<T> {
  const before = enabledCount(accounts);
  const finish = (next: T[]): AccountPlan<T> =>
    before > 0 && enabledCount(next) === 0
      ? { ok: false, refusal: "LAST_ENABLED_ADMIN" }
      : { ok: true, accounts: next };

  if (op.kind === "create") {
    const username = normaliseUsername(op.username);
    if (RESERVED_USERNAMES.includes(username)) return { ok: false, refusal: "RESERVED" };
    if (accounts.some((a) => normaliseUsername(a.username) === username || a.id === op.id)) {
      return { ok: false, refusal: "DUPLICATE" };
    }
    const created = { id: op.id, username, enabled: op.enabled ?? true } as T;
    return finish([...accounts, created]);
  }

  const target = accounts.find((a) => a.id === op.id);
  if (!target) return { ok: false, refusal: "NOT_FOUND" };

  if (op.kind === "delete") return finish(accounts.filter((a) => a.id !== op.id));
  const enabled = op.kind === "enable";
  return finish(accounts.map((a) => (a.id === op.id ? { ...a, enabled } : a)));
}
