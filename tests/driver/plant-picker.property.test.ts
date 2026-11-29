// Plant Picker gate and confirm path of the Driver App controller (haul-cubic-yards Req 11.1-11.6; task 10.7, 10.8).
import { describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { testPublicConfig } from "../fixtures/test-public-config";
import { parseFrame } from "../../src/protocol/frame";
import { DestinationCode, SourceCode, StatusCode } from "../../src/protocol/types";
import { MemoryStorage, STORE } from "../../src/driver/outbox";
import { CALL_SIGN_KEY, ROUTE_KEY, type Route } from "../../src/driver/session-store";
import type { GeoPositionLike, GeolocationLike } from "../../src/driver/geo-service";
import { DriverController, type DriverControllerDeps, type DriverFetch, type DriverModem } from "../../src/driver/ui/driver-controller";
import type { ModemResult } from "../../src/modem/modem-host";
import { memoryStorage } from "./memory-storage";
import { flush, T0 } from "./helpers/ready-mix-fixtures";

const QUARRIES = [SourceCode.TAPANA_QTZ, SourceCode.MARACAS_LMS] as const;
const PLANTS = Object.entries(DestinationCode)
  .filter(([name]) => name !== "DOWNLINK")
  .map(([, code]) => code as number);
const CALL_SIGN = "TD-01";
const noTimers = { setTimeout: () => 0, clearTimeout: () => undefined };

/** A dump truck controller on the internet path, with the posted frames recorded. */
async function dumpTruck(route: Route | null) {
  const storage = memoryStorage();
  storage.setItem(CALL_SIGN_KEY, CALL_SIGN);
  if (route) storage.setItem(ROUTE_KEY, JSON.stringify(route));
  const outbox = new MemoryStorage();
  const posts: Uint8Array[] = [];
  const txBytes: Uint8Array[] = [];
  const clock = { t: T0 };
  const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
  const fetchFake: DriverFetch = async (url, init) => {
    if (url === "/api/config") return json(structuredClone(testPublicConfig));
    if (url === "/api/frames") {
      posts.push(init?.body as Uint8Array);
      return json({});
    }
    if (url.startsWith("/api/tickets/pending")) return json({ tickets: [] });
    return json({});
  };
  const modem: DriverModem = {
    initTx: vi.fn(async (): Promise<ModemResult> => ({ ok: true })),
    startRx: vi.fn(async (): Promise<ModemResult> => ({ ok: true })),
    stopRx: vi.fn(),
    setListeners: () => undefined,
    tx: vi.fn(async (b: Uint8Array) => {
      txBytes.push(b);
      return "done" as const;
    }),
    abort: vi.fn(),
  };
  const position = (): GeoPositionLike => ({ coords: { latitude: 10.6, longitude: -61.4, speed: null, heading: null }, timestamp: clock.t });
  const geolocation: GeolocationLike = { watchPosition: () => 7, clearWatch: () => undefined, getCurrentPosition: (ok) => ok(position()) };
  const deps: DriverControllerDeps = {
    storage,
    openOutboxStorage: async () => outbox,
    modem,
    geolocation,
    wakeLock: null,
    fetch: fetchFake,
    createEventSource: () =>
      ({ readyState: 1, onopen: null, onmessage: null, onerror: null, close() { /* nothing to release */ }, addEventListener: () => undefined }) as never,
    online: { isOnline: () => true, subscribe: () => () => undefined },
    visibility: { isVisible: () => true, subscribe: () => () => undefined },
    timers: noTimers,
    now: () => clock.t,
    random: () => 0.5,
    theme: { root: null, meta: null, createSensor: null, onVisible: null, setInterval: () => 0, clearInterval: () => undefined },
    feedback: { vibrate: null },
  };
  const c = new DriverController(deps);
  await c.init();
  await flush();
  const frames = () =>
    posts.map((b) => {
      const r = parseFrame(b, { mode: "decode" });
      if (!r.ok) throw new Error("posted frame does not parse");
      return r;
    });
  return { c, storage, outbox, posts, txBytes, frames };
}

const nonQuarry = fc.oneof(fc.constant(0), fc.integer({ min: 3, max: 0xffff }));
const plantArb = fc.constantFrom(...PLANTS);
const quarryArb = fc.constantFrom(...QUARRIES);
/** Absent, a non-quarry source with any plant, or a quarry source with a plant. */
const routeArb: fc.Arbitrary<Route | null> = fc.oneof(
  fc.constant(null),
  fc.record({ source: nonQuarry, destination: plantArb }),
  fc.record({ source: quarryArb, destination: plantArb }),
);
const incompleteRouteArb: fc.Arbitrary<Route | null> = fc.oneof(
  fc.constant(null),
  fc.record({ source: nonQuarry, destination: plantArb }),
);
const runs = { numRuns: 100 };

// Feature: haul-cubic-yards, Property 17: Plant Picker gate agrees with the stored route
// **Validates: Requirements 11.1, 11.6**
describe("Feature: haul-cubic-yards, Property 17: Plant Picker gate agrees with the stored route", () => {
  it("DUMPED_AT_HOPPER opens the picker iff the route is absent or its source is not a quarry; otherwise it sends at once", async () => {
    await fc.assert(
      fc.asyncProperty(routeArb, async (route) => {
        const h = await dumpTruck(route);
        const mustAsk = route === null || !(QUARRIES as readonly number[]).includes(route.source);

        const r = await h.c.tapStatus(StatusCode.DUMPED_AT_HOPPER);

        if (mustAsk) {
          expect(r).toEqual({ kind: "open", screen: "plantPicker" });
          expect(h.posts).toHaveLength(0);
          expect(h.txBytes).toHaveLength(0);
          expect(h.storage.getItem(ROUTE_KEY)).toBe(route ? JSON.stringify(route) : null);
        } else {
          expect(r.kind).toBe("sent");
          const frames = h.frames();
          expect(frames).toHaveLength(1);
          expect(frames[0].header.status).toBe(StatusCode.DUMPED_AT_HOPPER);
          expect(frames[0].header).toMatchObject({ source: route!.source, destination: route!.destination });
        }
      }),
      runs,
    );
  });
});

// Feature: haul-cubic-yards, Property 18: Plant Picker confirm stores the route and sends; cancel leaves it unchanged
// **Validates: Requirements 11.2, 11.3, 11.4, 11.5**
describe("Feature: haul-cubic-yards, Property 18: Plant Picker confirm stores the route and sends; cancel leaves it unchanged", () => {
  it("confirm stores the chosen plant and quarry as the route and sends a DUMPED_AT_HOPPER frame carrying them", async () => {
    await fc.assert(
      fc.asyncProperty(routeArb, plantArb, quarryArb, fc.boolean(), async (prior, plant, quarry, giveQuarry) => {
        const h = await dumpTruck(prior);
        const storedQuarry = prior && (QUARRIES as readonly number[]).includes(prior.source) ? prior.source : null;
        // A quarry must be chosen when the stored route has none (Req 11.5). Otherwise it is optional.
        const chosen = storedQuarry === null || giveQuarry ? quarry : undefined;

        const r = await h.c.confirmPlantPicker({ source: chosen, destination: plant });

        const expected = { source: chosen ?? storedQuarry, destination: plant };
        expect(r.kind).toBe("sent");
        expect(JSON.parse(h.storage.getItem(ROUTE_KEY) as string)).toEqual(expected);
        const frames = h.frames();
        expect(frames).toHaveLength(1);
        expect(frames[0].header.status).toBe(StatusCode.DUMPED_AT_HOPPER);
        expect(frames[0].header).toMatchObject(expected);
        expect(frames[0].header.destination).not.toBe(0);
      }),
      runs,
    );
  });

  it("cancel (opening the picker and closing it) leaves the stored route exactly as it was and sends nothing", async () => {
    await fc.assert(
      fc.asyncProperty(incompleteRouteArb, async (prior) => {
        const h = await dumpTruck(prior);
        const before = h.storage.getItem(ROUTE_KEY);

        expect(await h.c.tapStatus(StatusCode.DUMPED_AT_HOPPER)).toEqual({ kind: "open", screen: "plantPicker" });
        h.c.plantPickerDefaults();

        expect(h.storage.getItem(ROUTE_KEY)).toBe(before);
        expect(h.posts).toHaveLength(0);
        expect(h.txBytes).toHaveLength(0);
      }),
      runs,
    );
  });

  it("a confirm whose send fails leaves the stored route exactly as it was and sends nothing", async () => {
    await fc.assert(
      fc.asyncProperty(incompleteRouteArb, plantArb, quarryArb, async (prior, plant, quarry) => {
        const h = await dumpTruck(prior);
        const before = h.storage.getItem(ROUTE_KEY);
        const put = h.outbox.put.bind(h.outbox);
        h.outbox.put = async (store, key, value) => {
          if (store === STORE.outbox) throw new Error("storage full");
          return put(store, key, value);
        };

        const r = await h.c.confirmPlantPicker({ source: quarry, destination: plant });

        expect(r.kind).toBe("failed");
        expect(h.storage.getItem(ROUTE_KEY)).toBe(before);
        expect(h.posts).toHaveLength(0);
        expect(h.txBytes).toHaveLength(0);
      }),
      runs,
    );
  });

  it("covers every plant and quarry once", () => {
    expect(PLANTS).toHaveLength(6);
    expect(QUARRIES).toHaveLength(2);
  });
});
