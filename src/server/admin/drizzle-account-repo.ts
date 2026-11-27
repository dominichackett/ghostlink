// MySQL AccountRepo over admin_accounts and admin_sessions (ghostlink-admin-maps task 13.13; Req 8.1, 9.5, 9.18, 25.9).
//
// - A transaction uses READ COMMITTED, like `DrizzleConfigRepo`, so a read after a row lock sees every change that
//   committed before the lock was granted. A deadlock re-runs the whole callback, so the callback must be safe to run again.
// - Usernames are unique through `uq_admin_accounts_username` and the column collation (case-insensitive). `insert` is a
//   plain INSERT: a clash fails with `DuplicateUsernameError` and never overwrites a row. There is no upsert here, because
//   an `ON DUPLICATE KEY UPDATE` fires on any unique index and would replace the account that owns the name.
// - `lockEnabledAccounts` and `findByUsername(.., { lock: true })` use `SELECT ... FOR UPDATE`.
// - Revoke-all (`deleteSessionsOf`), `deleteExpired` and `touchSession` are each one statement. `touchSession` only moves
//   the time forward (`WHERE last_seen_at < ?`), so concurrent touches cannot move it back.
// - Deleting an account relies on the foreign key `ON DELETE CASCADE` for its sessions.
import type { Pool } from "mysql2/promise";
import { drizzle, type MySql2Database } from "drizzle-orm/mysql2";
import { and, asc, eq, lt, ne, or, type SQL } from "drizzle-orm";
import { adminAccounts, adminSessions, cfgAudit } from "../db/schema";
import { duplicateKeyName, withDeadlockRetry } from "../db/drizzle-repo";
import type { ConfigAuditEntry, ConfigAuditRow } from "../config/config-repo";
import {
  DuplicateUsernameError,
  SessionInsertError,
  type AccountPatch,
  type AccountRecord,
  type AccountRepo,
  type AccountRepoTransaction,
  type NewAccount,
  type NewSession,
  type SessionRecord,
} from "./account-repo";
import { IDLE_TIMEOUT_MS } from "./session";

type Db = MySql2Database;

export interface DrizzleAccountRepoOptions {
  /** Whole-transaction retries after a deadlock. Default 3. */
  maxDeadlockRetries?: number;
  /** Delay before a deadlock retry, multiplied by the attempt number. Default 10 ms. */
  deadlockDelayMs?: number;
}

/** MySQL error numbers for a row that refers to a missing parent (ER_NO_REFERENCED_ROW_2). */
function isMissingParent(err: unknown): boolean {
  for (let cur = err as { code?: string; errno?: number; cause?: unknown } | undefined, i = 0; cur && i < 5; i++) {
    if (cur.code === "ER_NO_REFERENCED_ROW_2" || cur.errno === 1452) return true;
    cur = cur.cause as typeof cur;
  }
  return false;
}

/** The number of rows a mysql2 write changed or matched. */
function affected(result: unknown): number {
  const header = (Array.isArray(result) ? result[0] : result) as { affectedRows?: number } | undefined;
  return Number(header?.affectedRows ?? 0);
}

function insertedId(result: unknown): number {
  const header = (Array.isArray(result) ? result[0] : result) as { insertId?: number | string } | undefined;
  return Number(header?.insertId);
}

export class DrizzleAccountRepo implements AccountRepo {
  private constructor(
    private readonly db: Db,
    private readonly opts: DrizzleAccountRepoOptions,
  ) {}

  static fromPool(pool: Pool, opts: DrizzleAccountRepoOptions = {}): DrizzleAccountRepo {
    return new DrizzleAccountRepo(drizzle(pool), opts);
  }

  async readAudit(): Promise<ConfigAuditRow[]> {
    const rows = await this.db.select().from(cfgAudit).orderBy(asc(cfgAudit.id));
    return rows.map((r) => ({ ...r, actorAccountId: r.actorAccountId ?? null, remoteAddr: r.remoteAddr ?? null }));
  }

  transaction<T>(fn: (tx: AccountRepoTransaction) => Promise<T>): Promise<T> {
    return withDeadlockRetry(
      () =>
        this.db.transaction(
          (tx) => fn(new DrizzleAccountTransaction(tx as unknown as Db)),
          { isolationLevel: "read committed" },
        ),
      this.opts.maxDeadlockRetries ?? 3,
      this.opts.deadlockDelayMs ?? 10,
    );
  }
}

class DrizzleAccountTransaction implements AccountRepoTransaction {
  constructor(private readonly db: Db) {}

  async lockEnabledAccounts(): Promise<AccountRecord[]> {
    // Ordered by id, so every transaction takes the locks in the same order and cannot deadlock on each other.
    return this.db.select().from(adminAccounts).where(eq(adminAccounts.enabled, true)).orderBy(asc(adminAccounts.id)).for("update");
  }

