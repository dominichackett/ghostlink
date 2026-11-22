import { describe, it, expect } from "vitest";
import { EventEmitter } from "node:events";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import type { AgentEvent } from "../../src/server/agent/crew-agent";
import { SyncHub, type SyncClient } from "../../src/server/sync/sync-hub";
import { parseClientMessage, type ServerMessage } from "../../src/server/sync/messages";
import { VolumeReportService } from "../../src/server/reports/volume-report";
import {
  bindSocket, createSseResponse, handleTransmitStation, messageToText, receiveText, MAX_CLIENT_MESSAGE_BYTES,
  type SocketLike,
} from "../../src/server/sync/transport";

function makeHub() {
  const repo = new InMemoryRepo();
  const listeners = new Set<(e: AgentEvent) => void>();
  const hub = new SyncHub({
    repo,
    volumeReport: new VolumeReportService(repo, () => -240),
    subscribe: (l) => (listeners.add(l), () => void listeners.delete(l)),
    getOffsetMinutes: () => -240,
    now: () => new Date("2024-03-10T15:00:00Z"),
  });
  return { hub, listeners };
}

function recorder() {
  const messages: ServerMessage[] = [];
  const c: SyncClient = { send: (m) => void messages.push(m) };
  return { c, messages };
}

class FakeSocket extends EventEmitter {
  readyState = 1;
  sent: string[] = [];
  closed = false;
  send(data: string) { this.sent.push(data); }
  close() { this.closed = true; this.readyState = 3; }
}

const put = (body: unknown) =>
  new Request("http://x/api/transmit-station", { method: "PUT", body: typeof body === "string" ? body : JSON.stringify(body) });

describe("hello message (Req 32.8, 7.3)", () => {
  it("is sent first with the session id, before the snapshot", async () => {
    const { hub } = makeHub();
    const r = recorder();
    const session = await hub.attach(r.c);
    expect(r.messages.map((m) => m.type)).toEqual(["hello", "snapshot"]);
    expect(r.messages[0]).toEqual({ type: "hello", sessionId: session.id });
  });
});

describe("parseClientMessage", () => {
  it("accepts the four client messages", () => {
    expect(parseClientMessage({ type: "decoder.discard", reason: "crc" })).toEqual({ type: "decoder.discard", reason: "crc" });
    expect(parseClientMessage({ type: "tx.done", attemptId: 3 })).toEqual({ type: "tx.done", attemptId: 3 });
    expect(parseClientMessage({ type: "tx.failed", attemptId: 3, reason: "busy" })).toEqual({ type: "tx.failed", attemptId: 3, reason: "busy" });
    expect(parseClientMessage({ type: "station.state", audioGranted: true })).toEqual({ type: "station.state", audioGranted: true });
  });

  it.each([
    null, 5, "x", [], {}, { type: "nope" }, { type: "tx.done" }, { type: "tx.done", attemptId: -1 },
    { type: "tx.failed", attemptId: 1.5 }, { type: "station.state", audioGranted: "yes" }, { type: "decoder.discard", reason: 4 },
  ])("rejects %j", (raw) => {
    expect(parseClientMessage(raw)).toBeUndefined();
  });
});

describe("receiveText and messageToText", () => {
  it("drops malformed JSON, invalid messages and oversize payloads without throwing", () => {
    const got: unknown[] = [];
    const s = { receive: (m: unknown) => void got.push(m) };
    expect(receiveText(s, "{not json")).toBe(false);
    expect(receiveText(s, '{"type":"bogus"}')).toBe(false);
    expect(receiveText(s, messageToText("x".repeat(MAX_CLIENT_MESSAGE_BYTES + 1)))).toBe(false);
    expect(receiveText(s, '{"type":"decoder.discard"}')).toBe(true);
    expect(got).toEqual([{ type: "decoder.discard" }]);
  });

  it("decodes Buffer and Buffer[] payloads", () => {
    expect(messageToText(Buffer.from("ab"))).toBe("ab");
    expect(messageToText([Buffer.from("a"), Buffer.from("b")])).toBe("ab");
    expect(messageToText(42)).toBeUndefined();
  });
});

describe("bindSocket (Req 7.1, 7.2)", () => {
  it("sends hello and snapshot, forwards valid messages, ignores bad ones and detaches on close", async () => {
    const { hub } = makeHub();
    const sock = new FakeSocket();
    const bound = bindSocket(hub, sock as unknown as SocketLike);
    sock.emit("message", Buffer.from('{"type":"decoder.discard"}')); // arrives before attach resolves
    const session = await bound;
    // The early discard is replayed after attach and broadcasts counts.
    expect(sock.sent.map((s) => JSON.parse(s).type)).toEqual(["hello", "snapshot", "counts"]);
    expect(hub.getCounts().discards).toBe(1);

    sock.emit("message", Buffer.from("garbage"));
    sock.emit("message", Buffer.from('{"type":"decoder.discard"}'));
    expect(hub.getCounts().discards).toBe(2);

    sock.emit("close");
    expect(hub.clientCount).toBe(0);
    session.detach(); // idempotent
  });

  it("removes a client whose socket is no longer open", async () => {
    const { hub } = makeHub();
    const sock = new FakeSocket();
    sock.readyState = 3;
    await bindSocket(hub, sock as unknown as SocketLike);
    expect(hub.clientCount).toBe(0);
    expect(sock.sent).toEqual([]);
  });
});

