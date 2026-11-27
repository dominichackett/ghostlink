// The only test that may import the Seed File `config/system-config` (ghostlink-admin-maps Req 14.4, 14.5).
// Every other test uses tests/fixtures/test-config.ts. This one checks the Seed File itself.
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { systemConfig } from "../../config/system-config";
import { ConfigProvider } from "../../src/server/config-provider";
import { bootstrapSettings, seedConfig } from "../../src/server/config/config-seed";
import { ConfigService } from "../../src/server/config/config-service";
import { MemoryConfigRepo } from "../../src/server/config/memory-config-repo";
import { toRows } from "../../src/server/config/config-rows";
import { testConfig } from "../fixtures/test-config";

describe("Seed File", () => {
  it("passes validateConfig (Req 14.5)", () => {
    const result = validateConfig(structuredClone(systemConfig) as SystemConfig);
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it("uses call sign names that the Fixture Configuration does not (Req 14.2)", () => {
    const seedSigns = Object.keys(systemConfig.callSigns);
    for (const sign of Object.keys(testConfig.callSigns)) expect(seedSigns).not.toContain(sign);
  });

  it("seedConfig() returns a validated copy, not the file object", async () => {
    const result = await seedConfig();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.config).toEqual(systemConfig);
      expect(result.config).not.toBe(systemConfig);
    }
  });

  it("bootstrapSettings() returns the db block of the Seed File", () => {
    expect(bootstrapSettings()).toEqual(systemConfig.db);
  });

  it("ConfigProvider without a loader starts from the Seed File", async () => {
    const provider = new ConfigProvider({ snapshotPath: null });
    const cfg = await provider.start();
    provider.stop();
    expect(provider.source()).toBe("SEED_FILE");
    expect(cfg.pour.volumeToleranceM3).toBe(systemConfig.pour.volumeToleranceM3);
  });
});

describe("seeding an empty database from the Seed File (Req 14.5)", () => {
  it("writes every Configuration Part once, as version 1 with one SEED audit entry", async () => {
    const repo = new MemoryConfigRepo();
    const events: string[] = [];
    const logEvent = (e: { kind: string }): void => void events.push(e.kind);
    const service = new ConfigService({
      repo,
      bootstrap: bootstrapSettings(),
      seedSource: () => seedConfig(logEvent),
      logEvent,
    });

    const first = await service.loadOrSeed();
    expect(first).toMatchObject({ ok: true, seeded: true, version: 1 });
    expect(events).toEqual([]);

    const rows = (await repo.readRows())!;
    const expected = toRows(systemConfig as SystemConfig);
    // Every part is written. Parts that hold entries in the Seed File have rows, and the singletons are present.
    expect(rows).toEqual(expected);
    expect(rows.vehicleClasses.length).toBe(Object.keys(systemConfig.vehicleClasses).length);
    expect(rows.callSigns.map((r) => r.callSign).sort()).toEqual(Object.keys(systemConfig.callSigns).sort());
    expect(rows.sites.length).toBe(Object.keys(systemConfig.sites).length + Object.keys(systemConfig.savedSites).length);
    expect(rows.loadingSites.length).toBe(Object.keys(systemConfig.loadingSites).length);
    expect(rows.lowStock.length).toBe(Object.keys(systemConfig.lowStockTons).length * 2);
    expect(rows.returnReasons.length).toBe(systemConfig.pour.returnReasons.length);
    expect(rows.statusLabels.length).toBe(Object.keys(systemConfig.ui.statusLabels).length);
    for (const singleton of [rows.hydration, rows.transport, rows.beacon, rows.tickets, rows.pour, rows.theme, rows.server, rows.map]) {
      expect(singleton).toBeDefined();
    }

    const meta = await repo.readMeta();
    expect(meta).toMatchObject({ seeded: true, version: 1 });
    const audit = await repo.readAudit();
    expect(audit.filter((a) => a.action === "SEED")).toHaveLength(1);

    const second = await service.loadOrSeed();
    expect(second).toMatchObject({ ok: true, seeded: false, version: 1 });
    expect((await repo.readAudit()).filter((a) => a.action === "SEED")).toHaveLength(1);
  });
});
