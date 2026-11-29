import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig, withHaulUnitCutoverAt } from "../fixtures/test-config";
import { encodeFrame, parseFrame, type ParsedFrame } from "../../src/protocol/frame";
import { encodeLoadedPayload } from "../../src/protocol/loaded-payload";
import { DestinationCode, SourceCode, StatusCode, type StatusCodeValue } from "../../src/protocol/types";
import { acknowledgeAlert, raiseTonnageReview } from "../../src/server/agent/alerts";
import { applyFrame, type AgentEvent } from "../../src/server/agent/crew-agent";
import {
  aggregateForSource, cumulativeTonnage, decideHaulVolume, operationalDayBounds, plantForDestination,
} from "../../src/server/agent/inventory";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { harness, haulFrame } from "./haul-ingest-helpers";

const base = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!base.valid) throw new Error("default config invalid");
const cfg = base.config;
const config = { get: () => cfg };

const T0 = 1_700_000_000;
const at = (sec: number) => new Date(sec * 1000);
const PLANT = "CONCRETE_PLANT_1";

interface B { callSign?: string; status: StatusCodeValue; ts: number; seq: number; source?: number; dest?: number }
function build(h: B, payload: Uint8Array = new Uint8Array(0)): { raw: Uint8Array; parsed: ParsedFrame } {
  const raw = encodeFrame({
    callSign: h.callSign ?? "TD-01", source: h.source ?? SourceCode.TAPANA_QTZ,
    destination: h.dest ?? DestinationCode.CONCRETE_PLANT_1, status: h.status, lat: 10.6, lon: -61.5,
    timestamp: h.ts, seq: h.seq,
  }, payload);
  const parsed = parseFrame(raw, { mode: "ingest" });
  if (!parsed.ok) throw new Error(`parse failed: ${parsed.reason}`);
  return { raw, parsed };
}

async function ingest(repo: InMemoryRepo, f: ReturnType<typeof build>, receivedAt = at(T0), conf = config) {
  const events: AgentEvent[] = [];
  await repo.transaction((r) => applyFrame(f.parsed, { repo: r, config: conf, raw: f.raw, channel: "RADIO", receivedAt, events }));
  return events;
}

const loaded = (ts: number, seq: number, tenths?: number, ticket = "S-1", source: number = SourceCode.TAPANA_QTZ) =>
  build({ status: StatusCode.LOADED, ts, seq, source },
    tenths === undefined ? new Uint8Array(0) : encodeLoadedPayload({ volumeTenths: tenths, loadTicket: ticket }));
const dumped = (ts: number, seq: number, o: Partial<B> = {}) => build({ status: StatusCode.DUMPED_AT_HOPPER, ts, seq, ...o });

async function log(repo: InMemoryRepo) {
  return repo.listTonnageLog(at(0), at(T0 * 2));
}

describe("code mapping", () => {
  it("maps source and destination codes (Req 8.2)", () => {
    expect(aggregateForSource(SourceCode.TAPANA_QTZ)).toBe("QUARTZITE");
    expect(aggregateForSource(SourceCode.MARACAS_LMS)).toBe("LIMESTONE");
    expect(aggregateForSource(SourceCode.DOWNLINK)).toBeUndefined();
    expect(plantForDestination(DestinationCode.CONCRETE_PLANT_3)).toBe("CONCRETE_PLANT_3");
    expect(plantForDestination(DestinationCode.DOWNLINK)).toBeUndefined();
  });
});

