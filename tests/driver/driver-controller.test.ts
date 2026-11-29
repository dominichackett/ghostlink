import { describe, expect, it, vi } from "vitest";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { parseFrame } from "../../src/protocol/frame";
import { StatusCode } from "../../src/protocol/types";
import { MemoryStorage, STORE } from "../../src/driver/outbox";
import { CALL_SIGN_KEY, LAST_HAUL_VOLUME_KEY, ROUTE_KEY } from "../../src/driver/session-store";
import { CONFIRMATION_MS } from "../../src/driver/feedback-service";
import type { GeoPositionLike, GeolocationLike } from "../../src/driver/geo-service";
import type { EventSourceLike } from "../../src/driver/ticket-receiver";
import {
  DriverController,
  type DriverControllerDeps,
  type DriverFetch,
  type DriverModem,
} from "../../src/driver/ui/driver-controller";
import { PUBLIC_CONFIG_CACHE_KEY, type PublicConfig } from "../../src/driver/ui/public-config";
import type { ModemHostListeners, ModemResult } from "../../src/modem/modem-host";
import { memoryStorage } from "./memory-storage";

const T0 = 1_760_000_000_000;

function publicConfig(autoResend = false): PublicConfig {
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
  return structuredClone({
    callSigns,
    vehicleClasses,
    sites,
    transport: { ...transport, autoResendOutbox: autoResend },
    beacon,
    tickets,
    pour,
    ui,
  }) as unknown as PublicConfig;
}

const flush = async () => {
  for (let i = 0; i < 12; i++) await new Promise<void>((r) => setImmediate(r));
};

interface Posted {
  url: string;
  method: string;
  body?: Uint8Array;
}

function setup(opts: { callSign?: string; online?: boolean; modemTx?: ModemResult; rx?: ModemResult; cached?: boolean; autoResend?: boolean } = {}) {
  const clock = { t: T0 };
  const storage = memoryStorage();
  if (opts.callSign) storage.setItem(CALL_SIGN_KEY, opts.callSign);
  if (opts.cached) storage.setItem(PUBLIC_CONFIG_CACHE_KEY, JSON.stringify(publicConfig()));
  const outboxStore = new MemoryStorage();
  const log: string[] = [];

  // Timers
  let timerId = 0;
  const queue = new Map<number, { at: number; fn: () => void }>();
  const timers = {
    setTimeout: (fn: () => void, ms: number) => {
      queue.set(++timerId, { at: clock.t + ms, fn });
      return timerId;
    },
    clearTimeout: (h: unknown) => void queue.delete(h as number),
  };
  const advance = async (ms: number) => {
    const end = clock.t + ms;
    for (;;) {
      let next: [number, { at: number; fn: () => void }] | undefined;
      for (const e of queue) if (e[1].at <= end && (!next || e[1].at < next[1].at)) next = e;
      if (!next) break;
      queue.delete(next[0]);
      clock.t = Math.max(clock.t, next[1].at);
      next[1].fn();
      await flush();
    }
    clock.t = end;
    await flush();
  };

  // Modem
  let listeners: ModemHostListeners = {};
  const txBytes: Uint8Array[] = [];
  const modem: DriverModem = {
    initTx: vi.fn(async (): Promise<ModemResult> => opts.modemTx ?? { ok: true }),
    startRx: vi.fn(async (): Promise<ModemResult> => opts.rx ?? { ok: true }),
    stopRx: vi.fn(() => void log.push("stopRx")),
    setListeners: (l) => (listeners = l),
    tx: vi.fn(async (b: Uint8Array) => {
      txBytes.push(b);
      return "done" as const;
    }),
    abort: vi.fn(),
  };

  // Geolocation
  const geo = { watching: false, fail: false, onFix: null as ((p: GeoPositionLike) => void) | null };
  const position = (): GeoPositionLike => ({
    coords: { latitude: 10.6, longitude: -61.4, speed: null, heading: null },
    timestamp: clock.t,
  });
  const geolocation: GeolocationLike = {
    watchPosition: (ok) => {
      geo.watching = true;
      geo.onFix = ok;
      return 7;
    },
    clearWatch: () => {
      geo.watching = false;
      log.push("clearWatch");
    },
    getCurrentPosition: (ok, err) => (geo.fail ? err(new Error("no fix")) : ok(position())),
  };
  const sentinel = { released: false, release: vi.fn(async () => undefined) };
  const wakeLock = { request: vi.fn(async () => sentinel) };

  // Network
  const net = { internet: true, frameGate: null as Promise<void> | null };
  const posts: Posted[] = [];
  const urls: string[] = [];
  const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
  const fetchFake: DriverFetch = async (url, init) => {
    urls.push(url);
    if (!net.internet) throw new Error("offline");
    if (url === "/api/config") return json(publicConfig(opts.autoResend));
    if (url === "/api/health") return json({});
    if (url === "/api/frames") {
      posts.push({ url, method: init?.method ?? "GET", body: init?.body });
      if (net.frameGate) await net.frameGate;
      return json({});
    }
    if (url.startsWith("/api/tickets/pending")) return json({ tickets: [] });
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const sources: Array<EventSourceLike & { url: string; closed: boolean }> = [];
  const createEventSource = (url: string) => {
    const es = {
      url,
      closed: false,
      readyState: 1,
      onopen: null,
      onmessage: null,
      onerror: null,
      close() {
        es.closed = true;
        log.push("esClose");
      },
    } as EventSourceLike & { url: string; closed: boolean };
    sources.push(es);
    return es;
  };

  // Environment
  const env = { online: opts.online ?? true, visible: true };
  const onlineL = new Set<(o: boolean) => void>();
  const visibleL = new Set<(v: boolean) => void>();

  const deps: DriverControllerDeps = {
    storage,
    openOutboxStorage: async () => outboxStore,
    modem,
    geolocation,
    wakeLock,
    fetch: fetchFake,
    createEventSource,
    online: {
      isOnline: () => env.online,
      subscribe: (l) => {
        onlineL.add(l);
        return () => onlineL.delete(l);
      },
    },
    visibility: {
      isVisible: () => env.visible,
      subscribe: (l) => {
        visibleL.add(l);
        return () => visibleL.delete(l);
      },
    },
    timers,
    now: () => clock.t,
    random: () => 0.5,
    theme: { root: null, meta: null, createSensor: null, onVisible: null, setInterval: () => 0, clearInterval: () => undefined },
    feedback: { vibrate: null },
  };
  const c = new DriverController(deps);
  return {
    c,
    clock,
    storage,
    outboxStore,
    modem,
    txBytes,
    geo,
    sentinel,
    wakeLock,
    net,
    posts,
    urls,
    sources,
    log,
    advance,
    hearRadio: (b: Uint8Array) => listeners.onFrame?.(b),
    setOnline: async (o: boolean) => {
      env.online = o;
      for (const l of onlineL) l(o);
      await flush();
    },
    setVisible: async (v: boolean) => {
      env.visible = v;
      for (const l of visibleL) l(v);
      await flush();
    },
    emitFix: () => geo.onFix?.(position()),
    start: async () => {
      await c.init();
      await flush();
    },
  };
}

type Harness = ReturnType<typeof setup>;
const view = (h: Harness) => h.c.getSnapshot();
const codes = (h: Harness) => view(h).buttons.map((b) => b.code);
const statusOf = (p: Posted) => {
  const r = parseFrame(p.body as Uint8Array, { mode: "decode" });
  if (!r.ok) throw new Error("posted frame does not parse");
  return r;
};

const ticket = (over: Record<string, unknown> = {}) => ({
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
  ...over,
});
const deliver = async (h: Harness, t: Record<string, unknown> = ticket()) => {
  h.sources.at(-1)?.onmessage?.({ data: JSON.stringify(t) });
  await flush();
};

describe("DriverController launch (Req 4.1-4.3)", () => {
  it("shows call sign selection on first launch and starts everything once a call sign is selected", async () => {
    const h = setup();
    await h.start();
    expect(view(h).phase).toBe("SELECT_CALL_SIGN");
    expect(view(h).callSignChoices.map((x) => x.callSign)).toContain("TD-01");
    expect(h.modem.startRx).not.toHaveBeenCalled();
    expect(h.geo.watching).toBe(false);
    expect(h.sources).toHaveLength(0);
    expect(view(h).beaconing).toBe("STOPPED");

    expect(h.c.selectCallSign("NOPE-99")).toBe(false);
    expect(h.c.selectCallSign("TD-01")).toBe(true);
    await flush();

    expect(h.storage.getItem(CALL_SIGN_KEY)).toBe("TD-01");
    expect(view(h).phase).toBe("READY");
    expect(view(h).callSign).toBe("TD-01");
    expect(h.modem.startRx).toHaveBeenCalledTimes(1);
    expect(h.geo.watching).toBe(true);
    expect(h.wakeLock.request).toHaveBeenCalledTimes(1);
    expect(view(h).beaconing).toBe("ACTIVE");
    expect(h.sources.map((s) => s.url)).toEqual(["/api/tickets/stream?callSign=TD-01"]);
  });

  it("skips selection when a call sign is stored and starts in the persisted beaconing state (Req 25.7)", async () => {
    const h = setup({ callSign: "TM-01" });
    h.storage.setItem("ghostlink_beacon_paused", "true");
    await h.start();
    expect(view(h).phase).toBe("READY");
    expect(view(h).callSign).toBe("TM-01");
    expect(view(h).beaconing).toBe("PAUSED");
    expect(h.modem.startRx).toHaveBeenCalledTimes(1);
    expect(h.geo.watching).toBe(true);
  });

  it("contacts only relative URLs and falls back to the cached config offline", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    expect(h.urls.length).toBeGreaterThan(0);
    expect(h.urls.every((u) => u.startsWith("/"))).toBe(true);

    const offline = setup({ callSign: "TD-01", cached: true });
    offline.net.internet = false;
    await offline.start();
    expect(view(offline).phase).toBe("READY");

    const none = setup();
    none.net.internet = false;
    await none.start();
    expect(view(none).phase).toBe("CONFIG_ERROR");
    expect(view(none).configError).toMatch(/Configuration is unavailable/);
  });
});

