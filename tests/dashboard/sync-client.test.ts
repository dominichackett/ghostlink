import { describe, expect, it } from "vitest";
import { FleetState } from "../../src/dashboard/fleet-state";
import {
  FLEET_PATH, RECONNECT_MS, SSE_PATH, SyncClient, WS_PATH,
  type EventSourceLike, type SyncClientDeps, type WebSocketLike,
} from "../../src/dashboard/sync-client";
import type { SnapshotMessage } from "../../src/server/sync/messages";

const T0 = Date.parse("2025-03-10T14:00:00.000Z");

class FakeWs implements WebSocketLike {
  readyState = 0;
  sent: string[] = [];
  closed = false;
  onopen: WebSocketLike["onopen"] = null;
  onmessage: WebSocketLike["onmessage"] = null;
  onclose: WebSocketLike["onclose"] = null;
  onerror: WebSocketLike["onerror"] = null;
  send(d: string) { this.sent.push(d); }
  close() { this.closed = true; this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.({}); }
  receive(m: unknown) { this.onmessage?.({ data: JSON.stringify(m) }); }
  drop() { this.readyState = 3; this.onerror?.({}); this.onclose?.({}); }
}
class FakeEs implements EventSourceLike {
  closed = false;
  onopen: EventSourceLike["onopen"] = null;
  onmessage: EventSourceLike["onmessage"] = null;
  onerror: EventSourceLike["onerror"] = null;
  close() { this.closed = true; }
  open() { this.onopen?.({}); }
  receive(m: unknown) { this.onmessage?.({ data: JSON.stringify(m) }); }
  fail() { this.onerror?.({}); }
}

function harness(fleetRows: unknown[] = []) {
  const sockets: FakeWs[] = [];
  const sources: FakeEs[] = [];
  const timers: { fn: () => void; ms: number; id: number; live: boolean }[] = [];
  const fetched: string[] = [];
  const deps: SyncClientDeps = {
    createWebSocket: (path) => { expect(path).toBe(WS_PATH); const w = new FakeWs(); sockets.push(w); return w; },
    createEventSource: (path) => { expect(path).toBe(SSE_PATH); const e = new FakeEs(); sources.push(e); return e; },
    fetch: async (url) => { fetched.push(url); return { ok: true, json: async () => ({ fleet: fleetRows }) }; },
    setTimeout: (fn, ms) => { const t = { fn, ms, id: timers.length, live: true }; timers.push(t); return t.id; },
    clearTimeout: (h) => { const t = timers[h as number]; if (t) t.live = false; },
  };
  let now = T0;
  const fleet = new FleetState({ now: () => now });
  const client = new SyncClient({ fleet, deps });
  const live = () => timers.filter((t) => t.live);
  const fire = () => { const t = live()[0]; t.live = false; t.fn(); return t; };
  return { client, fleet, sockets, sources, timers, fetched, live, fire, setNow: (n: number) => { now = n; } };
}

const snap = (over: Partial<SnapshotMessage> = {}): SnapshotMessage => ({
  type: "snapshot", configVersion: 0, fleet: [{ callSign: "DT01", vehicleClass: "DUMP" }], inventory: [], alerts: [], tickets: [],
  counts: { statusFrames: { RADIO: 0, INTERNET: 0 }, beacons: { RADIO: 0, INTERNET: 0 }, acks: { RADIO: 0, INTERNET: 0 }, validStatusFrames: 0, discards: 0 },
  hydration: [], tonnageToday: [], pours: [], returnedConcrete: [], demurrage: [], volumeSummaryToday: {}, ...over,
});
const frameMsg = (n: number) => ({
  type: "frame", channel: "RADIO",
  frame: { frameId: `DT01:0000${n}:${n}`, callSign: "DT01", status: 0xa0, lat: 10, lon: -61, frameTs: new Date(T0 + n).toISOString(), receivedAt: new Date(T0 + n).toISOString() },
});

