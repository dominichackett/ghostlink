import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { MemoryAccountRepo } from "../../src/server/admin/memory-account-repo";
import {
  AdminService,
  hostActor,
  parseSessionCookie,
  type AdminAuth,
  type Refusal,
} from "../../src/server/admin/admin-service";
import { startSessionCleanup } from "../../src/server/admin/session-cleanup";
import { hashPassword, verifyPassword, type ScryptParams } from "../../src/server/admin/password";
import { ABSOLUTE_TIMEOUT_MS, IDLE_TIMEOUT_MS, SESSION_COOKIE_NAME, hashToken } from "../../src/server/admin/session";
import { LOCKOUT_DURATION_MS } from "../../src/server/admin/lockout";
import type { Actor } from "../../src/server/config/actor";

/** Weak cost for tests only; production cost is the default (Req 8.9). */
const FAST: ScryptParams = { N: 16, r: 1, p: 1 };
const PW = "correct horse battery";
const MIN = 60_000;

function setup() {
  let t = Date.UTC(2025, 0, 1, 12);
  const repo = new MemoryAccountRepo();
  const clock = () => new Date(t);
  const make = () => new AdminService({ repo, now: clock, scryptParams: FAST, osUser: () => "tester" });
  const svc = make();
  const advance = (ms: number) => { t += ms; };
  const addUser = async (username: string, password = PW, enabled = true) => {
    const passwordHash = await hashPassword(password, FAST);
    return repo.transaction((tx) => tx.insert({
      username, passwordHash, enabled, mustChangePassword: false,
      passwordChangedAt: clock(), createdAt: clock(), createdBy: "seed",
    }));
  };
  const cookie = (token: string) => `${SESSION_COOKIE_NAME}=${token}`;
  const signIn = async (username: string, password = PW) => {
    const r = await svc.signIn(username, password, { remoteAddr: "10.0.0.5" });
    if (!r.ok) throw new Error(`sign-in refused: ${r.code}`);
    return r;
  };
  const sessionOf = (token: string) => repo.transaction((tx) => tx.findSessionByHash(hashToken(token)));
  const account = (username: string) => repo.transaction((tx) => tx.findByUsername(username));
  return { repo, svc, make, advance, addUser, cookie, signIn, sessionOf, account, clock };
}

const ROOT: Actor = { kind: "ACCOUNT", accountId: 1, username: "root", remoteAddr: "10.0.0.5" };
const refused = (r: unknown): Refusal => {
  const x = r as Refusal;
  expect(x.ok).toBe(false);
  return x;
};

describe("AdminService sign-in", () => {
  it("returns the same 401 and message for unknown, disabled and wrong-password sign-ins", async () => {
    const s = setup();
    await s.addUser("alice");
    await s.addUser("dora", PW, false);
    const unknown = refused(await s.svc.signIn("nobody", PW));
    const disabled = refused(await s.svc.signIn("dora", PW));
    const wrong = refused(await s.svc.signIn("alice", "not the password"));
    for (const r of [unknown, disabled, wrong]) {
      expect(r.status).toBe(401);
      expect(r.code).toBe("INVALID_CREDENTIALS");
    }
    expect(disabled.message).toBe(unknown.message);
    expect(wrong.message).toBe(unknown.message);
  });

  it("leaves no state behind for an unknown name and audits it as `unknown` without the submitted text", async () => {
    const s = setup();
    await s.addUser("alice");
    refused(await s.svc.signIn("Mallory-Secret-Name", PW));
    expect(await s.repo.transaction((tx) => tx.list())).toHaveLength(1);
    const [entry] = await s.repo.readAudit();
    expect(entry).toMatchObject({ part: "AUTH", entityKey: "unknown", actorName: "unknown" });
    expect(JSON.stringify(entry).toLowerCase()).not.toContain("mallory");
  });

  it("creates a session, records the last sign-in and returns a CSRF token", async () => {
    const s = setup();
    await s.addUser("alice");
    const r = await s.signIn("Alice");
    expect(r.username).toBe("alice");
    expect(r.csrfToken).toBeTruthy();
    expect((await s.account("alice"))!.lastSignInAt).toEqual(s.clock());
    const row = await s.sessionOf(r.token);
    expect(row!.absoluteExpiresAt.getTime() - row!.createdAt.getTime()).toBe(ABSOLUTE_TIMEOUT_MS);
  });

  it("locks after five failures, answers 429 without comparing the password, and unlocks after 15 minutes", async () => {
    const s = setup();
    await s.addUser("alice");
    await s.addUser("bob");
    for (let i = 0; i < 5; i++) expect(refused(await s.svc.signIn("alice", "wrong password")).status).toBe(401);
    const locked = refused(await s.svc.signIn("alice", PW)); // correct password, still refused
    expect(locked.status).toBe(429);
    expect(locked.retryAfterSeconds).toBeGreaterThan(0);
    await s.signIn("bob"); // other accounts are unaffected
    // A new service on the same repo keeps the lockout (Req 9.18).
    expect(refused(await s.make().signIn("alice", PW)).status).toBe(429);
    s.advance(LOCKOUT_DURATION_MS);
    await s.signIn("alice");
    expect((await s.account("alice"))!.failedCount).toBe(0);
  });

  it("transparently upgrades a weaker hash on sign-in", async () => {
    const s = setup();
    const weak = { N: 2, r: 1, p: 1 };
    await s.repo.transaction(async (tx) => tx.insert({
      username: "alice", passwordHash: await hashPassword(PW, weak), enabled: true, mustChangePassword: false,
      passwordChangedAt: s.clock(), createdAt: s.clock(), createdBy: "seed",
    }));
    await s.signIn("alice");
    expect((await s.account("alice"))!.passwordHash.startsWith("scrypt$16$")).toBe(true);
  });
});

