import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { RadioFrameBuffer } from "../../src/server/ingest/radio-buffer";

const idOf = (b: Uint8Array) => (b[0] << 8) | b[1];
const bytesOf = (n: number) => new Uint8Array([n >> 8, n & 0xff]);
const connErr = () => Object.assign(new Error("down"), { code: "ECONNREFUSED" });

describe("Radio Frame Buffer properties", () => {
  // Feature: radio-kiro, Property 37: Radio Frame Buffer preserves order
  // **Validates: Requirements 14.17, 14.18, 28.7**
  it("Feature: radio-kiro, Property 37: Radio Frame Buffer preserves order", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 60 }), // frames received during the outage
        fc.integer({ min: 1, max: 40 }), // buffer capacity
        // flush attempts that hit a connection error after this many successful ingests
        fc.array(fc.integer({ min: 0, max: 10 }), { maxLength: 8 }),
        async (count, maxFrames, failAfter) => {
          const ingested: { id: number; at: number; ch: string }[] = [];
          let failures = [...failAfter];
          let okSinceAttempt = 0;
          const b = new RadioFrameBuffer({
            maxFrames,
            probe: async () => {},
            log: () => {},
            ingest: async (bytes, ch, at) => {
              if (failures.length > 0 && okSinceAttempt >= failures[0]) {
                failures.shift();
                okSinceAttempt = 0;
                throw connErr();
              }
              okSinceAttempt++;
              ingested.push({ id: idOf(bytes), at: at.getTime(), ch });
            },
          });

          for (let i = 0; i < count; i++) b.push(bytesOf(i), new Date(1_000 + i));
          b.stop();

          // Retry flushes until the buffer drains; each failed flush must keep the remainder.
          let guard = 0;
          while (b.size > 0 && guard++ < 100) {
            const before = b.size;
            const n = await b.flush();
            expect(b.size).toBe(before - n);
          }
          b.stop();

          const kept = Math.min(count, maxFrames);
          const expected = Array.from({ length: kept }, (_, i) => count - kept + i);
          expect(ingested.map((f) => f.id)).toEqual(expected); // order, exactly once, newest kept
          expect(ingested.every((f) => f.ch === "RADIO")).toBe(true);
          expect(ingested.every((f) => f.at === 1_000 + f.id)).toBe(true); // original receivedAt
          expect(b.size).toBe(0);
          expect(b.degraded).toBe(false);
        },
      ),
      { numRuns: 200 },
    );
  }, 30_000); // property run takes 2-4 s alone; parallel workers can exceed the 5 s default
});
