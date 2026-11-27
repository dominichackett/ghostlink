import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeFrame, parseFrame } from "../../src/protocol/frame";
import { DestinationCode, SourceCode, StatusCode } from "../../src/protocol/types";
import { acknowledgeAlert } from "../../src/server/agent/alerts";
import { applyFrame } from "../../src/server/agent/crew-agent";
import { aggregateForSource } from "../../src/server/agent/inventory";
import { InMemoryRepo } from "../../src/server/db/memory-repo";

const PLANT = "CONCRETE_PLANT_1";
const T0 = 1_700_000_000;
const AGGS = ["QUARTZITE", "LIMESTONE"] as const;
const SOURCES = { QUARTZITE: SourceCode.TAPANA_QTZ, LIMESTONE: SourceCode.MARACAS_LMS } as const;

const base = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!base.valid) throw new Error("default config invalid");
const nominalTenths = Math.round(base.config.vehicleClasses.DUMP_TRUCK.nominalTons * 10);

const op = fc.oneof(
  fc.record({ kind: fc.constant("dump" as const), agg: fc.constantFrom(...AGGS) }),
  fc.record({ kind: fc.constant("ack" as const), agg: fc.constantFrom(...AGGS) }),
);

describe("Property 24: Low-stock alerting", () => {
  it("Feature: radio-kiro, Property 24: Low-stock alerting", async () => {
    // **Validates: Requirements 8.2, 8.3**
    await fc.assert(
      fc.asyncProperty(
        fc.record({ QUARTZITE: fc.integer({ min: 0, max: 400 }), LIMESTONE: fc.integer({ min: 0, max: 400 }) }),
        fc.array(op, { minLength: 1, maxLength: 20 }),
        async (thresholdTons, ops) => {
          const cfg = structuredClone(base.config);
          (cfg.lowStockTons as Record<string, Record<string, number>>)[PLANT] = { ...thresholdTons };
          const config = { get: () => cfg };
          const repo = new InMemoryRepo();
          const level = { QUARTZITE: 0, LIMESTONE: 0 };
          const active = { QUARTZITE: false, LIMESTONE: false };
          const total = { QUARTZITE: 0, LIMESTONE: 0 };
          let seq = 1;
          let ts = T0;

          for (const o of ops) {
            const thr = thresholdTons[o.agg] * 10;
            if (o.kind === "ack") {
              const open = await repo.findAlerts({ type: "LOW_STOCK", status: "ACTIVE", plantCode: PLANT, aggregate: o.agg });
              if (active[o.agg]) {
                expect(open).toHaveLength(1);
                const r = await acknowledgeAlert(repo, open[0].id, "dispatcher", new Date(ts * 1000));
                expect(r.ok).toBe(true);
                active[o.agg] = false;
              } else {
                expect(open).toHaveLength(0);
              }
            } else {
              const raw = encodeFrame({
                callSign: "TD-01", source: SOURCES[o.agg], destination: DestinationCode.CONCRETE_PLANT_1,
                status: StatusCode.DUMPED_AT_HOPPER, lat: 10.6, lon: -61.5, timestamp: ts++, seq: seq++,
              }, new Uint8Array(0));
              const parsed = parseFrame(raw, { mode: "ingest" });
              if (!parsed.ok) throw new Error(`parse failed: ${parsed.reason}`);
              await repo.transaction((r) => applyFrame(parsed, {
                repo: r, config, raw, channel: "RADIO", receivedAt: new Date(ts * 1000), events: [], tonnageInBounds: true,
              }));
              level[o.agg] += nominalTenths;
              if (level[o.agg] < thr && !active[o.agg]) {
                active[o.agg] = true;
                total[o.agg] += 1;
              }
            }

            for (const agg of AGGS) {
              const all = await repo.findAlerts({ type: "LOW_STOCK", plantCode: PLANT, aggregate: agg });
              const act = all.filter((a) => a.status === "ACTIVE");
              expect(all).toHaveLength(total[agg]);
              expect(act).toHaveLength(active[agg] ? 1 : 0);
              expect(await repo.getInventory(PLANT, aggregateForSource(SOURCES[agg])!)).toBe(level[agg] === 0 ? undefined : level[agg]);
              // The newest alert records the level and threshold at the time it was raised, per aggregate.
              for (const a of all) {
                expect(a.thresholdTenths).toBe(thresholdTons[agg] * 10);
                expect(a.levelTenths).toBeLessThan(a.thresholdTenths!);
              }
            }
          }
        },
      ),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});