describe("button sets and tap routing (Req 5.1, 5.2, 5.10-5.13)", () => {
  it("dump truck: four buttons. ready-mix: seven, without DUMPED_AT_HOPPER", async () => {
    const dump = setup({ callSign: "TD-01" });
    await dump.start();
    expect(codes(dump)).toEqual([0xa0, 0xa1, 0xa2, 0xa3]);
    expect(view(dump).vehicle?.kind).toBe("DUMP");

    const mix = setup({ callSign: "TM-01" });
    await mix.start();
    expect(codes(mix)).toEqual([0xa0, 0xa1, 0xd0, 0xd1, 0xd2, 0xa3, 0xd3]);
    expect(codes(mix)).not.toContain(StatusCode.DUMPED_AT_HOPPER);
  });

  it("dump truck: LOADED opens Haul Entry and sends nothing, other statuses send at once", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    expect(await h.c.tapStatus(StatusCode.LOADED)).toEqual({ kind: "open", screen: "haulEntry" });
    expect(h.posts).toHaveLength(0);
    // With a complete route DUMPED_AT_HOPPER is sent at once (haul-cubic-yards Req 11.6).
    h.c.setRoute({ source: 1, destination: 0x20 });
    for (const code of [StatusCode.EN_ROUTE, StatusCode.DUMPED_AT_HOPPER, StatusCode.RETURNING]) {
      const r = await h.c.tapStatus(code);
      expect(r.kind).toBe("sent");
    }
    expect(h.posts.map((p) => statusOf(p).body.status)).toEqual([0xa1, 0xa2, 0xa3]);
    expect(await h.c.tapStatus(StatusCode.ARRIVED_ON_SITE)).toEqual({ kind: "ignored", reason: "NOT_AVAILABLE" });
  });

  it("ready-mix: LOADED sends an empty payload, POUR_COMPLETE opens Pour Entry, ticket-ref statuses carry the reference", async () => {
    const h = setup({ callSign: "TM-01" });
    await h.start();
    await h.c.tapStatus(StatusCode.LOADED);
    const loaded = statusOf(h.posts[0]).body;
    expect(loaded.status).toBe(StatusCode.LOADED);
    expect(loaded.payload).toBeNull();

    // No ticket and no stored entry: the no-ticket notice opens instead of the entry screen (Req 35.15).
    expect(await h.c.tapStatus(StatusCode.POUR_COMPLETE)).toEqual({ kind: "open", screen: "noTicketNotice" });
    expect(await h.c.tapStatus(StatusCode.DUMPED_AT_HOPPER)).toEqual({ kind: "ignored", reason: "NOT_AVAILABLE" });

    // No ticket yet: 0/0.
    await h.c.tapStatus(StatusCode.ARRIVED_ON_SITE);
    expect(statusOf(h.posts.at(-1)!).body.payload).toEqual({ ticketId: 0, revision: 0 });

    // Active Ticket: ARRIVED_ON_SITE and POUR_STARTED carry it.
    await deliver(h);
    expect(view(h).activeTicket?.ticketId).toBe(10482);
    await h.c.tapStatus(StatusCode.ARRIVED_ON_SITE);
    expect(statusOf(h.posts.at(-1)!).body.payload).toEqual({ ticketId: 10482, revision: 1 });
    await h.c.tapStatus(StatusCode.POUR_STARTED);
    expect(statusOf(h.posts.at(-1)!).body.payload).toEqual({ ticketId: 10482, revision: 1 });

    // Pour confirmed: the ticket becomes the Last Poured Ticket, RETURNED_TO_PLANT carries it once.
    await h.c.sendPourComplete({ ticketId: 10482, revision: 1, pouredTenths: 60, returnedTenths: 0, reasonCode: 0, signee: "" });
    expect(view(h).activeTicket).toBeNull();
    await h.c.tapStatus(StatusCode.RETURNED_TO_PLANT);
    expect(statusOf(h.posts.at(-1)!).body.payload).toEqual({ ticketId: 10482, revision: 1 });
    await h.c.tapStatus(StatusCode.RETURNED_TO_PLANT);
    expect(statusOf(h.posts.at(-1)!).body.payload).toEqual({ ticketId: 0, revision: 0 });
  });

  it("persists the route (Req 5.8)", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    h.c.setRoute({ source: 1, destination: 2 });
    expect(view(h).route).toEqual({ source: 1, destination: 2 });
    expect(JSON.parse(h.storage.getItem(ROUTE_KEY) as string)).toEqual({ source: 1, destination: 2 });
  });
});

