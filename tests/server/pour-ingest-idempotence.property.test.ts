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
type PourKind = "ARRIVED_ON_SITE" | "POUR_STARTED" | "POUR_COMPLETE" | "RETURNED_TO_PLANT";

// ticket id -> call sign. Ticket 77 is unknown (no ticket row).
const TICKETS: Record<number, string> = { 5: "TM-01", 6: "TM-02", 77: "TM-01" };

interface Spec { ticketId: number; kind: PourKind; offset: number; poured: number; returned: number; reason: number }

function build(s: Spec, i: number): Uint8Array {
  const h = {
    callSign: TICKETS[s.ticketId], source: 1,
    destination: s.kind === "RETURNED_TO_PLANT" ? DestinationCode.CONCRETE_PLANT_2 : DestinationCode.CONCRETE_PLANT_1,
    lat: 10.5, lon: -61.5, timestamp: T0 + s.offset, seq: i + 1,
    status: StatusCode[s.kind] as StatusCodeValue,
  };
  if (s.kind === "POUR_COMPLETE")
    return encodeFrame(h, encodePourPayload({
      ticketId: s.ticketId, revision: 1, pouredTenths: s.poured, returnedTenths: s.returned, reasonCode: s.reason, signee: "Sam",
    }));
  return encodeFrame(h, encodeTicketRefPayload({ ticketId: s.ticketId, revision: 1 }));
}

const specArb: fc.Arbitrary<Spec> = fc.record({
  ticketId: fc.constantFrom(5, 5, 6, 77),
  kind: fc.constantFrom<PourKind>("ARRIVED_ON_SITE", "POUR_STARTED", "POUR_COMPLETE", "POUR_COMPLETE", "RETURNED_TO_PLANT"),
  offset: fc.integer({ min: 0, max: 6000 }),
  poured: fc.integer({ min: 0, max: 90 }), // includes over-tolerance, still accepted
  returned: fc.integer({ min: 0, max: 30 }),
  reason: fc.constantFrom(0, 1, 2, 200),
});

const scenario = fc
  .array(fc.record({ spec: specArb, copies: fc.integer({ min: 1, max: 4 }) }), { minLength: 1, maxLength: 7 })
  .chain((items) => {
    const deliveries = items.flatMap((it, idx) => Array.from({ length: it.copies }, () => idx));
    return fc.tuple(
      fc.constant(items.map((it) => it.spec)),
      fc.shuffledSubarray(deliveries, { minLength: deliveries.length, maxLength: deliveries.length }),
      fc.array(fc.constantFrom<Channel>("RADIO", "INTERNET"), { minLength: deliveries.length, maxLength: deliveries.length }),
    );
  });

const ticket = (ticketId: number): NewTicket => ({
  ticketId, revision: 1, action: "ISSUE", callSign: TICKETS[ticketId], customer: "K", jobSite: "ARIMA", siteLat: 10.6, siteLon: -61.3,
  mixDesign: "C25", volumeTenths: 60, batchTime: new Date(T0 * 1000), notes: "", ticketStatus: "SENT",
  deliveryState: "DELIVERED", createdAt: new Date(T0 * 1000), nextRetryAt: new Date(T0 * 1000),
});

async function newSvc() {
  const repo = new InMemoryRepo();
  for (const id of [5, 6]) await repo.insertTicket(ticket(id));
  for (const cs of ["TM-01", "TM-02"])
    await repo.startHydration({
      callSign: cs, startedAt: new Date(T0 * 1000), expiresAt: new Date((T0 + 5400) * 1000),
      warnAt: new Date((T0 + 4000) * 1000), ticketId: null, warningEmitted: false, state: "ACTIVE",
    });
  const published: AgentEvent[][] = [];
  const svc = new IngestService({ repo, config, publish: (e) => { published.push([...e]); } });
  return { repo, svc, published };
}

type Tables = Record<string, unknown[]>;
const tables = (repo: InMemoryRepo) => (repo as unknown as { state: Tables }).state;

function pourState(repo: InMemoryRepo): unknown {
  const s = tables(repo);
  const out: Record<string, unknown> = {};
  for (const k of ["frames", "pours", "returned", "tickets", "demurrage", "volumeAudit", "alerts", "hydration"]) {
    // dupCount is a per-delivery counter, not operational state
    out[k] = (s[k] ?? []).map((r) => { const { dupCount: _d, ...rest } = r as Record<string, unknown>; return rest; });
  }
  return out;
}

describe("POUR_COMPLETE ingest idempotence", () => {
  it("Feature: radio-kiro, Property 44: POUR_COMPLETE ingest is idempotent across channels and orders (Req 12.31, 19.2, 19.3, 36.10, 37.1)", async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async ([specs, order, channels]) => {
        const frames = specs.map(build);
        const { repo, svc, published } = await newSvc();
        const firstChannel = new Map<number, Channel>();

        for (let d = 0; d < order.length; d++) {
          const idx = order[d];
          const r = await svc.ingest(frames[idx], channels[d], RECV);
          expect(r.ok).toBe(true);
          if (!r.ok) return;
          if (!firstChannel.has(idx)) {
            firstChannel.set(idx, channels[d]);
            expect(r.outcome).toBe("accepted");
          } else {
            expect(r.outcome).toBe("duplicate");
            expect(r.events).toEqual([]);
          }
        }

        // reference: each distinct frame once, first-seen order and channel
        const ref = await newSvc();
        for (const idx of firstChannel.keys()) await ref.svc.ingest(frames[idx], firstChannel.get(idx)!, RECV);

        expect(pourState(repo)).toEqual(pourState(ref.repo));
        expect(published).toEqual(ref.published); // duplicates publish nothing

        expect(tables(repo).frames.length).toBe(firstChannel.size);
        for (const id of new Set(specs.map((s) => s.ticketId))) {
          expect((tables(repo).pours as { ticketId: number }[]).filter((p) => p.ticketId === id).length).toBeLessThanOrEqual(1);
          expect((tables(repo).returned as { ticketId: number }[]).filter((p) => p.ticketId === id).length).toBeLessThanOrEqual(1);
        }
      }),
      { numRuns: 150 },
    );
  }, 30_000); // property run takes 2-4 s alone; parallel workers can exceed the 5 s default
});