describe("AdminService sessions", () => {
  it("keeps a valid session across a new service instance on the same repo (restart)", async () => {
    const s = setup();
    await s.addUser("alice");
    const { token } = await s.signIn("alice");
    s.advance(5 * MIN);
    const auth = await s.make().authenticate(s.cookie(token));
    expect(auth.ok).toBe(true);
  });

  it("touches last_seen_at and ends the session after 15 idle minutes", async () => {
    const s = setup();
    await s.addUser("alice");
    const { token } = await s.signIn("alice");
    s.advance(14 * MIN);
    expect((await s.svc.authenticate(s.cookie(token))).ok).toBe(true);
    expect((await s.sessionOf(token))!.lastSeenAt).toEqual(s.clock());
    s.advance(14 * MIN);
    expect((await s.svc.authenticate(s.cookie(token))).ok).toBe(true); // the touch extended it
    s.advance(IDLE_TIMEOUT_MS);
    const late = refused(await s.svc.authenticate(s.cookie(token)));
    expect(late.status).toBe(401);
    expect(await s.sessionOf(token)).toBeUndefined();
  });

  it("ends the session after 8 hours even when it stays active", async () => {
    const s = setup();
    await s.addUser("alice");
    const { token } = await s.signIn("alice");
    for (let i = 0; i < 47; i++) {
      s.advance(10 * MIN);
      expect((await s.svc.authenticate(s.cookie(token))).ok).toBe(true);
    }
    s.advance(10 * MIN); // 8 hours after creation
    expect(refused(await s.svc.authenticate(s.cookie(token))).status).toBe(401);
  });

  it("rejects missing, malformed and unknown cookies with 401", async () => {
    const s = setup();
    await s.addUser("alice");
    for (const c of [undefined, "", "other=1", `${SESSION_COOKIE_NAME}=`, `${SESSION_COOKIE_NAME}=nope`]) {
      expect(refused(await s.svc.authenticate(c)).status).toBe(401);
    }
    expect(parseSessionCookie(`a=1; ${SESSION_COOKIE_NAME}=tok; b=2`)).toBe("tok");
  });

  it("signs out by deleting the session and audits it", async () => {
    const s = setup();
    await s.addUser("alice");
    const { token } = await s.signIn("alice");
    await s.svc.signOut(s.cookie(token), { remoteAddr: "10.0.0.5" });
    expect(await s.sessionOf(token)).toBeUndefined();
    await s.svc.signOut(s.cookie(token)); // a second sign-out is a no-op
    const events = (await s.repo.readAudit()).map((a) => (a.newValue as { event: string }).event);
    expect(events).toEqual(["SIGN_IN", "SIGN_OUT"]);
  });

  it("revokes sessions on disable, reset and delete, and keeps only the current one on an own change", async () => {
    const s = setup();
    await s.svc.createFirstAccountFromHost("root", PW);
    for (const name of ["alice", "bob", "carol"]) await s.addUser(name);
    const tokens = async (n: string) => [(await s.signIn(n)).token, (await s.signIn(n)).token];

    const [a1, a2] = await tokens("alice");
    await s.svc.setEnabled(ROOT, "alice", false);
    for (const t of [a1, a2]) expect(refused(await s.svc.authenticate(s.cookie(t))).status).toBe(401);

    const [b1, b2] = await tokens("bob");
    await s.svc.resetPassword(ROOT, "bob");
    for (const t of [b1, b2]) expect(refused(await s.svc.authenticate(s.cookie(t))).status).toBe(401);

    const [c1, c2] = await tokens("carol");
    await s.svc.deleteAccount(ROOT, "carol");
    for (const t of [c1, c2]) expect(refused(await s.svc.authenticate(s.cookie(t))).status).toBe(401);

    const [d1, d2] = await tokens("root");
    const auth = (await s.svc.authenticate(s.cookie(d1))) as AdminAuth;
    expect((await s.svc.changeOwnPassword(auth, PW, "another long password")).ok).toBe(true);
    expect((await s.svc.authenticate(s.cookie(d1))).ok).toBe(true);
    expect(refused(await s.svc.authenticate(s.cookie(d2))).status).toBe(401);
  });
});

