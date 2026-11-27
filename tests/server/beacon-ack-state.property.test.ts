import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeBeaconPayload } from "../../src/protocol/beacon-payload";
import { MAX_SEQ } from "../../src/protocol/constants";
import { encodeFrame } from "../../src/protocol/frame";
import { encodeLoadedPayload } from "../../src/protocol/loaded-payload";
import { encodeTicketAckPayload } from "../../src/protocol/ticket-ack-payload";
import { DestinationCode, SourceCode, StatusCode, type StatusCodeValue } from "../../src/protocol/types";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { IngestService } from "../../src/server/ingest/ingest-service";

// Feature: radio-kiro, Property 10: Beacons and Ticket ACKs do not change operational state
// **Validates: Requirements 12.14, 27.2, 27.3, 32.20**

const base = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!base.valid) throw new Error("default config invalid");
const config = { get: () => base.config };

const T0 = 1_700_000_000;
const PLANTS = ["BLOCK_PLANT", "CONCRETE_PLANT_1", "CONCRETE_PLANT_2", "CONCRETE_PLANT_3", "CONCRETE_PLANT_4", "CONCRETE_PLANT_5"] as const;
const AGGS = ["QUARTZITE", "LIMESTONE"] as const;
const CALL_SIGNS = Object.keys(base.config.callSigns);

function mk(callSign: string, status: number, seq: number, ts: number, payload?: Uint8Array, lat = 10.6, lon = -61.5): Uint8Array {
  return encodeFrame({
    callSign, source: SourceCode.TAPANA_QTZ, destination: DestinationCode.CONCRETE_PLANT_1,
    status: status as StatusCodeValue, lat, lon, timestamp: ts, seq,
  }, payload);
}

async function snapshot(repo: InMemoryRepo) {
  const inventory: Record<string, number | undefined> = {};
  for (const p of PLANTS) for (const a of AGGS) inventory[`${p}/${a}`] = await repo.getInventory(p, a);
  // A beacon may create a truck row; a missing row and a row with no load status are equivalent.
  const rows = await repo.listTrucks();
  const trucks = CALL_SIGNS.map((c) => {
    const t = rows.find((r) => r.callSign === c);
    return {
      callSign: c, lastStatus: t?.lastStatus ?? null, lastStatusTs: t?.lastStatusTs ?? null,
      openLoadedFrameId: t?.openLoadedFrameId ?? null, loadedAt: t?.loadedAt ?? null, loadingSite: t?.loadingSite ?? null,
    };
  });
  return structuredClone({
    inventory,
    demurrage: await repo.listDemurrage(),
    tonnage: await repo.listTonnageLog(new Date(0), new Date(4_000_000_000_000)),
    hydration: await Promise.all(CALL_SIGNS.map((c) => repo.getHydration(c))),
    alerts: await repo.findAlerts({}),
    trucks,
  });
}

const beaconOrAck = fc.record({
  callSign: fc.constantFrom(...CALL_SIGNS),
  isAck: fc.boolean(),
  dt: fc.integer({ min: -3600, max: 3600 }),
  speedKmh: fc.integer({ min: 0, max: 255 }),
  headingDeg: fc.integer({ min: 0, max: 359 }),
  lastStatus: fc.constantFrom(0x00, StatusCode.LOADED, StatusCode.EN_ROUTE, StatusCode.DUMPED_AT_HOPPER, StatusCode.RETURNING,
    StatusCode.ARRIVED_ON_SITE, StatusCode.POUR_STARTED, StatusCode.POUR_COMPLETE, StatusCode.RETURNED_TO_PLANT),
  ticketId: fc.integer({ min: 1, max: 0xffffffff }),
  revision: fc.integer({ min: 0, max: 255 }),
  lat: fc.double({ min: -80, max: 80, noNaN: true }),
  lon: fc.double({ min: -170, max: 170, noNaN: true }),
});

describe("Property 10: Beacons and Ticket ACKs do not change operational state", () => {
  it("leaves inventory, demurrage, tonnage, hydration, alerts and last load status unchanged", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(beaconOrAck, { minLength: 1, maxLength: 12 }), async (seq) => {
        const repo = new InMemoryRepo();
        const svc = new IngestService({ repo, config, publish: () => {}, sleep: async () => {} });
        const recv = new Date((T0 + 10) * 1000);
        // Seed operational state with status frames from a dump truck.
        const loadedPayload = encodeLoadedPayload({ tonnageTenths: 200, scaleTicket: "ST-1" });
        for (const [i, [st, pl]] of ([
          [StatusCode.LOADED, loadedPayload], [StatusCode.EN_ROUTE, undefined], [StatusCode.DUMPED_AT_HOPPER, undefined],
        ] as const).entries()) {
          const r = await svc.ingest(mk("TD-01", st, i + 1, T0 + i, pl), "INTERNET", recv);
          expect(r.ok).toBe(true);
        }
        const before = await snapshot(repo);

        let n = 100;
        for (const e of seq) {
          const bytes = e.isAck
            ? mk(e.callSign, StatusCode.TICKET_ACK, n, T0 + 100 + e.dt, encodeTicketAckPayload({ ticketId: e.ticketId, revision: e.revision }), e.lat, e.lon)
            : mk(e.callSign, StatusCode.POSITION_BEACON, n, T0 + 100 + e.dt, encodeBeaconPayload({ speedKmh: e.speedKmh, headingDeg: e.headingDeg, lastStatus: e.lastStatus }), e.lat, e.lon);
          n = (n + 1) % MAX_SEQ;
          const r = await svc.ingest(bytes, "RADIO", recv);
          expect(r.ok).toBe(true);
        }
        expect(await snapshot(repo)).toEqual(before);
      }),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});
