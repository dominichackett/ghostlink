import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { systemConfig } from "../../config/system-config";
import { encodeFrame } from "../../src/protocol/frame";
import { encodeLoadedPayload } from "../../src/protocol/loaded-payload";
import { encodePourPayload } from "../../src/protocol/pour-payload";
import { encodeTicketRefPayload } from "../../src/protocol/ticket-ref-payload";
import { DestinationCode, SourceCode, StatusCode, type StatusCodeValue } from "../../src/protocol/types";
import type { NewTicket } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { IngestService } from "../../src/server/ingest/ingest-service";

// Feature: radio-kiro, Property 50: Pour frames do not touch inventory or tonnage
// **Validates: Requirements 36.13, 11.4**
// (design.md lists 36.16, 37.1, 37.2, 37.3 for this property; tasks.md list is used.)

const cfgResult = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!cfgResult.valid) throw new Error("default config invalid");
const config = { get: () => cfgResult.config };

const T0 = 1_700_000_000;
const RECV = new Date((T0 + 100_000) * 1000);
type Channel = "RADIO" | "INTERNET";
type PourKind = "ARRIVED_ON_SITE" | "POUR_STARTED" | "POUR_COMPLETE" | "RETURNED_TO_PLANT";
const DUMPS = ["DUMP-01", "DUMP-02"];
const MIX = ["MIX-01", "MIX-02"];
const TICKETS: Record<number, string> = { 5: "MIX-01", 6: "MIX-02", 77: "MIX-01" };

function mk(callSign: string, status: number, seq: number, ts: number, payload?: Uint8Array): Uint8Array {
  return encodeFrame({
    callSign, source: SourceCode.TAPANA_QTZ, destination: DestinationCode.CONCRETE_PLANT_1,
    status: status as StatusCodeValue, lat: 10.6, lon: -61.5, timestamp: ts, seq,
  }, payload);
}

interface Spec { ticketId: number; kind: PourKind; offset: number; poured: number; returned: number; reason: number; channel: Channel; copies: number }

function build(s: Spec, i: number): Uint8Array {
  const h = {
    callSign: TICKETS[s.ticketId], source: 1,
    destination: s.kind === "RETURNED_TO_PLANT" ? DestinationCode.CONCRETE_PLANT_2 : DestinationCode.CONCRETE_PLANT_1,
    lat: 10.5, lon: -61.5, timestamp: T0 + 1000 + s.offset, seq: 1000 + i,
    status: StatusCode[s.kind] as StatusCodeValue,
  };
  if (s.kind === "POUR_COMPLETE")
    return encodeFrame(h, encodePourPayload({
      ticketId: s.ticketId, revision: 1, pouredTenths: s.poured, returnedTenths: s.returned, reasonCode: s.reason, signee: "Sam",
    }));
  return encodeFrame(h, encodeTicketRefPayload({ ticketId: s.ticketId, revision: 1 }));
}

const specArb: fc.Arbitrary<Spec> = fc.record({
  ticketId: fc.constantFrom(5, 6, 77),
  kind: fc.constantFrom<PourKind>("ARRIVED_ON_SITE", "POUR_STARTED", "POUR_COMPLETE", "RETURNED_TO_PLANT"),
  offset: fc.integer({ min: 0, max: 6000 }),
  poured: fc.integer({ min: 0, max: 90 }),
  returned: fc.integer({ min: 0, max: 30 }),
  reason: fc.constantFrom(0, 1, 2, 200),
  channel: fc.constantFrom<Channel>("RADIO", "INTERNET"),
  copies: fc.integer({ min: 1, max: 3 }),
});

const ticket = (ticketId: number): NewTicket => ({
  ticketId, revision: 1, action: "ISSUE", callSign: TICKETS[ticketId], customer: "K", jobSite: "ARIMA", siteLat: 10.6, siteLon: -61.3,
  mixDesign: "C25", volumeTenths: 60, batchTime: new Date(T0 * 1000), notes: "", ticketStatus: "SENT",
  deliveryState: "DELIVERED", createdAt: new Date(T0 * 1000), nextRetryAt: new Date(T0 * 1000),
});

type Tables = Record<string, Record<string, unknown>[]>;
const tables = (repo: InMemoryRepo) => (repo as unknown as { state: Tables }).state;

function operational(repo: InMemoryRepo) {
  const s = tables(repo);
  return structuredClone({
    inventory: s.inventory,
    tonnageLog: s.tonnageLog,
    tonnageCorrections: s.tonnageCorrections,
    demurrage: s.demurrage.filter((d) => d.kind !== "SITE"), // Site Demurrage is pour-specific
    alerts: s.alerts.filter((a) => a.type !== "VOLUME_REVIEW"),
    dumpTrucks: s.trucks.filter((t) => DUMPS.includes(t.callSign as string)),
  });
}

