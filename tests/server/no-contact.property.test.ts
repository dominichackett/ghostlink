import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeFrame, parseFrame } from "../../src/protocol/frame";
import { encodeBeaconPayload } from "../../src/protocol/beacon-payload";
import { StatusCode, type StatusCodeValue } from "../../src/protocol/types";
import { applyFrame, noContact, type AgentContext, type AgentEvent } from "../../src/server/agent/crew-agent";
import { InMemoryRepo } from "../../src/server/db/memory-repo";

const cfgResult = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!cfgResult.valid) throw new Error("default config invalid");
const config = { get: () => cfgResult.config };
const timeoutSec = cfgResult.config.beacon.noContactTimeoutSec;

const T0 = 1_700_000_000;

/** Feature: radio-kiro, Property 14: No-contact flag matches elapsed time. Validates: Requirements 12.17, 28.8, 28.9 */
describe("Feature: radio-kiro, Property 14: No-contact flag matches elapsed time", () => {
  it("flags each truck if and only if elapsed time since its last frame exceeds the timeout", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 5 * timeoutSec }), { minLength: 1, maxLength: 20 }),
        fc.integer({ min: 0, max: 5 * timeoutSec }),
        (agesSec, extra) => {
          const now = new Date((T0 + extra) * 1000);
          for (const age of agesSec) {
            const lastSeen = new Date((T0 + extra - age) * 1000);
            expect(noContact(lastSeen, now, timeoutSec)).toBe(age > timeoutSec);
          }
          expect(noContact(undefined, now, timeoutSec)).toBe(false);
        },
      ),
      { numRuns: 200 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("a newly received frame clears the flag and emits a clear event only when it was set", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 3 * timeoutSec }),
        fc.constantFrom(StatusCode.EN_ROUTE, StatusCode.RETURNING, StatusCode.POSITION_BEACON),
        async (gapSec, status) => {
          const repo = new InMemoryRepo();
          const send = async (ts: number, seq: number, st: StatusCodeValue) => {
            const raw = encodeFrame(
              { callSign: "DUMP-01", source: 1, destination: 0x10, status: st, lat: 10.5, lon: -61.5, timestamp: ts, seq },
              st === StatusCode.POSITION_BEACON ? encodeBeaconPayload({ speedKmh: 40, headingDeg: 90, lastStatus: StatusCode.LOADED }) : new Uint8Array(0),
            );
            const parsed = parseFrame(raw, { mode: "ingest" });
            if (!parsed.ok) throw new Error(`parse failed: ${parsed.reason}`);
            const events: AgentEvent[] = [];
            const receivedAt = new Date(ts * 1000);
            const ctx: AgentContext = { repo, config, raw, channel: "RADIO", receivedAt, events };
            await repo.transaction((r) => applyFrame(parsed, { ...ctx, repo: r }));
            return events;
          };
          await send(T0, 1, StatusCode.EN_ROUTE);
          const wasFlagged = noContact((await repo.getTruck("DUMP-01"))?.lastSeenAt, new Date((T0 + gapSec) * 1000), timeoutSec);
          expect(wasFlagged).toBe(gapSec > timeoutSec);
          const events = await send(T0 + gapSec, 2, status);
          const clears = events.filter((e) => e.type === "noContact");
          expect(clears).toEqual(wasFlagged ? [{ type: "noContact", callSign: "DUMP-01", flag: false }] : []);
          const seen = (await repo.getTruck("DUMP-01"))?.lastSeenAt;
          expect(noContact(seen, new Date((T0 + gapSec) * 1000), timeoutSec)).toBe(false);
        },
      ),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});
