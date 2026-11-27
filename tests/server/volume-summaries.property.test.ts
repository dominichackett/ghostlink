import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { GET as volumesGet } from "../../src/app/api/reports/volumes/route";
import { initServices, resetServices } from "../../src/server/container";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import type { NewTicket } from "../../src/server/db/agent-repo";
import { summarizeVolumes, VolumeReportService, type VolumeEntry } from "../../src/server/reports/volume-report";

const DAY = 86_400_000;
const MIN = 60_000;
const BASE_DAY = 19_700; // day index around 2023-11

interface Sums { o: number; p: number; r: number; n: number }
const z = (): Sums => ({ o: 0, p: 0, r: 0, n: 0 });
const addTo = (s: Sums, e: VolumeEntry) => {
  s.o += e.orderedTenths; s.p += e.pouredTenths ?? 0; s.r += e.returnedTenths ?? 0; s.n += 1;
};
const dayIndex = (ms: number, off: number) => Math.floor((ms + off * MIN) / DAY);
const labelIndex = (label: string) => Date.parse(`${label}T00:00:00.000Z`) / DAY;
const same = (row: { orderedTenths: number; pouredTenths: number; returnedTenths: number; pours: number }, s: Sums) =>
  expect([row.orderedTenths, row.pouredTenths, row.returnedTenths, row.pours]).toEqual([s.o, s.p, s.r, s.n]);

const entryArb = (off: number) =>
  fc.record({
    time: fc.oneof(
      fc.constant(null),
      fc.tuple(fc.integer({ min: 0, max: 4 }), fc.constantFrom(-1, 0, DAY - 1))
        .map(([d, edge]) => (BASE_DAY + d) * DAY - off * MIN + edge),
      fc.integer({ min: BASE_DAY * DAY, max: (BASE_DAY + 5) * DAY }),
    ),
    orderedTenths: fc.integer({ min: 0, max: 1000 }),
    pouredTenths: fc.option(fc.integer({ min: 0, max: 1000 }), { nil: null }),
    returnedTenths: fc.option(fc.integer({ min: 0, max: 1000 }), { nil: null }),
    plant: fc.constantFrom(undefined, null, "PL-A", "PL-B"),
    customer: fc.constantFrom(undefined, null, "Acme", "Zed"),
    siteDemurrageCents: fc.option(fc.integer({ min: 0, max: 100_000 }), { nil: undefined }),
  }).map((r): VolumeEntry => ({
    pourCompleteAt: r.time === null ? null : new Date(r.time),
    orderedTenths: r.orderedTenths, pouredTenths: r.pouredTenths, returnedTenths: r.returnedTenths,
    plant: r.plant, customer: r.customer, siteDemurrageCents: r.siteDemurrageCents,
  }));

