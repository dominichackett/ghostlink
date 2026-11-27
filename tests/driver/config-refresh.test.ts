// Driver App configuration refresh (ghostlink-admin-maps Req 13.8, 13.10, 13.11, 13.12; tasks 11.6, 11.7).
import { describe, expect, it, vi } from "vitest";
import { testPublicConfig } from "../fixtures/test-public-config";
import { MemoryStorage } from "../../src/driver/outbox";
import { CALL_SIGN_KEY } from "../../src/driver/session-store";
import type { GeoPositionLike, GeolocationLike } from "../../src/driver/geo-service";
import { ThemeController } from "../../src/driver/theme-controller";
import type { EventSourceLike } from "../../src/driver/ticket-receiver";
import { DriverController, type DriverControllerDeps, type DriverFetch, type DriverModem } from "../../src/driver/ui/driver-controller";
import { PUBLIC_CONFIG_CACHE_KEY, readCachedConfig, refreshPublicConfig, type PublicConfig } from "../../src/driver/ui/public-config";
import type { ModemResult } from "../../src/modem/modem-host";
import { memoryStorage } from "./memory-storage";
import { flush, readyMixTicket, T0 } from "./helpers/ready-mix-fixtures";

const withVersion = (version: number, patch: Partial<PublicConfig> = {}): PublicConfig =>
  structuredClone({ ...testPublicConfig, ...patch, version }) as PublicConfig;

const noTimers = { setTimeout: () => 0, clearTimeout: () => undefined };

describe("refreshPublicConfig (Req 13.5, 13.10, 13.12)", () => {
  const net = (config: PublicConfig | "fail") => async () => {
    if (config === "fail") throw new Error("offline");
    return { ok: true, status: 200, json: async () => config };
  };

  it("returns a newer config and caches it", async () => {
    const storage = memoryStorage();
    const r = await refreshPublicConfig({ fetch: net(withVersion(3)), storage, timers: noTimers, held: withVersion(2) });
    expect(r).toMatchObject({ kind: "updated", config: { version: 3 } });
    expect(readCachedConfig(storage)?.version).toBe(3);
  });

  it("ignores the same or an older version and leaves the cache alone", async () => {
    const storage = memoryStorage();
    storage.setItem(PUBLIC_CONFIG_CACHE_KEY, JSON.stringify(withVersion(5)));
    for (const v of [5, 4]) {
      const r = await refreshPublicConfig({ fetch: net(withVersion(v)), storage, timers: noTimers, held: withVersion(5) });
      expect(r.kind).toBe("unchanged");
    }
    expect(readCachedConfig(storage)?.version).toBe(5);
  });

  it("keeps what is held when the request fails, and the cache is not touched", async () => {
    const storage = memoryStorage();
    storage.setItem(PUBLIC_CONFIG_CACHE_KEY, JSON.stringify(withVersion(2)));
    const r = await refreshPublicConfig({ fetch: net("fail"), storage, timers: noTimers, held: withVersion(2) });
    expect(r.kind).toBe("unavailable");
    expect(readCachedConfig(storage)?.version).toBe(2);
  });
});

describe("ThemeController.updateConfig (Req 13.8)", () => {
  const cfg = { sunriseLocal: "06:00", sunsetLocal: "18:30", toNightBelow: 10, toDayAbove: 50, holdSec: 5 };
  const attrs = () => ({ a: {} as Record<string, string>, setAttribute(n: string, v: string) { this.a[n] = v; } });
  const NOON = Date.parse("2025-03-12T16:00:00Z"); // 12:00 in Port of Spain

  it("re-evaluates the theme with the new sunset time without a reload", () => {
    const root = attrs();
    const c = new ThemeController({ cfg, storage: memoryStorage(), root, meta: attrs(), now: () => NOON });
    expect(root.a["data-theme"]).toBe("driver-day");
    c.updateConfig({ ...cfg, sunriseLocal: "05:00", sunsetLocal: "11:00" });
    expect(root.a["data-theme"]).toBe("driver-night");
    c.updateConfig({ ...cfg, sunsetLocal: "18:30" });
    expect(root.a["data-theme"]).toBe("driver-day");
  });

  it("does not change a manual mode", () => {
    const root = attrs();
    const c = new ThemeController({ cfg, storage: memoryStorage(), root, meta: attrs(), now: () => NOON });
    c.setMode("day");
    c.updateConfig({ ...cfg, sunriseLocal: "05:00", sunsetLocal: "11:00" });
    expect(root.a["data-theme"]).toBe("driver-day");
  });
});

