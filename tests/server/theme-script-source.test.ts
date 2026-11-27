// Theme script of the root layout (ghostlink-admin-maps Req 13.9, task 11.4).
import { afterEach, describe, expect, it } from "vitest";
import { testConfig } from "../fixtures/test-config";
import { initServices, resetServices } from "../../src/server/container";
import { themeScriptForRequest } from "../../src/server/theme-script-source";
import { FleetState, operationalDayOffset } from "../../src/dashboard/fleet-state";
import type { SnapshotMessage } from "../../src/server/sync/messages";

afterEach(() => resetServices());

const fallback = () => ({ sunriseLocal: "05:15", sunsetLocal: "19:45" });

describe("themeScriptForRequest", () => {
  it("builds the script from the active configuration", () => {
    const script = themeScriptForRequest({ active: () => ({ sunriseLocal: "06:20", sunsetLocal: "18:10" }), fallback });
    expect(script).toContain('"rise":"06:20"');
    expect(script).toContain('"set":"18:10"');
  });

  it("uses the bootstrap values when no configuration is active, as during next build", () => {
    const script = themeScriptForRequest({ active: () => { throw new Error("Services not initialised"); }, fallback });
    expect(script).toContain('"rise":"05:15"');
    expect(script).toContain('"set":"19:45"');
  });

  it("does not throw without services and returns a script", () => {
    resetServices();
    expect(themeScriptForRequest()).toMatch(/"rise":"\d\d:\d\d","set":"\d\d:\d\d"/);
  });

  it("follows a configuration change on the next request", async () => {
    const services = await initServices({ configOptions: { loader: async () => testConfig } });
    expect(themeScriptForRequest()).toContain(`"rise":"${testConfig.ui.sunriseLocal}"`);
    const changed = structuredClone(testConfig) as typeof testConfig & { ui: { sunriseLocal: string; sunsetLocal: string } };
    changed.ui = { ...changed.ui, sunriseLocal: "04:45", sunsetLocal: "20:15" };
    await services.config.activate(changed as never, 3, "SNAPSHOT");
    const script = themeScriptForRequest();
    expect(script).toContain('"rise":"04:45"');
    expect(script).toContain('"set":"20:15"');
  });
});

describe("FleetState operational day offset (Req 13.15)", () => {
  const base = (over: object = {}): SnapshotMessage => ({
    type: "snapshot", configVersion: 1, fleet: [], inventory: [], alerts: [], tickets: [], hydration: [], tonnageToday: [], pours: [],
    returnedConcrete: [], demurrage: [], volumeSummaryToday: { pouredTenths: 0 },
    counts: { statusFrames: { RADIO: 0, INTERNET: 0 }, beacons: { RADIO: 0, INTERNET: 0 }, acks: { RADIO: 0, INTERNET: 0 }, validStatusFrames: 0, discards: 0 },
    ...over,
  } as SnapshotMessage);

  it("takes the offset from the snapshot message and holds none before one arrives", () => {
    const s = new FleetState({ now: () => 0 });
    expect(s.getSnapshot().operationalDayOffsetMinutes).toBeNull();
    s.applySnapshot(base({ operationalDayOffsetMinutes: -240 }));
    expect(s.getSnapshot().operationalDayOffsetMinutes).toBe(-240);
  });

  it("holds no Seed File value or built-in default when the snapshot has no offset", () => {
    const s = new FleetState({ now: () => 0 });
    s.applySnapshot(base());
    expect(s.getSnapshot().operationalDayOffsetMinutes).toBeNull();
  });

  it("operationalDayOffset uses the snapshot's offset, else the Config Client's (Req 39.5)", () => {
    const config = { operationalDayOffsetMinutes: -240 };
    expect(operationalDayOffset({ operationalDayOffsetMinutes: 0 }, config)).toBe(0);
    expect(operationalDayOffset({ operationalDayOffsetMinutes: -300 }, config)).toBe(-300);
    expect(operationalDayOffset({ operationalDayOffsetMinutes: null }, config)).toBe(-240);
  });
});
