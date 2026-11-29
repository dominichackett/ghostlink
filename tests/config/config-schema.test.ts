// Unit tests for the extended validateConfig (Req 4.9, 4.10).
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";

const base = (): SystemConfig => structuredClone(systemConfig) as SystemConfig;

function errorsOf(mutate: (c: SystemConfig) => void): string[] {
  const c = base();
  mutate(c);
  const r = validateConfig(c);
  return r.valid ? [] : r.errors;
}

describe("validateConfig: seed file", () => {
  it("accepts the Seed File, including TEF-5690 and every haul volume and rate in it", () => {
    expect(validateConfig(base()).valid).toBe(true);
  });
});

describe("validateConfig: call sign pattern (Req 5.1)", () => {
  it("accepts 1 and 8 characters of A-Z, 0-9 and hyphen", () => {
    expect(errorsOf((c) => { c.callSigns["A"] = { vehicleClass: "DUMP_TRUCK" }; })).toEqual([]);
    expect(errorsOf((c) => { c.callSigns["AB-12345"] = { vehicleClass: "DUMP_TRUCK" }; })).toEqual([]);
  });
  it.each(["", "ABCDEFGHI", "dump-01", "DUMP 01", "DUMP_01"])("rejects %j", (sign) => {
    expect(errorsOf((c) => { c.callSigns[sign] = { vehicleClass: "DUMP_TRUCK" }; }).join("\n")).toContain("callSigns.");
  });
});

describe("validateConfig: site names and coordinates (Req 4.9, 4.10)", () => {
  it("rejects a Saved Pour Site name that clashes with another site ignoring case", () => {
    const e = errorsOf((c) => { c.savedSites["POUR_A"] = { name: "block plant", lat: 10.5, lon: -61.4 }; });
    expect(e.join("\n")).toContain("duplicates");
  });
  it("rejects two Saved Pour Sites whose names differ only by case", () => {
    const e = errorsOf((c) => {
      c.savedSites["POUR_A"] = { name: "Chaguanas", lat: 10.5, lon: -61.4 };
      c.savedSites["POUR_B"] = { name: "CHAGUANAS", lat: 10.5, lon: -61.4 };
    });
    expect(e.join("\n")).toContain("duplicates");
  });
  it("accepts a name of 64 characters and rejects 65 or empty", () => {
    const ok = (name: string) => errorsOf((c) => { c.savedSites["POUR_A"] = { name, lat: 10.5, lon: -61.4 }; });
    expect(ok("x".repeat(64))).toEqual([]);
    expect(ok("x".repeat(65)).join("\n")).toContain("name must be");
    expect(ok("").join("\n")).toContain("name must be");
  });
  it("rejects coordinates outside the valid or Map Bounds range", () => {
    const at = (lat: number, lon: number) =>
      errorsOf((c) => { c.savedSites["POUR_A"] = { name: "Pour A", lat, lon }; });
    expect(at(10.03, -61.95)).toEqual([]);
    expect(at(10.85, -60.89)).toEqual([]);
    expect(at(10.86, -61.4).join("\n")).toContain("outside map.bounds");
    expect(at(95, -61.4).join("\n")).toContain("lat must be");
    expect(at(10.5, -200).join("\n")).toContain("lon must be");
    expect(at(Number.NaN, -61.4).join("\n")).toContain("lat must be");
  });
});

describe("validateConfig: Map Bounds ordering (Req 7.9)", () => {
  it("accepts west < east and south < north", () => {
    expect(errorsOf((c) => { c.map.bounds = { west: -62, south: 10, east: -61, north: 11 }; })).toEqual([]);
  });
  it("rejects west equal to east and south above north", () => {
    expect(errorsOf((c) => { c.map.bounds = { west: -61, south: 10, east: -61, north: 11 }; }).join("\n")).toContain("west must be less");
    expect(errorsOf((c) => { c.map.bounds = { west: -62, south: 11, east: -61, north: 10 }; }).join("\n")).toContain("south must be less");
  });
});

