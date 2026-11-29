import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { MemoryConfigRepo } from "../../src/server/config/memory-config-repo";
import { ConfigProvider } from "../../src/server/config-provider";
import { testConfig, withHaulUnitCutoverAt } from "../fixtures/test-config";

/** Haul Unit Cutover Time on the resolved configuration (haul-cubic-yards Req 2.5, 9.2). */
const seed = (): SystemConfig => structuredClone(testConfig);

describe("Haul Unit Cutover Time (haul-cubic-yards Req 2.5, 9.2)", () => {
  it("MemoryConfigRepo reads undefined until a cutover is set", async () => {
    const repo = new MemoryConfigRepo();
    expect(await repo.readHaulUnitCutoverAt()).toBeUndefined();
    repo.setHaulUnitCutoverAt(1_700_000_000);
    expect(await repo.readHaulUnitCutoverAt()).toBe(1_700_000_000);
  });

  it("validateConfig leaves derived.haulUnitCutoverAt undefined, and the fixture helper sets it on a copy", () => {
    const r = validateConfig(seed());
    if (!r.valid) throw new Error("fixture invalid");
    expect(r.config.derived.haulUnitCutoverAt).toBeUndefined();
    const withCutover = withHaulUnitCutoverAt(r.config, 1_700_000_000);
    expect(withCutover.derived.haulUnitCutoverAt).toBe(1_700_000_000);
    expect(withCutover.derived.volumeToleranceTenths).toBe(r.config.derived.volumeToleranceTenths);
    expect(r.config.derived.haulUnitCutoverAt).toBeUndefined();
  });

  it("the provider attaches the cutover to DATABASE activations only, and keeps it across a later commit", async () => {
    const p = new ConfigProvider({ loader: async () => seed() });
    await p.start();
    expect(p.get().derived.haulUnitCutoverAt).toBeUndefined(); // Seed File source
    expect(await p.activate(seed(), 1, "DATABASE", 1_700_000_000)).toBe(true);
    expect(p.get().derived.haulUnitCutoverAt).toBe(1_700_000_000);
    expect(await p.activate(seed(), 2, "DATABASE")).toBe(true); // an Admin API commit passes no cutover
    expect(p.get().derived.haulUnitCutoverAt).toBe(1_700_000_000);
    expect(await p.activate(seed(), 0, "SNAPSHOT")).toBe(true);
    expect(p.get().derived.haulUnitCutoverAt).toBeUndefined();
  });
});
