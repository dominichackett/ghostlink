import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeFrame, parseFrame } from "../../src/protocol/frame";
import { encodeBeaconPayload } from "../../src/protocol/beacon-payload";
import { StatusCode } from "../../src/protocol/types";
import { applyFrame, type AgentContext } from "../../src/server/agent/crew-agent";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import type { PositionRow } from "../../src/server/db/agent-repo";

const cfgResult = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!cfgResult.valid) throw new Error("default config invalid");
const config = { get: () => cfgResult.config };

const T0 = 1_700_000_000;
const CALL_SIGN = "DUMP-01";

interface Beacon { ts: number; lat: number; lon: number }

async function ingestBeacon(repo: InMemoryRepo, b: Beacon, seq: number): Promise<void> {
  const raw = encodeFrame(
    { callSign: CALL_SIGN, source: 1, destination: 0x10, status: StatusCode.POSITION_BEACON, lat: b.lat, lon: b.lon, timestamp: b.ts, seq },
    encodeBeaconPayload({ speedKmh: 40, headingDeg: 90, lastStatus: StatusCode.LOADED }),
  );
  const parsed = parseFrame(raw, { mode: "ingest" });
  if (!parsed.ok) throw new Error(`parse failed: ${parsed.reason}`);
  const receivedAt = new Date((T0 + 100_000) * 1000);
  const ctx: AgentContext = { repo, config, raw, channel: "RADIO", receivedAt, events: [] };
  await repo.transaction((r) => applyFrame(parsed, { ...ctx, repo: r }));
}

// Beacons with distinct timestamps, non-zero coordinates, values exact in float32.
const beaconSet = fc
  .uniqueArray(fc.integer({ min: 0, max: 5000 }), { minLength: 1, maxLength: 12 })
  .chain((offsets) =>
    fc.tuple(
      fc.constant(offsets),
      fc.array(fc.tuple(fc.integer({ min: 100, max: 120 }), fc.integer({ min: -620, max: -600 })), {
        minLength: offsets.length, maxLength: offsets.length,
      }),
    ),
  )
  .map(([offsets, coords]) =>
    offsets.map((o, i): Beacon => ({ ts: T0 + o, lat: coords[i][0] / 10 + o / 100_000, lon: coords[i][1] / 10 - o / 100_000 })),
  )
  .chain((beacons) => fc.shuffledSubarray(beacons, { minLength: beacons.length, maxLength: beacons.length }));

describe("out-of-order beacons", () => {
  it("Feature: radio-kiro, Property 15: Out-of-order beacons never move the current position (Req 27.7, 28.1)", async () => {
    await fc.assert(
      fc.asyncProperty(beaconSet, async (order) => {
        const repo = new InMemoryRepo();
        for (let i = 0; i < order.length; i++) await ingestBeacon(repo, order[i], i + 1);

        const rows = (repo as unknown as { state: { positions: PositionRow[] } }).state.positions
          .filter((p) => p.callSign === CALL_SIGN);
        // every beacon stored exactly once
        expect(rows.length).toBe(order.length);
        expect(new Set(rows.map((p) => p.frameTs.getTime())).size).toBe(order.length);
        expect(rows.every((p) => p.dupCount === 0)).toBe(true);

        // current position is the beacon with the latest frame timestamp
        const latest = order.reduce((a, b) => (b.ts > a.ts ? b : a));
        const truck = await repo.getTruck(CALL_SIGN);
        expect(truck?.lastLat).toBe(Math.fround(latest.lat));
        expect(truck?.lastLon).toBe(Math.fround(latest.lon));
        expect(truck?.lastPositionTs).toEqual(new Date(latest.ts * 1000));
        const cur = await repo.getLatestPosition(CALL_SIGN);
        expect(cur?.frameTs).toEqual(new Date(latest.ts * 1000));
      }),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});
