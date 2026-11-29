import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeFrame } from "../../src/protocol/frame";
import { encodeLoadedPayload } from "../../src/protocol/loaded-payload";
import { DestinationCode, SourceCode, StatusCode, type StatusCodeValue } from "../../src/protocol/types";
import { tonnageBoundsTenths } from "../../src/server/agent/corrections";
import { aggregateForSource, nominalTenths } from "../../src/server/agent/inventory";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { IngestService } from "../../src/server/ingest/ingest-service";

const base = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!base.valid) throw new Error("default config invalid");
const cfg = base.config;
const CALL_SIGN = "TD-01";
const bounds = tonnageBoundsTenths(cfg, CALL_SIGN);
const nominal = nominalTenths(cfg, CALL_SIGN);
const T0 = 1_700_000_000;
const PLANT = "CONCRETE_PLANT_1";

function frame(status: StatusCodeValue, ts: number, seq: number, payload?: Uint8Array): Uint8Array {
  return encodeFrame({
    callSign: CALL_SIGN, source: SourceCode.TAPANA_QTZ, destination: DestinationCode.CONCRETE_PLANT_1,
    status, lat: 10.6, lon: -61.5, timestamp: ts, seq,
  }, payload);
}

function service() {
  const repo = new InMemoryRepo();
  const svc = new IngestService({
    repo, config: { get: () => cfg }, publish: () => {}, sleep: async () => {},
    backoff: { initialDelayMs: 1, maxDelayMs: 1, maxAttempts: 2 },
  });
  return { repo, svc };
}

const outOfBounds = fc.oneof(
  fc.integer({ min: 0, max: bounds.min - 1 }),
  fc.integer({ min: bounds.max + 1, max: 0xffff }),
);
const inBounds = fc.oneof(
  fc.constantFrom(bounds.min, bounds.max),
  fc.integer({ min: bounds.min, max: bounds.max }),
);

async function run(tenths: number) {
  const { repo, svc } = service();
  const recv = new Date((T0 + 5) * 1000);
  const loaded = frame(StatusCode.LOADED, T0, 1, encodeLoadedPayload({ volumeTenths: tenths, loadTicket: "ST-1" }));
  const r1 = await svc.ingest(loaded, "RADIO", recv);
  const repeat = await svc.ingest(loaded, "INTERNET", recv);
  const r2 = await svc.ingest(frame(StatusCode.DUMPED_AT_HOPPER, T0 + 1, 2), "RADIO", recv);
  return { repo, r1, repeat, r2 };
}

describe("Property 18: Out-of-bounds LOADED tonnage is accepted and flagged", () => {
  it("Feature: radio-kiro, Property 18: Out-of-bounds LOADED tonnage is accepted and flagged", async () => {
    // **Validates: Requirements 30.1, 30.2, 30.17, 30.18**
    await fc.assert(
      fc.asyncProperty(outOfBounds, async (tenths) => {
        const { repo, r1, repeat, r2 } = await run(tenths);
        expect(r1).toMatchObject({ ok: true, status: 200, outcome: "accepted" });
        expect(repeat).toMatchObject({ ok: true, status: 200, outcome: "duplicate" });
        expect(r2).toMatchObject({ ok: true, status: 200 });
        expect(await repo.getFrameByFrameId(`${CALL_SIGN}:00001:${T0}`)).toMatchObject({ volumeInBounds: false });
        expect(await repo.getTruck(CALL_SIGN)).toMatchObject({ loadedAt: expect.any(Date) });

        const alerts = await repo.findAlerts({ type: "TONNAGE_REVIEW" });
        expect(alerts).toHaveLength(1);
        const log = await repo.listTonnageLog(new Date(0), new Date(T0 * 2000));
        expect(log).toHaveLength(1);
        expect(log[0]).toMatchObject({ volumeTenths: nominal, volumeSource: "ESTIMATED" });
        expect(alerts[0].tonnageLogId).toBe(log[0].id);
        expect(await repo.getInventory(PLANT, aggregateForSource(SourceCode.TAPANA_QTZ)!)).toBe(nominal);
      }),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("raises no alert for in-bounds tonnage, including both boundary values", async () => {
    await fc.assert(
      fc.asyncProperty(inBounds, async (tenths) => {
        const { repo, r1 } = await run(tenths);
        expect(r1).toMatchObject({ ok: true, status: 200 });
        expect(await repo.findAlerts({ type: "TONNAGE_REVIEW" })).toHaveLength(0);
        const log = await repo.listTonnageLog(new Date(0), new Date(T0 * 2000));
        expect(log[0]).toMatchObject({ volumeTenths: tenths, volumeSource: "ENTERED" });
      }),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

// Haul volume spec: the same rule for every volumeTenths from 0 to 65535 and for any bounds that exclude the value.
// The fixture config is cloned and only the dump class bounds are replaced (haul-cubic-yards Req 4.1, 4.2, 4.3, 14.3).
const anyBounds = fc
  .tuple(fc.integer({ min: 0, max: 0xffff }), fc.integer({ min: 1, max: 0xffff }), fc.integer({ min: 1, max: 0xffff }))
  .map(([volume, a, b]) => ({ volume, min: Math.min(a, b), max: Math.max(a, b) }))
  .filter((c) => c.volume < c.min || c.volume > c.max);

describe("Property 11: Out-of-bounds Haul Volume is accepted and flagged, never rejected", () => {
  it("Feature: haul-cubic-yards, Property 11: Out-of-bounds Haul Volume is accepted and flagged, never rejected", async () => {
    // **Validates: Requirements 4.1, 4.2, 4.3, 14.3**
    await fc.assert(
      fc.asyncProperty(anyBounds, async ({ volume, min, max }) => {
        const custom = structuredClone(cfg);
        custom.vehicleClasses.DUMP_TRUCK = { ...custom.vehicleClasses.DUMP_TRUCK, minTons: min / 10, maxTons: max / 10 };
        const repo = new InMemoryRepo();
        const published: unknown[][] = [];
        const svc = new IngestService({
          repo, config: { get: () => custom }, publish: (e) => { published.push([...e]); }, sleep: async () => {},
          backoff: { initialDelayMs: 1, maxDelayMs: 1, maxAttempts: 2 },
        });
        const bytes = frame(StatusCode.LOADED, T0, 1, encodeLoadedPayload({ volumeTenths: volume, loadTicket: "LT-1" }));
        const r = await svc.ingest(bytes, "RADIO", new Date((T0 + 5) * 1000));
        expect(r).toMatchObject({ ok: true, status: 200, outcome: "accepted" });
        // The frame row keeps the volume and the load ticket (Req 4.3) and is marked out of bounds.
        expect(await repo.getFrameByFrameId(`${CALL_SIGN}:00001:${T0}`)).toMatchObject({
          netVolumeTenths: volume, loadTicket: "LT-1", volumeInBounds: false,
        });
        const alerts = await repo.findAlerts({ type: "TONNAGE_REVIEW" });
        expect(alerts).toHaveLength(1);
        expect(alerts[0]!.detail).toEqual({ reportedTenths: volume, minTenths: min, maxTenths: max });
        expect(published).toHaveLength(1); // published after commit, once
      }),
      { numRuns: 200 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("accepts the two ends of the 16-bit range", async () => {
    for (const volume of [0, 0xffff]) {
      const { repo, r1 } = await run(volume);
      expect(r1).toMatchObject({ ok: true, status: 200, outcome: "accepted" });
      expect(await repo.findAlerts({ type: "TONNAGE_REVIEW" })).toHaveLength(1);
    }
  });
});