describe("DUMPED_AT_HOPPER from a dump truck", () => {
  it("uses the entered tonnage, scale ticket and ENTERED, with matching inventory (Req 8.1, 10.1, 10.7)", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, loaded(T0, 1, 237, "SC-77"));
    const events = await ingest(repo, dumped(T0 + 600, 2));
    const [e] = await log(repo);
    expect(e).toMatchObject({
      callSign: "TD-01", volumeTenths: 237, volumeSource: "ENTERED", loadTicket: "SC-77", lon: -61.5,
      sourceCode: SourceCode.TAPANA_QTZ, destCode: DestinationCode.CONCRETE_PLANT_1, ts: at(T0 + 600),
    });
    expect(e!.lat).toBeCloseTo(10.6, 5);
    expect(e!.loadedFrameId).toBe(`TD-01:00001:${T0}`);
    expect(await repo.getInventory(PLANT, "QUARTZITE")).toBe(237);
    expect(await repo.getInventory(PLANT, "LIMESTONE")).toBeUndefined();
    expect(events).toContainEqual({ type: "inventory", plantCode: PLANT, aggregate: "QUARTZITE", levelTenths: 237 });
  });

  it("keeps quartzite and limestone separate (Req 8.2)", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, loaded(T0, 1, 100, "A", SourceCode.TAPANA_QTZ));
    await ingest(repo, dumped(T0 + 1, 2));
    await ingest(repo, loaded(T0 + 2, 3, 50, "B", SourceCode.MARACAS_LMS));
    await ingest(repo, dumped(T0 + 3, 4, { source: SourceCode.MARACAS_LMS }));
    expect(await repo.getInventory(PLANT, "QUARTZITE")).toBe(100);
    expect(await repo.getInventory(PLANT, "LIMESTONE")).toBe(50);
  });

  it.each([
    ["no LOADED", async () => {}],
    ["an empty-payload LOADED", async (repo: InMemoryRepo) => { await ingest(repo, loaded(T0, 1)); }],
  ])("falls back to nominal ESTIMATED with %s (Req 8.1)", async (_n, setup) => {
    const repo = new InMemoryRepo();
    await setup(repo);
    await ingest(repo, dumped(T0 + 5, 2));
    const [e] = await log(repo);
    expect(e).toMatchObject({ volumeTenths: 160, volumeSource: "ESTIMATED", loadTicket: null });
    expect(await repo.getInventory(PLANT, "QUARTZITE")).toBe(160);
  });

  it("consumes the LOADED frame so a second DUMPED is ESTIMATED", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, loaded(T0, 1, 123));
    await ingest(repo, dumped(T0 + 1, 2));
    await ingest(repo, dumped(T0 + 2, 3));
    expect((await log(repo)).map((e) => [e.volumeTenths, e.volumeSource])).toEqual([[123, "ENTERED"], [160, "ESTIMATED"]]);
  });

  it("uses the per-call-sign nominal tonnage when configured", async () => {
    const c = structuredClone(cfg);
    c.callSigns["TD-01"] = { vehicleClass: "DUMP_TRUCK", nominalTons: 18.5 };
    const repo = new InMemoryRepo();
    await ingest(repo, dumped(T0, 1), at(T0), { get: () => c });
    expect((await log(repo))[0]!.volumeTenths).toBe(185);
  });

  it("treats a LOADED carrying a Tonnage Review Alert as ESTIMATED and links the alert (Req 30.17)", async () => {
    const repo = new InMemoryRepo();
    const f = loaded(T0, 1, 9000);
    await ingest(repo, f);
    await repo.transaction((r) => raiseTonnageReview(r, {
      callSign: "TD-01", frameId: `TD-01:00001:${T0}`, reportedTenths: 9000, minTenths: 80, maxTenths: 240, createdAt: at(T0),
    }, []));
    await ingest(repo, dumped(T0 + 5, 2));
    const [e] = await log(repo);
    expect(e).toMatchObject({ volumeTenths: 160, volumeSource: "ESTIMATED", loadTicket: null });
    const [alert] = await repo.findAlerts({ type: "TONNAGE_REVIEW" });
    expect(alert!.tonnageLogId).toBe(e!.id);
    expect(alert!.status).toBe("ACTIVE");
  });

  it("treats a frame stored out of bounds as ESTIMATED", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, loaded(T0, 1, 9000));
    // ingest (task 9.6) sets tonnage_in_bounds = 0 on the stored frame
    const inner = repo as unknown as { state: { frames: { frameId: string; volumeInBounds: boolean | null }[] } };
    inner.state.frames.find((x) => x.frameId === `TD-01:00001:${T0}`)!.volumeInBounds = false;
    await ingest(repo, dumped(T0 + 5, 2));
    expect((await log(repo))[0]).toMatchObject({ volumeTenths: 160, volumeSource: "ESTIMATED" });
  });

  it("does nothing for a ready-mix call sign (Req 36.13)", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, dumped(T0, 1, { callSign: "TM-01" }));
    expect(await log(repo)).toEqual([]);
    expect(await repo.getInventory(PLANT, "QUARTZITE")).toBeUndefined();
  });

  it("a repeated frame changes nothing (Req 27.6)", async () => {
    const repo = new InMemoryRepo();
    const d = dumped(T0, 1);
    await ingest(repo, d);
    await ingest(repo, d);
    expect(await repo.getInventory(PLANT, "QUARTZITE")).toBe(160);
    expect(await log(repo)).toHaveLength(1);
  });
});

