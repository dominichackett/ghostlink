import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeFrame, parseFrame } from "../../src/protocol/frame";
import { encodeLoadedPayload } from "../../src/protocol/loaded-payload";
import { DestinationCode, SourceCode, StatusCode, type StatusCodeValue } from "../../src/protocol/types";
import { applyFrame } from "../../src/server/agent/crew-agent";
import { aggregateForSource, cumulativeTonnage, plantForDestination } from "../../src/server/agent/inventory";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { allLog, harness, haulFrame, receivedAfter, stockpiles } from "./haul-ingest-helpers";

const base = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!base.valid) throw new Error("default config invalid");
const cfg = base.config;
const config = { get: () => cfg };
const dump = cfg.vehicleClasses.DUMP_TRUCK as { minTons: number; maxTons: number };
const minTenths = Math.round(dump.minTons * 10);
const maxTenths = Math.round(dump.maxTons * 10);

const T0 = 1_700_000_000;
const PLANT = "CONCRETE_PLANT_1";
const ticketChars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-".split("");

async function send(repo: InMemoryRepo, status: StatusCodeValue, ts: number, seq: number, source: number, payload: Uint8Array<ArrayBuffer> = new Uint8Array(0)) {
  const raw = encodeFrame({
    callSign: "TD-01", source, destination: DestinationCode.CONCRETE_PLANT_1, status,
    lat: 10.6, lon: -61.5, timestamp: ts, seq,
  }, payload);
  const parsed = parseFrame(raw, { mode: "ingest" });
  if (!parsed.ok) throw new Error(`parse failed: ${parsed.reason}`);
  await repo.transaction((r) => applyFrame(parsed, {
    repo: r, config, raw, channel: "RADIO", receivedAt: new Date(ts * 1000), events: [], tonnageInBounds: true,
  }));
}

const trip = fc.record({
  source: fc.constantFrom<number>(SourceCode.TAPANA_QTZ, SourceCode.MARACAS_LMS),
  tenths: fc.integer({ min: minTenths, max: maxTenths }),
  ticket: fc.array(fc.constantFrom(...ticketChars), { minLength: 1, maxLength: 16 }).map((a) => a.join("")),
});

