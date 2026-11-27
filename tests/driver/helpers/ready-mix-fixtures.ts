import { vi } from "vitest";
import { testConfig as systemConfig } from "../../fixtures/test-config";
import { parseFrame } from "../../../src/protocol/frame";
import { MemoryStorage } from "../../../src/driver/outbox";
import { CALL_SIGN_KEY } from "../../../src/driver/session-store";
import type { GeoPositionLike, GeolocationLike } from "../../../src/driver/geo-service";
import type { EventSourceLike } from "../../../src/driver/ticket-receiver";
import { DriverController, type DriverControllerDeps, type DriverFetch, type DriverModem } from "../../../src/driver/ui/driver-controller";
import type { PublicConfig } from "../../../src/driver/ui/public-config";
import type { ModemResult } from "../../../src/modem/modem-host";
import { memoryStorage } from "../memory-storage";

export const T0 = 1_760_000_000_000;

function publicConfig(): PublicConfig {
  const callSigns = Object.fromEntries(
    Object.entries(systemConfig.callSigns).map(([cs, c]) => {
      const cls = (systemConfig.vehicleClasses as Record<string, Record<string, unknown>>)[c.vehicleClass];
      return [
        cs,
        {
          vehicleClass: c.vehicleClass,
          kind: cls.kind,
          nominalTons: cls.nominalTons,
          minTons: cls.minTons ?? null,
          maxTons: cls.maxTons ?? null,
        },
      ];
    }),
  );
  const { vehicleClasses, sites, transport, beacon, tickets, pour, ui } = systemConfig;
  return structuredClone({ callSigns, vehicleClasses, sites, transport, beacon, tickets, pour, ui }) as unknown as PublicConfig;
}

export const flush = async () => {
  for (let i = 0; i < 12; i++) await new Promise<void>((r) => setImmediate(r));
};

export interface Posted {
  body?: Uint8Array;
}

/** A DriverController wired to in-memory fakes, online, with a GPS fix available. */
export function setupDriver(callSign: string) {
  const storage = memoryStorage();
  storage.setItem(CALL_SIGN_KEY, callSign);
  const outboxStore = new MemoryStorage();
  const clock = { t: T0 };
  const posts: Posted[] = [];
  const sources: Array<EventSourceLike & { closed: boolean }> = [];

  const modem: DriverModem = {
    initTx: vi.fn(async (): Promise<ModemResult> => ({ ok: true })),
    startRx: vi.fn(async (): Promise<ModemResult> => ({ ok: true })),
    stopRx: vi.fn(),
    setListeners: () => undefined,
    tx: vi.fn(async () => "done" as const),
    abort: vi.fn(),
  };
  const position = (): GeoPositionLike => ({
    coords: { latitude: 10.6, longitude: -61.4, speed: null, heading: null },
    timestamp: clock.t,
  });
  const geolocation: GeolocationLike = {
    watchPosition: () => 7,
    clearWatch: () => undefined,
    getCurrentPosition: (ok) => ok(position()),
  };
  const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
  const fetchFake: DriverFetch = async (url, init) => {
    if (url === "/api/config") return json(publicConfig());
    if (url === "/api/frames") {
      posts.push({ body: init?.body });
      return json({});
    }
    if (url.startsWith("/api/tickets/pending")) return json({ tickets: [] });
    return json({});
  };
  const deps: DriverControllerDeps = {
    storage,
    openOutboxStorage: async () => outboxStore,
    modem,
    geolocation,
    wakeLock: { request: vi.fn(async () => ({ released: false, release: vi.fn(async () => undefined) })) },
    fetch: fetchFake,
    createEventSource: () => {
      const es = { closed: false, readyState: 1, onopen: null, onmessage: null, onerror: null, close() { es.closed = true; } } as EventSourceLike & { closed: boolean };
      sources.push(es);
      return es;
    },
    online: { isOnline: () => true, subscribe: () => () => undefined },
    visibility: { isVisible: () => true, subscribe: () => () => undefined },
    timers: { setTimeout: () => 0, clearTimeout: () => undefined },
    now: () => clock.t,
    random: () => 0.5,
    theme: { root: null, meta: null, createSensor: null, onVisible: null, setInterval: () => 0, clearInterval: () => undefined },
    feedback: { vibrate: null },
  };
  const c = new DriverController(deps);
  return {
    c,
    posts,
    outboxStore,
    start: async () => {
      await c.init();
      await flush();
    },
    deliverTicket: async (over: Record<string, unknown> = {}) => {
      sources.at(-1)?.onmessage?.({ data: JSON.stringify({ ...readyMixTicket, ...over }) });
      await flush();
    },
    /** Frames posted to /api/frames, decoded, in order. */
    frames: () =>
      posts.map((p) => {
        const r = parseFrame(p.body as Uint8Array, { mode: "decode" });
        if (!r.ok) throw new Error("posted frame does not parse");
        return r;
      }),
  };
}

export const readyMixTicket = {
  ticketId: 10482,
  revision: 1,
  action: "ISSUE",
  callSign: "TM-01",
  customer: "Acme Builders",
  jobSite: "Arima Site A",
  siteLat: 10.63,
  siteLon: -61.28,
  mixDesign: "C25",
  volumeTenths: 60,
  batchTime: "2025-10-09T14:00:00Z",
  notes: "",
};