describe("Status Transmission and confirmation (Req 5.6, 5.7, 17.3, 25.4, 45.11)", () => {
  it("disables the buttons only while a Status Transmission is in progress", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    expect(view(h).buttonsDisabled).toBe(false);
    h.c.pauseBeacon();
    expect(view(h).beaconing).toBe("PAUSED");
    expect(view(h).buttonsDisabled).toBe(false); // PAUSED keeps the buttons available (Req 25.4)

    let release!: () => void;
    h.net.frameGate = new Promise<void>((r) => (release = r));
    const pending = h.c.tapStatus(StatusCode.EN_ROUTE);
    await flush();
    expect(view(h).statusTransmissionInProgress).toBe(true);
    expect(view(h).buttonsDisabled).toBe(true);
    expect(await h.c.tapStatus(StatusCode.RETURNING)).toEqual({ kind: "ignored", reason: "BUSY" });

    release();
    expect((await pending).kind).toBe("sent");
    expect(view(h).buttonsDisabled).toBe(false);
    expect(h.posts).toHaveLength(1);
  });

  it("shows the confirmation for 5 s with the transport, then the time of the last send", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    await h.c.tapStatus(StatusCode.EN_ROUTE);
    const conf = view(h).confirmation;
    expect(conf?.transport).toBe("INTERNET");
    expect(conf?.text).toMatch(/^SENT: .+ \/ INTERNET$/);
    expect(view(h).transport).toEqual({ transport: "INTERNET", inProgress: false });

    await h.advance(CONFIRMATION_MS - 1);
    expect(view(h).confirmation).not.toBeNull();
    await h.advance(1);
    expect(view(h).confirmation).toBeNull();
    expect(view(h).lastSentAtLocal).toMatch(/^\d\d:\d\d:\d\d$/);
  });

  it("sends over VHF when the browser is offline and names VHF in the confirmation", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    await h.setOnline(false);
    await h.c.tapStatus(StatusCode.EN_ROUTE);
    expect(h.posts).toHaveLength(0);
    expect(h.txBytes).toHaveLength(1);
    expect(view(h).confirmation?.text).toMatch(/\/ VHF$/);
  });

  it("shows no confirmation for a beacon or a Ticket ACK", async () => {
    const h = setup({ callSign: "TM-01" });
    await h.start();
    await h.advance(50_000);
    h.emitFix();
    await h.advance(10_000); // the Moving Beacon Interval is 60 s
    const beacons = h.posts.filter((p) => statusOf(p).body.status === StatusCode.POSITION_BEACON);
    expect(beacons.length).toBeGreaterThan(0);
    expect(view(h).confirmation).toBeNull();

    await deliver(h);
    expect(h.posts.some((p) => statusOf(p).body.status === StatusCode.TICKET_ACK)).toBe(true);
    expect(view(h).confirmation).toBeNull();
    expect(view(h).lastSentAtLocal).toBeNull();
  });

  it("flags a status frame sent without a GPS fix (Req 5.4)", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    h.geo.fail = true;
    await h.c.tapStatus(StatusCode.EN_ROUTE);
    expect(view(h).noGpsFixIndicator).toMatch(/GPS has no fix/);
    expect(view(h).gps.status).toBe("NO FIX");
  });

  it("reports GPS status and the age of the fix (Req 24.3)", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    expect(view(h).gps).toEqual({ status: "ACQUIRING", fixAgeSec: null });
    h.emitFix();
    await h.advance(3000);
    expect(view(h).gps).toEqual({ status: "FIX", fixAgeSec: 3 });
  });
});

describe("AUDIO_FAULT (Req 1.6)", () => {
  it("shows the error, disables the buttons and sends nothing", async () => {
    const h = setup({ callSign: "TD-01", modemTx: { ok: false, reason: "AUDIO_FAULT", detail: "no worklet" } });
    await h.start();
    expect(view(h).phase).toBe("AUDIO_FAULT");
    expect(view(h).audioFault).toMatch(/Transmission is disabled/);
    expect(view(h).buttonsDisabled).toBe(true);
    expect(await h.c.tapStatus(StatusCode.EN_ROUTE)).toEqual({ kind: "ignored", reason: "AUDIO_FAULT" });
    expect(h.posts).toHaveLength(0);
    expect(view(h).beaconing).toBe("STOPPED");
  });

  it("does not accept a call sign selection", async () => {
    const h = setup({ modemTx: { ok: false, reason: "AUDIO_FAULT", detail: "no worklet" } });
    await h.start();
    expect(h.c.selectCallSign("TD-01")).toBe(false);
  });
});