/** A DriverController with a served configuration that the test changes, and a stream the test can signal. */
function setup(opts: { callSign?: string; cached?: PublicConfig; online?: boolean } = {}) {
  const callSign = opts.callSign ?? "TM-01";
  const storage = memoryStorage();
  storage.setItem(CALL_SIGN_KEY, callSign);
  if (opts.cached) storage.setItem(PUBLIC_CONFIG_CACHE_KEY, JSON.stringify(opts.cached));
  const server = { config: withVersion(1), reachable: opts.online ?? true, configFetches: 0 };
  const clock = { t: T0 };
  const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
  const fetchFake: DriverFetch = async (url) => {
    if (!server.reachable) throw new Error("offline");
    if (url === "/api/config") {
      server.configFetches++;
      return json(server.config);
    }
    if (url.startsWith("/api/tickets/pending")) return json({ tickets: [] });
    return json({});
  };
  type Es = EventSourceLike & { named: Map<string, (e: { data: string }) => void> };
  const sources: Es[] = [];
  const modem: DriverModem = {
    initTx: vi.fn(async (): Promise<ModemResult> => ({ ok: true })),
    startRx: vi.fn(async (): Promise<ModemResult> => ({ ok: true })),
    stopRx: vi.fn(),
    setListeners: () => undefined,
    tx: vi.fn(async () => "done" as const),
    abort: vi.fn(),
  };
  const position = (): GeoPositionLike => ({ coords: { latitude: 10.6, longitude: -61.4, speed: null, heading: null }, timestamp: clock.t });
  const geolocation: GeolocationLike = { watchPosition: () => 7, clearWatch: () => undefined, getCurrentPosition: (ok) => ok(position()) };
  const onlineL = new Set<(o: boolean) => void>();
  const deps: DriverControllerDeps = {
    storage,
    openOutboxStorage: async () => new MemoryStorage(),
    modem,
    geolocation,
    wakeLock: { request: vi.fn(async () => ({ released: false, release: vi.fn(async () => undefined) })) },
    fetch: fetchFake,
    createEventSource: () => {
      const named = new Map<string, (e: { data: string }) => void>();
      const es = {
        named, readyState: 1, onopen: null, onmessage: null, onerror: null, close() { /* nothing to release */ },
        addEventListener: (type: string, fn: (e: { data: string }) => void) => void named.set(type, fn),
      } as unknown as Es;
      sources.push(es);
      return es;
    },
    online: { isOnline: () => server.reachable, subscribe: (l) => { onlineL.add(l); return () => onlineL.delete(l); } },
    visibility: { isVisible: () => true, subscribe: () => () => undefined },
    timers: noTimers,
    now: () => clock.t,
    random: () => 0.5,
    theme: { root: null, meta: null, createSensor: null, onVisible: null, setInterval: () => 0, clearInterval: () => undefined },
    feedback: { vibrate: null },
  };
  const c = new DriverController(deps);
  return {
    c, server, sources, storage,
    start: async () => { await c.init(); await flush(); },
    deliverTicket: async () => {
      sources.at(-1)!.onmessage?.({ data: JSON.stringify(readyMixTicket) });
      await flush();
    },
    /** The server sends a `config` event on the ticket stream. */
    configEvent: async (version: number) => {
      sources.at(-1)!.named.get("config")!({ data: JSON.stringify({ version }) });
      await flush();
    },
    openStream: async () => {
      sources.at(-1)!.onopen?.({});
      await flush();
    },
  };
}

describe("Driver App applies a changed configuration (Req 13.10, 13.11)", () => {
  it("keeps the screen, the signed-in call sign and the Active Ticket while labels and theme times change", async () => {
    const h = setup();
    await h.start();
    await h.deliverTicket();
    const before = h.c.getSnapshot();
    expect(before.phase).toBe("READY");
    expect(before.callSign).toBe("TM-01");
    expect(before.activeTicket?.ticketId).toBe(10482);
    const labelBefore = before.buttons[0]!.label;

    h.server.config = withVersion(2, { ui: { ...testPublicConfig.ui, statusLabels: { ...testPublicConfig.ui.statusLabels, LOADED: "Ready to go" } } });
    await h.configEvent(2);

    const after = h.c.getSnapshot();
    expect(after.buttons.map((b) => b.label)).toContain("READY TO GO");
    expect(after.buttons[0]!.label).not.toBe(labelBefore);
    expect(after.phase).toBe("READY");
    expect(after.callSign).toBe("TM-01");
    expect(after.activeTicket).toEqual(before.activeTicket);
    expect(readCachedConfig(h.storage)?.version).toBe(2);
  });

  it("does not fetch for a config event that is not newer than the held version", async () => {
    const h = setup();
    await h.start();
    await h.deliverTicket();
    const fetches = h.server.configFetches;
    await h.configEvent(1);
    await h.configEvent(0);
    expect(h.server.configFetches).toBe(fetches);
  });

  it("refreshes when the stream opens again, which picks up a change made while it was closed", async () => {
    const h = setup();
    await h.start();
    h.server.config = withVersion(4, { ui: { ...testPublicConfig.ui, statusLabels: { ...testPublicConfig.ui.statusLabels, LOADED: "Filled" } } });
    await h.openStream();
    expect(h.c.getSnapshot().buttons.map((b) => b.label)).toContain("FILLED");
  });
});

describe("Driver App without a connection (Req 13.12)", () => {
  it("keeps using the configuration it holds when a refresh fails", async () => {
    const h = setup();
    await h.start();
    await h.deliverTicket();
    const before = h.c.getSnapshot();
    h.server.reachable = false;
    await h.configEvent(9);
    const after = h.c.getSnapshot();
    expect(after.buttons).toEqual(before.buttons);
    expect(after.activeTicket).toEqual(before.activeTicket);
    expect(after.phase).toBe("READY");
  });

  it("starts from the cached configuration with no connection", async () => {
    const h = setup({ cached: withVersion(7), online: false });
    await h.start();
    const v = h.c.getSnapshot();
    expect(v.phase).toBe("READY");
    expect(v.callSign).toBe("TM-01");
  });
});
