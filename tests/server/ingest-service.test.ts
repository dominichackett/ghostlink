import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig, withHaulUnitCutoverAt } from "../fixtures/test-config";
import { encodeFrame } from "../../src/protocol/frame";
import { encodeLoadedPayload } from "../../src/protocol/loaded-payload";
import { DestinationCode, SourceCode, StatusCode, type StatusCodeValue } from "../../src/protocol/types";
import type { AgentEvent } from "../../src/server/agent/crew-agent";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { IngestService, type IngestServiceOptions } from "../../src/server/ingest/ingest-service";
import { RadioFrameBuffer } from "../../src/server/ingest/radio-buffer";

const base = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!base.valid) throw new Error("default config invalid");
const config = { get: () => base.config };

const T0 = 1_700_000_000;
const RECV = new Date((T0 + 5) * 1000);

function frame(status: number, o: { callSign?: string; seq?: number; payload?: Uint8Array } = {}): Uint8Array {
  return encodeFrame({
    callSign: o.callSign ?? "TD-01", source: SourceCode.TAPANA_QTZ, destination: DestinationCode.CONCRETE_PLANT_1,
    status: status as StatusCodeValue, lat: 10.6, lon: -61.5, timestamp: T0, seq: o.seq ?? 1,
  }, o.payload);
}
const loaded = (tenths: number, seq = 1) =>
  frame(StatusCode.LOADED, { seq, payload: encodeLoadedPayload({ volumeTenths: tenths, loadTicket: "ST-1" }) });

function setup(o: Partial<IngestServiceOptions> = {}) {
  const repo = new InMemoryRepo();
  const published: AgentEvent[][] = [];
  const svc = new IngestService({
    repo, config, publish: (e) => { published.push([...e]); },
    sleep: async () => {}, backoff: { initialDelayMs: 1, maxDelayMs: 1, maxAttempts: 2 }, ...o,
  });
  return { repo, svc, published };
}