describe("audio unavailable on a plain-HTTP origin (Req 1.6)", () => {
  const unavailable = { ok: false, reason: "UNAVAILABLE", detail: "Audio needs HTTPS or localhost." } as const;
  it("shows the call sign screen, not AUDIO_FAULT, and accepts a call sign", async () => {
    const h = setup({ modemTx: unavailable, rx: unavailable });
    await h.start();
    expect(view(h).phase).toBe("SELECT_CALL_SIGN");
    expect(h.c.selectCallSign("TD-01")).toBe(true);
    await h.advance(0);
    expect(view(h).phase).toBe("READY");
    expect(view(h).audioFault).toBeNull();
    expect(view(h).audioUnavailable).toMatch(/not secure/);
    expect(view(h).buttonsDisabled).toBe(false);
  });
});
describe("microphone denial (Req 33.3)", () => {
  it("shows the banner, keeps Internet tickets working, and enableRx clears it", async () => {
    const h = setup({ callSign: "TM-01", rx: { ok: false, reason: "PERMISSION_DENIED", detail: "denied" } });
    await h.start();
    expect(view(h).rxOffBanner).toMatch(/^VHF ticket receipt is off/);
    expect(h.sources).toHaveLength(1);

    vi.mocked(h.modem.startRx).mockResolvedValueOnce({ ok: true });
    await h.c.enableRx();
    expect(view(h).rxOffBanner).toBeNull();
    expect(h.modem.startRx).toHaveBeenCalledTimes(2);
  });
});

describe("connectivity and page visibility (Req 18.4, 24.5, 24.8, 24.9, 33.4)", () => {
  it("going online re-sends the Outbox and starts the ticket stream", async () => {
    const h = setup({ callSign: "TM-01", online: false, autoResend: true });
    await h.start();
    expect(h.sources).toHaveLength(0);
    await h.c.tapStatus(StatusCode.EN_ROUTE);
    expect(h.txBytes).toHaveLength(1);
    expect(await h.outboxStore.getAll(STORE.outbox)).toHaveLength(1);

    await h.setOnline(true);
    await h.advance(10);
    expect(h.posts.some((p) => statusOf(p).body.status === StatusCode.EN_ROUTE)).toBe(true);
    expect(await h.outboxStore.getAll(STORE.outbox)).toHaveLength(0);
    expect(h.sources.map((s) => s.url)).toEqual(["/api/tickets/stream?callSign=TM-01"]);
  });

  it("suspends beaconing when the page is hidden and resumes it when visible", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    expect(view(h).beaconing).toBe("ACTIVE");
    await h.setVisible(false);
    expect(view(h).beaconing).toBe("SUSPENDED");
    expect(view(h).pageVisible).toBe(false);

    h.sentinel.released = true; // the browser released the Wake Lock while hidden
    await h.setVisible(true);
    expect(view(h).beaconing).toBe("ACTIVE");
    expect(h.wakeLock.request).toHaveBeenCalledTimes(2);
  });

  it("shows the Wake Lock warning and always shows the background notice (Req 24.6, 24.7)", async () => {
    const h = setup({ callSign: "TD-01" });
    h.wakeLock.request.mockRejectedValue(new Error("rejected"));
    await h.start();
    expect(view(h).wakeLockWarning).toMatch(/may lock/);
    expect(view(h).backgroundNotice).toMatch(/background/);
  });
});

describe("Change Driver (Req 4.4, 25.8, 33.23)", () => {
  it("stops everything and clears the driver data in order", async () => {
    const h = setup({ callSign: "TM-01" });
    await h.start();
    await deliver(h);
    await h.c.sendPourComplete({ ticketId: 10482, revision: 1, pouredTenths: 60, returnedTenths: 0, reasonCode: 0, signee: "" });
    await deliver(h, ticket({ ticketId: 10483 }));
    expect(view(h).activeTicket?.ticketId).toBe(10483);
    expect(await h.outboxStore.getAll(STORE.tickets)).not.toHaveLength(0);
    expect(await h.outboxStore.getAll(STORE.pourEntries)).toHaveLength(1);
    expect(await h.outboxStore.getAll(STORE.lastPoured)).toHaveLength(1);

    h.log.length = 0;
    await h.c.changeDriver();
    await flush();

    expect(h.log.indexOf("clearWatch")).toBeGreaterThanOrEqual(0);
    expect(h.log.indexOf("clearWatch")).toBeLessThan(h.log.indexOf("esClose"));
    expect(h.log.indexOf("esClose")).toBeLessThan(h.log.indexOf("stopRx"));
    expect(h.storage.getItem(CALL_SIGN_KEY)).toBeNull();
    expect(view(h).phase).toBe("SELECT_CALL_SIGN");
    expect(view(h).beaconing).toBe("STOPPED");
    expect(view(h).activeTicket).toBeNull();
    expect(view(h).buttons).toEqual([]);
    for (const store of [STORE.tickets, STORE.partials, STORE.pourEntries, STORE.lastPoured, STORE.beaconSlot]) {
      expect(await h.outboxStore.getAll(store)).toHaveLength(0);
    }

    // A new driver can sign in and everything starts again.
    expect(h.c.selectCallSign("TD-01")).toBe(true);
    await flush();
    expect(view(h).beaconing).toBe("ACTIVE");
    expect(codes(h)).toEqual([0xa0, 0xa1, 0xa2, 0xa3]);
  });
});

describe("settings", () => {
  it("applies and stores the theme mode and the vibration switch (Req 45.3, 45.12)", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    h.c.setThemeMode("day");
    expect(view(h).settings.themeMode).toBe("day");
    expect(view(h).settings.theme).toBe("day");
    h.c.setVibration(false);
    expect(view(h).settings.vibrationEnabled).toBe(false);
  });

  it("notifies subscribers with a stable snapshot between changes", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    const listener = vi.fn();
    const off = h.c.subscribe(listener);
    const a = h.c.getSnapshot();
    expect(h.c.getSnapshot()).toBe(a);
    h.c.setRoute({ source: 1, destination: 3 });
    expect(listener).toHaveBeenCalled();
    expect(h.c.getSnapshot()).not.toBe(a);
    off();
  });
});

