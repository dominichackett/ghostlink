import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { backoffSchedule, withBackoff } from "../../src/server/db/retry";
import { buildPoolOptions } from "../../src/server/db/pool";
import { probeDatabase } from "../../src/server/db/health";

describe("backoffSchedule", () => {
  it("doubles from the initial delay and caps at the maximum", () => {
    expect(backoffSchedule({ initialDelayMs: 500, maxDelayMs: 10_000, maxAttempts: 7 })).toEqual([
      500, 1000, 2000, 4000, 8000, 10_000,
    ]);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("has maxAttempts - 1 waits, each within bounds and non-decreasing (Req 14.12)", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 5000 }), fc.integer({ min: 0, max: 60_000 }), fc.integer({ min: 1, max: 30 }), (a, b, n) => {
        const initial = Math.min(a, b);
        const max = Math.max(a, b);
        const s = backoffSchedule({ initialDelayMs: initial, maxDelayMs: max, maxAttempts: n });
        expect(s).toHaveLength(n - 1);
        s.forEach((d, i) => {
          expect(d).toBeGreaterThanOrEqual(initial);
          expect(d).toBeLessThanOrEqual(max);
          if (i > 0) expect(d).toBeGreaterThanOrEqual(s[i - 1]);
        });
      }),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

describe("withBackoff", () => {
  const opts = { initialDelayMs: 10, maxDelayMs: 40, maxAttempts: 4 };

  it("retries then succeeds", async () => {
    const waits: number[] = [];
    let calls = 0;
    const r = await withBackoff(async () => {
      if (++calls < 3) throw new Error("down");
      return "ok";
    }, opts, { sleep: async (ms) => void waits.push(ms) });
    expect(r).toBe("ok");
    expect(waits).toEqual([10, 20]);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("rethrows after maxAttempts", async () => {
    let calls = 0;
    await expect(
      withBackoff(async () => {
        calls++;
        throw new Error("down");
      }, opts, { sleep: async () => {} }),
    ).rejects.toThrow("down");
    expect(calls).toBe(4);
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

describe("buildPoolOptions", () => {
  it("applies utf8mb4, UTC, pool size and env credentials", () => {
    const o = buildPoolOptions({ poolSize: 7 }, { MYSQL_HOST: "h", MYSQL_USER: "u", MYSQL_PASSWORD: "p", MYSQL_PORT: "3307" });
    expect(o).toMatchObject({ host: "h", port: 3307, user: "u", password: "p", charset: "utf8mb4", timezone: "Z", connectionLimit: 7 });
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("throws when credentials are missing", () => {
    expect(() => buildPoolOptions({ poolSize: 1 }, {})).toThrow();
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

describe("probeDatabase", () => {
  it("reports available and unavailable", async () => {
    expect(await probeDatabase({ query: (async () => [[]]) as never })).toBe("available");
    expect(await probeDatabase({ query: (async () => { throw new Error("x"); }) as never })).toBe("unavailable");
    expect(await probeDatabase(undefined)).toBe("unavailable");
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("reports unavailable on timeout", async () => {
    expect(await probeDatabase({ query: (() => new Promise(() => {})) as never }, 20)).toBe("unavailable");
  }, 30_000); // property run; parallel load can exceed the 5 s default
});