describe("low-stock alerts (Req 8.3, 8.5)", () => {
  const lowCfg = () => {
    const c = structuredClone(cfg);
    c.lowStockTons[PLANT] = { QUARTZITE: 50, LIMESTONE: 10 };
    return { get: () => c };
  };

  it("emits one alert per plant and aggregate while one is unacknowledged", async () => {
    const repo = new InMemoryRepo();
    const c = lowCfg();
    const events = await ingest(repo, dumped(T0, 1), at(T0), c); // 16.0 yd³ < 50.0 yd³
    expect(await repo.findAlerts({ type: "LOW_STOCK" })).toHaveLength(1);
    expect(events.filter((e) => e.type === "alert")).toHaveLength(1);
    await ingest(repo, dumped(T0 + 1, 2), at(T0), c); // 32.0 yd³, still low
    const alerts = await repo.findAlerts({ type: "LOW_STOCK" });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      plantCode: PLANT, aggregate: "QUARTZITE", levelTenths: 160, thresholdTenths: 500, status: "ACTIVE",
    });
  });

  it("does not alert at or above the threshold, and not for the other aggregate", async () => {
    const repo = new InMemoryRepo();
    const c = lowCfg();
    await ingest(repo, dumped(T0, 1, { source: SourceCode.MARACAS_LMS }), at(T0), c); // 16.0 yd³ >= 10.0 yd³
    expect(await repo.findAlerts({ type: "LOW_STOCK" })).toEqual([]);
  });

  it("raises a new alert after the previous one is acknowledged", async () => {
    const repo = new InMemoryRepo();
    const c = lowCfg();
    await ingest(repo, dumped(T0, 1), at(T0), c);
    const [first] = await repo.findAlerts({ type: "LOW_STOCK" });
    const ack = await acknowledgeAlert(repo, first!.id, "dispatcher", at(T0 + 10));
    expect(ack.ok).toBe(true);
    expect(await repo.getAlert(first!.id)).toMatchObject({ status: "ACKNOWLEDGED", acknowledgedBy: "dispatcher", acknowledgedAt: at(T0 + 10) });
    await ingest(repo, dumped(T0 + 20, 2), at(T0), c);
    expect(await repo.findAlerts({ type: "LOW_STOCK" })).toHaveLength(2);
  });

  it("acknowledging twice or a missing alert reports why", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, dumped(T0, 1), at(T0), lowCfg());
    const [a] = await repo.findAlerts({ type: "LOW_STOCK" });
    await acknowledgeAlert(repo, a!.id, "d", at(T0));
    expect(await acknowledgeAlert(repo, a!.id, "d", at(T0))).toEqual({ ok: false, reason: "not_active" });
    expect(await acknowledgeAlert(repo, 9999, "d", at(T0))).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("cumulative tonnage (Req 10.3, 10.6)", () => {
  it("computes operational day bounds in UTC-04:00", () => {
    const { start, end } = operationalDayBounds(new Date("2024-03-10T03:30:00Z"), -240); // 23:30 local on 9 March
    expect(start.toISOString()).toBe("2024-03-09T04:00:00.000Z");
    expect(end.toISOString()).toBe("2024-03-10T04:00:00.000Z");
  });

  it("sums per source-destination pair for the day with the ESTIMATED portion", async () => {
    const repo = new InMemoryRepo();
    const day = Math.floor(new Date("2024-03-09T15:00:00Z").getTime() / 1000);
    await ingest(repo, loaded(day, 1, 100));
    await ingest(repo, dumped(day + 10, 2)); // ENTERED 10.0 yd³
    await ingest(repo, dumped(day + 20, 3)); // ESTIMATED 16.0 yd³
    await ingest(repo, dumped(day + 30, 4, { dest: DestinationCode.BLOCK_PLANT })); // other pair, ESTIMATED
    await ingest(repo, dumped(day - 86_400, 5)); // previous day, excluded
    const sums = await cumulativeTonnage(repo, cfg, at(day));
    expect(sums).toEqual([
      { sourceCode: 1, destCode: DestinationCode.BLOCK_PLANT, totalTenths: 160, estimatedTenths: 160 },
      { sourceCode: 1, destCode: DestinationCode.CONCRETE_PLANT_1, totalTenths: 260, estimatedTenths: 160 },
    ]);
  });
});

