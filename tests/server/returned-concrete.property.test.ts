import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeFrame } from "../../src/protocol/frame";
import { encodePourPayload } from "../../src/protocol/pour-payload";
import { RETURN_REASON_NAMES } from "../../src/protocol/return-reasons";
import { encodeTicketRefPayload } from "../../src/protocol/ticket-ref-payload";
import { DestinationCode, StatusCode } from "../../src/protocol/types";
import { setDisposition, UNASSIGNED_PLANT } from "../../src/server/agent/returned-concrete";
import type { NewTicket } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { PLANT_CODES } from "../../src/server/db/schema";
import { IngestService } from "../../src/server/ingest/ingest-service";

const cfgResult = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!cfgResult.valid) throw new Error("default config invalid");
const config = { get: () => cfgResult.config };

const T0 = 1_700_000_000;
const RECV = new Date((T0 + 100_000) * 1000);

type Plant = (typeof PLANT_CODES)[number];
// ticket id -> batching plant (null = none). Ticket 77 has no ticket row.
const TICKETS: Record<number, Plant | null> = { 5: null, 6: "CONCRETE_PLANT_3", 7: "CONCRETE_PLANT_1", 77: null };
const IDS = Object.keys(TICKETS).map(Number);
const REASONS = [...Object.keys(RETURN_REASON_NAMES).map(Number), 200];
// concrete plants 1-5, other plant, downlink, unknown code
const DESTS: number[] = [
  DestinationCode.CONCRETE_PLANT_1, DestinationCode.CONCRETE_PLANT_2, DestinationCode.CONCRETE_PLANT_3,
  DestinationCode.CONCRETE_PLANT_4, DestinationCode.CONCRETE_PLANT_5, DestinationCode.BLOCK_PLANT,
  DestinationCode.DOWNLINK, 0x0099,
];
const plantOf = (dest: number): Plant | undefined => PLANT_CODES.find((p) => DestinationCode[p] === dest);

interface Complete { vol: number; reason: number }
interface TicketSpec { id: number; completes: Complete[]; returnDest: number | null; offsets: number[] }
type Fr =
  | { kind: "C"; id: number; ts: number; vol: number; reason: number }
  | { kind: "R"; id: number; ts: number; dest: number };

const ticketSpec = (id: number): fc.Arbitrary<TicketSpec> =>
  fc.record({
    id: fc.constant(id),
    completes: fc.array(
      fc.record({ vol: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 40 })), reason: fc.constantFrom(...REASONS) }),
      { maxLength: 3 },
    ),
    returnDest: fc.option(fc.constantFrom(...DESTS), { nil: null }),
    offsets: fc.uniqueArray(fc.integer({ min: 0, max: 5000 }), { minLength: 4, maxLength: 4 }),
  });

const scenario = fc
  .tuple(...IDS.map(ticketSpec))
  .chain((specs) => {
    const frames: Fr[] = specs.flatMap((s) => {
      const out: Fr[] = s.completes.map((c, i) => ({ kind: "C", id: s.id, ts: T0 + s.offsets[i], vol: c.vol, reason: c.reason }));
      if (s.returnDest !== null) out.push({ kind: "R", id: s.id, ts: T0 + s.offsets[3], dest: s.returnDest });
      return out;
    });
    const copies = fc.array(fc.integer({ min: 1, max: 3 }), { minLength: frames.length, maxLength: frames.length });
    return copies.chain((cs) => {
      const deliveries = frames.flatMap((_, i) => Array.from({ length: cs[i] }, () => i));
      return fc.tuple(
        fc.constant(frames),
        fc.shuffledSubarray(deliveries, { minLength: deliveries.length, maxLength: deliveries.length }),
      );
    });
  });

function build(f: Fr, seq: number): Uint8Array {
  const h = {
    callSign: "TM-01", source: 1, destination: f.kind === "R" ? f.dest : DestinationCode.CONCRETE_PLANT_1,
    lat: 10.5, lon: -61.5, timestamp: f.ts, seq,
  };
  if (f.kind === "C") {
    return encodeFrame({ ...h, status: StatusCode.POUR_COMPLETE }, encodePourPayload({
      ticketId: f.id, revision: 1, pouredTenths: 50, returnedTenths: f.vol, reasonCode: f.reason, signee: "Sam",
    }));
  }
  return encodeFrame({ ...h, status: StatusCode.RETURNED_TO_PLANT }, encodeTicketRefPayload({ ticketId: f.id, revision: 1 }));
}