describe("DriverController Haul Entry flow (task 18.2; Req 29.1-29.15)", () => {
  const TAPANA = 1;
  const MARACAS = 2;

  it("prefills the Nominal Load, then the last haul volume for this call sign, and the source of the stored route (Req 3.3, 29.4)", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    expect(h.c.haulEntryDefaults()).toEqual({
      callSign: "TD-01",
      tenths: 160,
      source: null,
      bounds: { minTenths: 80, maxTenths: 240 },
    });
    h.c.setRoute({ source: MARACAS, destination: 3 });
    h.storage.setItem(LAST_HAUL_VOLUME_KEY, JSON.stringify({ callSign: "TD-01", tenths: 185 }));
    expect(h.c.haulEntryDefaults()).toMatchObject({ tenths: 185, source: MARACAS });
    // A last haul volume of another call sign is not used.
    h.storage.setItem(LAST_HAUL_VOLUME_KEY, JSON.stringify({ callSign: "TD-02", tenths: 111 }));
    expect(h.c.haulEntryDefaults()).toMatchObject({ tenths: 160 });
  });

  it("has no Haul Entry for a ready-mix truck", async () => {
    const h = setup({ callSign: "TM-01" });
    await h.start();
    expect(h.c.haulEntryDefaults()).toBeNull();
    expect(await h.c.confirmHaulEntry({ tenths: 100, scaleTicket: "", source: TAPANA })).toEqual({
      kind: "ignored",
      reason: "NOT_AVAILABLE",
    });
    expect(h.posts).toHaveLength(0);
  });

  it("does not send or persist an invalid entry and returns messages with the value and the range (Req 29.10, 29.11)", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    h.c.setRoute({ source: TAPANA, destination: 3 });
    const before = h.storage.getItem(ROUTE_KEY);

    const high = await h.c.confirmHaulEntry({ tenths: 999, scaleTicket: "", source: TAPANA });
    expect(high.kind).toBe("invalid");
    expect(high.kind === "invalid" && high.tonnage).toMatch(/99\.9\s*yd³/);
    expect(high.kind === "invalid" && high.tonnage).toMatch(/above the 24\.0\s*yd³ maximum/);

    const empty = await h.c.confirmHaulEntry({ tenths: null, scaleTicket: "", source: TAPANA });
    expect(empty.kind === "invalid" && empty.tonnage).toMatch(/0\.0\s*yd³/);

    const badTicket = await h.c.confirmHaulEntry({ tenths: 185, scaleTicket: "A B", source: TAPANA });
    expect(badTicket.kind === "invalid" && badTicket.scaleTicket).toContain("16");
    expect(badTicket.kind === "invalid" && badTicket.tonnage).toBeUndefined();

    const noSource = await h.c.confirmHaulEntry({ tenths: 185, scaleTicket: "", source: null });
    expect(noSource.kind === "invalid" && noSource.source).toContain("Source is not selected");

    expect(h.posts).toHaveLength(0);
    expect(h.storage.getItem(LAST_HAUL_VOLUME_KEY)).toBeNull();
    expect(h.storage.getItem(ROUTE_KEY)).toBe(before);
  });

  it("sends a valid entry with the chosen source, then persists the haul volume and the changed source (Req 3.7, 3.8, 29.7-29.9)", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    h.c.setRoute({ source: TAPANA, destination: 3 });
    const r = await h.c.confirmHaulEntry({ tenths: 185, scaleTicket: "T-1042", source: MARACAS });
    expect(r.kind).toBe("sent");
    expect(h.posts).toHaveLength(1);
    const f = statusOf(h.posts[0]);
    expect(f.header.status).toBe(StatusCode.LOADED);
    expect(f.header.source).toBe(MARACAS);
    expect(f.header.destination).toBe(3);
    expect(f.body.payload).toEqual({ volumeTenths: 185, loadTicket: "T-1042" });
    expect(JSON.parse(h.storage.getItem(LAST_HAUL_VOLUME_KEY) as string)).toEqual({ callSign: "TD-01", tenths: 185 });
    expect(JSON.parse(h.storage.getItem(ROUTE_KEY) as string)).toEqual({ source: MARACAS, destination: 3 });
    expect(view(h).route).toEqual({ source: MARACAS, destination: 3 });
    expect(view(h).confirmation?.text).toContain("LOADED");
    // The next entry starts from the stored values.
    expect(h.c.haulEntryDefaults()).toMatchObject({ tenths: 185, source: MARACAS });
  });

  it("keeps the stored route when the source is unchanged, and stores no route when there was none", async () => {
    const same = setup({ callSign: "TD-01" });
    await same.start();
    same.c.setRoute({ source: TAPANA, destination: 4 });
    const stored = same.storage.getItem(ROUTE_KEY);
    expect((await same.c.confirmHaulEntry({ tenths: 160, scaleTicket: "", source: TAPANA })).kind).toBe("sent");
    expect(same.storage.getItem(ROUTE_KEY)).toBe(stored);

    const none = setup({ callSign: "TD-01" });
    await none.start();
    expect((await none.c.confirmHaulEntry({ tenths: 160, scaleTicket: "", source: TAPANA })).kind).toBe("sent");
    expect(statusOf(none.posts[0]).header.source).toBe(TAPANA);
    // With no route the chosen source becomes the route source. The destination stays unset (0), so the Plant Picker
    // still asks for a plant at DUMPED_AT_HOPPER (haul-cubic-yards Req 11.4).
    expect(JSON.parse(none.storage.getItem(ROUTE_KEY) as string)).toEqual({ source: TAPANA, destination: 0 });
    expect(none.storage.getItem(LAST_HAUL_VOLUME_KEY)).not.toBeNull();
    expect(await none.c.tapStatus(StatusCode.DUMPED_AT_HOPPER)).toEqual({ kind: "open", screen: "plantPicker" });
  });

  it("opening and cancelling the screen changes nothing (Req 29.1, 29.12)", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    h.c.setRoute({ source: TAPANA, destination: 3 });
    const keys = [ROUTE_KEY, LAST_HAUL_VOLUME_KEY, CALL_SIGN_KEY].map((k) => [k, h.storage.getItem(k)]);
    expect(await h.c.tapStatus(StatusCode.LOADED)).toEqual({ kind: "open", screen: "haulEntry" });
    h.c.haulEntryDefaults();
    expect(h.posts).toHaveLength(0);
    expect(keys.map(([k]) => [k, h.storage.getItem(k as string)])).toEqual(keys);
  });

  it("keeps beaconing while the screen is open (Req 29.14)", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    await h.c.tapStatus(StatusCode.LOADED);
    h.c.haulEntryDefaults();
    expect(view(h).beaconing).toBe("ACTIVE");
  });
});

