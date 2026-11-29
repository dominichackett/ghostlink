import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeFrame } from "../../src/protocol/frame";
import { encodeBeaconPayload } from "../../src/protocol/beacon-payload";
import { encodeLoadedPayload } from "../../src/protocol/loaded-payload";
import { DestinationCode, SourceCode, StatusCode, type StatusCodeValue } from "../../src/protocol/types";
import type { AgentEvent } from "../../src/server/agent/crew-agent";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { IngestService } from "../../src/server/ingest/ingest-service";

const cfgResult = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!cfgResult.valid) throw new Error("default config invalid");
const config = { get: () => cfgResult.config };

const T0 = 1_700_000_000;
const RECV = new Date((T0 + 100_000) * 1000);
const CALL_SIGNS = ["TD-01", "TD-02", "TD-03"];
type Channel = "RADIO" | "INTERNET";

interface Spec { callSign: string; kind: "LOADED" | "EN_ROUTE" | "DUMPED_AT_HOPPER" | "RETURNING" | "BEACON"; tenths: number }

function build(s: Spec, i: number): Uint8Array {
  const h = {
    callSign: s.callSign, source: SourceCode.TAPANA_QTZ, destination: DestinationCode.CONCRETE_PLANT_1,
    lat: 10.6, lon: -61.5, timestamp: T0 + i * 60, seq: i + 1,
  };
  if (s.kind === "LOADED")
    return encodeFrame({ ...h, status: StatusCode.LOADED }, encodeLoadedPayload({ volumeTenths: s.tenths, loadTicket: `ST-${i}` }));
  if (s.kind === "BEACON")
    return encodeFrame({ ...h, status: StatusCode.POSITION_BEACON },
      encodeBeaconPayload({ speedKmh: 40, headingDeg: 90, lastStatus: StatusCode.LOADED }));
  return encodeFrame({ ...h, status: StatusCode[s.kind] as StatusCodeValue });
}

const specArb = fc.record({
  callSign: fc.constantFrom(...CALL_SIGNS),
  kind: fc.constantFrom("LOADED", "LOADED", "EN_ROUTE", "DUMPED_AT_HOPPER", "RETURNING", "BEACON"),
  tenths: fc.integer({ min: 50, max: 9000 }), // includes out-of-bounds, still accepted
}) as fc.Arbitrary<Spec>;

const scenario = fc
  .array(fc.record({ spec: specArb, copies: fc.integer({ min: 1, max: 4 }) }), { minLength: 1, maxLength: 8 })
  .chain((items) => {
    const deliveries = items.flatMap((it, idx) => Array.from({ length: it.copies }, () => idx));
    return fc.tuple(
      fc.constant(items.map((it) => it.spec)),
      fc.shuffledSubarray(deliveries, { minLength: deliveries.length, maxLength: deliveries.length }),
      fc.array(fc.constantFrom<Channel>("RADIO", "INTERNET"), { minLength: deliveries.length, maxLength: deliveries.length }),
    );
  });

function newSvc() {
  const repo = new InMemoryRepo();
  const published: AgentEvent[][] = [];
  const svc = new IngestService({ repo, config, publish: (e) => { published.push([...e]); } });
  return { repo, svc, published };
}

type Tables = Record<string, unknown[]>;
const tables = (repo: InMemoryRepo) => (repo as unknown as { state: Tables }).state;

function operational(repo: InMemoryRepo): unknown {
  const s = tables(repo);
  const out: Record<string, unknown> = {};
  for (const k of ["trucks", "positions", "inventory", "demurrage", "tonnageLog", "hydration", "pours", "alerts"]) {
    // dupCount is a per-delivery counter, not operational state
    out[k] = (s[k] ?? []).map((r) => { const { dupCount: _d, ...rest } = r as Record<string, unknown>; return rest; });
  }
  return out;
}

