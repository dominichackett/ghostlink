// Dashboard Config Client store and the panels that depend on it (ghostlink-admin-maps Req 13.5, 13.6, 13.7, 13.13,
// 13.14, 13.15; tasks 11.1, 11.3, 11.7).
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PublicConfig } from "../../config/public-config";
import { testPublicConfig, readyConfigStore, renderWithConfig } from "../fixtures/test-public-config";
import { ConfigStore, announcedConfigVersion, CONFIG_RETRY_MS, reduceConfig, INITIAL_CONFIG_STATE, type ConfigStoreDeps } from "../../src/dashboard/config/config-store";
import { consoleSlots, type PanelSlotProps } from "../../src/dashboard/console/slots";
import { FleetState } from "../../src/dashboard/fleet-state";
import "../../src/dashboard/panels/register";
import { FramesTab } from "../../src/dashboard/panels/FramesTab";
import { TonnageLog } from "../../src/dashboard/panels/TonnageLog";
import { SyncClient } from "../../src/dashboard/sync-client";
import { StatusCode } from "../../src/protocol/types";
import type { SnapshotMessage } from "../../src/server/sync/messages";

const T0 = Date.parse("2025-03-12T18:32:07.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
const versioned = (version: number, patch: Partial<PublicConfig> = {}): PublicConfig => ({ ...structuredClone(testPublicConfig), ...patch, version });
const flush = async () => {
  for (let i = 0; i < 8; i++) await new Promise<void>((r) => setImmediate(r));
};

/** A store whose fetch answers from a queue of outcomes, with timers the test fires by hand. */
function harness(outcomes: Array<PublicConfig | "fail" | "invalid">, initial?: PublicConfig) {
  const fetched: string[] = [];
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let id = 0;
  const deps: ConfigStoreDeps = {
    fetch: async (url) => {
      fetched.push(url);
      const next = outcomes.shift();
      if (next === undefined || next === "fail") throw new Error("offline");
      return { ok: true, json: async () => (next === "invalid" ? { nope: true } : next) };
    },
    setTimeout: (fn, ms) => {
      timers.set(++id, { fn, ms });
      return id;
    },
    clearTimeout: (h) => void timers.delete(h as number),
  };
  const store = new ConfigStore(deps, initial);
  let notified = 0;
  store.subscribe(() => notified++);
  return {
    store, fetched, timers,
    notified: () => notified,
    fireTimer: async () => {
      const [first] = [...timers];
      if (!first) throw new Error("no timer is pending");
      timers.delete(first[0]);
      first[1].fn();
      await flush();
    },
  };
}

describe("ConfigStore (Req 13.5, 13.6, 13.13, 13.14)", () => {
  it("starts loading, then swaps once to ready", async () => {
    const h = harness([versioned(1)]);
    expect(h.store.getSnapshot()).toEqual({ status: "loading", config: null });
    await h.store.load();
    expect(h.store.getSnapshot().status).toBe("ready");
    expect(h.store.getSnapshot().config?.version).toBe(1);
    expect(h.notified()).toBe(1);
    expect(h.fetched).toEqual(["/api/config"]);
  });

  it("goes to error when the first load fails and retries every 5 s until it works", async () => {
    const h = harness(["fail", "invalid", versioned(2)]);
    await h.store.load();
    expect(h.store.getSnapshot()).toEqual({ status: "error", config: null });
    expect([...h.timers.values()].map((t) => t.ms)).toEqual([CONFIG_RETRY_MS]);
    await h.fireTimer(); // the answer is not a valid config
    expect(h.store.getSnapshot().status).toBe("error");
    expect([...h.timers.values()].map((t) => t.ms)).toEqual([CONFIG_RETRY_MS]);
    await h.fireTimer();
    expect(h.store.getSnapshot()).toMatchObject({ status: "ready", config: { version: 2 } });
    expect(h.timers.size).toBe(0);
  });

  it("keeps the held configuration when a later fetch fails and keeps retrying", async () => {
    const h = harness(["fail", versioned(3)], versioned(2));
    const held = h.store.getSnapshot().config;
    h.store.applyVersion(3);
    await flush();
    expect(h.store.getSnapshot().config).toBe(held);
    expect(h.store.getSnapshot().status).toBe("ready");
    expect(h.timers.size).toBe(1);
    await h.fireTimer();
    expect(h.store.getSnapshot().config?.version).toBe(3);
    expect(h.notified()).toBe(1); // one swap, no flicker through an empty state
  });

  it("ignores an announced version that is not greater than the held one", async () => {
    const h = harness([], versioned(5));
    h.store.applyVersion(5);
    h.store.applyVersion(4);
    h.store.applyVersion(Number.NaN);
    await flush();
    expect(h.fetched).toEqual([]);
  });

  it("loads for a greater version, and for any version while nothing is held", async () => {
    const h = harness([versioned(6), versioned(7)]);
    h.store.applyVersion(0);
    await flush();
    expect(h.store.getSnapshot().config?.version).toBe(6);
    h.store.applyVersion(7);
    await flush();
    expect(h.store.getSnapshot().config?.version).toBe(7);
    expect(h.fetched).toHaveLength(2);
  });

  it("runs one more fetch for a version announced while a fetch is in flight", async () => {
    const h = harness([versioned(1), versioned(2)]);
    const first = h.store.load();
    h.store.applyVersion(2);
    await first;
    await flush();
    expect(h.fetched).toHaveLength(2);
    expect(h.store.getSnapshot().config?.version).toBe(2);
  });

  it("does not replace the held configuration with an older answer", async () => {
    const h = harness([versioned(4)], versioned(5));
    await h.store.load();
    expect(h.store.getSnapshot().config?.version).toBe(5);
    expect(h.notified()).toBe(0);
  });

  it("stop() cancels the retry timer", async () => {
    const h = harness(["fail"]);
    await h.store.load();
    expect(h.timers.size).toBe(1);
    h.store.stop();
    expect(h.timers.size).toBe(0);
  });
});

describe("reduceConfig", () => {
  it("keeps error only for a store that holds nothing", () => {
    expect(reduceConfig(INITIAL_CONFIG_STATE, { type: "failed" })).toEqual({ status: "error", config: null });
    const ready = reduceConfig(INITIAL_CONFIG_STATE, { type: "fetched", config: versioned(1) });
    expect(reduceConfig(ready, { type: "failed" })).toBe(ready);
  });
});

describe("announcedConfigVersion (Req 13.3, 13.4)", () => {
  it("reads the version of a config message and the configVersion of a snapshot", () => {
    expect(announcedConfigVersion({ type: "config", version: 8 })).toBe(8);
    expect(announcedConfigVersion({ type: "snapshot", configVersion: 9 })).toBe(9);
    expect(announcedConfigVersion({ type: "snapshot" })).toBeNull();
    expect(announcedConfigVersion({ type: "frame" })).toBeNull();
  });
});

// --- Panels (Req 13.7, 13.13, 13.14, 13.15) -------------------------------------------------------------------------

const snapshotMessage = (): SnapshotMessage => ({
  type: "snapshot", configVersion: 1, operationalDayOffsetMinutes: -240, fleet: [],
  counts: { statusFrames: { RADIO: 0, INTERNET: 0 }, beacons: { RADIO: 0, INTERNET: 0 }, acks: { RADIO: 0, INTERNET: 0 }, validStatusFrames: 0, discards: 0 },
  pours: [], returnedConcrete: [], demurrage: [], volumeSummaryToday: { pouredTenths: 0 }, alerts: [], tickets: [], hydration: [],
  inventory: [{ plantCode: "BLOCK_PLANT", aggregate: "QUARTZITE", levelTenths: 800, updatedAt: iso(T0) }],
  tonnageToday: [{ id: 7, callSign: "TD-01", sourceCode: 1, destCode: 0x10, aggregate: "QUARTZITE", tonnageTenths: 185, tonnageSource: "ENTERED", scaleTicket: null, corrected: false, ts: iso(T0) }],
});
const slotProps = (over: Partial<PanelSlotProps> = {}): PanelSlotProps => {
  const fleet = new FleetState({ now: () => T0 });
  fleet.applySnapshot(snapshotMessage());
  return { panel: "inventory", client: new SyncClient({ fleet }), snapshot: fleet.getSnapshot(), status: "ready", offline: false, lastUpdateMs: T0, nowMs: T0, ...over };
};
const flat = (out: string) => out.replace(/<[^>]+>/g, " ").replace(/&nbsp;|\u00A0/g, " ").replace(/\s+/g, " ");
const render = (c: ComponentType<never>, props: object, store?: ConfigStore) => flat(renderWithConfig(c, props, store));

// Panel components take their own props. The render helper takes any component, as the other panel tests do.
const asComponent = (c: unknown) => c as ComponentType<never>;
const inventory = asComponent(consoleSlots.get("inventory"));
const volumes = asComponent(consoleSlots.get("volumes"));
const fleetSlot = asComponent(consoleSlots.get("fleet"));
const PANELS: Array<{ name: string; c: ComponentType<never>; over: Partial<PanelSlotProps>; loading: string; error: string }> = [
  { name: "inventory", c: inventory, over: { panel: "inventory" }, loading: "INVENTORY: loading inventory levels.", error: "INVENTORY: levels could not be read." },
  { name: "volumes", c: volumes, over: { panel: "volumes" }, loading: "VOLUMES: loading the daily summary.", error: "VOLUMES: the daily summary could not be read." },
  { name: "fleet", c: fleetSlot, over: { panel: "fleet" }, loading: "FLEET: loading the fleet list.", error: "FLEET: the fleet list could not be read." },
  { name: "tonnage tab", c: asComponent(TonnageLog), over: { panel: "logs", tab: "TONNAGE" }, loading: "TONNAGE: loading the log.", error: "TONNAGE: the log could not be read." },
  { name: "frames tab", c: asComponent(FramesTab), over: { panel: "logs", tab: "FRAMES" }, loading: "FRAMES: loading the log.", error: "FRAMES: the log could not be read." },
];

describe("Dashboard panels with no configuration (Req 13.13, 13.14)", () => {
  for (const p of PANELS) {
    it(`${p.name} shows its loading state with no default values while the config loads, and does not crash`, () => {
      const waiting = harness([]).store; // nothing held, no fetch started
      const out = render(p.c, slotProps(p.over), waiting);
      expect(out).toContain(p.loading);
      expect(out).not.toContain("Block Plant");
    });

    it(`${p.name} shows its loading state outside any provider`, () => {
      const out = flat(renderToStaticMarkup(createElement(p.c as ComponentType<object>, slotProps(p.over))));
      expect(out).toContain(p.loading);
    });

    it(`${p.name} shows its error state with a retry action when the first load failed`, async () => {
      const failed = harness(["fail"]).store;
      await failed.load();
      const out = render(p.c, slotProps(p.over), failed);
      expect(out).toContain(p.error);
      expect(out).toContain(" RETRY"); // the retry button, upper case, after the message
    });
  }

  it("an offline Dashboard with no configuration shows the offline state", async () => {
    const failed = harness(["fail"]).store;
    await failed.load();
    expect(render(inventory, slotProps({ panel: "inventory", offline: true }), failed)).toContain("INVENTORY: no connection to the server.");
  });
});

describe("Dashboard panels follow a configuration swap without a reload (Req 13.7)", () => {
  it("shows the new site name and low-stock mark after the store swaps", async () => {
    const renamed = versioned(2, {
      sites: { ...testPublicConfig.sites, BLOCK_PLANT: { ...testPublicConfig.sites.BLOCK_PLANT, name: "Renamed Block Plant" } },
      lowStockTons: { ...testPublicConfig.lowStockTons, BLOCK_PLANT: { QUARTZITE: 5, LIMESTONE: 5 } },
    });
    const h = harness([renamed], testPublicConfig);
    const props = slotProps({ panel: "inventory" });
    const before = render(inventory, props, h.store);
    expect(before).toContain("Block Plant");
    expect(before).toContain("LOW"); // 80.0 t is below the fixture threshold
    h.store.applyVersion(2);
    await flush();
    const after = render(inventory, props, h.store);
    expect(after).toContain("Renamed Block Plant");
    expect(after).not.toContain("LOW"); // 80.0 t is above the new 5.0 t threshold
  });

  it("shows new status labels in the fleet table", async () => {
    const fleet = new FleetState({ now: () => T0 });
    fleet.applySnapshot({ ...snapshotMessage(), fleet: [{ callSign: "TD-01", vehicleClass: "DUMP_TRUCK", lastStatus: StatusCode.EN_ROUTE, lastStatusTs: iso(T0), lastSeenAt: iso(T0) }] });
    const props = { panel: "fleet" as const, client: new SyncClient({ fleet }), snapshot: fleet.getSnapshot(), status: "ready" as const, offline: false, lastUpdateMs: T0, nowMs: T0 };
    const newer = versioned(2, { ui: { ...testPublicConfig.ui, statusLabels: { ...testPublicConfig.ui.statusLabels, EN_ROUTE: "On the Road" } } });
    const h = harness([newer], testPublicConfig);
    expect(render(fleetSlot, props, h.store)).toContain("En Route".toUpperCase());
    h.store.applyVersion(2);
    await flush();
    expect(render(fleetSlot, props, h.store)).toContain("ON THE ROAD");
  });

  it("keeps showing data from the held configuration while a refresh fails", async () => {
    const h = harness(["fail"], testPublicConfig);
    h.store.applyVersion(2);
    await flush();
    expect(render(inventory, slotProps({ panel: "inventory" }), h.store)).toContain("Block Plant");
  });

  it("a ready store with the fixture renders the inventory rows", () => {
    expect(render(inventory, slotProps({ panel: "inventory" }), readyConfigStore())).toContain("80.0 yd³");
  });
});