describe("IngestService", () => {
  it("accepts a frame, stores it and publishes events after commit (Req 14.8, 14.9)", async () => {
    const { repo, svc, published } = setup();
    const r = await svc.ingest(loaded(200), "RADIO", RECV);
    expect(r).toMatchObject({ ok: true, status: 200, outcome: "accepted", frameId: `TD-01:00001:${T0}` });
    expect(await repo.getFrameByFrameId(`TD-01:00001:${T0}`)).toMatchObject({ channel: "RADIO", volumeInBounds: true });
    expect(published).toHaveLength(1);
    expect(published[0]).toContainEqual(expect.objectContaining({ type: "status", status: StatusCode.LOADED }));
  });

  it("deduplicates the same bytes across HTTP and VHF with 200 either way (Req 19.2-19.5)", async () => {
    const { repo, svc, published } = setup();
    const bytes = loaded(200);
    const a = await svc.ingest(bytes, "INTERNET", RECV);
    const b = await svc.ingest(bytes, "RADIO", new Date(RECV.getTime() + 1000));
    expect(a).toMatchObject({ ok: true, status: 200, outcome: "accepted" });
    expect(b).toMatchObject({ ok: true, status: 200, outcome: "duplicate", events: [] });
    const row = await repo.getFrameByFrameId(`TD-01:00001:${T0}`);
    expect(row).toMatchObject({ channel: "INTERNET", dupCount: 1 });
    expect(published).toHaveLength(1);
  });

  it("rejects a bad CRC with 400 and changes nothing (Req 3.13, 3.14)", async () => {
    const { repo, svc, published } = setup();
    const bytes = loaded(200).slice();
    bytes[bytes.length - 1] ^= 0xff;
    expect(await svc.ingest(bytes, "RADIO", RECV)).toMatchObject({ ok: false, status: 400, field: "crc" });
    expect(await repo.getFrameByFrameId(`TD-01:00001:${T0}`)).toBeUndefined();
    expect(published).toHaveLength(0);
  });

  it("rejects 0xC0, an unprovisioned call sign and a malformed 0xD2 payload with 400 (Req 3.26, 3.33, 14.8)", async () => {
    const { svc } = setup();
    expect(await svc.ingest(frame(StatusCode.TICKET_DOWNLINK), "INTERNET", RECV)).toMatchObject({ status: 400, field: "status" });
    expect(await svc.ingest(frame(StatusCode.EN_ROUTE, { callSign: "NOPE-99" }), "INTERNET", RECV))
      .toMatchObject({ status: 400, field: "callSign" });
    expect(await svc.ingest(frame(StatusCode.POUR_COMPLETE, { payload: new Uint8Array(2) }), "INTERNET", RECV))
      .toMatchObject({ status: 400, field: "payload" });
  });

  it("accepts an out-of-bounds LOADED, flags it and records one Tonnage Review Alert (Req 30.1, 30.2)", async () => {
    const { repo, svc, published } = setup();
    const r = await svc.ingest(loaded(9000), "RADIO", RECV);
    expect(r).toMatchObject({ ok: true, outcome: "accepted" });
    expect(await repo.getFrameByFrameId(`TD-01:00001:${T0}`)).toMatchObject({ volumeInBounds: false });
    const alerts = await repo.findAlerts({ type: "TONNAGE_REVIEW" });
    expect(alerts).toHaveLength(1);
    expect(published[0]).toContainEqual(expect.objectContaining({ type: "alert", alertType: "TONNAGE_REVIEW" }));
    await svc.ingest(loaded(9000), "INTERNET", RECV);
    expect(await repo.findAlerts({ type: "TONNAGE_REVIEW" })).toHaveLength(1);
  });

  it("publishes nothing and stores nothing when the transaction rolls back (500)", async () => {
    const logged: string[] = [];
    const { repo, svc, published } = setup({ log: (m) => { logged.push(m); } });
    // The status event is collected before the alert insert fails, so it must be discarded.
    repo.setFailureHook((op) => { if (op === "insertAlert") throw new Error("disk full"); });
    const r = await svc.ingest(loaded(9000), "RADIO", RECV);
    expect(r).toMatchObject({ ok: false, status: 500 });
    expect(published).toHaveLength(0);
    expect(await repo.getFrameByFrameId(`TD-01:00001:${T0}`)).toBeUndefined();
    expect(logged).toHaveLength(1);
    // The same frame is accepted once the fault clears.
    repo.setFailureHook(undefined);
    expect(await svc.ingest(loaded(9000), "RADIO", RECV)).toMatchObject({ ok: true, outcome: "accepted" });
    expect(published).toHaveLength(1);
  });

  it("returns 503 after retrying a connection error, then recovers (Req 14.12)", async () => {
    const { repo, svc, published } = setup();
    let calls = 0;
    repo.setFailureHook((op) => {
      if (op === "insertFrame") { calls++; throw Object.assign(new Error("refused"), { code: "ECONNREFUSED" }); }
    });
    expect(await svc.ingest(loaded(200), "INTERNET", RECV)).toMatchObject({ ok: false, status: 503 });
    expect(calls).toBe(2);
    expect(published).toHaveLength(0);
    repo.setFailureHook(undefined);
    expect(await svc.ingest(loaded(200), "INTERNET", RECV)).toMatchObject({ ok: true, outcome: "accepted" });
  });

  it("does not let a publish failure change the result", async () => {
    const { svc } = setup({ publish: () => { throw new Error("hub down"); }, log: () => {} });
    expect(await svc.ingest(loaded(200), "RADIO", RECV)).toMatchObject({ ok: true, outcome: "accepted" });
  });

  it("keeps a radio frame in the buffer on 503 and ingests it after recovery (Req 14.17)", async () => {
    const { repo, svc, published } = setup();
    repo.setFailureHook((op) => {
      if (op === "insertFrame") throw Object.assign(new Error("refused"), { code: "ECONNREFUSED" });
    });
    const buffer = new RadioFrameBuffer({ ingest: svc.radioIngest(), probe: async () => {} });
    buffer.push(loaded(200), RECV);
    expect(await buffer.flush()).toBe(0);
    expect(buffer.size).toBe(1);
    repo.setFailureHook(undefined);
    expect(await buffer.flush()).toBe(1);
    expect(buffer.size).toBe(0);
    expect(published).toHaveLength(1);
    buffer.stop();
  });
});