describe("Unrouted Dump Alert (haul-cubic-yards Req 12.1-12.3, 12.8, 12.9)", () => {
  const unroutedAlerts = (repo: InMemoryRepo) => repo.findAlerts({ type: "DUMP_UNROUTED" });

  it.each([
    ["no destination", { dest: DestinationCode.DOWNLINK }],
    ["a destination that is not a plant", { dest: 0x30 }],
    ["no source", { source: SourceCode.DOWNLINK }],
    ["a source that is not a quarry", { source: 0x03 }],
  ] as const)("raises one alert and books nothing for %s", async (_name, route: { source?: number; dest?: number }) => {
    const repo = new InMemoryRepo();
    const events = await ingest(repo, dumped(T0, 1, route));
    expect(await log(repo)).toEqual([]);
    expect(await repo.listInventory()).toEqual([]);
    const alerts = await unroutedAlerts(repo);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      callSign: "TD-01", frameId: `TD-01:00001:${T0}`, status: "ACTIVE", createdAt: at(T0),
      detail: { sourceCode: route.source ?? SourceCode.TAPANA_QTZ, destCode: route.dest ?? DestinationCode.CONCRETE_PLANT_1 },
    });
    expect(events).toContainEqual({ type: "alert", alertType: "DUMP_UNROUTED", alertId: alerts[0]!.id, callSign: "TD-01" });
    expect(events.map((e) => e.type)).not.toContain("tonnage");
    expect(events.map((e) => e.type)).not.toContain("inventory");
  });

  it("still stores the frame, records the load status and consumes the open LOADED frame (Req 12.8)", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, loaded(T0, 1, 200, "S-9"));
    await ingest(repo, dumped(T0 + 30, 2, { dest: DestinationCode.DOWNLINK }));
    expect(await repo.getFrameByFrameId(`TD-01:00002:${T0 + 30}`)).toMatchObject({ status: StatusCode.DUMPED_AT_HOPPER });
    expect(await repo.getTruck("TD-01")).toMatchObject({ lastStatus: StatusCode.DUMPED_AT_HOPPER, openLoadedFrameId: null });
    // The consumed LOADED frame is not reused by the next dump, which books the Nominal Load (Req 12.8).
    await ingest(repo, dumped(T0 + 60, 3));
    expect((await log(repo)).map((e) => [e.volumeTenths, e.volumeSource])).toEqual([[160, "ESTIMATED"]]);
  });

  it("uses the source of the linked LOADED frame, and raises nothing when it names a quarry", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, loaded(T0, 1, 200, "S-1", SourceCode.MARACAS_LMS));
    await ingest(repo, dumped(T0 + 1, 2, { source: SourceCode.DOWNLINK }));
    expect(await unroutedAlerts(repo)).toEqual([]);
    expect(await repo.getInventory(PLANT, "LIMESTONE")).toBe(200);
  });

  it("names the source of the linked LOADED frame when neither frame names a quarry", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, loaded(T0, 1, 200, "S-1", 0x07));
    await ingest(repo, dumped(T0 + 1, 2, { source: 0x09 }));
    expect((await unroutedAlerts(repo))[0]!.detail).toEqual({ sourceCode: 0x07, destCode: DestinationCode.CONCRETE_PLANT_1 });
  });

  it("raises no alert for a quarry source and a plant destination (Req 12.9)", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, dumped(T0, 1));
    expect(await unroutedAlerts(repo)).toEqual([]);
  });

  it("a duplicate frame raises no second alert and no second event", async () => {
    const repo = new InMemoryRepo();
    const d = dumped(T0, 1, { dest: DestinationCode.DOWNLINK });
    await ingest(repo, d);
    const again = await ingest(repo, d);
    expect(await unroutedAlerts(repo)).toHaveLength(1);
    expect(again.filter((e) => e.type === "alert")).toEqual([]);
  });

  it("raises it for a pre-cutover LOADED frame too: both rules apply (Req 2.5, 12.1)", async () => {
    const h = harness(withHaulUnitCutoverAt(cfg, T0 + 100));
    await h.svc.ingest(haulFrame({ status: StatusCode.LOADED, ts: T0, seq: 1, volumeTenths: 200 }), "RADIO", at(T0 + 101));
    await h.svc.ingest(
      haulFrame({ status: StatusCode.DUMPED_AT_HOPPER, ts: T0 + 150, seq: 2, dest: DestinationCode.DOWNLINK }),
      "RADIO", at(T0 + 151),
    );
    expect(await h.repo.findAlerts({ type: "DUMP_UNROUTED" })).toHaveLength(1);
    expect(await h.repo.findAlerts({ type: "TONNAGE_REVIEW" })).toHaveLength(1);
    expect(await log(h.repo)).toEqual([]);
    expect(await h.repo.listInventory()).toEqual([]);
  });
});

