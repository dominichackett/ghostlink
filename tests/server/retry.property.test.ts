import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { backoffSchedule, withBackoff } from "../../src/server/db/retry";

const optsArb = fc
  .tuple(fc.integer({ min: 0, max: 5_000 }), fc.integer({ min: 0, max: 60_000 }), fc.integer({ min: 1, max: 12 }))
  .map(([initialDelayMs, extra, maxAttempts]) => ({
    initialDelayMs,
    maxDelayMs: initialDelayMs + extra,
    maxAttempts,
  }));

describe("retry backoff", () => {
  // Feature: radio-kiro, Property 38: Connection retry backoff
  // **Validates: Requirements 14.12**
  it("Feature: radio-kiro, Property 38: Connection retry backoff", () => {
    fc.assert(
      fc.property(optsArb, (opts) => {
        const delays = backoffSchedule(opts);
        expect(delays.length).toBeLessThanOrEqual(opts.maxAttempts);
        for (const d of delays) {
          expect(d).toBeGreaterThanOrEqual(opts.initialDelayMs);
          expect(d).toBeLessThanOrEqual(opts.maxDelayMs);
        }
        for (let i = 1; i < delays.length; i++) expect(delays[i]).toBeGreaterThanOrEqual(delays[i - 1]);
      }),
      { numRuns: 200 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("withBackoff makes at most maxAttempts tries and sleeps the schedule", async () => {
    await fc.assert(
      fc.asyncProperty(optsArb, async (opts) => {
        const slept: number[] = [];
        let tries = 0;
        await expect(
          withBackoff(
            async () => {
              tries++;
              throw new Error("down");
            },
            opts,
            { sleep: async (ms) => void slept.push(ms) },
          ),
        ).rejects.toThrow("down");
        expect(tries).toBe(opts.maxAttempts);
        expect(slept).toEqual(backoffSchedule(opts));
      }),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("uses the default 100/1000/3 schedule", () => {
    expect(backoffSchedule({ initialDelayMs: 100, maxDelayMs: 1000, maxAttempts: 3 })).toEqual([100, 200]);
  }, 30_000); // property run; parallel load can exceed the 5 s default
});