describe("ingest idempotence across channels", () => {
  it("Feature: radio-kiro, Property 8: Ingest is idempotent across channels and orders (Req 6.7, 6.8, 7.6, 12.8, 12.10, 12.15, 14.7, 19.2, 19.3, 19.4, 19.5, 27.6, 28.3)", async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async ([specs, order, channels]) => {
        const frames = specs.map(build);
        const { repo, svc, published } = newSvc();
        const firstChannel = new Map<number, Channel>();
        const extra = new Map<number, number>();

        for (let d = 0; d < order.length; d++) {
          const idx = order[d];
          const r = await svc.ingest(frames[idx], channels[d], RECV);
          expect(r.ok).toBe(true);
          if (!r.ok) return;
          expect(r.status).toBe(200);
          if (!firstChannel.has(idx)) {
            firstChannel.set(idx, channels[d]);
            expect(r.outcome).toBe("accepted");
          } else {
            extra.set(idx, (extra.get(idx) ?? 0) + 1);
            expect(r.outcome).toBe("duplicate");
            expect(r.events).toEqual([]);
          }
        }

        // reference: each distinct frame once, first-seen order, first-seen channel
        const ref = newSvc();
        for (const idx of firstChannel.keys()) await ref.svc.ingest(frames[idx], firstChannel.get(idx)!, RECV);

        expect(operational(repo)).toEqual(operational(ref.repo));
        expect(published.length).toBe(ref.published.length);
        expect(published).toEqual(ref.published);

        // beacons are stored in `positions`, every other frame in `frames`
        type Row = { frameId: string; channel: Channel; dupCount: number };
        const beaconCount = [...firstChannel.keys()].filter((i) => specs[i].kind === "BEACON").length;
        expect(tables(repo).frames.length).toBe(firstChannel.size - beaconCount);
        expect(tables(repo).positions.length).toBe(beaconCount);
        const rows = [...(tables(repo).frames as Row[]), ...(tables(repo).positions as Row[])];
        for (const [idx, ch] of firstChannel) {
          const row = rows.find((r) => r.frameId === `${specs[idx].callSign}:${String(idx + 1).padStart(5, "0")}:${T0 + idx * 60}`);
          expect(row?.channel).toBe(ch);
          expect(row?.dupCount).toBe(extra.get(idx) ?? 0);
        }
      }),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

// ---- haul-cubic-yards Property 10: a re-ingested DUMPED_AT_HOPPER changes the Stockpile once (Req 5.1, 5.2) ----

describe("re-ingesting a DUMPED_AT_HOPPER frame", () => {
  it("Feature: haul-cubic-yards, Property 10: Re-ingesting a frame changes the Stockpile once", async () => {
    // **Validates: Requirements 5.1, 5.2**
    const arb = fc.record({
      volume: fc.option(fc.integer({ min: 80, max: 240 }), { nil: undefined }),
      source: fc.constantFrom<number>(SourceCode.TAPANA_QTZ, SourceCode.MARACAS_LMS),
      dest: fc.constantFrom<number>(DestinationCode.BLOCK_PLANT, DestinationCode.CONCRETE_PLANT_3),
      channels: fc.array(fc.constantFrom<Channel>("RADIO", "INTERNET"), { minLength: 2, maxLength: 6 }),
    });
    await fc.assert(
      fc.asyncProperty(arb, async (s) => {
        const { repo, svc } = newSvc();
        const loaded = frameWith(StatusCode.LOADED, 1, s.source, s.dest, s.volume);
        const dump = frameWith(StatusCode.DUMPED_AT_HOPPER, 2, s.source, s.dest);
        if (s.volume !== undefined) await svc.ingest(loaded, "RADIO", RECV);
        const nominal = 160;
        const expected = s.volume ?? nominal; // entered volume, else the Nominal Load of 16.0 yd³
        const aggregate = s.source === SourceCode.TAPANA_QTZ ? "QUARTZITE" : "LIMESTONE";
        const plant = s.dest === DestinationCode.BLOCK_PLANT ? "BLOCK_PLANT" : "CONCRETE_PLANT_3";

        const outcomes: string[] = [];
        for (const ch of s.channels) {
          const r = await svc.ingest(dump, ch, RECV);
          expect(r).toMatchObject({ ok: true, status: 200 });
          if (r.ok) outcomes.push(r.outcome);
          expect(await repo.getInventory(plant, aggregate)).toBe(expected); // changed once, never again
        }
        expect(outcomes).toEqual(["accepted", ...s.channels.slice(1).map(() => "duplicate")]);
        expect(await repo.listTonnageLog(new Date(0), new Date(T0 * 4000))).toHaveLength(1);
      }),
      { numRuns: 100 },
    );

    function frameWith(status: StatusCodeValue, seq: number, source: number, dest: number, volume?: number): Uint8Array {
      const h = { callSign: "TD-01", source, destination: dest, lat: 10.6, lon: -61.5, timestamp: T0 + seq, seq };
      return status === StatusCode.LOADED
        ? encodeFrame({ ...h, status }, encodeLoadedPayload({ volumeTenths: volume ?? 0, loadTicket: "LT-1" }))
        : encodeFrame({ ...h, status });
    }
  }, 30_000); // property run; parallel load can exceed the 5 s default
});