describe("AdminService forced password change", () => {
  it("blocks every protected call until the password is changed, then clears the flag", async () => {
    const s = setup();
    await s.svc.createFirstAccountFromHost("root", PW);
    const created = await s.svc.createAccount(ROOT, "Newbie");
    if (!created.ok) throw new Error("create failed");
    expect(created.temporaryPassword).toHaveLength(16);
    expect(created.account).toMatchObject({ username: "newbie", enabled: true, mustChangePassword: true });

    const { token, mustChangePassword } = await s.signIn("newbie", created.temporaryPassword);
    expect(mustChangePassword).toBe(true);
    const gated = refused(await s.svc.authenticate(s.cookie(token)));
    expect(gated).toMatchObject({ status: 403, code: "PASSWORD_CHANGE_REQUIRED" });
    const allowed = await s.svc.authenticate(s.cookie(token), { allowPasswordChangeRequired: true });
    expect(allowed.ok).toBe(true);
    expect((await s.svc.status(s.cookie(token))).mustChangePassword).toBe(true);

    // Wrong current, policy, and unchanged password are refused.
    const auth = allowed as AdminAuth;
    expect(refused(await s.svc.changeOwnPassword(auth, "wrong", "a new long password")).code).toBe("CURRENT_PASSWORD_WRONG");
    expect(refused(await s.svc.changeOwnPassword(auth, created.temporaryPassword, "short")).code).toBe("PASSWORD_POLICY");
    expect(refused(await s.svc.changeOwnPassword(auth, created.temporaryPassword, created.temporaryPassword)).code).toBe("SAME_PASSWORD");

    expect((await s.svc.changeOwnPassword(auth, created.temporaryPassword, "a new long password")).ok).toBe(true);
    expect((await s.svc.authenticate(s.cookie(token))).ok).toBe(true);
    expect(refused(await s.svc.signIn("newbie", created.temporaryPassword)).status).toBe(401);
  });

  it("an admin reset sets must-change, clears the lockout and revokes sessions", async () => {
    const s = setup();
    await s.svc.createFirstAccountFromHost("root", PW);
    await s.addUser("alice");
    for (let i = 0; i < 5; i++) await s.svc.signIn("alice", "wrong password");
    const r = await s.svc.resetPassword(ROOT, "alice");
    if (!r.ok) throw new Error("reset failed");
    expect(await s.account("alice")).toMatchObject({ mustChangePassword: true, failedCount: 0, lockedUntil: null });
    const { token } = await s.signIn("alice", r.temporaryPassword);
    expect(refused(await s.svc.authenticate(s.cookie(token))).code).toBe("PASSWORD_CHANGE_REQUIRED");
  });
});

describe("AdminService account rules", () => {
  it("refuses to disable or delete the last enabled administrator and writes nothing", async () => {
    const s = setup();
    await s.svc.createFirstAccountFromHost("root", PW);
    const before = (await s.repo.readAudit()).length;
    expect(refused(await s.svc.setEnabled(ROOT, "root", false)).status).toBe(409);
    expect(refused(await s.svc.deleteAccount(ROOT, "root")).code).toBe("LAST_ENABLED_ADMIN");
    expect((await s.repo.readAudit()).length).toBe(before);
    expect((await s.account("root"))!.enabled).toBe(true);
  });

  it("maps username errors: pattern 422, reserved 422, duplicate 409 (also against a disabled account)", async () => {
    const s = setup();
    await s.svc.createFirstAccountFromHost("root", PW);
    await s.addUser("dora", PW, false);
    expect(refused(await s.svc.createAccount(ROOT, "a")).status).toBe(422);
    expect(refused(await s.svc.createAccount(ROOT, "System")).code).toBe("RESERVED");
    expect(refused(await s.svc.createAccount(ROOT, "ROOT")).status).toBe(409);
    expect(refused(await s.svc.createAccount(ROOT, "Dora")).status).toBe(409);
    expect(refused(await s.svc.resetPassword(ROOT, "ghost")).status).toBe(404);
  });
});