describe("createSseResponse (Req 7.4)", () => {
  async function readChunks(res: Response, n: number): Promise<string> {
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let out = "";
    for (let i = 0; i < n; i++) out += dec.decode((await reader.read()).value);
    reader.releaseLock();
    return out;
  }

  it("streams hello then snapshot as SSE data and detaches when the request aborts", async () => {
    const { hub } = makeHub();
    const ac = new AbortController();
    const res = createSseResponse(hub, { signal: ac.signal, heartbeatMs: 1_000_000 });
    expect(res.headers.get("Content-Type")).toContain("text/event-stream");
    const text = await readChunks(res, 3); // retry line, hello, snapshot
    const events = [...text.matchAll(/^data: (.*)$/gm)].map((m) => JSON.parse(m[1]).type);
    expect(events).toEqual(["hello", "snapshot"]);
    expect(hub.clientCount).toBe(1);
    ac.abort();
    expect(hub.clientCount).toBe(0);
  });

  it("delivers broadcast messages and stops the heartbeat on cancel", async () => {
    const { hub } = makeHub();
    let cleared = 0;
    const res = createSseResponse(hub, {
      heartbeatMs: 10, setInterval: () => ({}), clearInterval: () => void cleared++,
    });
    const reader = res.body!.getReader();
    await reader.read(); // retry
    await reader.read(); // hello
    await reader.read(); // snapshot
    hub.broadcast({ type: "noContact", callSign: "DUMP-01", flag: true });
    const dec = new TextDecoder();
    expect(dec.decode((await reader.read()).value)).toContain('"type":"noContact"');
    await reader.cancel();
    expect(hub.clientCount).toBe(0);
    expect(cleared).toBe(1);
  });
});

describe("PUT /api/transmit-station handler (Req 32.8)", () => {
  it("enables the session, then disables it", async () => {
    const { hub } = makeHub();
    const r = recorder();
    const s = await hub.attach(r.c);
    let res = await handleTransmitStation(put({ sessionId: s.id, enabled: true }), hub);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sessionId: s.id, enabled: true });
    expect(hub.getStation()?.sessionId).toBe(s.id);
    res = await handleTransmitStation(put({ sessionId: s.id, enabled: false }), hub);
    expect(await res.json()).toEqual({ sessionId: s.id, enabled: false });
    expect(hub.getStation()).toBeUndefined();
  });

  it("enabling a second session disables the first and sends it a notice", async () => {
    const { hub } = makeHub();
    const a = recorder();
    const b = recorder();
    const sa = await hub.attach(a.c);
    const sb = await hub.attach(b.c);
    await handleTransmitStation(put({ sessionId: sa.id, enabled: true }), hub);
    await handleTransmitStation(put({ sessionId: sb.id, enabled: true }), hub);
    expect(hub.getStation()?.sessionId).toBe(sb.id);
    expect(a.messages.at(-1)).toMatchObject({ type: "notice", code: "STATION_DISABLED" });
  });

  it.each([
    ["not json", "{", "body"],
    ["array", [], "body"],
    ["no sessionId", { enabled: true }, "sessionId"],
    ["numeric sessionId", { sessionId: 1, enabled: true }, "sessionId"],
    ["no enabled", { sessionId: "c1" }, "enabled"],
    ["string enabled", { sessionId: "c1", enabled: "true" }, "enabled"],
  ])("returns 400 for %s", async (_n, body, field) => {
    const { hub } = makeHub();
    await expect(handleTransmitStation(put(body), hub)).rejects.toMatchObject({ status: 400, field });
  });

  it("returns 404 for an unknown session", async () => {
    const { hub } = makeHub();
    await expect(handleTransmitStation(put({ sessionId: "c99", enabled: true }), hub)).rejects.toMatchObject({ status: 404 });
  });
});

describe("SSE fallback delivers the same messages as a direct client (Req 7.4, 7.6)", () => {
  it("streams the same snapshot and events, in the same order, apart from the hello session id", async () => {
    const { hub } = makeHub();
    const direct = recorder();
    await hub.attach(direct.c);
    const res = createSseResponse(hub, { heartbeatMs: 1_000_000 });
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    const got: unknown[] = [];
    const read = async () => {
      const text = dec.decode((await reader.read()).value);
      for (const m of text.matchAll(/^data: (.*)$/gm)) got.push(JSON.parse(m[1]!));
    };
    await read(); // retry
    await read(); // hello
    await read(); // snapshot
    hub.broadcast({ type: "noContact", callSign: "DUMP-01", flag: true });
    hub.broadcast({ type: "noContact", callSign: "MIX-01", flag: false });
    await read();
    await read();
    await reader.cancel();
    const wire = (ms: ServerMessage[]) => JSON.parse(JSON.stringify(ms.filter((m) => m.type !== "hello")));
    expect(got.filter((m) => (m as { type: string }).type !== "hello")).toEqual(wire(direct.messages));
    expect((got[0] as { type: string }).type).toBe("hello");
    expect(direct.messages.map((m) => m.type)).toEqual(["hello", "snapshot", "noContact", "noContact"]);
  });
});