describe("DriverController Plant Picker flow (haul-cubic-yards Req 11.1-11.6)", () => {
  const TAPANA = 1;
  const MARACAS = 2;
  const PLANT_1 = 0x20;
  const PLANT_4 = 0x23;
  const dumped = (h: Harness) => h.posts.map(statusOf).filter((f) => f.header.status === StatusCode.DUMPED_AT_HOPPER);
  const snapshotKeys = (h: Harness) => [ROUTE_KEY, LAST_HAUL_VOLUME_KEY, CALL_SIGN_KEY].map((k) => h.storage.getItem(k));

  it("opens the Plant Picker and sends nothing when no route is stored (Req 11.1)", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    const tx = h.txBytes.length;
    expect(await h.c.tapStatus(StatusCode.DUMPED_AT_HOPPER)).toEqual({ kind: "open", screen: "plantPicker" });
    expect(h.posts).toHaveLength(0);
    expect(h.txBytes).toHaveLength(tx);
    expect(h.storage.getItem(ROUTE_KEY)).toBeNull();
  });

  it("opens the Plant Picker for a non-quarry source, and for a quarry source without a plant (Req 11.1, 11.5)", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    for (const route of [
      { source: 0, destination: PLANT_1 },
      { source: 0x99, destination: PLANT_1 },
      { source: TAPANA, destination: 0 },
      { source: TAPANA, destination: 0x99 },
    ]) {
      h.c.setRoute(route);
      expect(await h.c.tapStatus(StatusCode.DUMPED_AT_HOPPER)).toEqual({ kind: "open", screen: "plantPicker" });
    }
    expect(h.posts).toHaveLength(0);
  });

  it("sends at once with one tap while a quarry source and a plant are stored (Req 11.6)", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    h.c.setRoute({ source: MARACAS, destination: PLANT_4 });
    expect((await h.c.tapStatus(StatusCode.DUMPED_AT_HOPPER)).kind).toBe("sent");
    expect(dumped(h)).toHaveLength(1);
    expect(dumped(h)[0].header).toMatchObject({ source: MARACAS, destination: PLANT_4 });
  });

  it("offers the six plants, and the quarry only when the stored source is not a quarry (Req 11.1, 11.5)", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    const none = h.c.plantPickerDefaults();
    expect(none).toMatchObject({ callSign: "TD-01", source: null, needsSource: true, destination: null });
    expect(none?.plants).toEqual([0x10, 0x20, 0x21, 0x22, 0x23, 0x24]);
    expect(none?.quarries).toEqual([TAPANA, MARACAS]);

    h.c.setRoute({ source: MARACAS, destination: 0 });
    expect(h.c.plantPickerDefaults()).toMatchObject({ source: MARACAS, needsSource: false, destination: null });
    h.c.setRoute({ source: 0, destination: PLANT_1 });
    expect(h.c.plantPickerDefaults()).toMatchObject({ source: null, needsSource: true, destination: PLANT_1 });

    const mix = setup({ callSign: "TM-01" });
    await mix.start();
    expect(mix.c.plantPickerDefaults()).toBeNull();
    expect(await mix.c.confirmPlantPicker({ source: TAPANA, destination: PLANT_1 })).toEqual({
      kind: "ignored",
      reason: "NOT_AVAILABLE",
    });
    expect(mix.posts).toHaveLength(0);
  });

  it("end to end: no route, tap opens the picker, confirm stores the route and sends with the destination, not 0 (Req 11.2)", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    expect(await h.c.tapStatus(StatusCode.DUMPED_AT_HOPPER)).toEqual({ kind: "open", screen: "plantPicker" });
    expect(h.posts).toHaveLength(0);

    const r = await h.c.confirmPlantPicker({ source: TAPANA, destination: PLANT_1 });

    expect(r.kind).toBe("sent");
    expect(dumped(h)).toHaveLength(1);
    expect(dumped(h)[0].header).toMatchObject({ source: TAPANA, destination: PLANT_1 });
    expect(JSON.parse(h.storage.getItem(ROUTE_KEY) as string)).toEqual({ source: TAPANA, destination: PLANT_1 });
    expect(view(h).route).toEqual({ source: TAPANA, destination: PLANT_1 });
    // The next dump goes with one tap and the same destination.
    expect((await h.c.tapStatus(StatusCode.DUMPED_AT_HOPPER)).kind).toBe("sent");
    expect(dumped(h)).toHaveLength(2);
    expect(dumped(h)[1].header.destination).toBe(PLANT_1);
  });

  it("end to end after Haul Entry: the stored source is used and only the plant is asked for (Req 11.4)", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    expect((await h.c.confirmHaulEntry({ tenths: 160, scaleTicket: "", source: MARACAS })).kind).toBe("sent");
    expect(await h.c.tapStatus(StatusCode.DUMPED_AT_HOPPER)).toEqual({ kind: "open", screen: "plantPicker" });
    expect(h.c.plantPickerDefaults()).toMatchObject({ source: MARACAS, needsSource: false });

    expect((await h.c.confirmPlantPicker({ destination: PLANT_4 })).kind).toBe("sent");
    expect(dumped(h)[0].header).toMatchObject({ source: MARACAS, destination: PLANT_4 });
    expect(JSON.parse(h.storage.getItem(ROUTE_KEY) as string)).toEqual({ source: MARACAS, destination: PLANT_4 });
  });

  it("replaces a non-quarry stored source with the chosen quarry (Req 11.5)", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    h.c.setRoute({ source: 0, destination: PLANT_1 });
    expect((await h.c.confirmPlantPicker({ source: MARACAS, destination: PLANT_4 })).kind).toBe("sent");
    expect(dumped(h)[0].header).toMatchObject({ source: MARACAS, destination: PLANT_4 });
    expect(JSON.parse(h.storage.getItem(ROUTE_KEY) as string)).toEqual({ source: MARACAS, destination: PLANT_4 });
  });

  it("an incomplete confirm sends nothing, stores nothing and names the missing choice (Req 11.1, 11.5)", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    const before = snapshotKeys(h);

    const noPlant = await h.c.confirmPlantPicker({ source: TAPANA, destination: null });
    expect(noPlant).toMatchObject({ kind: "invalid" });
    expect(noPlant.kind === "invalid" && noPlant.destination).toContain("Plant is not selected");
    expect(noPlant.kind === "invalid" && noPlant.source).toBeUndefined();

    const notAPlant = await h.c.confirmPlantPicker({ source: TAPANA, destination: 0x99 });
    expect(notAPlant.kind === "invalid" && notAPlant.destination).toContain("Plant is not selected");

    const noSource = await h.c.confirmPlantPicker({ destination: PLANT_1 });
    expect(noSource.kind === "invalid" && noSource.source).toContain("Source is not selected");
    expect(noSource.kind === "invalid" && noSource.destination).toBeUndefined();

    expect(h.posts).toHaveLength(0);
    expect(snapshotKeys(h)).toEqual(before);
  });

  it("cancel: opening and reading the defaults changes no stored key and sends nothing (Req 11.3)", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    h.c.setRoute({ source: 0, destination: PLANT_1 });
    const before = snapshotKeys(h);
    expect(await h.c.tapStatus(StatusCode.DUMPED_AT_HOPPER)).toEqual({ kind: "open", screen: "plantPicker" });
    h.c.plantPickerDefaults();
    expect(h.posts).toHaveLength(0);
    expect(snapshotKeys(h)).toEqual(before);
    expect(view(h).route).toEqual({ source: 0, destination: PLANT_1 });
  });

  it("a failed send leaves the stored route as it was (Req 11.5)", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    h.c.setRoute({ source: 0, destination: PLANT_1 });
    const before = h.storage.getItem(ROUTE_KEY);
    const put = h.outboxStore.put.bind(h.outboxStore);
    h.outboxStore.put = async (store, key, value) => {
      if (store === STORE.outbox) throw new Error("disk full");
      return put(store, key, value);
    };

    const r = await h.c.confirmPlantPicker({ source: MARACAS, destination: PLANT_4 });

    expect(r.kind).toBe("failed");
    expect(h.posts).toHaveLength(0);
    expect(h.storage.getItem(ROUTE_KEY)).toBe(before);
    expect(view(h).route).toEqual({ source: 0, destination: PLANT_1 });
  });

  it("an ignored confirm (busy or audio fault) leaves the stored route as it was", async () => {
    const h = setup({ callSign: "TD-01", modemTx: { ok: false, reason: "AUDIO_FAULT", detail: "no worklet" } });
    await h.start();
    const before = snapshotKeys(h);
    const r = await h.c.confirmPlantPicker({ source: TAPANA, destination: PLANT_1 });
    expect(r.kind).toBe("ignored");
    expect(snapshotKeys(h)).toEqual(before);
    expect(h.posts).toHaveLength(0);
  });
});