describe("Pour frames leave inventory and tonnage unchanged", () => {
  it("Feature: radio-kiro, Property 50: Pour frames do not touch inventory or tonnage (Req 36.13, 11.4)", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(specArb, { minLength: 1, maxLength: 8 }),
        fc.array(fc.integer({ min: 1, max: 600 }), { minLength: 2, maxLength: 2 }),
        async (specs, tons) => {
          const repo = new InMemoryRepo();
          const svc = new IngestService({ repo, config, publish: () => {}, sleep: async () => {} });
          for (const id of [5, 6]) await repo.insertTicket(ticket(id));
          for (const cs of ["MIX-01", "MIX-02"])
            await repo.startHydration({
              callSign: cs, startedAt: new Date(T0 * 1000), expiresAt: new Date((T0 + 5400) * 1000),
              warnAt: new Date((T0 + 4000) * 1000), ticketId: null, warningEmitted: false, state: "ACTIVE",
            });
          // dump-truck trips: DUMP-01 completes, DUMP-02 stays LOADED; tonnage may be out of bounds
          let n = 1;
          const seed: [string, number, number | undefined][] = [
            ["DUMP-01", StatusCode.LOADED, tons[0]], ["DUMP-01", StatusCode.EN_ROUTE, undefined],
            ["DUMP-01", StatusCode.DUMPED_AT_HOPPER, undefined], ["DUMP-02", StatusCode.LOADED, tons[1]],
          ];
          for (const [cs, st, t] of seed) {
            const pl = t === undefined ? undefined : encodeLoadedPayload({ tonnageTenths: t, scaleTicket: "ST-1" });
            const r = await svc.ingest(mk(cs, st, n, T0 + n, pl), "INTERNET", RECV);
            expect(r.ok).toBe(true);
            n++;
          }
          const before = operational(repo);
          expect(before.tonnageLog.length).toBeGreaterThan(0);

          const hydration = (cs: string) => tables(repo).hydration.find((h) => h.callSign === cs);
          const initialHyd = new Map(MIX.map((cs) => [cs, structuredClone(hydration(cs))]));
          let prevHyd = new Map(initialHyd);
          const completed = new Set<string>();
          // latest processed timestamp wins; design.md defines no tie rule, so timestamps are unique per call sign
          const expectedLast = new Map<string, { ts: number; status: number }>();

          for (let i = 0; i < specs.length; i++) {
            const s = { ...specs[i], offset: specs[i].offset * 8 + i };
            const bytes = build(s, i);
            const cs = TICKETS[s.ticketId];
            for (let c = 0; c < s.copies; c++) {
              const r = await svc.ingest(bytes, c === 0 ? s.channel : (c % 2 ? "RADIO" : "INTERNET"), RECV);
              expect(r.ok).toBe(true);
              if (!r.ok) return;
              const accepted = r.outcome === "accepted";
              expect(accepted).toBe(c === 0);
              if (accepted) {
                const ts = T0 + 1000 + s.offset;
                const cur = expectedLast.get(cs);
                if (!cur || ts > cur.ts) expectedLast.set(cs, { ts, status: StatusCode[s.kind] });
                if (s.kind === "POUR_COMPLETE") completed.add(cs);
              }
              // Hydration (checked after every frame): only an accepted POUR_COMPLETE may change a timer
              for (const m of MIX) {
                const now = structuredClone(hydration(m));
                const prev = prevHyd.get(m);
                const touched = accepted && s.kind === "POUR_COMPLETE" && m === cs;
                if (!touched) expect(now).toEqual(prev);
                else {
                  const init = initialHyd.get(m) as Record<string, unknown>;
                  expect({ ...now, state: null }).toEqual({ ...init, state: null });
                  expect(now!.state === init.state || (init.state === "ACTIVE" && now!.state === "CANCELLED")).toBe(true);
                }
                if (!completed.has(m)) expect(now).toEqual(initialHyd.get(m));
                prevHyd.set(m, now);
              }
            }
          }
          expect(operational(repo)).toEqual(before);
          // Last load status of each ready-mix call sign
          for (const m of MIX) {
            const truck = tables(repo).trucks.find((t) => t.callSign === m);
            const exp = expectedLast.get(m);
            if (exp) expect(truck?.lastStatus).toBe(exp.status);
            else expect(truck?.lastStatus ?? null).toBeNull();
          }
        },
      ),
      { numRuns: 100 },
    );
  }, 30_000); // property run takes 2-4 s alone; parallel workers can exceed the 5 s default
});