describe("decideHaulVolume (haul-cubic-yards Req 2.5, 4.4, 4.5, 5.2)", () => {
  const decide = (repo: InMemoryRepo, linked?: Awaited<ReturnType<InMemoryRepo["getFrameByFrameId"]>>) =>
    decideHaulVolume(repo, cfg, "TD-01", linked);

  it("returns ENTERED for a linked frame with a clean, in-bounds volume", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, loaded(T0, 1, 237, "SC-77"));
    const linked = await repo.getFrameByFrameId(`TD-01:00001:${T0}`);
    expect(await decide(repo, linked)).toEqual({ volumeTenths: 237, source: "ENTERED", loadTicket: "SC-77" });
  });

  it("returns PRE_CUTOVER, with no volume, for a linked frame that carries a pre-cutover alert", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, loaded(T0, 1, 237));
    await repo.transaction((r) => raiseTonnageReview(r, {
      callSign: "TD-01", frameId: `TD-01:00001:${T0}`, preCutover: true, createdAt: at(T0),
    }, []));
    const linked = await repo.getFrameByFrameId(`TD-01:00001:${T0}`);
    expect(await decide(repo, linked)).toEqual({ volumeTenths: 0, source: "PRE_CUTOVER", loadTicket: null });
  });

  it("returns ESTIMATED with the Nominal Load when a frame is not linked", async () => {
    expect(await decide(new InMemoryRepo(), undefined)).toEqual({ volumeTenths: 160, source: "ESTIMATED", loadTicket: null });
  });

  it("returns ESTIMATED for a linked frame with an out-of-bounds Haul Review Alert, not PRE_CUTOVER", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, loaded(T0, 1, 9000));
    await repo.transaction((r) => raiseTonnageReview(r, {
      callSign: "TD-01", frameId: `TD-01:00001:${T0}`, reportedTenths: 9000, minTenths: 80, maxTenths: 240, createdAt: at(T0),
    }, []));
    const linked = await repo.getFrameByFrameId(`TD-01:00001:${T0}`);
    expect(await decide(repo, linked)).toEqual({ volumeTenths: 160, source: "ESTIMATED", loadTicket: null });
  });
});
