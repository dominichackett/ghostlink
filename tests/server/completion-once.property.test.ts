import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeFrame } from "../../src/protocol/frame";
import { encodePourPayload } from "../../src/protocol/pour-payload";
import { encodeTicketRefPayload } from "../../src/protocol/ticket-ref-payload";
import { DestinationCode, StatusCode, type StatusCodeValue } from "../../src/protocol/types";
import type { AgentEvent } from "../../src/server/agent/crew-agent";
import type { NewTicket } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { IngestService } from "../../src/server/ingest/ingest-service";

const cfgResult = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!cfgResult.valid) throw new Error("default config invalid");
const config = { get: () => cfgResult.config };

const T0 = 1_700_000_000;
const RECV = new Date((T0 + 100_000) * 1000);
type Channel = "RADIO" | "INTERNET";
type Kind = "ARRIVED_ON_SITE" | "POUR_STARTED" | "POUR_COMPLETE";
type TStatus = "CREATED" | "SENT" | "ACKNOWLEDGED" | "ARRIVED_POURING" | "COMPLETED" | "CANCELLED";

const CALL_SIGN: Record<number, string> = { 5: "TM-01", 6: "TM-02" };
const RANK: Record<TStatus, number> = { CREATED: 0, SENT: 1, ACKNOWLEDGED: 2, ARRIVED_POURING: 3, COMPLETED: 4, CANCELLED: 4 };
const PRE_COMPLETE: TStatus[] = ["CREATED", "SENT", "ACKNOWLEDGED", "ARRIVED_POURING"];

interface Spec { ticketId: number; kind: Kind; offset: number; poured: number; returned: number; reason: number }

function build(s: Spec, i: number): Uint8Array {
  const h = {
    callSign: CALL_SIGN[s.ticketId], source: 1, destination: DestinationCode.CONCRETE_PLANT_1,
    lat: 10.5, lon: -61.5, timestamp: T0 + s.offset, seq: i + 1, status: StatusCode[s.kind] as StatusCodeValue,
  };
  if (s.kind === "POUR_COMPLETE")
    return encodeFrame(h, encodePourPayload({
      ticketId: s.ticketId, revision: 1, pouredTenths: s.poured, returnedTenths: s.returned, reasonCode: s.reason, signee: "Sam",
    }));
  return encodeFrame(h, encodeTicketRefPayload({ ticketId: s.ticketId, revision: 1 }));
}

const specArb: fc.Arbitrary<Spec> = fc.record({
  ticketId: fc.constantFrom(5, 6),
  kind: fc.constantFrom<Kind>("ARRIVED_ON_SITE", "POUR_STARTED", "POUR_COMPLETE", "POUR_COMPLETE"),
  offset: fc.integer({ min: 0, max: 6000 }),
  poured: fc.integer({ min: 0, max: 60 }),
  returned: fc.integer({ min: 0, max: 10 }),
  reason: fc.constantFrom(0, 1, 2),
});

const statusArb = fc.constantFrom<TStatus>("CREATED", "SENT", "ACKNOWLEDGED", "ARRIVED_POURING", "COMPLETED", "CANCELLED");

const scenario = fc
  .tuple(
    fc.array(fc.record({ spec: specArb, copies: fc.integer({ min: 1, max: 3 }) }), { minLength: 1, maxLength: 8 }),
    fc.record({ 5: statusArb, 6: statusArb }),
  )
  .chain(([items, initial]) => {
    const deliveries = items.flatMap((it, idx) => Array.from({ length: it.copies }, () => idx));
    return fc.tuple(
      fc.constant(items.map((it) => it.spec)),
      fc.constant(initial as Record<number, TStatus>),
      fc.shuffledSubarray(deliveries, { minLength: deliveries.length, maxLength: deliveries.length }),
      fc.array(fc.constantFrom<Channel>("RADIO", "INTERNET"), { minLength: deliveries.length, maxLength: deliveries.length }),
    );
  });

