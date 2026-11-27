import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Actor } from "../../src/server/config/actor";
import type { ChangeOp } from "../../src/server/config/config-changes";
import { ConfigService } from "../../src/server/config/config-service";
import { MemoryConfigRepo } from "../../src/server/config/memory-config-repo";
import { testConfig } from "../fixtures/test-config";

const alice: Actor = { kind: "ACCOUNT", accountId: 1, username: "alice" };
const bob: Actor = { kind: "ACCOUNT", accountId: 2, username: "bob" };

// Every generated change differs from the seed values, so none is a no-op (a no-op at a stale version is still a conflict,
// but a no-op that runs first would also "succeed" without advancing the version).
const days = fc.integer({ min: 1, max: 60 });
const changeArb: fc.Arbitrary<ChangeOp> = fc.oneof(
  days.map((d): ChangeOp => ({ part: "hydration", action: "update", key: "1", value: { maxConcreteAgeMin: 90 + d, warningThresholdMin: 30 } })),
  days.map((d): ChangeOp => ({ part: "pour", action: "update", key: "1", value: { volumeToleranceM3: 0.5, siteFreeMinutes: 30 + d, siteRatePerMinuteTTD: 5 } })),
  days.map((d): ChangeOp => ({ part: "loadingSites", action: "update", key: "TAPANA_QTZ", value: { freeMinutes: 60 + d, ratePerMinuteTTD: 5 } })),
  fc.integer({ min: 1, max: 20 }).chain((n) =>
    fc.integer({ min: 1, max: 9 }).map((lat): ChangeOp => ({
      part: "sites", action: "create", key: `P_${n}`, value: { name: `Pour site ${n} v${lat}`, lat: 10.2 + lat / 20, lon: -61.3 },
    }))),
);

describe("Property 3: Concurrent changes at the same base version: exactly one succeeds", () => {
  // Feature: ghostlink-admin-maps, Property 3: Concurrent changes at the same base version: exactly one succeeds
  // **Validates: Requirements 4.6, 4.7**
  it("holds for any two distinct changes, in either order, at any starting version", async () => {
    await fc.assert(
      fc.asyncProperty(fc.tuple(changeArb, changeArb), fc.integer({ min: 0, max: 3 }), fc.boolean(), async ([a, b], extra, swap) => {
        fc.pre(JSON.stringify(a) !== JSON.stringify(b));
        const repo = new MemoryConfigRepo();
        const svc = new ConfigService({ repo, bootstrap: structuredClone(testConfig.db),
          seedSource: async () => ({ ok: true, config: structuredClone(testConfig) }) });
        expect((await svc.loadOrSeed()).ok).toBe(true);
        // Raise the version with independent Saved Pour Site creations (codes Q_n never clash with P_n).
        for (let i = 0; i < extra; i += 1) {
          const op: ChangeOp = { part: "sites", action: "create", key: `Q_${i}`, value: { name: `Prefix ${i}`, lat: 10.5, lon: -61.3 } };
          expect((await svc.change(op, alice, 1 + i)).ok).toBe(true);
        }
        const V = 1 + extra;
        const auditBefore = (await repo.readAudit()).length;

        const first = swap ? [b, bob] as const : [a, alice] as const;
        const second = swap ? [a, alice] as const : [b, bob] as const;
        const results = await Promise.all([svc.change(first[0], first[1], V), svc.change(second[0], second[1], V)]);

        const wins = results.filter((r) => r.ok);
        const losses = results.filter((r) => !r.ok);
        expect(wins).toHaveLength(1);
        expect(losses).toHaveLength(1);
        expect(wins[0]).toMatchObject({ ok: true, version: V + 1, changed: true });
        expect(losses[0]).toMatchObject({ ok: false, status: 409, kind: "CONFLICT", currentVersion: V + 1 });
        const winner = results[0].ok ? first[1] : second[1];
        if (!losses[0].ok && losses[0].kind === "CONFLICT") expect(losses[0].lastActor).toBe(winner.username);

        expect((await repo.readMeta()).version).toBe(V + 1);
        expect((await repo.readAudit()).length).toBe(auditBefore + 1);
      }),
      { numRuns: 100 },
    );
  }, 60_000);
});
