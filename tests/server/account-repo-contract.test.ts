import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import mysql from "mysql2/promise";
import path from "node:path";
import {
  DuplicateUsernameError, SessionInsertError,
  type AccountRecord, type AccountRepo, type AccountRepoTransaction, type NewAccount,
} from "../../src/server/admin/account-repo";
import { MemoryAccountRepo } from "../../src/server/admin/memory-account-repo";
import { DrizzleAccountRepo } from "../../src/server/admin/drizzle-account-repo";
import { planAccountChange } from "../../src/server/admin/account-rules";
import { attempt } from "../../src/server/admin/lockout";
import { hashToken, newToken } from "../../src/server/admin/session";
import { runMigrations } from "../../src/server/db/migrate";
import { createScratchDb } from "./mysql-scratch";

/**
 * One contract suite for every `AccountRepo` implementation: `MemoryAccountRepo` always, `DrizzleAccountRepo` when
 * `MYSQL_TEST_URL` is set (Req 8.1, 9.5, 9.12, 9.18, 25.9).
 */

const at = (min: number) => new Date(Date.UTC(2025, 0, 1, 0, min, 0, 0));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const account = (username: string, over: Partial<NewAccount> = {}): NewAccount => ({
  username, passwordHash: "scrypt$test", enabled: true, mustChangePassword: false,
  passwordChangedAt: at(0), createdAt: at(0), createdBy: "host-cli", ...over,
});

const session = (accountId: number, token: string, over: { createdAt?: Date; lastSeenAt?: Date; absoluteExpiresAt?: Date } = {}) => ({
  accountId, tokenHash: hashToken(token), createdAt: at(0), lastSeenAt: at(0), absoluteExpiresAt: at(480), ...over,
});

const audit = (entityKey: string) => ({
  version: 1, part: "ACCOUNT", entityKey, action: "CREATE" as const, actorKind: "ACCOUNT" as const,
  actorAccountId: 1, actorName: "alice", at: at(1), newValue: { enabled: true },
});

/** One failed sign-in as the service runs it: lock the row, apply the state machine, write, with a pause between. */
async function failedSignIn(repo: AccountRepo, username: string, now: Date): Promise<string> {
  return repo.transaction(async (tx) => {
    const row = await tx.findByUsername(username, { lock: true });
    if (!row) throw new Error("no such account");
    const r = attempt({ failedCount: row.failedCount, lockedUntil: row.lockedUntil }, false, now);
    await sleep(60); // a lost update shows up here when the row is not locked
    await tx.update(row.id, { failedCount: r.state.failedCount, lockedUntil: r.state.lockedUntil });
    return r.outcome;
  });
}

type Change = "disable" | "delete";

/** One account change as the service runs it: lock the enabled accounts, plan on the fresh list, write. */
async function change(repo: AccountRepo, kind: Change, id: number): Promise<"done" | "LAST_ENABLED_ADMIN"> {
  return repo.transaction(async (tx) => {
    await tx.lockEnabledAccounts();
    const all = await tx.list();
    const plan = planAccountChange(all, { kind, id });
    if (!plan.ok) {
      if (plan.refusal !== "LAST_ENABLED_ADMIN") throw new Error(plan.refusal);
      return plan.refusal;
    }
    await sleep(60); // the other change reads its list here when the lock does not hold
    if (kind === "disable") await tx.update(id, { enabled: false });
    else await tx.delete(id);
    return "done";
  });
}

const enabledNow = async (repo: AccountRepo): Promise<AccountRecord[]> =>
  (await repo.transaction((tx) => tx.list())).filter((a) => a.enabled);