describe("AdminService Host Commands", () => {
  it("refuses the first account when any account exists", async () => {
    const s = setup();
    await s.addUser("alice", PW, false);
    const r = refused(await s.svc.createFirstAccountFromHost("root", PW));
    expect(r).toMatchObject({ status: 409, code: "ACCOUNT_EXISTS" });
    expect(await s.repo.transaction((tx) => tx.list())).toHaveLength(1);
  });

  it("creates the first account with must-change cleared, validates input and audits host-cli", async () => {
    const s = setup();
    expect(refused(await s.svc.createFirstAccountFromHost("x", PW)).field).toBe("username");
    expect(refused(await s.svc.createFirstAccountFromHost("root", "short")).rule).toBe("length");
    const r = await s.svc.createFirstAccountFromHost("Root", PW);
    expect(r.ok).toBe(true);
    expect((await s.account("root"))!.mustChangePassword).toBe(false);
    const [entry] = await s.repo.readAudit();
    expect(entry).toMatchObject({ part: "ACCOUNT", action: "CREATE", actorKind: "HOST_CLI", actorName: "host-cli:tester", entityKey: "root" });
  });

  it("resets any account even when every administrator is locked out, and changes nothing for an unknown name", async () => {
    const s = setup();
    await s.addUser("alice");
    const { token } = await s.signIn("alice");
    for (let i = 0; i < 5; i++) await s.svc.signIn("alice", "wrong password");
    expect(refused(await s.svc.signIn("alice", PW)).status).toBe(429);

    const before = (await s.repo.readAudit()).length;
    expect(refused(await s.svc.resetPasswordFromHost("ghost", "a brand new password")).status).toBe(404);
    expect(refused(await s.svc.resetPasswordFromHost("alice", "short")).code).toBe("PASSWORD_POLICY");
    expect((await s.repo.readAudit()).length).toBe(before);

    expect((await s.svc.resetPasswordFromHost("Alice", "a brand new password", "operator")).ok).toBe(true);
    expect(await s.account("alice")).toMatchObject({ mustChangePassword: true, failedCount: 0, lockedUntil: null });
    expect(refused(await s.svc.authenticate(s.cookie(token))).status).toBe(401);
    const again = await s.svc.signIn("alice", "a brand new password");
    expect(again.ok).toBe(true);
    const last = (await s.repo.readAudit()).find((a) => a.actorKind === "HOST_CLI");
    expect(last).toMatchObject({ actorName: "host-cli:operator", actorAccountId: null, part: "ACCOUNT", action: "UPDATE" });
    expect(hostActor("operator").kind).toBe("HOST_CLI");
  });
});

describe("session cleanup", () => {
  it("deletes idle and absolute-expired sessions at start and on the timer, and writes no audit entry", async () => {
    const s = setup();
    await s.addUser("alice");
    const stale = await s.signIn("alice");
    s.advance(IDLE_TIMEOUT_MS + MIN);
    const fresh = await s.signIn("alice");
    const auditBefore = (await s.repo.readAudit()).length;

    vi.useFakeTimers();
    try {
      const cleanup = startSessionCleanup(s.repo, { now: s.clock }, { intervalMs: 1000 });
      expect(await cleanup.firstRun).toBe(1);
      expect(await s.sessionOf(stale.token)).toBeUndefined();
      expect(await s.sessionOf(fresh.token)).toBeDefined();

      s.advance(ABSOLUTE_TIMEOUT_MS + MIN);
      await vi.advanceTimersByTimeAsync(1100);
      expect(await s.sessionOf(fresh.token)).toBeUndefined();
      cleanup.stop();
    } finally {
      vi.useRealTimers();
    }
    expect((await s.repo.readAudit()).length).toBe(auditBefore);
  });

  it("logs a failed run with a fixed message and returns 0", async () => {
    const s = setup();
    const log = vi.fn();
    const broken = { ...s.repo, transaction: () => Promise.reject(new Error("db down")), readAudit: s.repo.readAudit } as unknown as MemoryAccountRepo;
    const cleanup = startSessionCleanup(broken, undefined, { log });
    expect(await cleanup.firstRun).toBe(0);
    expect(log).toHaveBeenCalledWith("Admin session cleanup failed", expect.any(Error));
    cleanup.stop();
  });
});

