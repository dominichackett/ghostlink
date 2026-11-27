// Storage interface for admin accounts and sessions (ghostlink-admin-maps, Req 8.1, 9.5, 9.18, 25.9).
// The repo only moves rows. Password checks, lockout decisions, the last-administrator rule and audit content belong
// to the AdminService. Two implementations: `drizzle-account-repo.ts` (MySQL) and `memory-account-repo.ts` (tests).
import type { ConfigAuditEntry, ConfigAuditRow } from "../config/config-repo";

/** One row of `admin_accounts`. `username` is stored lowercase. `failedCount` and `lockedUntil` are the lockout state (Req 9.18). */
export interface AccountRecord {
  id: number;
  username: string;
  passwordHash: string;
  enabled: boolean;
  mustChangePassword: boolean;
  failedCount: number;
  lockedUntil: Date | null;
  lastSignInAt: Date | null;
  passwordChangedAt: Date;
  createdAt: Date;
  createdBy: string;
}

export interface NewAccount {
  username: string;
  passwordHash: string;
  enabled: boolean;
  mustChangePassword: boolean;
  failedCount?: number;
  lockedUntil?: Date | null;
  lastSignInAt?: Date | null;
  passwordChangedAt: Date;
  createdAt: Date;
  createdBy: string;
}

/** Columns `update` may change. The username and the id never change. */
export type AccountPatch = Partial<Omit<AccountRecord, "id" | "username">>;

/** One row of `admin_sessions`. Only the SHA-256 digest of the token is stored (Req 9.5). */
export interface SessionRecord {
  id: number;
  accountId: number;
  /** 64 lowercase hex characters, from `hashToken`. */
  tokenHash: string;
  createdAt: Date;
  lastSeenAt: Date;
  absoluteExpiresAt: Date;
}

export type NewSession = Omit<SessionRecord, "id">;

/** Thrown by `insert` when the username exists, whatever its case (Req 8.3). Nothing is overwritten. */
export class DuplicateUsernameError extends Error {
  constructor(readonly username: string) {
    super(`Admin account "${username}" already exists`);
    this.name = "DuplicateUsernameError";
  }
}

/** Thrown by `insertSession` when the token digest or the account does not allow the row. */
export class SessionInsertError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionInsertError";
  }
}

/** Operations inside one transaction. */
export interface AccountRepoTransaction {
  /**
   * The enabled accounts, ordered by id, with their rows locked (`SELECT ... FOR UPDATE` on MySQL). A second
   * transaction waits here until the first commits or rolls back, then sees the committed state. Call it first in
   * every transaction that enables, disables, creates or deletes an account (Req 25.9).
   */
  lockEnabledAccounts(): Promise<AccountRecord[]>;
  /** The account with this username, matched without case. `lock` takes a row lock, which makes the lockout read-modify-write atomic (Req 9.18). */
  findByUsername(username: string, opts?: { lock?: boolean }): Promise<AccountRecord | undefined>;
  findById(id: number, opts?: { lock?: boolean }): Promise<AccountRecord | undefined>;
  /** Every account, ordered by id. */
  list(): Promise<AccountRecord[]>;
  /** Stores the username in lowercase. Rejects with `DuplicateUsernameError` on a clash and never overwrites a row. */
  insert(account: NewAccount): Promise<AccountRecord>;
  /** Updates the given columns. Returns false when the account does not exist. */
  update(id: number, patch: AccountPatch): Promise<boolean>;
  /** Deletes the account and, by cascade, its sessions. Returns false when it does not exist. */
  delete(id: number): Promise<boolean>;
  /** Rejects with `SessionInsertError` when the digest is already stored or the account does not exist. */
  insertSession(session: NewSession): Promise<SessionRecord>;
  findSessionByHash(tokenHash: string): Promise<SessionRecord | undefined>;
  /** Moves `lastSeenAt` forward in one statement. It never moves it back. Returns false when the session does not exist. */
  touchSession(id: number, lastSeenAt: Date): Promise<boolean>;
  deleteSession(id: number): Promise<boolean>;
  /** Deletes the sessions of the account in one statement, keeping `exceptSessionId`. Returns the number deleted (Req 9.13). */
  deleteSessionsOf(accountId: number, exceptSessionId?: number): Promise<number>;
  /**
   * Deletes, in one statement, sessions whose absolute expiry is before `now` or whose last activity is more than
   * the idle timeout before `now`. Returns the number deleted.
   */
  deleteExpired(now: Date): Promise<number>;
  /** Appends Configuration Audit Entries with part `ACCOUNT` or `AUTH`. A failure rejects, so the transaction rolls back. */
  appendAudit(entries: readonly ConfigAuditEntry[]): Promise<void>;
}

export interface AccountRepo {
  /** Runs `fn` in one transaction and rolls back when it throws. The Drizzle repo re-runs `fn` after a deadlock, so `fn` must be safe to run again. */
  transaction<T>(fn: (tx: AccountRepoTransaction) => Promise<T>): Promise<T>;
  /** Every audit entry, oldest first. */
  readAudit(): Promise<ConfigAuditRow[]>;
}
