import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { AdminService, type AdminAuth, type Refusal } from "../../src/server/admin/admin-service";
import { MemoryAccountRepo } from "../../src/server/admin/memory-account-repo";
import { hashPassword, type ScryptParams } from "../../src/server/admin/password";
import { SESSION_COOKIE_NAME, hashToken } from "../../src/server/admin/session";

const FAST: ScryptParams = { N: 16, r: 1, p: 1 };
const USERS = ["ann", "ben", "cat"] as const;
type User = (typeof USERS)[number];

type Op =
  | { kind: "signIn"; user: number }
  | { kind: "disable"; user: number }
  | { kind: "enable"; user: number }
  | { kind: "delete"; user: number }
  | { kind: "create"; user: number }
  | { kind: "reset"; user: number }
  | { kind: "change"; user: number; pick: number };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ kind: fc.constant("signIn" as const), user: fc.nat(2) }),
  fc.record({ kind: fc.constant("disable" as const), user: fc.nat(2) }),
  fc.record({ kind: fc.constant("enable" as const), user: fc.nat(2) }),
  fc.record({ kind: fc.constant("delete" as const), user: fc.nat(2) }),
  fc.record({ kind: fc.constant("create" as const), user: fc.nat(2) }),
  fc.record({ kind: fc.constant("reset" as const), user: fc.nat(2) }),
  fc.record({ kind: fc.constant("change" as const), user: fc.nat(2), pick: fc.nat(5) }),
);

interface Model {
  /** Current password per existing account. */
  password: Map<User, string>;
  enabled: Map<User, boolean>;
  /** Tokens that must still authenticate, and tokens that must not. */
  live: Map<User, string[]>;
  dead: string[];
}

describe("Feature: ghostlink-admin-maps, Property 24: Account changes revoke sessions", () => {
  // **Validates: Requirements 9.10, 9.11, 25.5, 25.6, 25.19**
  it("leaves no valid session after a disable, delete or reset, and only the current one after an own change", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { minLength: 1, maxLength: 30 }), async (ops) => {
        const repo = new MemoryAccountRepo();
        const t = new Date(Date.UTC(2025, 0, 1, 12));
        const svc = new AdminService({ repo, now: () => t, scryptParams: FAST, osUser: () => "tester" });
        const cookie = (token: string) => `${SESSION_COOKIE_NAME}=${token}`;
        const probe = (token: string) => svc.authenticate(cookie(token), { allowPasswordChangeRequired: true });

        // An enabled administrator that no operation touches keeps the last-administrator rule out of the way.
        await svc.createFirstAccountFromHost("root", "root password 1");
        const model: Model = { password: new Map(), enabled: new Map(), live: new Map(), dead: [] };
        for (const u of USERS) {
          const pw = `${u} starting pw`;
          await repo.transaction(async (tx) => tx.insert({
            username: u, passwordHash: await hashPassword(pw, FAST), enabled: true, mustChangePassword: false,
            passwordChangedAt: t, createdAt: t, createdBy: "seed",
          }));
          model.password.set(u, pw);
          model.enabled.set(u, true);
          model.live.set(u, []);
        }
        const root = (await svc.authenticate(cookie((await svc.signIn("root", "root password 1") as { token: string }).token))) as AdminAuth;
        const actor = root.actor;
        let counter = 0;

        const revoke = (u: User) => {
          model.dead.push(...model.live.get(u)!);
          model.live.set(u, []);
        };

        for (const op of ops) {
          const u = USERS[op.user]!;
          const exists = model.password.has(u);
          switch (op.kind) {
            case "signIn": {
              const r = await svc.signIn(u, model.password.get(u) ?? "no such account");
              if (exists && model.enabled.get(u)) {
                expect(r.ok).toBe(true);
                if (r.ok) model.live.get(u)!.push(r.token);
              } else {
                expect(r.ok).toBe(false);
              }
              break;
            }
            case "disable":
              if (exists) {
                expect((await svc.setEnabled(actor, u, false)).ok).toBe(true);
                model.enabled.set(u, false);
                revoke(u);
              }
              break;
            case "enable":
              if (exists) {
                expect((await svc.setEnabled(actor, u, true)).ok).toBe(true);
                model.enabled.set(u, true);
              }
              break;
            case "delete":
              if (exists) {
                expect((await svc.deleteAccount(actor, u)).ok).toBe(true);
                model.password.delete(u);
                model.enabled.delete(u);
                revoke(u);
              }
              break;
            case "create":
              if (!exists) {
                const r = await svc.createAccount(actor, u);
                expect(r.ok).toBe(true);
                if (r.ok) {
                  model.password.set(u, r.temporaryPassword);
                  model.enabled.set(u, true);
                }
              }
              break;
            case "reset":
              if (exists) {
                const r = await svc.resetPassword(actor, u);
                expect(r.ok).toBe(true);
                if (r.ok) model.password.set(u, r.temporaryPassword);
                revoke(u);
              }
              break;
            case "change": {
              const live = model.live.get(u)!;
              if (!exists || live.length === 0) break;
              const keep = live[op.pick % live.length]!;
              const auth = await probe(keep);
              expect(auth.ok).toBe(true);
              const next = `fresh password ${(counter += 1)} ${u}`;
              const r = await svc.changeOwnPassword(auth as AdminAuth, model.password.get(u)!, next);
              expect(r.ok).toBe(true);
              model.password.set(u, next);
              model.dead.push(...live.filter((x) => x !== keep));
              model.live.set(u, [keep]);
              break;
            }
          }

          // After every request: revoked sessions are gone from the table (checked before any probe, because a
          // probe also removes a session of a disabled account), revoked tokens are refused (401), and live tokens
          // of enabled accounts are valid.
          for (const token of model.dead) {
            const row = await repo.transaction((tx) => tx.findSessionByHash(hashToken(token)));
            expect(row).toBeUndefined();
          }
          for (const token of model.dead) {
            const r = await probe(token);
            expect(r.ok).toBe(false);
            expect((r as Refusal).status).toBe(401);
          }
          for (const name of USERS) {
            for (const token of model.live.get(name)!) {
              const r = await probe(token);
              expect(r.ok).toBe(model.enabled.get(name) === true);
            }
          }
        }
      }),
      { numRuns: 100 },
    );
  });

  it("keeps the same property for a session whose account was disabled without a revoke (defence in depth)", async () => {
    // A row left behind by a failed cleanup is still refused because the account is disabled (Req 9.23).
    const repo = new MemoryAccountRepo();
    const t = new Date(Date.UTC(2025, 0, 1, 12));
    const svc = new AdminService({ repo, now: () => t, scryptParams: FAST });
    await repo.transaction(async (tx) => tx.insert({
      username: "ann", passwordHash: await hashPassword("ann password 1", FAST), enabled: true, mustChangePassword: false,
      passwordChangedAt: t, createdAt: t, createdBy: "seed",
    }));
    const r = await svc.signIn("ann", "ann password 1");
    if (!r.ok) throw new Error("sign-in refused");
    await repo.transaction((tx) => tx.update(1, { enabled: false }));
    expect((await svc.authenticate(`${SESSION_COOKIE_NAME}=${r.token}`)).ok).toBe(false);
  });
});