describe("IngestService, Haul Unit Cutover Time (haul-cubic-yards Req 2.5)", () => {
  const withCutover = (at: number) => ({ config: { get: () => withHaulUnitCutoverAt(base.config, at) } });
  const stamped = (ts: number, tenths: number, callSign = "TD-01") =>
    encodeFrame({
      callSign, source: SourceCode.TAPANA_QTZ, destination: DestinationCode.CONCRETE_PLANT_1, status: StatusCode.LOADED,
      lat: 10.6, lon: -61.5, timestamp: ts, seq: 1,
    }, encodeLoadedPayload({ volumeTenths: tenths, loadTicket: "ST-1" }));

  it("accepts a LOADED frame stamped before the cutover, stores it unflagged by bounds and raises one pre-cutover alert", async () => {
    const { repo, svc, published } = setup(withCutover(T0 + 100));
    const r = await svc.ingest(stamped(T0, 200), "RADIO", RECV);
    expect(r).toMatchObject({ ok: true, status: 200, outcome: "accepted" });
    expect(await repo.getFrameByFrameId(`TD-01:00001:${T0}`)).toMatchObject({
      netVolumeTenths: 200, loadTicket: "ST-1", volumeInBounds: null,
    });
    const alerts = await repo.findAlerts({ type: "TONNAGE_REVIEW" });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ callSign: "TD-01", frameId: `TD-01:00001:${T0}`, status: "ACTIVE", detail: { preCutover: true } });
    expect(published[0]).toContainEqual(expect.objectContaining({ type: "alert", alertType: "TONNAGE_REVIEW" }));
    // A repeat over the other channel is a duplicate and adds no alert.
    await svc.ingest(stamped(T0, 200), "INTERNET", RECV);
    expect(await repo.findAlerts({ type: "TONNAGE_REVIEW" })).toHaveLength(1);
  });

  it("checks the cutover before the bounds: an out-of-bounds pre-cutover frame gets the pre-cutover alert only", async () => {
    const { repo, svc } = setup(withCutover(T0 + 100));
    await svc.ingest(stamped(T0, 9000), "RADIO", RECV);
    const alerts = await repo.findAlerts({ type: "TONNAGE_REVIEW" });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.detail).toEqual({ preCutover: true });
    expect(await repo.getFrameByFrameId(`TD-01:00001:${T0}`)).toMatchObject({ volumeInBounds: null });
  });

  it("treats only a frame strictly before the cutover as pre-cutover", async () => {
    const { repo, svc } = setup(withCutover(T0));
    await svc.ingest(stamped(T0, 200), "RADIO", RECV); // equal to the cutover: not before it
    expect(await repo.findAlerts({ type: "TONNAGE_REVIEW" })).toEqual([]);
    expect(await repo.getFrameByFrameId(`TD-01:00001:${T0}`)).toMatchObject({ volumeInBounds: true });
  });

  it("applies no cutover when none is configured, and none to a ready-mix truck", async () => {
    const none = setup();
    await none.svc.ingest(stamped(T0, 200), "RADIO", RECV);
    expect(await none.repo.findAlerts({ type: "TONNAGE_REVIEW" })).toEqual([]);

    const mix = setup(withCutover(T0 + 100));
    await mix.svc.ingest(stamped(T0, 200, "TM-01"), "RADIO", RECV);
    expect(await mix.repo.findAlerts({ type: "TONNAGE_REVIEW" })).toEqual([]);
  });
});
