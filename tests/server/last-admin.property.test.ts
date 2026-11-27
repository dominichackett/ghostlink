import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { planAccountChange, type AccountOp, type RuleAccount } from "../../src/server/admin/account-rules";

const NAMES = ["alice", "Alice", "bob", "carol", "dave", "SYSTEM", "host-cli", "erin.x"];

const arbAccounts = fc
  .array(fc.boolean(), { minLength: 1, maxLength: 5 })
  .filter((flags) => flags.some(Boolean))
  .map((flags): RuleAccount[] => flags.map((enabled, i) => ({ id: i + 1, username: `user${i + 1}`, enabled })));

/** `create` ids are assigned by the test as new ids, or reuse an existing one to exercise DUPLICATE. */
const arbOp = fc.oneof(
  fc.record({ kind: fc.constantFrom("enable", "disable", "delete" as const), id: fc.integer({ min: 1, max: 8 }) }),
  fc.record({
    kind: fc.constant("create" as const),
    id: fc.integer({ min: 1, max: 12 }),
    username: fc.constantFrom(...NAMES, "user1", "USER2"),
    enabled: fc.boolean(),
  }),
) as fc.Arbitrary<AccountOp>;

const enabledCount = (a: readonly RuleAccount[]) => a.filter((x) => x.enabled).length;

describe("Property 23: At least one enabled administrator always remains", () => {
  // Feature: ghostlink-admin-maps, Property 23: At least one enabled administrator always remains
  // **Validates: Requirements 25.8, 25.9, 25.18**
  it("Feature: ghostlink-admin-maps, Property 23: At least one enabled administrator always remains", () => {
    fc.assert(
      fc.property(arbAccounts, fc.array(arbOp, { maxLength: 40 }), (initial, ops) => {
        let accounts = initial;
        for (const op of ops) {
          const snapshot = structuredClone(accounts);
          const plan = planAccountChange(accounts, op);
          expect(accounts).toEqual(snapshot); // the input is never changed
          if (plan.ok) {
            accounts = plan.accounts;
          } else {
            expect(plan.refusal).toMatch(/^(LAST_ENABLED_ADMIN|DUPLICATE|NOT_FOUND|RESERVED)$/);
          }
          expect(enabledCount(accounts)).toBeGreaterThanOrEqual(1);
        }
      }),
      { numRuns: 500 },
    );
  });
});

describe("planAccountChange", () => {
  const two: RuleAccount[] = [
    { id: 1, username: "alice", enabled: true },
    { id: 2, username: "bob", enabled: true },
  ];

  it("refuses to disable or delete the last enabled account", () => {
    const one = [{ id: 1, username: "alice", enabled: true }, { id: 2, username: "bob", enabled: false }];
    expect(planAccountChange(one, { kind: "disable", id: 1 })).toEqual({ ok: false, refusal: "LAST_ENABLED_ADMIN" });
    expect(planAccountChange(one, { kind: "delete", id: 1 })).toEqual({ ok: false, refusal: "LAST_ENABLED_ADMIN" });
  });

  it("allows deleting a disabled account and disabling one of two", () => {
    const mixed = [{ id: 1, username: "alice", enabled: true }, { id: 2, username: "bob", enabled: false }];
    expect(planAccountChange(mixed, { kind: "delete", id: 2 })).toEqual({ ok: true, accounts: [mixed[0]] });
    const r = planAccountChange(two, { kind: "disable", id: 2 });
    expect(r).toEqual({ ok: true, accounts: [two[0], { id: 2, username: "bob", enabled: false }] });
  });

  it("refuses a duplicate username without case, a reserved name and an unknown id", () => {
    expect(planAccountChange(two, { kind: "create", id: 3, username: "ALICE" })).toEqual({ ok: false, refusal: "DUPLICATE" });
    expect(planAccountChange(two, { kind: "create", id: 3, username: "System" })).toEqual({ ok: false, refusal: "RESERVED" });
    expect(planAccountChange(two, { kind: "enable", id: 9 })).toEqual({ ok: false, refusal: "NOT_FOUND" });
  });

  it("creates an enabled account with a lowercase username, and can enable the first one on an empty list", () => {
    const r = planAccountChange(two, { kind: "create", id: 3, username: "Carol" });
    expect(r).toEqual({ ok: true, accounts: [...two, { id: 3, username: "carol", enabled: true }] });
    const none = [{ id: 1, username: "alice", enabled: false }];
    expect(planAccountChange(none, { kind: "enable", id: 1 })).toEqual({ ok: true, accounts: [{ id: 1, username: "alice", enabled: true }] });
    expect(planAccountChange([], { kind: "create", id: 1, username: "first" }).ok).toBe(true);
  });
});
