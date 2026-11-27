import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { isPublicConfig, toPublicConfig } from "../../config/public-config";
import { testConfig as systemConfig } from "../fixtures/test-config";

// Feature: ghostlink-admin-maps, public config shape (Req 13.1, 13.15)
const resolved = (() => {
  const r = validateConfig(systemConfig);
  if (!r.valid) throw new Error(r.errors.join("; "));
  return r.config;
})();
const meta = { version: 7, source: "DATABASE" as const };

describe("toPublicConfig", () => {
  const pub = toPublicConfig(resolved, meta);

  it("includes every documented block and the meta", () => {
    for (const k of [
      "version", "source", "callSigns", "vehicleClasses", "sites", "savedSites", "loadingSites", "lowStockTons",
      "hydration", "transport", "beacon", "tickets", "pour", "map", "operationalDayOffsetMinutes", "ui",
    ]) {
      expect(pub).toHaveProperty(k);
    }
    expect(pub.version).toBe(7);
    expect(pub.source).toBe("DATABASE");
    expect(pub.operationalDayOffsetMinutes).toBe(systemConfig.server.operationalDayOffsetMinutes);
    expect(pub.map.bounds).toEqual(systemConfig.map.bounds);
    expect(isPublicConfig(pub)).toBe(true);
  });

  it("keeps the retired flag on call signs and return reasons", () => {
    const cfg: SystemConfig = structuredClone(systemConfig);
    const [first, second] = Object.keys(cfg.callSigns);
    cfg.callSigns[first].retired = true;
    cfg.pour.returnReasons[0].retired = true;
    const out = toPublicConfig(cfg, meta);
    expect(out.callSigns[first].retired).toBe(true);
    expect(out.callSigns[second].retired).toBe(false);
    expect(out.pour.returnReasons[0].retired).toBe(true);
    expect(out.pour.returnReasons[1]?.retired ?? false).toBe(false);
  });

  it("leaves out credentials, database and server settings and the site free time", () => {
    const json = JSON.stringify(pub);
    expect(pub).not.toHaveProperty("db");
    expect(pub).not.toHaveProperty("server");
    expect(pub.pour).not.toHaveProperty("siteFreeMinutes");
    expect(json).not.toMatch(/password|secret|token|salt/i);
  });
});

describe("isPublicConfig", () => {
  it("accepts an older body without the new blocks", () => {
    const old: Record<string, unknown> = { ...toPublicConfig(resolved, meta) };
    for (const k of ["version", "source", "savedSites", "loadingSites", "lowStockTons", "hydration", "map", "operationalDayOffsetMinutes"]) {
      delete old[k];
    }
    expect(isPublicConfig(old)).toBe(true);
  });

  it("rejects non-objects and bodies missing a required block", () => {
    expect(isPublicConfig(null)).toBe(false);
    expect(isPublicConfig("x")).toBe(false);
    const bad: Record<string, unknown> = { ...toPublicConfig(resolved, meta) };
    delete bad.ui;
    expect(isPublicConfig(bad)).toBe(false);
  });
});
