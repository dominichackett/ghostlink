import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import type { AgentEvent } from "../../src/server/agent/crew-agent";
import type { HydrationTimer } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { initServices, resetServices } from "../../src/server/container";
import { Scheduler, type SchedulerOptions } from "../../src/server/scheduler";

const base = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!base.valid) throw new Error("default config invalid");
const cfg = base.config;
const config = { get: () => cfg };

const T0 = new Date("2025-03-01T12:00:00.000Z");
const MIN = 60_000;
const at = (ms: number) => new Date(T0.getTime() + ms);

const timer = (callSign: string, warnMin: number, expireMin: number, over: Partial<HydrationTimer> = {}): HydrationTimer => ({
  callSign, startedAt: T0, warnAt: at(warnMin * MIN), expiresAt: at(expireMin * MIN), ticketId: null,
  warningEmitted: false, state: "ACTIVE", ...over,
});

let repo: InMemoryRepo;
let published: AgentEvent[][];
let sched: Scheduler;

function make(extra: Partial<SchedulerOptions> = {}): Scheduler {
  sched = new Scheduler({
    repo, config, publish: (e) => { published.push([...e]); }, sleep: async () => {}, ...extra,
  });
  return sched;
}
const alertTypes = async () => (await repo.findAlerts({})).map((a) => a.type);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  repo = new InMemoryRepo();
  published = [];
});
afterEach(() => {
  sched?.stop();
  resetServices();
  vi.useRealTimers();
});

describe("Scheduler hydration (Req 11.3, 11.5, 11.7)", () => {
  it("re-arms a stored timer with the remaining time and fires warning then expiry once each", async () => {
    await repo.startHydration(timer("RM1", 10, 15));
    make();
    await sched.start();
    expect(sched.dueAt("hydration:RM1")).toEqual(at(10 * MIN));

    await vi.advanceTimersByTimeAsync(9 * MIN);
    expect(await alertTypes()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1 * MIN);
    expect(await alertTypes()).toEqual(["HYDRATION_WARNING"]);
    expect(sched.dueAt("hydration:RM1")).toEqual(at(15 * MIN));

    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(await alertTypes()).toEqual(["HYDRATION_WARNING", "HYDRATION_EXPIRY"]);
    expect((await repo.getHydration("RM1"))?.state).toBe("EXPIRED");
    expect(sched.dueAt("hydration:RM1")).toBeUndefined();
    expect(published.flat().filter((e) => e.type === "alert")).toHaveLength(2);
  });

  it("does not re-arm a CANCELLED timer on startup and ignores one cancelled while armed (Req 11.4)", async () => {
    await repo.startHydration(timer("RM1", 10, 15));
    await repo.startHydration(timer("RM2", 10, 15));
    await repo.cancelHydration("RM1");
    make();
    await sched.start();
    expect(sched.pendingKeys()).not.toContain("hydration:RM1");
    expect(sched.pendingKeys()).toContain("hydration:RM2");

    await repo.cancelHydration("RM2"); // POUR_COMPLETE after the job was armed
    await vi.advanceTimersByTimeAsync(20 * MIN);
    expect(await alertTypes()).toEqual([]);
    expect(sched.pendingKeys()).not.toContain("hydration:RM2");
  });

  it("writes only the expiry for a timer that is overdue after downtime, and only once", async () => {
    await repo.startHydration(timer("RM1", -20, -5));
    make();
    await sched.start();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(60 * MIN);
    expect(await alertTypes()).toEqual(["HYDRATION_EXPIRY"]);
    await sched.rearmHydration("RM1"); // repeated arm and tick stay a no-op
    await vi.advanceTimersByTimeAsync(60 * MIN);
    expect(await alertTypes()).toEqual(["HYDRATION_EXPIRY"]);
  });

  it("rearmHydration arms a timer started after the scheduler began", async () => {
    make();
    await sched.start();
    await repo.startHydration(timer("RM9", 1, 2));
    await sched.rearmHydration("RM9");
    await vi.advanceTimersByTimeAsync(2 * MIN);
    expect(await alertTypes()).toEqual(["HYDRATION_WARNING", "HYDRATION_EXPIRY"]);
  });

  it("publishes nothing and keeps the timer ACTIVE when the transaction rolls back, then retries", async () => {
    await repo.startHydration(timer("RM1", 0, 15));
    let fail = true;
    repo.setFailureHook((op) => { if (op === "insertAlert" && fail) throw new Error("disk full"); });
    const log = vi.fn();
    make({ log });
    await sched.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(published).toEqual([]);
    expect((await repo.getHydration("RM1"))?.warningEmitted).toBe(false);
    expect(log).toHaveBeenCalled();

    fail = false;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await alertTypes()).toEqual(["HYDRATION_WARNING"]);
    expect(published).toHaveLength(1);
  });
});