describe("SyncClient connection (Req 7.1, 7.3, 7.4, 46.11)", () => {
  it("opens the WebSocket, goes online, and applies the snapshot before any event", () => {
    const h = harness();
    h.client.start();
    const ws = h.sockets[0];
    expect(h.client.connectionState).toBe("offline");
    ws.open();
    expect(h.client.connectionState).toBe("online");
    expect(h.client.transport).toBe("ws");
    ws.receive({ type: "hello", sessionId: "c7" });
    expect(h.client.sessionId).toBe("c7");
    ws.receive(frameMsg(1)); // before the snapshot: ignored
    expect(h.client.getSnapshot().frames).toHaveLength(0);
    expect(h.client.loadState("fleet")).toBe("loading");
    ws.receive(snap());
    expect(h.client.loadState("fleet")).toBe("ready");
    expect(h.client.lastUpdateMs("fleet")).toBe(T0);
    ws.receive(frameMsg(2));
    expect(h.client.getSnapshot().frames).toHaveLength(1);
    expect(h.client.alerts).toBe(h.fleet.alerts);
  });

  it("falls back to SSE at once when the WebSocket does not open", () => {
    const h = harness();
    h.client.start();
    h.sockets[0].drop();
    expect(h.sources).toHaveLength(1);
    expect(h.live()).toHaveLength(0);
    h.sources[0].open();
    expect(h.client.transport).toBe("sse");
    expect(h.client.connectionState).toBe("online");
    h.sources[0].receive(snap());
    h.sources[0].receive(frameMsg(3));
    expect(h.client.getSnapshot().frames).toHaveLength(1);
    expect(h.client.send({ type: "decoder.discard" })).toBe(false); // SSE cannot carry client messages
  });

  it("goes offline when the stream fails, keeps the data and reconnects every 5 s", () => {
    const h = harness();
    h.client.start();
    h.sockets[0].open();
    h.sockets[0].receive(snap());
    h.sockets[0].drop();
    expect(h.client.connectionState).toBe("offline");
    expect(h.client.getSnapshot().trucks).toHaveLength(1);
    expect(h.client.lastUpdateMs("fleet")).toBe(T0);
    expect(h.fleet.panelView("fleet", true)).toBe("offline");
    expect(h.live()).toHaveLength(1);
    expect(h.live()[0].ms).toBe(RECONNECT_MS);
    expect(RECONNECT_MS).toBe(5000);
    expect(h.sockets).toHaveLength(1);
    h.fire();
    expect(h.sockets).toHaveLength(2); // tries the WebSocket again
    h.sockets[1].drop(); // never opened: SSE
    expect(h.sources).toHaveLength(1);
    h.sources[0].fail();
    expect(h.live()).toHaveLength(1);
    expect(h.live()[0].ms).toBe(RECONNECT_MS);
    h.fire();
    expect(h.sockets).toHaveLength(3);
    h.sockets[2].open();
    h.sockets[2].receive(snap());
    expect(h.client.connectionState).toBe("online");
    expect(h.live()).toHaveLength(0);
  });

  it("shows the error state when the connection drops before the snapshot", () => {
    const h = harness();
    h.client.start();
    h.sockets[0].open();
    h.sockets[0].drop();
    expect(h.client.loadState("fleet")).toBe("error");
    expect(h.fleet.panelView("fleet", false)).toBe("error");
  });

  it("ignores late callbacks of a replaced connection and stops cleanly", () => {
    const h = harness();
    h.client.start();
    const first = h.sockets[0];
    first.open();
    first.receive(snap());
    first.drop();
    h.fire();
    first.receive(frameMsg(9)); // the old socket is dead
    expect(h.client.getSnapshot().frames).toHaveLength(0);
    h.client.stop();
    expect(h.sockets[1].closed).toBe(true);
    expect(h.client.connectionState).toBe("offline");
    expect(h.live()).toHaveLength(0);
  });

  it("sends client messages over the open WebSocket only", () => {
    const h = harness();
    h.client.start();
    expect(h.client.send({ type: "decoder.discard", reason: "x" })).toBe(false);
    h.sockets[0].open();
    expect(h.client.send({ type: "decoder.discard", reason: "x" })).toBe(true);
    expect(JSON.parse(h.sockets[0].sent[0])).toEqual({ type: "decoder.discard", reason: "x" });
  });

  it("seeds NO CONTACT flags from /api/fleet after the snapshot", async () => {
    const h = harness([{ callSign: "DT01", noContact: true }]);
    h.client.start();
    h.sockets[0].open();
    h.sockets[0].receive(snap());
    await new Promise((r) => setTimeout(r, 0));
    expect(h.fetched).toEqual([FLEET_PATH]);
    expect(h.client.getSnapshot().trucks[0].noContact).toBe(true);
  });

  it("passes every parsed message to onMessage and survives malformed data", () => {
    const seen: string[] = [];
    const h2 = harness();
    const c2 = new SyncClient({ fleet: h2.fleet, onMessage: (m) => seen.push(m.type), deps: {
      createWebSocket: () => { const w = new FakeWs(); h2.sockets.push(w); return w; },
      createEventSource: () => new FakeEs(),
      fetch: async () => ({ ok: false, json: async () => ({}) }),
      setTimeout: () => 0, clearTimeout: () => undefined,
    } });
    c2.start();
    const ws = h2.sockets[0];
    ws.open();
    ws.onmessage?.({ data: "{not json" });
    ws.onmessage?.({ data: 42 });
    ws.receive({ type: "tx.cmd", attemptId: 1, frames: [] });
    expect(seen).toEqual(["tx.cmd"]);
  });
});

describe("SyncClient Transmit Station role (Req 32.8, 32.10)", () => {
  it("follows `station` messages, resets on a new connection and while disconnected", () => {
    const h = harness();
    const seen: string[] = [];
    h.client.subscribeStation(() => seen.push(h.client.getStationRole()));
    h.client.start();
    const ws = h.sockets[0];
    ws.open();
    ws.receive({ type: "hello", sessionId: "c1" });
    ws.receive(snap());
    expect(h.client.getStationRole()).toBe("none");
    ws.receive({ type: "station", role: "this-browser" });
    ws.receive({ type: "station", role: "this-browser" }); // no change, no notification
    ws.receive({ type: "station", role: "other-browser" });
    ws.receive({ type: "station", role: "bogus" });
    expect(h.client.getStationRole()).toBe("other-browser");
    expect(seen).toEqual(["this-browser", "other-browser"]);
    ws.drop();
    expect(h.client.getStationRole()).toBe("none");
    expect(seen.at(-1)).toBe("none");
  });
});
