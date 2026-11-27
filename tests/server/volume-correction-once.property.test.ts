import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { applyVolumeCorrection, type VolumeCorrectionInput } from "../../src/server/agent/volume-corrections";
import type { NewTicket } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";

const cfg = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!cfg.valid) throw new Error("default config invalid");
const config = { get: () => cfg.config };
const T = new Date(1_700_000_000_000);
const NOW = new Date(1_700_000_100_000);
const TICKETS = [5, 6];
const IDS = ["c-1", "c-2", "c-3", "c-4"];
const VOLUME = 60;
const TOLERANCE = cfg.config.derived.volumeToleranceTenths;
const REASONS = cfg.config.pour.returnReasons.map((r) => r.code);

const ticket = (ticketId: number): NewTicket => ({
  ticketId, revision: 1, action: "ISSUE", callSign: "MIX-01", customer: "K", jobSite: "ARIMA", siteLat: 10.6, siteLon: -61.3,
  mixDesign: "C25", volumeTenths: VOLUME, batchTime: T, notes: "", ticketStatus: "SENT", deliveryState: "DELIVERED",
  createdAt: T, nextRetryAt: T,
});

async function seed(withPour: boolean): Promise<InMemoryRepo> {
  const repo = new InMemoryRepo();
  for (const id of TICKETS) {
    await repo.insertTicket(ticket(id));
    if (withPour && id === 5) {
      await repo.upsertPour({
        ticketId: id, at: T, ticketRevision: 1, callSign: "MIX-01", orderedTenths: VOLUME, pouredTenths: 30, returnedTenths: 0,
        reasonCode: 0, pourCompleteAt: T,
      });
    }
    await repo.insertAlert({ type: "VOLUME_REVIEW", callSign: "MIX-01", ticketId: id, createdAt: T, detail: {} });
  }
  return repo;
}

/** Valid values: sum within volume plus tolerance, reason listed only when something is returned. */
const valuesArb = fc
  .tuple(fc.integer({ min: 0, max: VOLUME + TOLERANCE }), fc.integer({ min: 0, max: VOLUME + TOLERANCE }), fc.constantFrom(...REASONS))
  .map(([poured, r, reason]) => {
    const returned = Math.min(r, VOLUME + TOLERANCE - poured);
    return { newPouredTenths: poured, newReturnedTenths: returned, newReasonCode: returned === 0 ? 0 : reason };
  });

const opArb = fc.record({
  correctionId: fc.constantFrom(...IDS),
  ticketId: fc.constantFrom(...TICKETS),
  values: valuesArb,
});

const toInput = (o: {
  correctionId: string; ticketId: number;
  values: { newPouredTenths: number; newReturnedTenths: number; newReasonCode: number };
}): VolumeCorrectionInput => ({
  correctionId: o.correctionId, ticketId: o.ticketId, dispatcher: "Dee", ...o.values,
});

const run = (repo: InMemoryRepo, i: VolumeCorrectionInput) => applyVolumeCorrection({ repo, config, now: () => NOW }, i);

async function stateOf(repo: InMemoryRepo) {
  return {
    pours: await Promise.all(TICKETS.map((t) => repo.getPour(t))),
    returned: await Promise.all(TICKETS.map((t) => repo.getReturnedConcrete(t))),
    tickets: await Promise.all(TICKETS.map((t) => repo.getTicketLatest(t))),
    alerts: await repo.findAlerts({ type: "VOLUME_REVIEW" }),
    audits: await Promise.all(IDS.map((id) => repo.findVolumeAuditByCorrectionId(id))),
  };
}

describe("volume correction applies exactly once", () => {
  it("Feature: radio-kiro, Property 45: Volume correction applies exactly once", async () => {
    // **Validates: Requirements 12.32, 37.3, 38.2, 38.3, 38.4, 38.5, 38.7**
    await fc.assert(
      fc.asyncProperty(fc.boolean(), fc.array(opArb, { minLength: 1, maxLength: 12 }), async (withPour, ops) => {
        const all = await seed(withPour);
        const once = await seed(withPour);
        const appliedOn = new Map<string, number>(); // Correction ID -> ticket of its audit entry
        const recordedOn = new Map<string, number>(); // every Correction ID seen, applied or unchanged (Req 38.4, 38.5)
        const firstSnapshot = new Map<string, unknown>();
        let appliedCount = 0;

        for (const op of ops) {
          const input = toInput(op);
          const before = await stateOf(all);
          const r = await run(all, input);
          const owner = recordedOn.get(op.correctionId);

          if (owner !== undefined && owner !== op.ticketId) {
            expect(r).toMatchObject({ ok: false, kind: "conflict", status: 409 });
            expect(await stateOf(all)).toEqual(before);
            continue;
          }
          if (owner !== undefined) {
            expect(r).toMatchObject({ ok: true, outcome: "replayed", events: [] });
            expect(r.ok && r.snapshot).toEqual(firstSnapshot.get(op.correctionId));
            expect(await stateOf(all)).toEqual(before);
            continue;
          }
          // First sight of this ID: the once-only run submits it too.
          expect(r.ok).toBe(true);
          const r2 = await run(once, input);
          expect(r2.ok && r2.outcome).toBe(r.ok && r.outcome);
          if (r.ok) {
            recordedOn.set(op.correctionId, op.ticketId);
            firstSnapshot.set(op.correctionId, r.snapshot);
          }
          if (r.ok && r.outcome === "applied") {
            appliedOn.set(op.correctionId, op.ticketId);
            appliedCount++;
            expect(r.events.length).toBeGreaterThan(0);
          } else if (r.ok) {
            expect(r.outcome).toBe("unchanged");
            expect(r.events).toEqual([]);
            expect(await repoAuditFor(all, op.correctionId)).toBeUndefined();
            expect(await all.findCorrectionId(op.correctionId)).toMatchObject({ kind: "VOLUME", targetId: op.ticketId });
          }
        }

        const final = await stateOf(all);
        expect(final).toEqual(await stateOf(once));
        expect(final.audits.filter(Boolean)).toHaveLength(appliedCount);
        for (const a of final.audits.filter(Boolean)) expect(a?.actorKind).toBe("DISPATCHER");
        for (const [id, t] of appliedOn) expect((await repoAuditFor(all, id))?.ticketId).toBe(t);
        for (const t of appliedOn.values()) {
          const p = final.pours[TICKETS.indexOf(t)]!;
          expect(p.corrected).toBe(true);
          expect(final.tickets[TICKETS.indexOf(t)]?.ticketStatus).toBe("SENT");
          expect(final.alerts.find((a) => a.ticketId === t)?.status).toBe("RESOLVED");
        }
      }),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("repeating one valid correction many times stores one audit entry", async () => {
    const repo = await seed(false);
    const input = toInput({ correctionId: "c-1", ticketId: 5, values: { newPouredTenths: 55, newReturnedTenths: 5, newReasonCode: REASONS[0]! } });
    const first = await run(repo, input);
    for (let i = 0; i < 3; i++) expect(await run(repo, input)).toMatchObject({ outcome: "replayed", events: [] });
    expect(first.ok && first.outcome).toBe("applied");
    expect((await stateOf(repo)).audits.filter(Boolean)).toHaveLength(1);
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

const repoAuditFor = (repo: InMemoryRepo, id: string) => repo.findVolumeAuditByCorrectionId(id);