function contract(getRepo: () => AccountRepo) {
  const read = <T>(fn: (tx: AccountRepoTransaction) => Promise<T>) => getRepo().transaction(fn);

  it("inserts an account, stores the username in lowercase and finds it without case (Req 8.1, 8.3)", async () => {
    const row = await read((tx) => tx.insert(account("Alice", { mustChangePassword: true })));
    expect(row).toMatchObject({ username: "alice", enabled: true, mustChangePassword: true, failedCount: 0, lockedUntil: null, lastSignInAt: null });
    expect(await read((tx) => tx.findByUsername("ALICE"))).toEqual(row);
    expect(await read((tx) => tx.findById(row.id))).toEqual(row);
    expect(await read((tx) => tx.findByUsername("nobody"))).toBeUndefined();
  });

  it("rejects a username that exists in another case and leaves the first account untouched (Req 8.3)", async () => {
    const first = await read((tx) => tx.insert(account("alice", { passwordHash: "first" })));
    await expect(read((tx) => tx.insert(account("ALICE", { passwordHash: "second", createdBy: "other" })))).rejects.toBeInstanceOf(DuplicateUsernameError);
    expect(await read((tx) => tx.list())).toEqual([first]);
  });

  it("lists accounts by id and locks only the enabled ones (Req 25.9)", async () => {
    const a = await read((tx) => tx.insert(account("alice")));
    await read((tx) => tx.insert(account("bob", { enabled: false })));
    const c = await read((tx) => tx.insert(account("carol")));
    expect((await read((tx) => tx.list())).map((r) => r.username)).toEqual(["alice", "bob", "carol"]);
    expect((await read((tx) => tx.lockEnabledAccounts())).map((r) => r.id)).toEqual([a.id, c.id]);
  });

  it("updates the given columns only and reports a missing account (Req 9.18)", async () => {
    const row = await read((tx) => tx.insert(account("alice")));
    const until = at(15);
    expect(await read((tx) => tx.update(row.id, { failedCount: 5, lockedUntil: until, enabled: false }))).toBe(true);
    expect(await read((tx) => tx.update(row.id, { failedCount: 5 }))).toBe(true); // same value, row still exists
    expect(await read((tx) => tx.update(row.id + 99, { failedCount: 1 }))).toBe(false);
    expect(await read((tx) => tx.findById(row.id))).toEqual({ ...row, failedCount: 5, lockedUntil: until, enabled: false });
  });

  it("rolls back every change of a transaction that throws, audit entries included", async () => {
    await expect(read(async (tx) => {
      const row = await tx.insert(account("alice"));
      await tx.insertSession(session(row.id, "t"));
      await tx.appendAudit([audit("alice")]);
      throw new Error("forced failure");
    })).rejects.toThrow("forced failure");
    expect(await read((tx) => tx.list())).toEqual([]);
    expect(await getRepo().readAudit()).toEqual([]);
  });

  it("appends audit entries with the account actor and no foreign key (Req 8.1)", async () => {
    const row = await read((tx) => tx.insert(account("alice")));
    await read((tx) => tx.appendAudit([audit("alice"), { ...audit("bob"), action: "DELETE", actorAccountId: row.id + 50 }]));
    const log = await getRepo().readAudit();
    expect(log).toHaveLength(2);
    expect(log[0]).toMatchObject({ part: "ACCOUNT", entityKey: "alice", actorName: "alice", at: at(1), newValue: { enabled: true }, oldValue: null, remoteAddr: null });
    expect(log[1]!.id).toBeGreaterThan(log[0]!.id);
  });

  it("stores a session by its digest, finds it by digest and rejects a duplicate digest or a missing account (Req 9.5)", async () => {
    const row = await read((tx) => tx.insert(account("alice")));
    const token = newToken();
    const s = await read((tx) => tx.insertSession(session(row.id, token)));
    expect(s.tokenHash).toBe(hashToken(token));
    expect(await read((tx) => tx.findSessionByHash(hashToken(token)))).toEqual(s);
    expect(await read((tx) => tx.findSessionByHash(token))).toBeUndefined();
    await expect(read((tx) => tx.insertSession(session(row.id, token)))).rejects.toBeInstanceOf(SessionInsertError);
    await expect(read((tx) => tx.insertSession(session(row.id + 99, newToken())))).rejects.toBeInstanceOf(SessionInsertError);
  });

  it("touches the last activity forward only (Req 9.6)", async () => {
    const row = await read((tx) => tx.insert(account("alice")));
    const s = await read((tx) => tx.insertSession(session(row.id, "t", { lastSeenAt: at(10) })));
    expect(await read((tx) => tx.touchSession(s.id, at(20)))).toBe(true);
    expect((await read((tx) => tx.findSessionByHash(s.tokenHash)))!.lastSeenAt).toEqual(at(20));
    expect(await read((tx) => tx.touchSession(s.id, at(12)))).toBe(true); // exists, but never moves back
    expect((await read((tx) => tx.findSessionByHash(s.tokenHash)))!.lastSeenAt).toEqual(at(20));
    expect(await read((tx) => tx.touchSession(s.id + 99, at(30)))).toBe(false);
  });

  it("deletes one session, and all sessions of an account except one (Req 9.9, 9.13)", async () => {
    const a = await read((tx) => tx.insert(account("alice")));
    const b = await read((tx) => tx.insert(account("bob")));
    const [s1, s2, s3] = await read(async (tx) => [
      await tx.insertSession(session(a.id, "1")),
      await tx.insertSession(session(a.id, "2")),
      await tx.insertSession(session(a.id, "3")),
    ]);
    const other = await read((tx) => tx.insertSession(session(b.id, "4")));
    expect(await read((tx) => tx.deleteSession(s1!.id))).toBe(true);
    expect(await read((tx) => tx.deleteSession(s1!.id))).toBe(false);
    expect(await read((tx) => tx.deleteSessionsOf(a.id, s2!.id))).toBe(1);
    expect(await read((tx) => tx.findSessionByHash(s2!.tokenHash))).toBeDefined();
    expect(await read((tx) => tx.findSessionByHash(s3!.tokenHash))).toBeUndefined();
    expect(await read((tx) => tx.deleteSessionsOf(a.id))).toBe(1);
    expect(await read((tx) => tx.findSessionByHash(other.tokenHash))).toBeDefined();
  });

  it("deletes the sessions of a deleted account (Req 9.12)", async () => {
    const a = await read((tx) => tx.insert(account("alice")));
    const b = await read((tx) => tx.insert(account("bob")));
    const sa = await read((tx) => tx.insertSession(session(a.id, "1")));
    const sb = await read((tx) => tx.insertSession(session(b.id, "2")));
    expect(await read((tx) => tx.delete(a.id))).toBe(true);
    expect(await read((tx) => tx.delete(a.id))).toBe(false);
    expect(await read((tx) => tx.findSessionByHash(sa.tokenHash))).toBeUndefined();
    expect(await read((tx) => tx.findSessionByHash(sb.tokenHash))).toBeDefined();
  });

  it("deleteExpired removes sessions past their absolute expiry or idle for over 15 minutes (Req 9.6, 9.7)", async () => {
    const a = await read((tx) => tx.insert(account("alice")));
    const absolute = await read((tx) => tx.insertSession(session(a.id, "abs", { lastSeenAt: at(595), absoluteExpiresAt: at(599) })));
    const idle = await read((tx) => tx.insertSession(session(a.id, "idle", { lastSeenAt: at(584), absoluteExpiresAt: at(1000) })));
    const live = await read((tx) => tx.insertSession(session(a.id, "live", { lastSeenAt: at(585), absoluteExpiresAt: at(1000) })));
    expect(await read((tx) => tx.deleteExpired(at(600)))).toBe(2);
    expect(await read((tx) => tx.findSessionByHash(absolute.tokenHash))).toBeUndefined();
    expect(await read((tx) => tx.findSessionByHash(idle.tokenHash))).toBeUndefined();
    expect(await read((tx) => tx.findSessionByHash(live.tokenHash))).toBeDefined();
    expect(await read((tx) => tx.deleteExpired(at(600)))).toBe(0);
  });

  it("keeps the lockout state with the account across transactions (Req 9.18)", async () => {
    const row = await read((tx) => tx.insert(account("alice")));
    const state = attempt({ failedCount: 4, lockedUntil: null }, false, at(5)).state;
    await read((tx) => tx.update(row.id, { failedCount: state.failedCount, lockedUntil: state.lockedUntil }));
    expect(await read((tx) => tx.findByUsername("alice"))).toMatchObject({ failedCount: 5, lockedUntil: at(20) });
  });

  it("counts two concurrent failed sign-ins at failure 3 as failures 4 and 5 (Req 9.16, 9.18)", async () => {
    const row = await read((tx) => tx.insert(account("alice", { failedCount: 3 })));
    const outcomes = await Promise.all([failedSignIn(getRepo(), "alice", at(5)), failedSignIn(getRepo(), "alice", at(5))]);
    expect([...outcomes].sort()).toEqual(["failure", "locked-now"]);
    expect(await read((tx) => tx.findById(row.id))).toMatchObject({ failedCount: 5, lockedUntil: at(20) });
  }, 20_000);

  it.each<[Change]>([["disable"], ["delete"]])(
    "two concurrent %s requests for the last two administrators leave one enabled (Req 25.8, 25.9)",
    async (kind) => {
      const repo = getRepo();
      const a = await read((tx) => tx.insert(account("alice")));
      const b = await read((tx) => tx.insert(account("bob")));
      const results = await Promise.all([change(repo, kind, a.id), change(repo, kind, b.id)]);
      expect([...results].sort()).toEqual(["LAST_ENABLED_ADMIN", "done"]);
      expect(await enabledNow(repo)).toHaveLength(1);
    },
    20_000,
  );

  it("lets a disable and an unrelated lockout update run without losing either (Req 9.18, 25.9)", async () => {
    const a = await read((tx) => tx.insert(account("alice")));
    await read((tx) => tx.insert(account("bob")));
    const [result, outcome] = await Promise.all([change(getRepo(), "disable", a.id), failedSignIn(getRepo(), "bob", at(5))]);
    expect(result).toBe("done");
    expect(outcome).toBe("failure");
    expect(await read((tx) => tx.findByUsername("bob"))).toMatchObject({ failedCount: 1, enabled: true });
    expect(await read((tx) => tx.findByUsername("alice"))).toMatchObject({ enabled: false });
  }, 20_000);
}

