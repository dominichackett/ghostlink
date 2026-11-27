import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { arbConfig, testConfig } from "../fixtures/test-config";

// Req 14.1-14.3, 14.6.

function isDeeplyFrozen(value: unknown): boolean {
  if (value === null || typeof value !== "object") return true;
  return Object.isFrozen(value) && Object.values(value as Record<string, unknown>).every(isDeeplyFrozen);
}

describe("Fixture Configuration", () => {
  it("passes validateConfig (Req 14.3)", () => {
    const result = validateConfig(structuredClone(testConfig));
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it("is deeply frozen, so a test that mutates it throws (Req 14.1)", () => {
    expect(isDeeplyFrozen(testConfig)).toBe(true);
    expect(() => {
      (testConfig.callSigns as Record<string, unknown>)["NEW-1"] = { vehicleClass: "DUMP_TRUCK" };
    }).toThrow(TypeError);
    expect(() => {
      testConfig.pour.returnReasons.push({ code: 0x20, name: "X", label: "X" });
    }).toThrow(TypeError);
  });

  it("has at least one entry in every Configuration Part (Req 14.2)", () => {
    const c = testConfig;
    expect(Object.keys(c.vehicleClasses).length).toBeGreaterThan(0);
    expect(Object.keys(c.callSigns).length).toBeGreaterThan(0);
    expect(Object.keys(c.sites).length).toBeGreaterThan(0);
    expect(Object.keys(c.savedSites).length).toBeGreaterThan(0);
    expect(Object.keys(c.loadingSites).length).toBeGreaterThan(0);
    expect(Object.keys(c.lowStockTons).length).toBeGreaterThan(0);
    expect(c.pour.returnReasons.length).toBeGreaterThan(0);
    expect(Object.keys(c.ui.statusLabels).length).toBeGreaterThan(0);
    for (const part of [c.hydration, c.transport, c.beacon, c.tickets, c.pour, c.ui, c.server, c.map.bounds]) {
      expect(Object.keys(part).length).toBeGreaterThan(0);
    }
  });

  it("has a dump class and a ready-mix class, each with a call sign", () => {
    const classes: SystemConfig["vehicleClasses"] = testConfig.vehicleClasses;
    const kinds = new Set(Object.values(testConfig.callSigns).map((s) => classes[s.vehicleClass]?.kind));
    expect(kinds).toEqual(new Set(["DUMP", "READY_MIX"]));
  });

  // Feature: ghostlink-admin-maps, Req 14.6: arbConfig yields only valid configurations
  it("arbConfig generates configurations that pass validateConfig", () => {
    fc.assert(
      fc.property(arbConfig, (cfg) => {
        expect(validateConfig(cfg).valid).toBe(true);
      }),
      { numRuns: 100 },
    );
  }, 60_000);
});