describe("Property 16: Entered tonnage drives inventory and the haul log", () => {
  it("Feature: radio-kiro, Property 16: Entered tonnage drives inventory and the haul log", async () => {
    // **Validates: Requirements 8.1, 8.2, 10.1, 10.2, 10.3, 10.7, 12.19**
    await fc.assert(
      fc.asyncProperty(fc.array(trip, { minLength: 1, maxLength: 8 }), async (trips) => {
        const repo = new InMemoryRepo();
        let seq = 1;
        let ts = T0;
        for (const t of trips) {
          await send(repo, StatusCode.LOADED, ts++, seq++, t.source,
            new Uint8Array(encodeLoadedPayload({ volumeTenths: t.tenths, loadTicket: t.ticket })));
          await send(repo, StatusCode.DUMPED_AT_HOPPER, ts++, seq++, t.source);
        }
        const log = await repo.listTonnageLog(new Date(0), new Date(T0 * 2000));
        expect(log).toHaveLength(trips.length);
        trips.forEach((t, i) => {
          expect(log[i]).toMatchObject({
            volumeTenths: t.tenths, loadTicket: t.ticket, volumeSource: "ENTERED", sourceCode: t.source,
          });
        });
        for (const src of [SourceCode.TAPANA_QTZ, SourceCode.MARACAS_LMS]) {
          const sum = trips.filter((t) => t.source === src).reduce((a, t) => a + t.tenths, 0);
          const level = await repo.getInventory(PLANT, aggregateForSource(src)!);
          expect(level).toBe(sum === 0 ? undefined : sum);
          const pair = (await cumulativeTonnage(repo, cfg, new Date(T0 * 1000))).find((p) => p.sourceCode === src);
          expect(pair?.totalTenths ?? 0).toBe(sum);
          expect(pair?.estimatedTenths ?? 0).toBe(0);
        }
      }),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

describe("Property 17: Missing tonnage falls back to nominal and is marked estimated", () => {
  const nominal = Math.round(cfg.vehicleClasses.DUMP_TRUCK.nominalTons * 10);
  const dumpTrip = fc.record({
    source: fc.constantFrom<number>(SourceCode.TAPANA_QTZ, SourceCode.MARACAS_LMS),
    mode: fc.constantFrom("none", "empty", "consumed"),
    tenths: fc.integer({ min: minTenths, max: maxTenths }),
  });

  it("Feature: radio-kiro, Property 17: Missing tonnage falls back to nominal and is marked estimated", async () => {
    // **Validates: Requirements 8.1, 10.1, 10.6, 10.7, 12.20**
    await fc.assert(
      fc.asyncProperty(fc.array(dumpTrip, { minLength: 1, maxLength: 8 }), async (trips) => {
        const repo = new InMemoryRepo();
        let seq = 1;
        let ts = T0;
        const expected: { source: number; tenths: number; kind: "ENTERED" | "ESTIMATED" }[] = [];
        for (const t of trips) {
          if (t.mode === "empty") await send(repo, StatusCode.LOADED, ts++, seq++, t.source);
          if (t.mode === "consumed") {
            await send(repo, StatusCode.LOADED, ts++, seq++, t.source,
              new Uint8Array(encodeLoadedPayload({ volumeTenths: t.tenths, loadTicket: "T1" })));
            await send(repo, StatusCode.DUMPED_AT_HOPPER, ts++, seq++, t.source);
            expected.push({ source: t.source, tenths: t.tenths, kind: "ENTERED" });
          }
          await send(repo, StatusCode.DUMPED_AT_HOPPER, ts++, seq++, t.source);
          expected.push({ source: t.source, tenths: nominal, kind: "ESTIMATED" });
        }
        const log = await repo.listTonnageLog(new Date(0), new Date(T0 * 2000));
        expect(log).toHaveLength(expected.length);
        expected.forEach((e, i) => {
          expect(log[i]).toMatchObject({ volumeTenths: e.tenths, volumeSource: e.kind, sourceCode: e.source });
        });
        for (const src of [SourceCode.TAPANA_QTZ, SourceCode.MARACAS_LMS]) {
          const mine = expected.filter((e) => e.source === src);
          const sum = mine.reduce((a, e) => a + e.tenths, 0);
          const est = mine.filter((e) => e.kind === "ESTIMATED").reduce((a, e) => a + e.tenths, 0);
          const level = await repo.getInventory(PLANT, aggregateForSource(src)!);
          expect(level).toBe(sum === 0 ? undefined : sum);
          const pair = (await cumulativeTonnage(repo, cfg, new Date(T0 * 1000))).find((p) => p.sourceCode === src);
          expect(pair?.totalTenths ?? 0).toBe(sum);
          expect(pair?.estimatedTenths ?? 0).toBe(est);
        }
      }),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

// ---- haul-cubic-yards: stockpile and Haul Log agreement (Req 5.1, 5.2, 5.3, 6.1) ----

const PLANT_CODES = [
  DestinationCode.BLOCK_PLANT, DestinationCode.CONCRETE_PLANT_1, DestinationCode.CONCRETE_PLANT_2,
  DestinationCode.CONCRETE_PLANT_3, DestinationCode.CONCRETE_PLANT_4, DestinationCode.CONCRETE_PLANT_5,
];
const haulTrip = fc.record({
  callSign: fc.constantFrom("TD-01", "TD-02", "TD-03"),
  source: fc.constantFrom<number>(SourceCode.TAPANA_QTZ, SourceCode.MARACAS_LMS),
  dest: fc.constantFrom<number>(...PLANT_CODES),
  /** No LOADED payload, an in-bounds volume, or any 16-bit volume (which may be out of bounds). */
  volume: fc.oneof(
    fc.constant(undefined),
    fc.integer({ min: minTenths, max: maxTenths }),
    fc.integer({ min: 0, max: 0xffff }),
  ),
  withLoaded: fc.boolean(),
});

describe("Property 9: Stockpile equals the sum of its Haul Log entries", () => {
  it("Feature: haul-cubic-yards, Property 9: Stockpile equals the sum of its Haul Log entries", async () => {
    // **Validates: Requirements 5.1, 5.2, 5.3, 6.1**
    await fc.assert(
      fc.asyncProperty(fc.array(haulTrip, { minLength: 1, maxLength: 10 }), async (trips) => {
        const h = harness(); // the fixture has no cutover, so no frame is pre-cutover
        let seq = 1;
        let ts = T0;
        for (const t of trips) {
          if (t.withLoaded) {
            await h.svc.ingest(haulFrame({
              callSign: t.callSign, status: StatusCode.LOADED, ts: ts++, seq: seq++, source: t.source, dest: t.dest,
              volumeTenths: t.volume,
            }), "RADIO", receivedAfter(ts));
          }
          await h.svc.ingest(haulFrame({
            callSign: t.callSign, status: StatusCode.DUMPED_AT_HOPPER, ts: ts++, seq: seq++, source: t.source, dest: t.dest,
          }), "RADIO", receivedAfter(ts));
        }
        const log = await allLog(h.repo);
        expect(log).toHaveLength(trips.length); // every routed dump books exactly one entry
        const sums: Record<string, number> = {};
        for (const e of log) {
          const key = `${plantForDestination(e.destCode)}/${e.aggregate}`;
          sums[key] = (sums[key] ?? 0) + e.volumeTenths;
        }
        expect(await stockpiles(h.repo)).toEqual(sums);
      }),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});
