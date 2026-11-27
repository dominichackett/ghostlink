import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeFrame, parseFrame, type ParsedFrame } from "../../src/protocol/frame";
import { DestinationCode, SourceCode, StatusCode, type StatusCodeValue } from "../../src/protocol/types";
import { applyFrame, type AgentEvent } from "../../src/server/agent/crew-agent";
import { fireHydrationTimer, hydrationWindow, nextHydrationEventAt } from "../../src/server/agent/hydration";
import type { NewTicket } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";

const base = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!base.valid) throw new Error("default config invalid");
const cfg = base.config;
const config = { get: () => cfg };

const MAX = cfg.hydration.maxConcreteAgeMin * 60;
const WARN = cfg.hydration.warningThresholdMin * 60;
const T0 = 1_700_000_000;
const at = (sec: number) => new Date(sec * 1000);
const MIX = "TM-01";

function build(callSign: string, status: StatusCodeValue, ts: number, seq: number) {
  const raw = encodeFrame({
    callSign, source: SourceCode.TAPANA_QTZ, destination: DestinationCode.CONCRETE_PLANT_1, status,
    lat: 10.6, lon: -61.5, timestamp: ts, seq,
  }, new Uint8Array(0));
  const parsed = parseFrame(raw, { mode: "ingest" });
  if (!parsed.ok) throw new Error(`parse failed: ${parsed.reason}`);
  return { raw, parsed: parsed as unknown as ParsedFrame };
}

/** Ingests one frame processed at `now` (seconds). */
async function ingest(repo: InMemoryRepo, f: ReturnType<typeof build>, now: number, events: AgentEvent[] = []) {
  await repo.transaction((r) => applyFrame(f.parsed, { repo: r, config, raw: f.raw, channel: "RADIO", receivedAt: at(now), events }));
  return events;
}

const ticket = (ticketId: number, batch: number, status: NewTicket["ticketStatus"], revision = 1): NewTicket => ({
  ticketId, revision, action: "ISSUE", callSign: MIX, customer: "KAMAL", jobSite: "ARIMA", siteLat: 10.6, siteLon: -61.3,
  mixDesign: "C25", volumeTenths: 60, batchTime: at(batch), batchingPlant: null, notes: "", ticketStatus: status,
  deliveryState: "DELIVERED", createdAt: at(batch),
});

const alertTypes = async (repo: InMemoryRepo) => (await repo.findAlerts({})).map((a) => a.type);

describe("hydration start on ready-mix LOADED", () => {
  it("expires at the LOADED time plus the maximum concrete age (Req 11.1)", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, build(MIX, StatusCode.LOADED, T0, 1), T0);
    const t = await repo.getHydration(MIX);
    expect(t).toMatchObject({ state: "ACTIVE", warningEmitted: false, ticketId: null });
    expect(t!.startedAt).toEqual(at(T0));
    expect(t!.expiresAt).toEqual(at(T0 + MAX));
    expect(t!.warnAt).toEqual(at(T0 + MAX - WARN));
    expect(await alertTypes(repo)).toEqual([]);
  });

  it("uses the latest qualifying ticket batch time (Req 11.8)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket(1, T0 - 1200, "SENT"));
    await repo.insertTicket(ticket(2, T0 - 600, "ACKNOWLEDGED"));
    await repo.insertTicket(ticket(3, T0 - 300, "CREATED")); // wrong status
    await repo.insertTicket(ticket(4, T0 + 60, "SENT")); // batched after LOADED
    await ingest(repo, build(MIX, StatusCode.LOADED, T0, 1), T0);
    const t = await repo.getHydration(MIX);
    expect(t!.ticketId).toBe(2);
    expect(t!.expiresAt).toEqual(at(T0 - 600 + MAX));
  });

  it("emits an expiry alert at once when the expiry is not after the processing time (Req 11.9)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket(1, T0 - MAX, "SENT")); // expires exactly at T0
    const events = await ingest(repo, build(MIX, StatusCode.LOADED, T0, 1), T0);
    expect(await alertTypes(repo)).toEqual(["HYDRATION_EXPIRY"]);
    expect(events.filter((e) => e.type === "alert")).toHaveLength(1);
    expect((await repo.getHydration(MIX))!.state).toBe("EXPIRED");
  });

  it("emits a warning alert at once when the remaining time is above zero and within the threshold (Req 11.9)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket(1, T0 - MAX + 600, "SENT")); // 10 min left
    const events = await ingest(repo, build(MIX, StatusCode.LOADED, T0, 1), T0);
    const [a] = await repo.findAlerts({});
    expect(a).toMatchObject({ type: "HYDRATION_WARNING", callSign: MIX, remainingSeconds: 600 });
    expect(events.some((e) => e.type === "alert" && e.alertType === "HYDRATION_WARNING")).toBe(true);
    expect(await repo.getHydration(MIX)).toMatchObject({ state: "ACTIVE", warningEmitted: true });
  });

  it("does not start timers for dump trucks and ignores a LOADED older than the stored timer", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, build("TD-01", StatusCode.LOADED, T0, 1), T0);
    expect(await repo.getHydration("TD-01")).toBeUndefined();
    await ingest(repo, build(MIX, StatusCode.LOADED, T0 + 100, 2), T0 + 100);
    await ingest(repo, build(MIX, StatusCode.LOADED, T0, 1), T0 + 200);
    expect((await repo.getHydration(MIX))!.startedAt).toEqual(at(T0 + 100));
  });
});