  async findByUsername(username: string, opts: { lock?: boolean } = {}): Promise<AccountRecord | undefined> {
    const q = this.db.select().from(adminAccounts).where(eq(adminAccounts.username, username.toLowerCase())).limit(1);
    const [row] = await (opts.lock ? q.for("update") : q);
    return row;
  }

  async findById(id: number, opts: { lock?: boolean } = {}): Promise<AccountRecord | undefined> {
    const q = this.db.select().from(adminAccounts).where(eq(adminAccounts.id, id)).limit(1);
    const [row] = await (opts.lock ? q.for("update") : q);
    return row;
  }

  list(): Promise<AccountRecord[]> {
    return this.db.select().from(adminAccounts).orderBy(asc(adminAccounts.id));
  }

  async insert(account: NewAccount): Promise<AccountRecord> {
    const username = account.username.toLowerCase();
    const values = {
      ...account,
      username,
      failedCount: account.failedCount ?? 0,
      lockedUntil: account.lockedUntil ?? null,
      lastSignInAt: account.lastSignInAt ?? null,
    };
    let id: number;
    try {
      id = insertedId(await this.db.insert(adminAccounts).values(values));
    } catch (err) {
      if (duplicateKeyName(err) !== undefined) throw new DuplicateUsernameError(username);
      throw err;
    }
    const row = await this.findById(id);
    if (!row) throw new Error(`Admin account ${id} was not found after insert`);
    return row;
  }

  async update(id: number, patch: AccountPatch): Promise<boolean> {
    const set = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    if (Object.keys(set).length > 0) {
      const changed = affected(await this.db.update(adminAccounts).set(set as never).where(eq(adminAccounts.id, id)));
      if (changed > 0) return true;
    }
    // MySQL reports 0 rows when the new values equal the old ones, so check that the row exists.
    return (await this.findById(id)) !== undefined;
  }

  async delete(id: number): Promise<boolean> {
    return affected(await this.db.delete(adminAccounts).where(eq(adminAccounts.id, id))) > 0;
  }

  async insertSession(session: NewSession): Promise<SessionRecord> {
    let id: number;
    try {
      id = insertedId(await this.db.insert(adminSessions).values(session));
    } catch (err) {
      if (duplicateKeyName(err) !== undefined) throw new SessionInsertError("The token digest is already stored");
      if (isMissingParent(err)) throw new SessionInsertError("The account does not exist");
      throw err;
    }
    return { ...session, id };
  }

  async findSessionByHash(tokenHash: string): Promise<SessionRecord | undefined> {
    const [row] = await this.db.select().from(adminSessions).where(eq(adminSessions.tokenHash, tokenHash)).limit(1);
    return row;
  }

  async touchSession(id: number, lastSeenAt: Date): Promise<boolean> {
    const changed = affected(await this.db.update(adminSessions).set({ lastSeenAt })
      .where(and(eq(adminSessions.id, id), lt(adminSessions.lastSeenAt, lastSeenAt))));
    if (changed > 0) return true;
    const [row] = await this.db.select({ id: adminSessions.id }).from(adminSessions).where(eq(adminSessions.id, id)).limit(1);
    return row !== undefined;
  }

  async deleteSession(id: number): Promise<boolean> {
    return affected(await this.db.delete(adminSessions).where(eq(adminSessions.id, id))) > 0;
  }

  async deleteSessionsOf(accountId: number, exceptSessionId?: number): Promise<number> {
    const where: SQL | undefined = exceptSessionId === undefined
      ? eq(adminSessions.accountId, accountId)
      : and(eq(adminSessions.accountId, accountId), ne(adminSessions.id, exceptSessionId));
    return affected(await this.db.delete(adminSessions).where(where));
  }

  async deleteExpired(now: Date): Promise<number> {
    const idleBefore = new Date(now.getTime() - IDLE_TIMEOUT_MS);
    return affected(await this.db.delete(adminSessions)
      .where(or(lt(adminSessions.absoluteExpiresAt, now), lt(adminSessions.lastSeenAt, idleBefore))));
  }

  async appendAudit(entries: readonly ConfigAuditEntry[]): Promise<void> {
    if (entries.length === 0) return;
    await this.db.insert(cfgAudit).values(entries.map((e) => ({
      version: e.version,
      part: e.part,
      entityKey: e.entityKey,
      action: e.action,
      actorKind: e.actorKind,
      actorAccountId: e.actorAccountId ?? null,
      actorName: e.actorName,
      at: e.at,
      oldValue: e.oldValue ?? null,
      newValue: e.newValue ?? null,
      remoteAddr: e.remoteAddr ?? null,
    })));
  }
}