describe("daily volume summaries", () => {
  // Feature: radio-kiro, Property 53: Daily volume summaries equal the sum of the Pour Records
  // **Validates: Requirements 39.2, 39.3, 39.4, 40.7**
  it("Feature: radio-kiro, Property 53: Daily volume summaries equal the sum of the Pour Records", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -720, max: 840 }).chain((off) =>
          fc.tuple(
            fc.constant(off),
            fc.array(entryArb(off), { maxLength: 30 }),
            fc.option(fc.uniqueArray(fc.integer({ min: BASE_DAY - 1, max: BASE_DAY + 6 }), { maxLength: 6 }), { nil: undefined }),
          )),
        ([off, entries, listed]) => {
          const labels = listed?.map((i) => new Date(i * DAY).toISOString().slice(0, 10));
          const report = summarizeVolumes(entries, off, labels);

          // Oracle: group by operational day index.
          const days = new Map<number, { t: Sums; plant: Map<string, Sums>; cust: Map<string, Sums>; cents: number }>();
          const slot = (i: number) => {
            let d = days.get(i);
            if (!d) days.set(i, d = { t: z(), plant: new Map(), cust: new Map(), cents: 0 });
            return d;
          };
          for (const i of listed ?? []) slot(i);
          for (const e of entries) {
            if (!e.pourCompleteAt) continue;
            const d = slot(dayIndex(e.pourCompleteAt.getTime(), off));
            addTo(d.t, e);
            const pk = e.plant ?? "UNASSIGNED";
            const ck = e.customer ?? "UNKNOWN";
            addTo(d.plant.get(pk) ?? (d.plant.set(pk, z()), d.plant.get(pk)!), e);
            addTo(d.cust.get(ck) ?? (d.cust.set(ck, z()), d.cust.get(ck)!), e);
            d.cents += e.siteDemurrageCents ?? 0;
          }

          // Exactly the expected days (listed days plus days with entries), nothing else.
          expect(report.days.map((d) => labelIndex(d.day))).toEqual([...days.keys()].sort((a, b) => a - b));

          let centsTotal = 0;
          let counted = 0;
          for (const day of report.days) {
            const want = days.get(labelIndex(day.day))!;
            same(day.totals, want.t);
            expect(day.siteDemurrageCents).toBe(want.cents);
            centsTotal += day.siteDemurrageCents;
            counted += day.totals.pours;

            // Groups match the oracle, and each breakdown sums to the day totals.
            expect(day.byPlant.map((r) => r.key).sort()).toEqual([...want.plant.keys()].sort());
            expect(day.byCustomer.map((r) => r.key).sort()).toEqual([...want.cust.keys()].sort());
            for (const r of day.byPlant) same(r, want.plant.get(r.key)!);
            for (const r of day.byCustomer) same(r, want.cust.get(r.key)!);
            for (const rows of [day.byPlant, day.byCustomer]) {
              const s = z();
              for (const r of rows) { s.o += r.orderedTenths; s.p += r.pouredTenths; s.r += r.returnedTenths; s.n += r.pours; }
              same(day.totals, s);
            }
          }
          expect(report.siteDemurrageCents).toBe(centsTotal);
          // Every entry with a pour complete time is counted in exactly one day.
          expect(counted).toBe(entries.filter((e) => e.pourCompleteAt).length);
        },
      ),
      { numRuns: 200 },
    );
  });
  // Feature: radio-kiro, Property 53: Daily volume summaries equal the sum of the Pour Records
  // **Validates: Requirements 39.2, 39.3, 40.7** (endpoint totals equal dashboard summary totals for the same day)
  describe("report() and GET /api/reports/volumes equal the dashboard daily summary", () => {
    afterAll(() => resetServices());
    const cfgOffset = systemConfig.server.operationalDayOffsetMinutes;
    const T0 = new Date(BASE_DAY * DAY);
    const mkTicket = (ticketId: number, customer: string, batchingPlant: "CONCRETE_PLANT_1" | "CONCRETE_PLANT_2" | null): NewTicket => ({
      ticketId, revision: 1, action: "ISSUE", callSign: "MIX-01", customer, jobSite: "ARIMA", siteLat: 10.6, siteLon: -61.3,
      mixDesign: "C25", volumeTenths: 60, batchTime: T0, notes: "", ticketStatus: "COMPLETED", deliveryState: "DELIVERED",
      createdAt: T0, nextRetryAt: T0, ...(batchingPlant ? { batchingPlant } : {}),
    });
    const specArb = (off: number) =>
      fc.record({
        time: fc.oneof(
          fc.constant(null),
          fc.tuple(fc.integer({ min: 0, max: 5 }), fc.constantFrom(-1, 0, DAY - 1))
            .map(([d, edge]) => (BASE_DAY + d) * DAY - off * MIN + edge),
          fc.integer({ min: BASE_DAY * DAY, max: (BASE_DAY + 6) * DAY }),
        ),
        ordered: fc.integer({ min: 0, max: 1000 }),
        poured: fc.option(fc.integer({ min: 0, max: 1000 }), { nil: null }),
        returned: fc.option(fc.integer({ min: 0, max: 1000 }), { nil: null }),
        plant: fc.constantFrom(null, "CONCRETE_PLANT_1" as const, "CONCRETE_PLANT_2" as const),
        customer: fc.constantFrom("Acme", "Zed", "Kal"),
        known: fc.boolean(), // false: a pour for an unknown ticket
        cents: fc.option(fc.integer({ min: 0, max: 100_000 }), { nil: undefined }),
      });

    it("Feature: radio-kiro, Property 53: report() per day equals summaryForDay() and the route equals report()", async () => {
      const services = await initServices({ configOptions: { loader: async () => systemConfig } });
      await fc.assert(
        fc.asyncProperty(
          fc.integer({ min: -720, max: 840 }).chain((off) => fc.tuple(fc.constant(off), fc.array(specArb(off), { maxLength: 40 }))),
          async ([off, specs]) => {
            const repo = new InMemoryRepo();
            let id = 1;
            for (const s of specs) {
              const ticketId = id++;
              if (s.known) await repo.insertTicket(mkTicket(ticketId, s.customer, s.plant));
              await repo.upsertPour({
                ticketId, at: T0, ticketRevision: 1, callSign: "MIX-01", orderedTenths: s.ordered,
                pouredTenths: s.poured, returnedTenths: s.returned, pourCompleteAt: s.time === null ? null : new Date(s.time),
              });
              if (s.cents !== undefined) {
                await repo.upsertSiteDemurrage({ ticketId, at: T0, callSign: "MIX-01", loadingSite: "J", freeMinutes: 30, waitSeconds: 0, excessMinutes: 0, chargeCents: s.cents });
              }
            }

            // Service with the generated offset: every day of the range equals the dashboard summary of that day.
            const svc = new VolumeReportService(repo, () => off);
            const from = new Date(BASE_DAY * DAY - off * MIN);
            const to = new Date((BASE_DAY + 7) * DAY - off * MIN - 1);
            const report = await svc.report(from, to);
            expect(report.days).toHaveLength(7);
            let cents = 0;
            for (let d = 0; d < 7; d++) {
              const summary = await svc.summaryForDay(new Date((BASE_DAY + d) * DAY - off * MIN + 12 * 3_600_000));
              expect(report.days[d]).toEqual(summary);
              cents += summary.siteDemurrageCents;
            }
            expect(report.siteDemurrageCents).toBe(cents);

            // Route handler over the container at its configured offset equals the service result.
            services.registerIngest({ repo, probe: async () => {}, log: () => {} });
            const cfgSvc = new VolumeReportService(repo, () => cfgOffset);
            const rFrom = new Date(BASE_DAY * DAY - cfgOffset * MIN);
            const rTo = new Date((BASE_DAY + 7) * DAY - cfgOffset * MIN - 1);
            const url = `http://x/api/reports/volumes?from=${rFrom.toISOString()}&to=${rTo.toISOString()}`;
            const res = await volumesGet(new Request(url), undefined);
            expect(res.status).toBe(200);
            const body = (await res.json()) as { days: unknown[]; siteDemurrageCents: number };
            const want = await cfgSvc.report(rFrom, rTo);
            expect(body.days).toEqual(want.days);
            expect(body.siteDemurrageCents).toBe(want.siteDemurrageCents);
            for (let d = 0; d < 7; d++) {
              expect(body.days[d]).toEqual(await cfgSvc.summaryForDay(new Date((BASE_DAY + d) * DAY - cfgOffset * MIN + 12 * 3_600_000)));
            }
          },
        ),
        { numRuns: 100 },
      );
    }, 60_000);
  });});