describe("Scheduler no-contact sweep (Req 28.8)", () => {
  const seen = (callSign: string, lastSeenAt: Date) => repo.upsertTruck({ callSign, vehicleClass: "DUMP", lastSeenAt });

  it("announces each truck once when it passes the timeout, every 10 s", async () => {
    const timeoutMs = cfg.beacon.noContactTimeoutSec * 1000;
    await seen("DT1", at(-timeoutMs - 1000));
    await seen("DT2", at(0));
    make();
    await sched.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(published.flat()).toEqual([{ type: "noContact", callSign: "DT1", flag: true }]);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(published.flat()).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(timeoutMs); // DT2 has now been silent past the timeout
    expect(published.flat().map((e) => (e as { callSign: string }).callSign)).toEqual(["DT1", "DT2"]);
  });

  it("announces again after a frame cleared the flag and the truck goes silent again", async () => {
    const timeoutMs = cfg.beacon.noContactTimeoutSec * 1000;
    await seen("DT1", at(-timeoutMs - 1000));
    make();
    await sched.start();
    await vi.advanceTimersByTimeAsync(0);
    await seen("DT1", new Date(Date.now())); // a frame arrives
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.advanceTimersByTimeAsync(timeoutMs + 20_000);
    expect(published.flat().filter((e) => e.type === "noContact")).toHaveLength(2);
  });
});

describe("Scheduler position retention (Req 28.6)", () => {
  it("deletes positions older than Position Retention at start and daily", async () => {
    const days = cfg.beacon.positionRetentionDays;
    const pos = (frameId: string, frameTs: Date) => ({
      frameId, callSign: "DT1", lat: 10, lon: -61, speedKmh: 0, headingDeg: 0, lastStatus: 0xc1,
      sourceCode: 1, destCode: 2, frameTs, channel: "RADIO" as const, receivedAt: frameTs,
    });
    await repo.insertPosition(pos("old", at(-(days + 1) * 86_400_000)));
    await repo.insertPosition(pos("fresh", at(-86_400_000)));
    make();
    await sched.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(await repo.getLatestPosition("DT1")).toMatchObject({ frameId: "fresh" });
    expect((await repo.insertPosition(pos("old", at(-(days + 1) * 86_400_000)))).inserted).toBe(true);

    await vi.advanceTimersByTimeAsync(86_400_000); // the next daily run removes the re-inserted row
    expect((await repo.insertPosition(pos("old", at(-(days + 1) * 86_400_000)))).inserted).toBe(true);
  });
});

describe("Scheduler radio buffer probe (Req 14.17, 14.18)", () => {
  it("probes every 5 s only while the buffer is degraded", async () => {
    const buf = { degraded: false, tick: vi.fn(async () => {}) };
    make({ radioBuffer: buf });
    await sched.start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(buf.tick).not.toHaveBeenCalled();
    buf.degraded = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(buf.tick).toHaveBeenCalledTimes(2);
  });
});

describe("Scheduler extension point and lifecycle", () => {
  it("runs a scheduled job once at its time, supports cancel, and runs start hooks", async () => {
    make();
    const hook = vi.fn();
    sched.onStart(hook);
    const run = vi.fn(async () => {});
    const cancelled = vi.fn(async () => {});
    await sched.start();
    expect(hook).toHaveBeenCalledTimes(1);
    sched.schedule("ticket:1", at(30_000), run);
    sched.schedule("ticket:2", at(30_000), cancelled);
    sched.cancel("ticket:2");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).toHaveBeenCalledTimes(1);
    expect(cancelled).not.toHaveBeenCalled();
  });

  it("start is idempotent and stop clears every job", async () => {
    await repo.startHydration(timer("RM1", 10, 15));
    make();
    await sched.start();
    await sched.start();
    expect(sched.pendingKeys().filter((k) => k.startsWith("hydration:"))).toEqual(["hydration:RM1"]);
    sched.stop();
    expect(sched.pendingKeys()).toEqual([]);
    await vi.advanceTimersByTimeAsync(20 * MIN);
    expect(await alertTypes()).toEqual([]);
  });

  it("starts through the container after the first successful connection", async () => {
    make();
    const services = await initServices({ configOptions: { snapshotPath: null } });
    services.registerScheduler(sched);
    expect(sched.isRunning).toBe(false);
    await services.notifyPoolConnected();
    expect(sched.isRunning).toBe(true);
    resetServices();
    expect(sched.isRunning).toBe(false);
  });
});