describe("DriverController start-up and the old tonnage key (haul-cubic-yards Req 2.6, 2.7)", () => {
  it("removes ghostlink_last_tonnage once, never prefills from it, and keeps call sign and route", async () => {
    const h = setup({ callSign: "TD-01" });
    h.storage.setItem("ghostlink_last_tonnage", JSON.stringify({ callSign: "TD-01", tenths: 185 }));
    h.storage.setItem(ROUTE_KEY, JSON.stringify({ source: 1, destination: 0x20 }));
    await h.start();
    expect(h.storage.getItem("ghostlink_last_tonnage")).toBeNull();
    expect(h.storage.getItem(CALL_SIGN_KEY)).toBe("TD-01");
    expect(JSON.parse(h.storage.getItem(ROUTE_KEY) as string)).toEqual({ source: 1, destination: 0x20 });
    expect(h.c.haulEntryDefaults()).toMatchObject({ tenths: 160 });
  });

  it("confirmHaulEntry writes ghostlink_last_haul_volume and never ghostlink_last_tonnage", async () => {
    const h = setup({ callSign: "TD-01" });
    await h.start();
    expect((await h.c.confirmHaulEntry({ tenths: 185, scaleTicket: "T-1", source: 1 })).kind).toBe("sent");
    expect(JSON.parse(h.storage.getItem("ghostlink_last_haul_volume") as string)).toEqual({ callSign: "TD-01", tenths: 185 });
    expect(h.storage.getItem("ghostlink_last_tonnage")).toBeNull();
  });
});