describe("hydration end of countdown", () => {
  it("leaves the timer unchanged on DUMPED_AT_HOPPER (Req 11.4, 36.4)", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, build(MIX, StatusCode.LOADED, T0, 1), T0);
    const before = await repo.getHydration(MIX);
    await ingest(repo, build(MIX, StatusCode.DUMPED_AT_HOPPER, T0 + 60, 2), T0 + 60);
    expect(await repo.getHydration(MIX)).toEqual(before);
  });

  it("cancelHydration cancels once and never touches an EXPIRED timer (Req 11.4, 11.5)", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, build(MIX, StatusCode.LOADED, T0, 1), T0);
    await repo.cancelHydration(MIX);
    await repo.cancelHydration(MIX);
    expect((await repo.getHydration(MIX))!.state).toBe("CANCELLED");
    expect(await fireHydrationTimer(repo, MIX, at(T0 + MAX + 1), [])).toBe("NONE");
    expect(await alertTypes(repo)).toEqual([]);

    await ingest(repo, build(MIX, StatusCode.LOADED, T0 + 10, 3), T0 + 10);
    await fireHydrationTimer(repo, MIX, at(T0 + 10 + MAX), []);
    await repo.cancelHydration(MIX); // POUR_COMPLETE after expiry
    expect((await repo.getHydration(MIX))!.state).toBe("EXPIRED");
    expect(await alertTypes(repo)).toEqual(["HYDRATION_EXPIRY"]);
  });
});

describe("fireHydrationTimer (Scheduler hook)", () => {
  it("writes the warning once, then the expiry once (Req 11.3, 11.5, 11.7)", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, build(MIX, StatusCode.LOADED, T0, 1), T0);
    const ev: AgentEvent[] = [];
    expect(nextHydrationEventAt((await repo.getHydration(MIX))!)).toEqual(at(T0 + MAX - WARN));

    expect(await fireHydrationTimer(repo, MIX, at(T0 + MAX - WARN - 1), ev)).toBe("NONE");
    expect(await fireHydrationTimer(repo, MIX, at(T0 + MAX - WARN), ev)).toBe("WARNING");
    expect(await fireHydrationTimer(repo, MIX, at(T0 + MAX - WARN + 5), ev)).toBe("NONE");
    expect(nextHydrationEventAt((await repo.getHydration(MIX))!)).toEqual(at(T0 + MAX));

    expect(await fireHydrationTimer(repo, MIX, at(T0 + MAX), ev)).toBe("EXPIRY");
    expect(await fireHydrationTimer(repo, MIX, at(T0 + MAX + 5), ev)).toBe("NONE");
    expect(await alertTypes(repo)).toEqual(["HYDRATION_WARNING", "HYDRATION_EXPIRY"]);
    expect(ev).toHaveLength(2);
    expect(nextHydrationEventAt((await repo.getHydration(MIX))!)).toBeUndefined();
  });

  it("fires only the expiry when both thresholds passed during downtime", async () => {
    const repo = new InMemoryRepo();
    await ingest(repo, build(MIX, StatusCode.LOADED, T0, 1), T0);
    expect(await fireHydrationTimer(repo, MIX, at(T0 + MAX + 600), [])).toBe("EXPIRY");
    expect(await alertTypes(repo)).toEqual(["HYDRATION_EXPIRY"]);
  });

  it("reads timing from configuration (Req 13.4)", () => {
    const w = hydrationWindow({ ...cfg, hydration: { maxConcreteAgeMin: 10, warningThresholdMin: 3 } }, at(T0));
    expect(w.expiresAt).toEqual(at(T0 + 600));
    expect(w.warnAt).toEqual(at(T0 + 420));
  });
});