describe("audit entries hold the real account and no secret", () => {
  const CREDENTIAL = /password|hash|token|secret|credential/i;
  const keysIn = (v: unknown, out: string[] = []): string[] => {
    if (Array.isArray(v)) v.forEach((x) => keysIn(x, out));
    else if (v && typeof v === "object") {
      // `mustChangePassword` is a flag, not a credential.
      for (const [k, x] of Object.entries(v)) { if (k !== "mustChangePassword" && CREDENTIAL.test(k)) out.push(k); keysIn(x, out); }
    }
    return out;
  };

  it("names the acting account on every account change", async () => {
    const s = setup();
    await s.svc.createFirstAccountFromHost("root", PW);
    const rootAuth = (await s.svc.authenticate(s.cookie((await s.signIn("root")).token), { remoteAddr: "10.0.0.9" })) as AdminAuth;
    const created = await s.svc.createAccount(rootAuth.actor, "alice");
    if (!created.ok) throw new Error("create failed");
    await s.svc.setEnabled(rootAuth.actor, "alice", false);
    await s.svc.setEnabled(rootAuth.actor, "alice", false); // no-op: no entry
    await s.svc.resetPassword(rootAuth.actor, "alice");
    await s.svc.deleteAccount(rootAuth.actor, "alice");
    const account = (await s.repo.readAudit()).filter((a) => a.part === "ACCOUNT" && a.actorKind === "ACCOUNT");
    expect(account.map((a) => `${a.action}:${a.entityKey}`)).toEqual([
      "CREATE:alice", "UPDATE:alice", "UPDATE:alice", "DELETE:alice",
    ]);
    for (const a of account) {
      expect(a).toMatchObject({ actorName: "root", actorAccountId: rootAuth.actor.accountId, remoteAddr: "10.0.0.9", version: 0 });
    }
  });

  // Extends Property 14 from configuration audits to account and auth audits.
  it("Feature: ghostlink-admin-maps, Property 14: No secret appears in an audit entry (account and auth audits)", async () => {
    // **Validates: Requirements 8.12, 11.4, 25.16**
    const pwArb = fc.stringMatching(/^[a-z]{10}[0-9]{4}[A-Z]{4}$/).map((p) => `Zq${p}`);
    await fc.assert(
      fc.asyncProperty(pwArb, pwArb, pwArb, async (rootPw, newPw, wrongPw) => {
        fc.pre(new Set([rootPw, newPw, wrongPw]).size === 3);
        const s = setup();
        await s.svc.createFirstAccountFromHost("root", rootPw);
        const wrong = await s.svc.signIn("root", wrongPw);
        const ok = await s.signIn("root", rootPw);
        const auth = (await s.svc.authenticate(s.cookie(ok.token))) as AdminAuth;
        const created = await s.svc.createAccount(auth.actor, "alice");
        const reset = await s.svc.resetPassword(auth.actor, "alice");
        await s.svc.resetPasswordFromHost("alice", newPw);
        await s.svc.changeOwnPassword(auth, rootPw, newPw + "x");
        await s.svc.signOut(s.cookie(ok.token));
        await s.svc.deleteAccount(auth.actor, "alice");
        void wrong;

        const hashes = await s.repo.transaction((tx) => tx.list()).then((l) => l.map((a) => a.passwordHash));
        const secrets = [rootPw, newPw, wrongPw, newPw + "x", ok.token, ok.csrfToken, ...hashes];
        if (created.ok) secrets.push(created.temporaryPassword);
        if (reset.ok) secrets.push(reset.temporaryPassword);
        const rows = await s.repo.readAudit();
        const json = JSON.stringify(rows);
        for (const secret of secrets) expect(json).not.toContain(secret);
        expect(json).not.toContain("scrypt$");
        for (const row of rows) expect(keysIn([row.oldValue, row.newValue])).toEqual([]);
        expect(await verifyPassword(rootPw, (await s.account("root"))!.passwordHash)).toBe(false); // changed by changeOwnPassword
      }),
      { numRuns: 100 },
    );
  });
});