describe("validateConfig: Saved Pour Site code (Req 4.9)", () => {
  const withCode = (code: string) =>
    errorsOf((c) => { c.savedSites[code] = { name: "Pour A", lat: 10.5, lon: -61.4 }; });
  it("accepts 1 and 32 characters of A-Z, 0-9 and underscore", () => {
    expect(withCode("A")).toEqual([]);
    expect(withCode("A".repeat(32))).toEqual([]);
    expect(withCode("POUR_1")).toEqual([]);
  });
  it.each(["", "A".repeat(33), "pour_1", "POUR-1", "POUR 1"])("rejects %j", (code) => {
    expect(withCode(code).join("\n")).toContain("savedSites.");
  });
  it("rejects a code already used by a protocol site", () => {
    expect(withCode("BLOCK_PLANT").join("\n")).toContain("already used");
  });
  it("does not mistake a site code such as PIN for a credential key", () => {
    expect(withCode("PIN")).toEqual([]);
  });
});

describe("validateConfig: Return Reason label (Req 6.1)", () => {
  const withLabel = (label: string) =>
    errorsOf((c) => { c.pour.returnReasons[0] = { ...c.pour.returnReasons[0], label }; });
  it("accepts 1 and 32 characters", () => {
    expect(withLabel("x")).toEqual([]);
    expect(withLabel("x".repeat(32))).toEqual([]);
  });
  it("rejects 0 and 33 characters", () => {
    expect(withLabel("").join("\n")).toContain("label must be");
    expect(withLabel("x".repeat(33)).join("\n")).toContain("label must be");
  });
});

describe("validateConfig: credential key names (Req 13.9)", () => {
  it.each(["pin", "adminPin", "setupCode", "salt", "password", "passwordHash", "sessionToken"])(
    "rejects a %s key",
    (key) => {
      const e = errorsOf((c) => { (c as unknown as Record<string, unknown>)[key] = "x"; });
      expect(e.join("\n")).toContain(`credential key not allowed in config: ${key}`);
    },
  );
  it("rejects a nested credential key", () => {
    const e = errorsOf((c) => { (c.db as unknown as Record<string, unknown>)["adminPin"] = "x"; });
    expect(e.join("\n")).toContain("db.adminPin");
  });
});

describe("validateConfig: haul volume, volume and rate granularity", () => {
  it("accepts multiples of 0.1 including floating-point noise", () => {
    expect(errorsOf((c) => { c.vehicleClasses.DUMP_TRUCK.nominalTons = 0.1 + 0.2 + 19.7; })).toEqual([]);
    expect(errorsOf((c) => { c.callSigns["DUMP-01"] = { vehicleClass: "DUMP_TRUCK", nominalTons: 20.1 }; })).toEqual([]);
    expect(errorsOf((c) => { c.tickets.maxVolumeM3 = 0.30000000000000004; })).toEqual([]);
    expect(errorsOf((c) => { c.pour.volumeToleranceM3 = 0.7; })).toEqual([]);
  });
  it("rejects haul volume and volume that are not multiples of 0.1", () => {
    expect(errorsOf((c) => { c.vehicleClasses.DUMP_TRUCK.nominalTons = 20.05; }).join("\n")).toContain("multiple of 0.1");
    expect(errorsOf((c) => { c.callSigns["DUMP-01"] = { vehicleClass: "DUMP_TRUCK", nominalTons: 20.25 }; }).join("\n")).toContain("multiple of 0.1");
    expect(errorsOf((c) => { c.tickets.maxVolumeM3 = 12.05; }).join("\n")).toContain("multiple of 0.1");
    expect(errorsOf((c) => { c.pour.volumeToleranceM3 = 0.55; }).join("\n")).toContain("multiple of 0.1");
  });
  it("accepts multiples of 0.01 and rejects others for rates", () => {
    expect(errorsOf((c) => { c.loadingSites.TAPANA_QTZ.ratePerMinuteTTD = 0.07; })).toEqual([]);
    expect(errorsOf((c) => { c.loadingSites.TAPANA_QTZ.ratePerMinuteTTD = 5.1 + 0.2; })).toEqual([]);
    expect(errorsOf((c) => { c.loadingSites.TAPANA_QTZ.ratePerMinuteTTD = 5.005; }).join("\n")).toContain("multiple of 0.01");
    expect(errorsOf((c) => { c.pour.siteRatePerMinuteTTD = 2.505; }).join("\n")).toContain("multiple of 0.01");
  });
});
