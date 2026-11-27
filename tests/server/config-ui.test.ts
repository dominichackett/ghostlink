import { describe, expect, it } from "vitest";
import { uiPublicConfig, validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";

const clone = (): SystemConfig => structuredClone(systemConfig) as SystemConfig;

describe("ui config block (Req 45.4, 47.3, 48.3)", () => {
  it("has the default values and validates", () => {
    expect(systemConfig.ui).toMatchObject({
      sunriseLocal: "06:00",
      sunsetLocal: "18:30",
      toNightBelowLux: 10,
      toDayAboveLux: 50,
      themeHoldSec: 5,
      driverVibrationDefault: true,
    });
    expect(Object.keys(systemConfig.ui.statusLabels)).toHaveLength(8);
    expect(validateConfig(clone()).valid).toBe(true);
  });

  it("rejects a missing or blank status label", () => {
    const missing = clone();
    delete (missing.ui.statusLabels as Partial<Record<string, string>>).EN_ROUTE;
    expect(validateConfig(missing).valid).toBe(false);
    const blank = clone();
    blank.ui.statusLabels.LOADED = " ";
    expect(validateConfig(blank).valid).toBe(false);
  });

  it("rejects sunrise or sunset that is not HH:mm", () => {
    for (const bad of ["6:00", "24:00", "06:60", "0600", "noon"]) {
      const a = clone();
      a.ui.sunriseLocal = bad;
      expect(validateConfig(a).valid).toBe(false);
      const b = clone();
      b.ui.sunsetLocal = bad;
      expect(validateConfig(b).valid).toBe(false);
    }
  });

  it("requires toNightBelowLux below toDayAboveLux", () => {
    for (const [night, day] of [[50, 50], [60, 50]]) {
      const c = clone();
      c.ui.toNightBelowLux = night;
      c.ui.toDayAboveLux = day;
      expect(validateConfig(c).valid).toBe(false);
    }
  });

  it("rejects more than four dump vehicle classes", () => {
    const c = clone();
    for (let i = 1; i <= 4; i++) c.vehicleClasses[`DUMP_${i}`] = { kind: "DUMP", nominalTons: 20, minTons: 5, maxTons: 30 };
    // DUMP_TRUCK plus four more is five.
    expect(validateConfig(c).valid).toBe(false);
    delete c.vehicleClasses.DUMP_4;
    expect(validateConfig(c).valid).toBe(true);
  });

  it("includes the ui block in the public config subset", () => {
    expect(uiPublicConfig(systemConfig).ui).toEqual(systemConfig.ui);
  });
});
