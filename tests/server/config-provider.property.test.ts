import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { seedConfig } from "../../src/server/config/config-seed";
import { ConfigProvider, type ConfigEvent, type ConfigSource } from "../../src/server/config-provider";

// Feature: ghostlink-admin-maps, Property 2: Invalid candidate never replaces a valid active configuration
// **Validates: Requirements 3.3**

const seedResult = await seedConfig();
if (!seedResult.ok) throw new Error("Seed File is invalid");
const seed: SystemConfig = seedResult.config;

/** Valid configurations: the seed with a few independent valid edits. */
const validArb: fc.Arbitrary<SystemConfig> = fc
  .record({
    toleranceTenths: fc.integer({ min: 0, max: 50 }),
    fragment: fc.integer({ min: 16, max: 248 }),
    notes: fc.integer({ min: 0, max: 255 }),
    freeMinutes: fc.integer({ min: 0, max: 240 }),
  })
  .map(({ toleranceTenths, fragment, notes, freeMinutes }) => {
    const c = structuredClone(seed);
    c.pour.volumeToleranceM3 = toleranceTenths / 10;
    c.tickets.fragmentSizeBytes = fragment;
    c.tickets.notesMaxBytes = notes;
    c.pour.siteFreeMinutes = freeMinutes;
    return c;
  });

/** One rule broken per candidate, each a rule of `validateConfig`. */
const breakArb: fc.Arbitrary<(c: SystemConfig) => void> = fc.oneof(
  fc.integer({ min: -248, max: 15 }).map((n) => (c: SystemConfig) => void (c.tickets.fragmentSizeBytes = n)),
  fc.integer({ min: 249, max: 10_000 }).map((n) => (c: SystemConfig) => void (c.tickets.fragmentSizeBytes = n)),
  fc.integer({ min: 256, max: 10_000 }).map((n) => (c: SystemConfig) => void (c.tickets.notesMaxBytes = n)),
  fc.integer({ min: 1, max: 1000 }).map((n) => (c: SystemConfig) => void (c.pour.volumeToleranceM3 = -n / 10)),
  fc.integer({ min: 1, max: 1000 }).map((n) => (c: SystemConfig) => void (c.pour.siteFreeMinutes = -n)),
  fc.constant((c: SystemConfig) => void c.pour.returnReasons.push({ ...c.pour.returnReasons[0]!, code: 0 })),
  fc.constantFrom("password", "adminPin", "sessionToken").map((k) => (c: SystemConfig) => {
    (c.server as unknown as Record<string, unknown>)[k] = "x";
  }),
);

const sourceArb = fc.constantFrom<ConfigSource>("DATABASE", "SNAPSHOT", "SEED_FILE");

describe("Feature: ghostlink-admin-maps, Property 2: Invalid candidate never replaces a valid active configuration", () => {
  it("keeps A active, keeps its version and source, and reports the failure", async () => {
    await fc.assert(
      fc.asyncProperty(
        validArb, fc.integer({ min: 1, max: 1_000_000 }), validArb, breakArb, sourceArb, fc.integer({ min: 0, max: 2_000_000 }),
        async (a, versionA, b0, breakIt, sourceB, versionB) => {
          const b = structuredClone(b0);
          breakIt(b);
          fc.pre(!validateConfig(b).valid);

          const events: ConfigEvent[] = [];
          const p = new ConfigProvider({ snapshotPath: null, loader: async () => seed, onEvent: (e) => void events.push(e) });
          await p.start();
          expect(await p.activate(a, versionA, "DATABASE")).toBe(true);
          const active = p.get();
          let notified = 0;
          p.subscribe(() => void (notified += 1));

          expect(await p.activate(b, versionB, sourceB)).toBe(false);

          expect(p.get()).toBe(active); // the same object: no swap happened
          expect(p.version()).toBe(versionA);
          expect(p.source()).toBe("DATABASE");
          expect(notified).toBe(0);
          expect(p.lastFailure()?.errors.length).toBeGreaterThan(0);
          expect(events.at(-1)?.type).toBe("CONFIG_RELOAD_FAILED");
          p.stop();
        },
      ),
      { numRuns: 100 },
    );
  });
});
