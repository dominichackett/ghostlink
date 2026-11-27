import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeFrame } from "../../src/protocol/frame";
import { encodePourPayload } from "../../src/protocol/pour-payload";
import { encodeTicketRefPayload } from "../../src/protocol/ticket-ref-payload";
import { DestinationCode, StatusCode, type StatusCodeValue } from "../../src/protocol/types";
import type { NewTicket } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { IngestService } from "../../src/server/ingest/ingest-service";

const T0 = 1_700_000_000;
const RECV = new Date((T0 + 100_000) * 1000);
type Kind = "ARRIVED_ON_SITE" | "POUR_STARTED" | "POUR_COMPLETE";
interface Spec { kind: Kind; offset: number }

function makeConfig(freeMinutes: number, rateCents: number) {
  const c = structuredClone(systemConfig) as SystemConfig;
  c.pour.siteFreeMinutes = freeMinutes;
  c.pour.siteRatePerMinuteTTD = rateCents / 100;
  const r = validateConfig(c);
  if (!r.valid) throw new Error("config invalid");
  return { get: () => r.config };
}

function build(ticketId: number, s: Spec, i: number): Uint8Array {
  const h = {
    callSign: "TM-01", source: 1, destination: DestinationCode.CONCRETE_PLANT_1, lat: 10.5, lon: -61.5,
    timestamp: T0 + s.offset, seq: i + 1, status: StatusCode[s.kind] as StatusCodeValue,
  };
  if (s.kind === "POUR_COMPLETE")
    return encodeFrame(h, encodePourPayload({
      ticketId, revision: 1, pouredTenths: 60, returnedTenths: 0, reasonCode: 0, signee: "Sam",
    }));
  return encodeFrame(h, encodeTicketRefPayload({ ticketId, revision: 1 }));
}

const ticket = (ticketId: number): NewTicket => ({
  ticketId, revision: 1, action: "ISSUE", callSign: "TM-01", customer: "K", jobSite: "ARIMA", siteLat: 10.6, siteLon: -61.3,
  mixDesign: "C25", volumeTenths: 60, batchTime: new Date(T0 * 1000), notes: "", ticketStatus: "SENT",
  deliveryState: "DELIVERED", createdAt: new Date(T0 * 1000), nextRetryAt: new Date(T0 * 1000),
});

const scenario = fc.record({
  ticketId: fc.constantFrom(5, 5, 5, 77, 0), // 77 has no ticket row, 0 is unlinked
  specs: fc.array(
    fc.record({
      kind: fc.constantFrom<Kind>("ARRIVED_ON_SITE", "POUR_STARTED", "POUR_COMPLETE"),
      offset: fc.integer({ min: 0, max: 7200 }),
    }),
    { minLength: 1, maxLength: 8 },
  ),
  order: fc.array(fc.nat(7), { minLength: 1, maxLength: 16 }),
  freeMinutes: fc.integer({ min: 0, max: 60 }),
  rateCents: fc.integer({ min: 0, max: 5000 }),
});

describe("Pour timings and Site Demurrage", () => {
  it("Feature: radio-kiro, Property 48: Pour timings and Site Demurrage arithmetic (Req 9.7, 9.8, 36.8, 36.9)", async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async ({ ticketId, specs, order, freeMinutes, rateCents }) => {
        const repo = new InMemoryRepo();
        await repo.insertTicket(ticket(5));
        const svc = new IngestService({ repo, config: makeConfig(freeMinutes, rateCents), publish: () => {} });
        const frames = specs.map((s, i) => build(ticketId, s, i));

        // independent oracle, simulated over first deliveries in delivery order
        const seen = new Set<number>();
        let arr: number | null = null, start: number | null = null, done: number | null = null;
        let everExceeded = false;
        const freeSec = freeMinutes * 60;
        for (const raw of order) {
          const idx = raw % specs.length;
          const r = await svc.ingest(frames[idx], "RADIO", RECV);
          expect(r.ok).toBe(true);
          if (seen.has(idx)) continue;
          seen.add(idx);
          if (ticketId === 0) continue;
          const t = specs[idx].offset;
          const k = specs[idx].kind;
          if (k === "ARRIVED_ON_SITE") arr = arr === null ? t : Math.min(arr, t);
          else if (k === "POUR_STARTED") start = start === null ? t : Math.min(start, t);
          else done = done === null ? t : Math.max(done, t);
          if (arr !== null && start !== null && Math.max(0, start - arr) > freeSec) everExceeded = true;
        }

        const rows = await repo.listDemurrage();
        const site = rows.filter((r) => r.kind === "SITE");
        if (ticketId === 0) {
          expect(await repo.getPour(0)).toBeUndefined();
          expect(site.length).toBe(0);
          return;
        }

        const pour = await repo.getPour(ticketId);
        expect(pour).toBeDefined();
        const wait = arr !== null && start !== null ? Math.max(0, start - arr) : null;
        const dur = start !== null && done !== null ? Math.max(0, done - start) : null;
        expect(pour!.onSiteWaitSec).toBe(wait);
        expect(pour!.pourDurationSec).toBe(dur);

        expect(site.filter((r) => r.ticketId === ticketId).length).toBe(everExceeded ? 1 : 0);
        expect(site.length).toBe(everExceeded ? 1 : 0);
        if (everExceeded) {
          const excessMin = Math.max(0, Math.ceil((wait! - freeSec) / 60));
          expect(site[0].waitSeconds).toBe(wait);
          expect(site[0].excessMinutes).toBe(excessMin);
          expect(site[0].chargeCents).toBe(excessMin * rateCents);
        }
      }),
      { numRuns: 200 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});
