import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { MAX_DISPATCHER_LENGTH } from "../../src/server/agent/corrections";
import { SETTABLE_DISPOSITIONS, setDisposition, validateDisposition } from "../../src/server/agent/returned-concrete";
import { InMemoryRepo } from "../../src/server/db/memory-repo";

const AT = new Date("2024-03-05T10:00:00Z");
const NOW = new Date("2024-03-05T12:30:00Z");

const dispositionArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.constantFrom(...SETTABLE_DISPOSITIONS),
  fc.constantFrom(...SETTABLE_DISPOSITIONS).map((d) => d.toLowerCase()),
  fc.constantFrom(...SETTABLE_DISPOSITIONS).map((d) => ` ${d}`),
  fc.constantFrom("PENDING", "pending", "", "DISCARDED"),
  fc.string(),
  fc.constantFrom(null, undefined, 0, 1, true, {}, [], ["REUSED"]),
);

const dispatcherArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.string({ minLength: 1, maxLength: MAX_DISPATCHER_LENGTH }),
  fc.string({ minLength: MAX_DISPATCHER_LENGTH, maxLength: MAX_DISPATCHER_LENGTH }),
  fc.string({ minLength: MAX_DISPATCHER_LENGTH + 1, maxLength: MAX_DISPATCHER_LENGTH + 40 }),
  fc.constant(""),
  fc.integer({ min: 1, max: 5 }).map((n) => " ".repeat(n)),
  fc.constantFrom(null, undefined, 5, {}),
);

const isValid = (d: unknown, who: unknown): boolean =>
  (SETTABLE_DISPOSITIONS as readonly unknown[]).includes(d) &&
  typeof who === "string" && who.length >= 1 && who.length <= MAX_DISPATCHER_LENGTH;

async function seed() {
  const repo = new InMemoryRepo();
  const ids: number[] = [];
  for (let t = 1; t <= 3; t++) {
    const r = await repo.upsertReturnedConcrete({
      ticketId: t, plantCode: "CONCRETE_PLANT_1", volumeTenths: 10 * t, reasonCode: t, returnedAt: AT, disposition: "PENDING",
    });
    ids.push(r.id);
  }
  await repo.insertAlert({
    type: "VOLUME_REVIEW", severity: "WARNING", message: "m", ticketId: 1, createdAt: AT,
  } as unknown as Parameters<InMemoryRepo["insertAlert"]>[0]);
  return { repo, ids };
}

const snap = (repo: InMemoryRepo) => JSON.stringify((repo as unknown as { state: unknown }).state);

describe("Disposition validation", () => {
  it("Feature: radio-kiro, Property 52: Disposition validation (Req 37.5, 37.6)", async () => {
    await fc.assert(
      fc.asyncProperty(
        dispositionArb, dispatcherArb, fc.integer({ min: 0, max: 2 }), fc.constantFrom(...SETTABLE_DISPOSITIONS),
        async (disposition, dispatcher, which, first) => {
          const { repo, ids } = await seed();
          // optionally put the target in an already-set state to cover re-setting the same value
          await setDisposition({ repo, now: () => AT }, { id: ids[which], disposition: first, dispatcher: "Pat" });
          const id = ids[which];
          const before = await repo.getReturnedConcrete(id);
          const beforeAll = snap(repo);
          const valid = isValid(disposition, dispatcher);
          const input = { id, disposition: disposition as string, dispatcher: dispatcher as string };

          expect(validateDisposition(input) === undefined).toBe(valid);
          const res = await setDisposition({ repo, now: () => NOW }, input);
          expect(res.ok).toBe(valid);

          if (!res.ok) {
            expect(res.status).toBe(400);
            expect(snap(repo)).toBe(beforeAll);
            expect(await repo.getReturnedConcrete(id)).toEqual(before);
            return;
          }
          expect(res.events.length).toBe(1);
          expect(res.record.disposition).toBe(disposition);
          expect(res.record.dispositionBy).toBe(dispatcher);
          expect(res.record.dispositionAt).toEqual(NOW);
          const after = await repo.getReturnedConcrete(id);
          expect(after).toEqual(res.record);
          expect({ ...after, disposition: 0, dispositionBy: 0, dispositionAt: 0 })
            .toEqual({ ...before, disposition: 0, dispositionBy: 0, dispositionAt: 0 });
          for (const other of ids.filter((x) => x !== id)) {
            const o = await repo.getReturnedConcrete(other === ids[0] ? 1 : other === ids[1] ? 2 : 3);
            expect(o?.disposition).toBe("PENDING");
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});
