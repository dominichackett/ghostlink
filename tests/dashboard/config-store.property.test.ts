// Feature: ghostlink-admin-maps, Property 17: Config client version never regresses
// **Validates: Requirements 13.5, 13.6**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { PublicConfig } from "../../config/public-config";
import { INITIAL_CONFIG_STATE, reduceConfig, type ConfigEvent, type ConfigState } from "../../src/dashboard/config/config-store";
import { testPublicConfig } from "../fixtures/test-public-config";

const configAt = (version: number, marker: number): PublicConfig => ({
  ...testPublicConfig,
  version,
  // `marker` makes two answers of the same version distinguishable by identity and by content.
  ui: { ...testPublicConfig.ui, sunriseLocal: `0${marker % 10}:00` },
});

const eventArb: fc.Arbitrary<ConfigEvent> = fc.oneof(
  fc.record({ version: fc.integer({ min: 0, max: 12 }), marker: fc.nat(99) }).map(({ version, marker }): ConfigEvent => ({ type: "fetched", config: configAt(version, marker) })),
  fc.constant<ConfigEvent>({ type: "failed" }),
);

describe("Property 17: Config client version never regresses", () => {
  it("holds a non-decreasing version, and a failure leaves the held configuration as it was", () => {
    fc.assert(
      fc.property(fc.array(eventArb, { maxLength: 40 }), (events) => {
        let state: ConfigState = INITIAL_CONFIG_STATE;
        let best: PublicConfig | null = null; // the first answer that reached the highest version so far
        for (const event of events) {
          const before = state;
          state = reduceConfig(state, event);
          if (event.type === "fetched" && (best === null || event.config.version > best.version)) best = event.config;
          // The version never regresses.
          if (before.config) {
            expect(state.config).not.toBeNull();
            expect(state.config!.version).toBeGreaterThanOrEqual(before.config.version);
          }
          // After a failure the store still holds the configuration it held, and keeps `ready`.
          if (event.type === "failed" && before.config) {
            expect(state.config).toBe(before.config);
            expect(state.status).toBe("ready");
          }
          // What is held is the first answer of the highest version seen, never a lower or a later duplicate one.
          expect(state.config).toBe(best);
        }
      }),
      { numRuns: 200 },
    );
  });

  it("reports error only while nothing has ever been loaded", () => {
    fc.assert(
      fc.property(fc.array(eventArb, { maxLength: 30 }), (events) => {
        let state: ConfigState = INITIAL_CONFIG_STATE;
        for (const event of events) {
          state = reduceConfig(state, event);
          if (state.status === "error") expect(state.config).toBeNull();
          if (state.config) expect(state.status).toBe("ready");
        }
      }),
      { numRuns: 200 },
    );
  });
});
