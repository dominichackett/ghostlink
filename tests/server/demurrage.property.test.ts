import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeFrame, parseFrame, type ParsedFrame } from "../../src/protocol/frame";
import { DestinationCode, SourceCode, StatusCode, type StatusCodeValue } from "../../src/protocol/types";
import { computeDemurrage } from "../../src/server/agent/demurrage";
import { applyFrame, type AgentEvent } from "../../src/server/agent/crew-agent";
import { InMemoryRepo } from "../../src/server/db/memory-repo";

const T0 = 1_700_000_000;
const at = (sec: number) => new Date(sec * 1000);

/** Independent integer oracle: ceil(max(0, waitSec - free*60) / 60) without floating point. */
function oracleExcessMin(waitSec: number, freeMin: number): number {
  const excessSec = waitSec - freeMin * 60;
  return excessSec <= 0 ? 0 : Math.floor((excessSec + 59) / 60);
}

function configWith(freeMinutes: number, rateCents: number) {
  const raw = structuredClone(systemConfig) as SystemConfig;
  raw.loadingSites.TAPANA_QTZ = { freeMinutes, ratePerMinuteTTD: rateCents / 100 };
  const v = validateConfig(raw);
  if (!v.valid) throw new Error("generated config invalid");
  return { get: () => v.config };
}

function build(status: StatusCodeValue, ts: number, seq: number) {
  const raw = encodeFrame({
    callSign: "TD-01", source: SourceCode.TAPANA_QTZ, destination: DestinationCode.CONCRETE_PLANT_1,
    status, lat: 10.6, lon: -61.5, timestamp: ts, seq,
  }, new Uint8Array(0));
  const parsed = parseFrame(raw, { mode: "ingest" });
  if (!parsed.ok) throw new Error(`parse failed: ${parsed.reason}`);
  return { raw, parsed: parsed as unknown as ParsedFrame };
}

async function ingest(repo: InMemoryRepo, config: ReturnType<typeof configWith>, f: ReturnType<typeof build>) {
  const events: AgentEvent[] = [];
  await repo.transaction((r) => applyFrame(f.parsed, { repo: r, config, raw: f.raw, channel: "RADIO", receivedAt: at(T0), events }));
  return events.filter((e) => e.type === "demurrage");
}

const freeArb = fc.integer({ min: 0, max: 240 });
const rateCentsArb = fc.integer({ min: 0, max: 10_000 });

describe("Feature: radio-kiro, Property 22: Demurrage charge arithmetic", () => {
  // **Validates: Requirements 9.1, 9.2, 9.3, 9.4**
  it("computeDemurrage matches the integer oracle", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 200_000 }), freeArb, rateCentsArb, (waitSec, free, cents) => {
        const c = computeDemurrage(waitSec, free, cents / 100);
        const m = oracleExcessMin(waitSec, free);
        expect(c.excessMin).toBe(m);
        expect(c.chargeCents).toBe(m * cents);
      }),
      { numRuns: 200 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("emits an event iff the wait exceeds the free time, and none for a repeated EN_ROUTE", async () => {
    await fc.assert(
      fc.asyncProperty(
        freeArb, rateCentsArb,
        fc.oneof(
          fc.integer({ min: 0, max: 30_000 }),
          fc.constant(0),
        ),
        fc.constantFrom(-1, 0, 1, undefined),
        async (free, cents, randomWait, edge) => {
          // edge: -1/0/+1 second around the free time; undefined uses the random wait.
          const waitSec = edge === undefined ? randomWait : Math.max(0, free * 60 + edge);
          const config = configWith(free, cents);
          const repo = new InMemoryRepo();
          await ingest(repo, config, build(StatusCode.LOADED, T0, 1));
          const events = await ingest(repo, config, build(StatusCode.EN_ROUTE, T0 + waitSec, 2));
          const m = oracleExcessMin(waitSec, free);
          if (waitSec > free * 60) {
            expect(m).toBeGreaterThan(0);
            expect(events).toHaveLength(1);
            expect(events[0]).toMatchObject({ waitSeconds: waitSec, excessMinutes: m, chargeCents: m * cents });
          } else {
            expect(events).toHaveLength(0);
          }
          const again = await ingest(repo, config, build(StatusCode.EN_ROUTE, T0 + waitSec + 600, 3));
          expect(again).toHaveLength(0);
          expect(await repo.listDemurrage()).toHaveLength(m > 0 ? 1 : 0);
        },
      ),
      { numRuns: 150 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("covers wait at free time, one second over, and zero", () => {
    expect(computeDemurrage(3600, 60, 5)).toMatchObject({ excessMin: 0, chargeCents: 0 });
    expect(computeDemurrage(3601, 60, 5)).toMatchObject({ excessMin: 1, chargeCents: 500 });
    expect(computeDemurrage(0, 60, 5)).toMatchObject({ excessMin: 0, chargeCents: 0 });
  }, 30_000); // property run; parallel load can exceed the 5 s default
});
