import { afterEach, describe, expect, it } from "vitest";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { getServices, initServices, resetServices } from "../../src/server/container";

const configOptions = { loader: async () => systemConfig };

describe("service container (Req 7.1, 14.15, 14.17)", () => {
  afterEach(() => resetServices());

  it("getServices throws before init", () => {
    expect(() => getServices()).toThrow();
  });

  it("is a singleton stored on globalThis.__ghostlink", async () => {
    const a = await initServices({ configOptions });
    const b = await initServices({ configOptions });
    expect(b).toBe(a);
    expect(globalThis.__ghostlink).toBe(a);
    expect(getServices()).toBe(a);
  });

  it("runs hooks once, in order, on first pool connect", async () => {
    const calls: string[] = [];
    const s = await initServices({
      configOptions,
      runMigrations: () => void calls.push("migrate"),
      startSchedulers: () => void calls.push("schedulers"),
    });
    s.onFirstConnect(() => void calls.push("extra"));
    expect(calls).toEqual([]);
    await s.notifyPoolConnected();
    await s.notifyPoolConnected();
    expect(calls).toEqual(["migrate", "schedulers", "extra"]);
  });
});
