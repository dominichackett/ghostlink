import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { systemConfig } from "../../config/system-config";
import { encodeFrame, parseFrame, type ParsedFrame } from "../../src/protocol/frame";
import { DestinationCode, SourceCode, StatusCode, type SourceCodeValue, type StatusCodeValue } from "../../src/protocol/types";
import { computeDemurrage } from "../../src/server/agent/demurrage";
import { applyFrame, type AgentEvent } from "../../src/server/agent/crew-agent";
import { InMemoryRepo } from "../../src/server/db/memory-repo";

const base = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!base.valid) throw new Error("default config invalid");
const cfg = base.config;
const config = { get: () => cfg };

const T0 = 1_700_000_000;
const at = (sec: number) => new Date(sec * 1000);
const FREE = cfg.loadingSites.TAPANA_QTZ.freeMinutes * 60;

function build(callSign: string, status: StatusCodeValue, ts: number, seq: number, source: SourceCodeValue = SourceCode.TAPANA_QTZ) {
  const raw = encodeFrame({
    callSign, source, destination: DestinationCode.CONCRETE_PLANT_1, status, lat: 10.6, lon: -61.5, timestamp: ts, seq,
  }, new Uint8Array(0));
  const parsed = parseFrame(raw, { mode: "ingest" });
  if (!parsed.ok) throw new Error(`parse failed: ${parsed.reason}`);
  return { raw, parsed: parsed as unknown as ParsedFrame };
}

async function ingest(repo: InMemoryRepo, f: ReturnType<typeof build>) {
  const events: AgentEvent[] = [];
  await repo.transaction((r) => applyFrame(f.parsed, { repo: r, config, raw: f.raw, channel: "RADIO", receivedAt: at(T0), events }));
  return events.filter((e) => e.type === "demurrage");
}

describe("computeDemurrage", () => {
  it("rounds excess seconds up to whole minutes and prices in integer cents (Req 9.3)", () => {
    expect(computeDemurrage(FREE, 60, 5)).toMatchObject({ excessMin: 0, chargeCents: 0 });
    expect(computeDemurrage(FREE + 1, 60, 5)).toMatchObject({ excessMin: 1, chargeCents: 500 });
    expect(computeDemurrage(FREE + 61, 60, 2.25)).toMatchObject({ excessMin: 2, chargeCents: 450 });
    expect(computeDemurrage(10, 60, 5)).toMatchObject({ excessMin: 0 });
  });
});

describe("loading demurrage through the agent", () => {
  it("emits and persists one event when the wait exceeds free time (Req 9.1-9.4, 9.6)", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, build("DUMP-01", StatusCode.LOADED, T0, 1));
    const events = await ingest(repo, build("DUMP-01", StatusCode.EN_ROUTE, T0 + FREE + 90, 2));
    expect(events).toEqual([{
      type: "demurrage", callSign: "DUMP-01", loadingSite: cfg.sites.TAPANA_QTZ.name,
      freeMinutes: 60, waitSeconds: FREE + 90, excessMinutes: 2, chargeCents: 1000,
    }]);
    const rows = await repo.listDemurrage();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "LOADING", excessMinutes: 2, chargeCents: 1000, waitSeconds: FREE + 90 });
  });

  it("emits nothing within the allowance", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, build("DUMP-01", StatusCode.LOADED, T0, 1));
    expect(await ingest(repo, build("DUMP-01", StatusCode.EN_ROUTE, T0 + FREE, 2))).toEqual([]);
    expect(await repo.listDemurrage()).toHaveLength(0);
  });

  it("emits nothing for a repeated EN_ROUTE without a new LOADED", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, build("DUMP-01", StatusCode.LOADED, T0, 1));
    expect(await ingest(repo, build("DUMP-01", StatusCode.EN_ROUTE, T0 + FREE + 600, 2))).toHaveLength(1);
    expect(await ingest(repo, build("DUMP-01", StatusCode.EN_ROUTE, T0 + FREE + 900, 3))).toEqual([]);
    expect(await repo.listDemurrage()).toHaveLength(1);
  });

  it("starts a new wait on a new LOADED", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, build("DUMP-01", StatusCode.LOADED, T0, 1));
    await ingest(repo, build("DUMP-01", StatusCode.EN_ROUTE, T0 + FREE + 60, 2));
    await ingest(repo, build("DUMP-01", StatusCode.LOADED, T0 + 10_000, 3, SourceCode.MARACAS_LMS));
    await ingest(repo, build("DUMP-01", StatusCode.EN_ROUTE, T0 + 10_000 + FREE + 60, 4, SourceCode.MARACAS_LMS));
    const rows = await repo.listDemurrage();
    expect(rows.map((r) => r.loadingSite)).toEqual([cfg.sites.TAPANA_QTZ.name, cfg.sites.MARACAS_LMS.name]);
  });

  it("ignores EN_ROUTE without LOADED and ready-mix trucks", async () => {
    const repo = new InMemoryRepo();
    expect(await ingest(repo, build("DUMP-01", StatusCode.EN_ROUTE, T0 + 99_999, 1))).toEqual([]);
    const mixer = Object.entries(cfg.callSigns).find(([, v]) => cfg.vehicleClasses[v.vehicleClass]?.kind !== "DUMP")?.[0];
    if (mixer) {
      await ingest(repo, build(mixer, StatusCode.LOADED, T0, 2));
      await ingest(repo, build(mixer, StatusCode.EN_ROUTE, T0 + 99_999, 3));
    }
    expect(await repo.listDemurrage()).toHaveLength(0);
  });
});