const ticket = (ticketId: number, plant: Plant | null): NewTicket => ({
  ticketId, revision: 1, action: "ISSUE", callSign: "TM-01", customer: "K", jobSite: "ARIMA", siteLat: 10.6, siteLon: -61.3,
  mixDesign: "C25", volumeTenths: 60, batchTime: new Date(T0 * 1000), notes: "", ticketStatus: "SENT",
  deliveryState: "DELIVERED", createdAt: new Date(T0 * 1000), nextRetryAt: new Date(T0 * 1000), batchingPlant: plant,
});

interface Model {
  pcTs: number | null; vol: number; reason: number; retAt: number | null; retPlant: Plant | undefined;
  rec: { plant: string; vol: number; reason: number; at: number; disposition: string } | null;
}

function apply(m: Model, f: Fr): void {
  if (f.kind === "C") {
    if (m.pcTs !== null && f.ts <= m.pcTs) return;
    m.pcTs = f.ts; m.vol = f.vol; m.reason = f.reason;
  } else if (m.retAt === null || f.ts < m.retAt) {
    m.retAt = f.ts; m.retPlant = plantOf(f.dest);
  }
  if (m.rec) { m.rec.vol = m.vol; m.rec.reason = m.reason; return; }
  if (m.vol > 0 && m.retAt !== null) {
    m.rec = {
      plant: m.retPlant ?? TICKETS[f.id] ?? UNASSIGNED_PLANT, vol: m.vol, reason: m.reason, at: m.retAt, disposition: "PENDING",
    };
  }
}

describe("Returned Concrete Record plant and content", () => {
  it("Feature: radio-kiro, Property 49: Returned Concrete Record plant and content (Req 36.16, 37.1, 37.2, 37.3)", async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async ([frames, order]) => {
        const repo = new InMemoryRepo();
        for (const id of IDS) if (id !== 77) await repo.insertTicket(ticket(id, TICKETS[id]));
        const svc = new IngestService({ repo, config, publish: () => {} });
        const models = new Map<number, Model>(IDS.map((id) => [id, {
          pcTs: null, vol: 0, reason: 0, retAt: null, retPlant: undefined, rec: null,
        }]));
        const bytes = frames.map((f, i) => build(f, i + 1));
        const seen = new Set<number>();
        const half = Math.floor(order.length / 2);
        const marked = new Set<number>(); // tickets given a disposition mid-run

        for (let d = 0; d < order.length; d++) {
          if (d === half) {
            for (const id of IDS) {
              const rec = await repo.getReturnedConcrete(id);
              if (!rec) continue;
              const res = await setDisposition({ repo }, { id: rec.id, disposition: "WASTED", dispatcher: "Dee" });
              expect(res.ok).toBe(true);
              models.get(id)!.rec!.disposition = "WASTED";
              marked.add(id);
            }
          }
          const idx = order[d];
          const f = frames[idx];
          const before = await repo.getReturnedConcrete(f.id);
          const r = await svc.ingest(bytes[idx], "RADIO", RECV);
          expect(r.ok).toBe(true);
          if (!r.ok) return;
          const first = !seen.has(idx);
          seen.add(idx);
          if (first) apply(models.get(f.id)!, f);
          const after = await repo.getReturnedConcrete(f.id);
          const returnedEvents = r.events.filter((e) => e.type === "returned").length;
          const changed = JSON.stringify(before) !== JSON.stringify(after);
          expect(returnedEvents).toBe(changed ? 1 : 0);
          if (!first) expect(changed).toBe(false);
        }

        const all = (repo as unknown as { state: { returned: { ticketId: number }[] } }).state.returned;
        for (const id of IDS) {
          expect(all.filter((r) => r.ticketId === id).length).toBeLessThanOrEqual(1);
          const rec = await repo.getReturnedConcrete(id);
          const exp = models.get(id)!.rec;
          if (!exp) { expect(rec).toBeUndefined(); continue; }
          expect(rec).toBeDefined();
          expect(rec!.plantCode).toBe(exp.plant);
          expect(rec!.volumeTenths).toBe(exp.vol);
          expect(rec!.reasonCode).toBe(exp.reason);
          expect(rec!.returnedAt.getTime()).toBe(exp.at * 1000);
          expect(rec!.disposition).toBe(exp.disposition);
          if (!marked.has(id)) expect(rec!.disposition).toBe("PENDING");
        }
      }),
      { numRuns: 150 },
    );
  }, 30_000); // property run takes 2-4 s alone; parallel workers can exceed the 5 s default
});