describe("DriverController Pour Complete flow (task 18.5; Req 5.13, 35.1-35.18)", () => {
  const confirmed = (h: Harness) => h.posts.map((p) => statusOf(p).body).filter((b) => b.status === StatusCode.POUR_COMPLETE);
  const input = (over: Partial<Parameters<DriverController["confirmPourEntry"]>[0]> = {}) => ({
    pouredTenths: 60,
    returnedTenths: 0,
    reasonCode: null,
    signee: "",
    ...over,
  });

  it("opens the entry screen on POUR_COMPLETE with an Active Ticket and withholds the frame (Req 35.1)", async () => {
    const h = setup({ callSign: "TM-01" });
    await h.start();
    await deliver(h);
    const before = h.posts.length;
    const txBefore = h.txBytes.length;
    expect(await h.c.tapStatus(StatusCode.POUR_COMPLETE)).toEqual({ kind: "open", screen: "pourEntry" });
    expect(h.posts.length).toBe(before);
    expect(h.txBytes.length).toBe(txBefore);
    expect(h.c.pourEntryDefaults()).toMatchObject({ ticketId: 10482, revision: 1, ticketTenths: 60, toleranceTenths: 5 });
    expect(view(h).activeTicket?.ticketId).toBe(10482);
  });

  it("prefills the ticket volume as poured, 0.0 returned, no reason selected (Req 35.3, 35.7)", async () => {
    const h = setup({ callSign: "TM-01" });
    await h.start();
    await deliver(h, ticket({ volumeTenths: 75 }));
    await h.c.tapStatus(StatusCode.POUR_COMPLETE);
    const d = h.c.pourEntryDefaults();
    expect(d?.prefill).toEqual({ pouredTenths: 75, returnedTenths: 0, reasonCode: 0, signee: "", persisted: false });
    expect(d?.reasons.map((r) => r.label)).toEqual([
      "Customer refused",
      "Site not ready",
      "Excess order",
      "Rejected, quality",
      "Hydration expired",
      "Other",
    ]);
  });

  it("a valid prefill completes with one confirm: persists, sends, clears the Active Ticket (Req 35.9, 35.11, 35.13)", async () => {
    const h = setup({ callSign: "TM-01" });
    await h.start();
    await deliver(h);
    await h.c.tapStatus(StatusCode.POUR_COMPLETE);
    const r = await h.c.confirmPourEntry(input());
    expect(r.kind).toBe("sent");
    expect(confirmed(h)).toHaveLength(1);
    expect(confirmed(h)[0].payload).toEqual({
      ticketId: 10482,
      revision: 1,
      pouredTenths: 60,
      returnedTenths: 0,
      reasonCode: 0,
      signee: "",
    });
    expect(view(h).activeTicket).toBeNull();
    expect(h.c.pourEntryDefaults()).toBeNull();
  });

  it("sends the reason only while something was returned, and the signee (Req 35.7, 35.8)", async () => {
    const h = setup({ callSign: "TM-01" });
    await h.start();
    await deliver(h);
    await h.c.tapStatus(StatusCode.POUR_COMPLETE);
    const r = await h.c.confirmPourEntry(input({ pouredTenths: 45, returnedTenths: 15, reasonCode: 2, signee: "J. Singh" }));
    expect(r.kind).toBe("sent");
    expect(confirmed(h)[0].payload).toMatchObject({ pouredTenths: 45, returnedTenths: 15, reasonCode: 2, signee: "J. Singh" });

    const zero = setup({ callSign: "TM-01" });
    await zero.start();
    await deliver(zero);
    await zero.c.tapStatus(StatusCode.POUR_COMPLETE);
    await zero.c.confirmPourEntry(input({ reasonCode: 3 }));
    expect(confirmed(zero)[0].payload).toMatchObject({ returnedTenths: 0, reasonCode: 0 });
  });

  it("blocks each invalid entry with the message of the failed rule and sends nothing (Req 35.10)", async () => {
    const h = setup({ callSign: "TM-01" });
    await h.start();
    await deliver(h);
    await h.c.tapStatus(StatusCode.POUR_COMPLETE);
    const sentBefore = h.posts.length;

    const total = await h.c.confirmPourEntry(input({ pouredTenths: 66 }));
    expect(total).toMatchObject({ kind: "invalid", error: "TOTAL" });
    // Ticket volume 6.0 m³ plus tolerance 0.5 m³ gives a permitted maximum total of 6.5 m³.
    expect(total.kind === "invalid" && total.valuesLine.replace(/\u00A0/g, " ")).toMatch(/Poured 6\.6 m³.*Ticket 6\.0 m³.*Max total 6\.5 m³/s);

    const reason = await h.c.confirmPourEntry(input({ pouredTenths: 40, returnedTenths: 20 }));
    expect(reason).toMatchObject({ kind: "invalid", error: "REASON" });

    const signee = await h.c.confirmPourEntry(input({ signee: "x".repeat(33) }));
    expect(signee).toMatchObject({ kind: "invalid", error: "SIGNEE" });

    expect(await h.c.confirmPourEntry(input({ pouredTenths: -1 }))).toMatchObject({ kind: "invalid", error: "VOLUME" });

    expect(h.posts.length).toBe(sentBefore);
    expect(view(h).activeTicket?.ticketId).toBe(10482);
    // The screen stays open: the defaults are still there for another try.
    expect(h.c.pourEntryDefaults()).not.toBeNull();
  });

  it("opening and cancelling changes nothing and sends nothing (Req 35.12)", async () => {
    const h = setup({ callSign: "TM-01" });
    await h.start();
    await deliver(h);
    const keys = [ROUTE_KEY, LAST_HAUL_VOLUME_KEY, CALL_SIGN_KEY].map((k) => [k, h.storage.getItem(k)]);
    const sent = h.posts.length;
    await h.c.tapStatus(StatusCode.POUR_COMPLETE);
    // Cancel is a close in the UI: no controller call. Beacons and the Active Ticket are untouched.
    expect(h.posts.length).toBe(sent);
    expect(view(h).activeTicket?.ticketId).toBe(10482);
    expect(view(h).beaconing).toBe("ACTIVE");
    expect(keys.map(([k]) => [k, h.storage.getItem(k as string)])).toEqual(keys);
    expect(await h.outboxStore.get(STORE.pourEntries, 10482)).toBeUndefined();
  });

  it("prefills a persisted entry on a later tap and re-sends it as a new frame (Req 35.14)", async () => {
    const h = setup({ callSign: "TM-01" });
    await h.start();
    await deliver(h);
    await h.c.tapStatus(StatusCode.POUR_COMPLETE);
    await h.c.confirmPourEntry(input({ pouredTenths: 45, returnedTenths: 15, reasonCode: 4, signee: "A. Ali" }));
    // The ticket is now the Last Poured Ticket and the target of the next tap.
    expect(await h.c.tapStatus(StatusCode.POUR_COMPLETE)).toEqual({ kind: "open", screen: "pourEntry" });
    expect(h.c.pourEntryDefaults()).toMatchObject({
      ticketId: 10482,
      ticketTenths: 60,
      prefill: { pouredTenths: 45, returnedTenths: 15, reasonCode: 4, signee: "A. Ali", persisted: true },
    });
    const seqs = () => h.posts.map((p) => statusOf(p).header).filter((x) => x.status === StatusCode.POUR_COMPLETE).map((x) => x.seq);
    const first = seqs();
    expect((await h.c.confirmPourEntry(input({ pouredTenths: 45, returnedTenths: 15, reasonCode: 4, signee: "A. Ali" }))).kind).toBe("sent");
    expect(seqs()).toHaveLength(first.length + 1);
    expect(new Set(seqs()).size).toBe(seqs().length);
  });

  it("with no ticket and no entry the notice opens, and confirm sends ticket 0, revision 0, zero volumes, NONE (Req 35.15)", async () => {
    const h = setup({ callSign: "TM-01" });
    await h.start();
    const sent = h.posts.length;
    expect(await h.c.tapStatus(StatusCode.POUR_COMPLETE)).toEqual({ kind: "open", screen: "noTicketNotice" });
    expect(h.c.pourEntryDefaults()).toBeNull();
    expect(h.posts.length).toBe(sent);
    expect((await h.c.confirmNoTicketPour()).kind).toBe("sent");
    expect(confirmed(h)).toHaveLength(1);
    expect(confirmed(h)[0].payload).toEqual({
      ticketId: 0,
      revision: 0,
      pouredTenths: 0,
      returnedTenths: 0,
      reasonCode: 0,
      signee: "",
    });
    expect(await h.outboxStore.get(STORE.pourEntries, 0)).toBeUndefined();
  });

  it("has no Pour Complete for a dump truck, and a confirm without an opened screen is ignored", async () => {
    const dump = setup({ callSign: "TD-01" });
    await dump.start();
    expect(await dump.c.tapStatus(StatusCode.POUR_COMPLETE)).toEqual({ kind: "ignored", reason: "NOT_AVAILABLE" });
    const mix = setup({ callSign: "TM-01" });
    await mix.start();
    expect(await mix.c.confirmPourEntry(input())).toEqual({ kind: "ignored", reason: "NOT_AVAILABLE" });
    expect(mix.posts).toHaveLength(0);
  });
});
