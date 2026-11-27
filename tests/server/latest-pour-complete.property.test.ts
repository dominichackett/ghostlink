import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeFrame } from "../../src/protocol/frame";
import { encodePourPayload } from "../../src/protocol/pour-payload";
import { DestinationCode, StatusCode } from "../../src/protocol/types";
import type { NewTicket } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { IngestService } from "../../src/server/ingest/ingest-service";

const cfgResult = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!cfgResult.valid) throw new Error("default config invalid");
const config = { get: () => cfgResult.config };

const T0 = 1_700_000_000;
const RECV = new Date((T0 + 100_000) * 1000);
const TICKET = 5;
const CALL_SIGN = "TM-01";

interface Spec { offset: number; poured: number; returned: number; reason: number; signee: string }

const build = (s: Spec, i: number): Uint8Array =>
  encodeFrame(
    {
      callSign: CALL_SIGN, source: 1, destination: DestinationCode.CONCRETE_PLANT_1, lat: 10.5, lon: -61.5,
      timestamp: T0 + s.offset, seq: i + 1, status: StatusCode.POUR_COMPLETE,
    },
    encodePourPayload({
      ticketId: TICKET, revision: 1, pouredTenths: s.poured, returnedTenths: s.returned, reasonCode: s.reason, signee: s.signee,
    }),
  );

// Distinct timestamps; volumes stay within the 6.0 m3 ticket so suspect-volume alerts do not apply.
const specsArb = fc.uniqueArray(fc.integer({ min: 0, max: 6000 }), { minLength: 1, maxLength: 6 }).chain((offsets) =>
  fc.tuple(
    fc.tuple(...offsets.map((offset) =>
      fc.record({
        offset: fc.constant(offset),
        poured: fc.integer({ min: 0, max: 50 }),
        returned: fc.integer({ min: 0, max: 10 }),
        reason: fc.constantFrom(1, 2),
        signee: fc.constantFrom("Sam", "Ann", "Raj"),
      }))),
    fc.array(fc.nat({ max: offsets.length - 1 }), { minLength: offsets.length, maxLength: offsets.length + 4 }),
  ).map(([specs, extra]) => {
    // every frame once, plus duplicates, in an arbitrary order
    const order = [...specs.keys(), ...extra];
    return { specs: specs as Spec[], order };
  }),
).chain(({ specs, order }) =>
  fc.shuffledSubarray(order, { minLength: order.length, maxLength: order.length }).map((o) => ({ specs, order: o })),
);

const ticket = (): NewTicket => ({
  ticketId: TICKET, revision: 1, action: "ISSUE", callSign: CALL_SIGN, customer: "K", jobSite: "ARIMA", siteLat: 10.6, siteLon: -61.3,
  mixDesign: "C25", volumeTenths: 60, batchTime: new Date(T0 * 1000), notes: "", ticketStatus: "ACKNOWLEDGED",
  deliveryState: "PENDING", createdAt: new Date(T0 * 1000), nextRetryAt: new Date(T0 * 1000),
});

type Pour = {
  ticketId: number; pouredTenths: number | null; returnedTenths: number | null; reasonCode: number | null;
  signeeName: string | null; pourCompleteAt: Date | null;
};
type Audit = { ticketId: number; actorKind: string };
type Tables = { pours: Pour[]; volumeAudit: Audit[] };
const tables = (repo: InMemoryRepo) => (repo as unknown as { state: Tables }).state;

describe("The latest POUR_COMPLETE timestamp wins", () => {
  it("Feature: radio-kiro, Property 47: The latest POUR_COMPLETE timestamp wins (Req 12.34, 36.11, 36.12)", async () => {
    await fc.assert(
      fc.asyncProperty(specsArb, fc.array(fc.constantFrom<"RADIO" | "INTERNET">("RADIO", "INTERNET"), { minLength: 16, maxLength: 16 }),
        async ({ specs, order }, channels) => {
          const repo = new InMemoryRepo();
          await repo.insertTicket(ticket());
          const svc = new IngestService({ repo, config, publish: () => {} });
          const frames = specs.map(build);

          let stored: Spec | undefined;
          let expectedAudits = 0;
          for (let d = 0; d < order.length; d++) {
            const s = specs[order[d]];
            const pourBefore = tables(repo).pours.map((p) => ({ ...p }));
            const auditsBefore = tables(repo).volumeAudit.length;
            const r = await svc.ingest(frames[order[d]], channels[d], RECV);
            expect(r.ok).toBe(true);

            const later = stored === undefined || s.offset > stored.offset;
            if (later) {
              if (stored && (stored.poured !== s.poured || stored.returned !== s.returned || stored.reason !== s.reason)) expectedAudits++;
              stored = s;
            } else {
              // equal or earlier timestamp (including duplicates): nothing changes
              expect(tables(repo).pours.map((p) => ({ ...p }))).toEqual(pourBefore);
              expect(tables(repo).volumeAudit.length).toBe(auditsBefore);
            }
          }

          const winner = specs.reduce((a, b) => (b.offset > a.offset ? b : a));
          const pour = tables(repo).pours.find((p) => p.ticketId === TICKET)!;
          expect(pour.pouredTenths).toBe(winner.poured);
          expect(pour.returnedTenths).toBe(winner.returned);
          expect(pour.reasonCode).toBe(winner.reason);
          expect(pour.signeeName).toBe(winner.signee);
          expect(pour.pourCompleteAt!.getTime()).toBe((T0 + winner.offset) * 1000);

          const audits = tables(repo).volumeAudit.filter((a) => a.ticketId === TICKET);
          expect(audits.every((a) => a.actorKind === "DRIVER")).toBe(true);
          expect(audits.length).toBe(expectedAudits);
        }),
      { numRuns: 150 },
    );
  }, 30_000); // property run takes 2-4 s alone; parallel workers can exceed the 5 s default
});