const ticket = (ticketId: number, status: TStatus): NewTicket => ({
  ticketId, revision: 1, action: "ISSUE", callSign: CALL_SIGN[ticketId], customer: "K", jobSite: "ARIMA", siteLat: 10.6, siteLon: -61.3,
  mixDesign: "C25", volumeTenths: 60, batchTime: new Date(T0 * 1000), notes: "", ticketStatus: status,
  deliveryState: "PENDING", createdAt: new Date(T0 * 1000), nextRetryAt: new Date(T0 * 1000),
});

type Tables = Record<string, unknown[]>;
const tables = (repo: InMemoryRepo) => (repo as unknown as { state: Tables }).state;
const statusOf = (repo: InMemoryRepo, id: number) =>
  (tables(repo).tickets as { ticketId: number; ticketStatus: TStatus }[]).find((t) => t.ticketId === id)!.ticketStatus;

describe("Completion happens once and the ticket never regresses", () => {
  it("Feature: radio-kiro, Property 46: Completion happens once and the ticket never regresses (Req 12.33, 36.2, 36.3, 36.4, 36.5)", async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async ([specs, initial, order, channels]) => {
        const repo = new InMemoryRepo();
        for (const id of [5, 6]) await repo.insertTicket(ticket(id, initial[id]));
        for (const cs of ["TM-01", "TM-02"])
          await repo.startHydration({
            callSign: cs, startedAt: new Date(T0 * 1000), expiresAt: new Date((T0 + 5400) * 1000),
            warnAt: new Date((T0 + 4000) * 1000), ticketId: null, warningEmitted: false, state: "ACTIVE",
          });

        const retryClears: number[] = [];
        const hydrationCancels: string[] = [];
        const origClear = repo.clearTicketRetries.bind(repo);
        const origCancel = repo.cancelHydration.bind(repo);
        repo.clearTicketRetries = async (id: number) => { retryClears.push(id); return origClear(id); };
        repo.cancelHydration = async (cs: string) => { hydrationCancels.push(cs); return origCancel(cs); };

        const events: AgentEvent[] = [];
        const svc = new IngestService({ repo, config, publish: (e) => { events.push(...e); } });
        const frames = specs.map(build);

        for (let d = 0; d < order.length; d++) {
          const before = { 5: statusOf(repo, 5), 6: statusOf(repo, 6) };
          const r = await svc.ingest(frames[order[d]], channels[d], RECV);
          expect(r.ok).toBe(true);
          for (const id of [5, 6]) {
            const after = statusOf(repo, id);
            if (before[id as 5] === "CANCELLED" || before[id as 5] === "COMPLETED") expect(after).toBe(before[id as 5]);
            else expect(RANK[after]).toBeGreaterThanOrEqual(RANK[before[id as 5]]);
          }
        }

        const delivered = new Set(order);
        for (const id of [5, 6]) {
          const hasComplete = [...delivered].some((i) => specs[i].ticketId === id && specs[i].kind === "POUR_COMPLETE");
          const completedEvents = events.filter(
            (e) => e.type === "ticket" && e.ticketId === id && e.ticketStatus === "COMPLETED",
          ).length;
          const shouldComplete = hasComplete && PRE_COMPLETE.includes(initial[id]);
          expect(completedEvents).toBe(shouldComplete ? 1 : 0);
          expect(retryClears.filter((x) => x === id).length).toBe(hasComplete ? 1 : 0);
          expect(hydrationCancels.filter((c) => c === CALL_SIGN[id]).length).toBe(hasComplete ? 1 : 0);
          if (shouldComplete) expect(statusOf(repo, id)).toBe("COMPLETED");
          if (!PRE_COMPLETE.includes(initial[id])) expect(statusOf(repo, id)).toBe(initial[id]);
          // times and volumes are recorded whatever the ticket status
          const touched = [...delivered].some((i) => specs[i].ticketId === id);
          const pours = (tables(repo).pours as { ticketId: number }[]).filter((p) => p.ticketId === id);
          expect(pours.length).toBe(touched ? 1 : 0);
        }
      }),
      { numRuns: 150 },
    );
  }, 30_000); // property run takes 2-4 s alone; parallel workers can exceed the 5 s default
});
