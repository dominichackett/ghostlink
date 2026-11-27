import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { ConfigProvider, readMysqlEnv, type ConfigEvent } from "../../src/server/config-provider";

const clone = (): SystemConfig => structuredClone(systemConfig) as SystemConfig;

describe("validateConfig", () => {
  it("accepts the default config and derives tolerance tenths", () => {
    const r = validateConfig(clone());
    expect(r.valid).toBe(true);
    if (r.valid) expect(r.config.derived.volumeToleranceTenths).toBe(5);
  });

  it("has the expected defaults", () => {
    expect(systemConfig.server).toEqual({ radioBufferMaxFrames: 5000, operationalDayOffsetMinutes: -240 });
    expect(systemConfig.vehicleClasses.READY_MIX.kind).toBe("READY_MIX");
    expect(systemConfig.pour.returnReasons.map((r) => r.code)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("rejects nominal tonnage outside class bounds", () => {
    const c = clone();
    c.vehicleClasses.DUMP_TRUCK.nominalTons = 99;
    expect(validateConfig(c).valid).toBe(false);
  });

  it("rejects fragment size and notes limit out of range", () => {
    for (const patch of [{ fragmentSizeBytes: 15 }, { fragmentSizeBytes: 249 }, { notesMaxBytes: 256 }]) {
      const c = clone();
      Object.assign(c.tickets, patch);
      expect(validateConfig(c).valid).toBe(false);
    }
  });

  it("rejects code 0x00, duplicates and codes above 0xFF", () => {
    for (const code of [0, 1, 256]) {
      const c = clone();
      c.pour.returnReasons.push({ code, name: "X", label: "X" });
      expect(validateConfig(c).valid).toBe(false);
    }
  });

  it("rejects negative tolerance, free time and rate", () => {
    for (const patch of [{ volumeToleranceM3: -0.1 }, { siteFreeMinutes: -1 }, { siteRatePerMinuteTTD: -1 }]) {
      const c = clone();
      Object.assign(c.pour, patch);
      expect(validateConfig(c).valid).toBe(false);
    }
  });

  it("rejects credential keys", () => {
    const c = clone() as SystemConfig & { db: { password?: string } };
    c.db.password = "x";
    expect(validateConfig(c).valid).toBe(false);
  });

  it("rounds tolerance to tenths once", () => {
    const c = clone();
    c.pour.volumeToleranceM3 = 0.1 + 0.2; // 0.30000000000000004 is accepted as 0.3 and derived as 3 tenths
    const r = validateConfig(c);
    expect(r.valid && r.config.derived.volumeToleranceTenths).toBe(3);
  });
});

describe("ConfigProvider", () => {
  it("keeps the previous config when a reload is invalid and logs an event", async () => {
    let next: SystemConfig = clone();
    const events: ConfigEvent[] = [];
    const p = new ConfigProvider({ loader: async () => next, onEvent: (e) => void events.push(e) });
    await p.start();
    p.stop();

    next = clone();
    next.pour.volumeToleranceM3 = 1;
    expect(await p.reload()).toBe(true);
    expect(p.get().derived.volumeToleranceTenths).toBe(10);

    next = clone();
    next.pour.volumeToleranceM3 = -1;
    expect(await p.reload()).toBe(false);
    expect(p.get().derived.volumeToleranceTenths).toBe(10);
    expect(events.at(-1)?.type).toBe("CONFIG_RELOAD_FAILED");
  });

  it("starts from a loader seed and activates it as SEED_FILE", async () => {
    const p = new ConfigProvider({ snapshotPath: null, loader: async () => clone() });
    const cfg = await p.start();
    p.stop();
    expect(cfg.pour.volumeToleranceM3).toBe(0.5);
    expect(p.source()).toBe("SEED_FILE");
  });
});

describe("readMysqlEnv", () => {
  it("reads from env and defaults the port", () => {
    expect(readMysqlEnv({ MYSQL_HOST: "h", MYSQL_USER: "u", MYSQL_PASSWORD: "p" })).toEqual({
      host: "h",
      port: 3306,
      user: "u",
      password: "p",
    });
    expect(() => readMysqlEnv({})).toThrow();
  });
});