describe("AccountRepo contract: MemoryAccountRepo", () => {
  let repo: AccountRepo;
  beforeEach(() => { repo = new MemoryAccountRepo(); });
  contract(() => repo);
});

const url = process.env.MYSQL_TEST_URL;

describe.skipIf(!url)("AccountRepo contract: DrizzleAccountRepo (MySQL)", () => {
  let pool: mysql.Pool;
  let scratchUrl: string;
  let dropScratch: () => Promise<void>;
  let repo: AccountRepo;

  beforeAll(async () => {
    const scratch = await createScratchDb(url!);
    dropScratch = scratch.drop;
    scratchUrl = scratch.url;
    pool = mysql.createPool({ uri: scratchUrl, timezone: "Z", charset: "utf8mb4" });
    pool.pool.on("connection", (c) => { c.query("SET time_zone = '+00:00'"); });
    await runMigrations(pool, path.resolve(process.cwd(), "drizzle"));
  });

  beforeEach(async () => {
    const conn = await pool.getConnection();
    try {
      await conn.query("SET FOREIGN_KEY_CHECKS = 0");
      for (const t of ["admin_sessions", "admin_accounts", "cfg_audit"]) await conn.query(`TRUNCATE TABLE \`${t}\``);
      await conn.query("SET FOREIGN_KEY_CHECKS = 1");
    } finally { conn.release(); }
    repo = DrizzleAccountRepo.fromPool(pool);
  }, 20_000);

  afterAll(async () => { await pool?.end(); await dropScratch?.(); });

  contract(() => repo);

  it("the column collation and the unique index reject a username in another case, with no upsert involved (Req 8.3)", async () => {
    await repo.transaction((tx) => tx.insert(account("alice")));
    await expect(pool.query(
      "INSERT INTO admin_accounts (username, password_hash, enabled, must_change_password, password_changed_at, created_at, created_by) " +
      "VALUES ('ALICE', 'other', 1, 0, NOW(3), NOW(3), 'raw')",
    )).rejects.toMatchObject({ errno: 1062 });
    const [rows] = await pool.query("SELECT username, password_hash FROM admin_accounts");
    expect(rows).toEqual([{ username: "alice", password_hash: "scrypt$test" }]);
  });

  it("lockout state survives a new connection pool (Req 9.18)", async () => {
    const row = await repo.transaction((tx) => tx.insert(account("alice")));
    await repo.transaction((tx) => tx.update(row.id, { failedCount: 5, lockedUntil: at(20) }));
    const other = mysql.createPool({ uri: scratchUrl, timezone: "Z", charset: "utf8mb4" });
    other.pool.on("connection", (c) => { c.query("SET time_zone = '+00:00'"); });
    try {
      const found = await DrizzleAccountRepo.fromPool(other).transaction((tx) => tx.findByUsername("alice"));
      expect(found).toMatchObject({ failedCount: 5, lockedUntil: at(20) });
    } finally { await other.end(); }
  });

  it("session rows hold only the digest of the token (Req 9.5)", async () => {
    const row = await repo.transaction((tx) => tx.insert(account("alice")));
    const token = newToken();
    await repo.transaction((tx) => tx.insertSession(session(row.id, token)));
    const [columns] = await pool.query(
      "SELECT column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'admin_sessions' ORDER BY ordinal_position",
    );
    expect((columns as { c: string }[]).map((r) => r.c)).toEqual(
      ["id", "account_id", "token_hash", "created_at", "last_seen_at", "absolute_expires_at"],
    );
    const [rows] = await pool.query("SELECT token_hash FROM admin_sessions");
    const stored = (rows as { token_hash: string }[]).map((r) => r.token_hash);
    expect(stored).toEqual([hashToken(token)]);
    expect(stored[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it("the foreign key cascades a raw delete of an account to its sessions (Req 9.12)", async () => {
    const row = await repo.transaction((tx) => tx.insert(account("alice")));
    await repo.transaction((tx) => tx.insertSession(session(row.id, "t")));
    await pool.query("DELETE FROM admin_accounts WHERE id = ?", [row.id]);
    const [rows] = await pool.query("SELECT COUNT(*) AS n FROM admin_sessions");
    expect(Number((rows as { n: number }[])[0]!.n)).toBe(0);
  });
});
