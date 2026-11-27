import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { concatFragments } from "../../src/protocol/fragment";
import { parseFrame } from "../../src/protocol/frame";
import { decodeTicketBody } from "../../src/protocol/ticket-body";
import type { AgentEvent } from "../../src/server/agent/crew-agent";
import type { TicketRow } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import type { StationMessage } from "../../src/server/sync/messages";
import type { StationReport } from "../../src/server/sync/sync-hub";
import {
  buildDownlinkFrames, nextDeliveryStep, retryKey, TicketDownlinkSender, type SchedulerPort, type StationChannel,
} from "../../src/server/tickets/downlink-sender";
import { chooseTransport, presenceActive, TicketPushQueue } from "../../src/server/tickets/presence";
import { TicketService } from "../../src/server/tickets/ticket-service";
import type { TicketInput } from "../../src/server/tickets/ticket-validation";

const base = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!base.valid) throw new Error("default config invalid");
const INTERVAL = 60;
const MAX = 3;
const config = { get: () => ({ ...base.config, tickets: { ...base.config.tickets, retryIntervalSec: INTERVAL, maxAttempts: MAX } }) };
const T0 = new Date("2025-01-01T10:00:00.000Z");

const input = (o: Partial<TicketInput> = {}): TicketInput => ({
  callSign: "TM-01", customer: "Acme Builders", jobSite: "Chaguanas Site", siteLat: 10.5, siteLon: -61.4,
  mixDesign: "M25", volumeM3: 6, batchTime: "2025-01-01T08:30:00Z", notes: "Gate B", ...o,
});

/** Fake scheduler: jobs run only when a test calls `fire` or `runDue`. */
class FakeScheduler implements SchedulerPort {
  readonly jobs = new Map<string, { at: Date; run: () => Promise<void> }>();
  readonly startHooks: Array<() => void | Promise<void>> = [];
  schedule(key: string, at: Date, run: () => Promise<void>) { this.jobs.set(key, { at, run }); }
  cancel(key: string) { this.jobs.delete(key); }
  onStart(hook: () => void | Promise<void>) { this.startHooks.push(hook); }
  async fire(key: string) {
    const j = this.jobs.get(key);
    if (!j) throw new Error(`no job ${key}`);
    this.jobs.delete(key);
    await j.run();
  }
}

class FakeStation implements StationChannel {
  state: { audioGranted: boolean } | undefined = { audioGranted: true };
  accepts = true;
  readonly sent: StationMessage[] = [];
  private listeners = new Set<(r: StationReport) => void>();
  get() { return this.state; }
  send(m: StationMessage) { this.sent.push(m); return this.accepts; }
  onReport(l: (r: StationReport) => void) { this.listeners.add(l); return () => void this.listeners.delete(l); }
  report(r: StationReport) { for (const l of this.listeners) l(r); }
  cmds() { return this.sent.filter((m): m is Extract<StationMessage, { type: "tx.cmd" }> => m.type === "tx.cmd"); }
}

function setup() {
  const clock = { now: new Date(T0) };
  const repo = new InMemoryRepo();
  const scheduler = new FakeScheduler();
  const station = new FakeStation();
  const push = new TicketPushQueue();
  const pushed: TicketRow[] = [];
  push.subscribe("TM-01", (t) => void pushed.push(t));
  const presence = { on: false };
  const events: AgentEvent[] = [];
  const deferred: Array<() => void> = [];
  const make = () => new TicketDownlinkSender({
    repo, config, scheduler, station, internet: push,
    presence: { hasPresence: () => presence.on },
    publish: (e) => void events.push(...e),
    now: () => clock.now, defer: (fn) => void deferred.push(fn),
  });
  const sender = make();
  const svc = new TicketService({ repo, config, now: () => clock.now });
  sender.attach(svc);
  const advance = (sec: number) => { clock.now = new Date(clock.now.getTime() + sec * 1000); };
  const row = async (id = 1) => (await repo.getTicketLatest(id))!;
  const attempts = (id = 1, rev?: number) => repo.listDeliveryAttempts(id, rev);
  const settle = () => new Promise<void>((r) => setImmediate(r));
  return { clock, repo, scheduler, station, pushed, presence, events, deferred, sender, svc, make, advance, row, attempts, settle };
}

const create = async (s: ReturnType<typeof setup>) => {
  const r = await s.svc.create(input());
  if (!r.ok) throw new Error("create failed");
  return r.value;
};

describe("nextDeliveryStep and chooseTransport (Req 32.2, 32.5, 32.15, 32.16)", () => {
  const t = (o: Partial<TicketRow> = {}) => ({ deliveryState: "PENDING" as const, attemptCount: 0, nextRetryAt: null, ...o });

  it("starts attempt 1 on START and attempt n + 1 on TIMER", () => {
    expect(nextDeliveryStep(t(), 3, "START")).toEqual({ kind: "ATTEMPT", attemptNo: 1 });
    expect(nextDeliveryStep(t({ attemptCount: 2, nextRetryAt: T0 }), 3, "TIMER")).toEqual({ kind: "ATTEMPT", attemptNo: 3 });
  });

  it("is UNDELIVERED when the timer fires with the maximum used", () => {
    expect(nextDeliveryStep(t({ attemptCount: 3, nextRetryAt: T0 }), 3, "TIMER")).toEqual({ kind: "UNDELIVERED" });
  });

  it("skips delivered, cleared and already started tickets", () => {
    expect(nextDeliveryStep(t({ deliveryState: "DELIVERED", nextRetryAt: T0 }), 3, "TIMER")).toMatchObject({ kind: "SKIP" });
    expect(nextDeliveryStep(t({ deliveryState: "UNDELIVERED" }), 3, "START")).toMatchObject({ kind: "SKIP" });
    expect(nextDeliveryStep(t({ attemptCount: 1 }), 3, "TIMER")).toMatchObject({ kind: "SKIP", reason: "RETRY_CLEARED" });
    expect(nextDeliveryStep(t({ attemptCount: 1, nextRetryAt: T0 }), 3, "START")).toMatchObject({ kind: "SKIP", reason: "ALREADY_STARTED" });
  });

  it("chooses internet only with presence and no earlier internet attempt", () => {
    expect(chooseTransport({ presence: true })).toBe("INTERNET");
    expect(chooseTransport({ presence: true, previous: "VHF" })).toBe("INTERNET");
    expect(chooseTransport({ presence: true, previous: "INTERNET" })).toBe("VHF");
    expect(chooseTransport({ presence: false })).toBe("VHF");
  });

  it("keeps presence for an open stream or a poll within 2 x the poll interval", () => {
    expect(presenceActive(undefined, 1000, 15)).toBe(false);
    expect(presenceActive({ sse: 1, lastPollAt: 0 }, 1000, 15)).toBe(true);
    expect(presenceActive({ sse: 0, lastPollAt: 1000 }, 31_000, 15)).toBe(true);
    expect(presenceActive({ sse: 0, lastPollAt: 1000 }, 31_001, 15)).toBe(false);
  });
});

describe("buildDownlinkFrames (Req 32.6, 32.7)", () => {
  it("fragments the body, takes consecutive sequence numbers and wraps at 65536", async () => {
    const s = setup();
    const t = await create(s);
    for (let i = 0; i < 65534; i++) await s.repo.nextDownlinkSeq("TM-01");
    const frames = await buildDownlinkFrames(s.repo, { ...t, notes: "n".repeat(100) }, { fragmentSizeBytes: 32, now: T0 });
    expect(frames.length).toBeGreaterThan(2);
    const parsed = frames.map((f) => {
      const p = parseFrame(f, { mode: "decode" });
      if (!p.ok) throw new Error("bad frame");
      return p;
    });
    expect(parsed.map((p) => p.header.seq).slice(0, 3)).toEqual([65534, 65535, 0]);
    expect(parsed.every((p) => p.header.timestamp === T0.getTime() / 1000 && p.header.callSign === "TM-01")).toBe(true);
    const body = decodeTicketBody(concatFragments(parsed.map((p) => (p.body.payload as { fragment: Uint8Array }).fragment)));
    expect(body.notes).toBe("n".repeat(100));
    expect(body.volumeTenths).toBe(60);
  });
});

describe("TicketDownlinkSender delivery (Req 32.1, 32.2, 32.5, 32.15, 32.16)", () => {
  it("starts the first attempt through defer after the revision is stored, then sets SENT", async () => {
    const s = setup();
    await create(s);
    expect(await s.attempts()).toHaveLength(0); // nothing runs inside the commit path (Req 32.1)
    expect(s.deferred).toHaveLength(1);
    s.deferred[0]();
    await s.settle();
    const t = await s.row();
    expect(t.ticketStatus).toBe("SENT");
    expect(t.attemptCount).toBe(1);
    expect(s.events.some((e) => e.type === "ticket" && e.ticketStatus === "SENT")).toBe(true);
  });

  it("sends over the internet when presence exists, then VHF after an unacknowledged internet attempt", async () => {
    const s = setup();
    s.presence.on = true;
    await create(s);
    await s.sender.runAttempt(1, "START");
    let a = await s.attempts();
    expect(a.map((x) => [x.attemptNo, x.transport, x.result])).toEqual([[1, "INTERNET", "PUSHED"]]);
    expect(s.pushed).toHaveLength(1);
    expect((await s.row()).nextRetryAt).toEqual(new Date(T0.getTime() + INTERVAL * 1000));
    expect(s.scheduler.jobs.get(retryKey(1))?.at).toEqual(new Date(T0.getTime() + INTERVAL * 1000));

    s.advance(INTERVAL);
    await s.scheduler.fire(retryKey(1));
    a = await s.attempts();
    expect(a.map((x) => [x.attemptNo, x.transport, x.result])).toEqual([[1, "INTERNET", "PUSHED"], [2, "VHF", "TX_PENDING"]]);
    expect(s.station.cmds()).toHaveLength(1);
    expect(s.pushed).toHaveLength(1);
  });

  it("starts the VHF retry interval at tx.done and records tx.failed", async () => {
    const s = setup();
    await create(s);
    await s.sender.runAttempt(1, "START");
    const cmd = s.station.cmds()[0];
    expect(cmd.frames.length).toBeGreaterThan(0);

    s.advance(20);
    const endedAt = s.clock.now.toISOString();
    s.station.report({ type: "tx.done", attemptId: cmd.attemptId, endedAt });
    await s.settle();
    expect((await s.attempts())[0].result).toBe("SENT");
    expect(s.scheduler.jobs.get(retryKey(1))?.at).toEqual(new Date(s.clock.now.getTime() + INTERVAL * 1000));

    s.advance(INTERVAL);
    await s.scheduler.fire(retryKey(1));
    const second = s.station.cmds()[1];
    s.advance(5);
    s.station.report({ type: "tx.failed", attemptId: second.attemptId });
    await s.settle();
    expect((await s.attempts())[1].result).toBe("FAILED_TX");
    expect(s.scheduler.jobs.get(retryKey(1))?.at).toEqual(new Date(s.clock.now.getTime() + INTERVAL * 1000));
  });

  it("records a TX_PENDING attempt that never reports as TIMEOUT and counts it", async () => {
    const s = setup();
    await create(s);
    await s.sender.runAttempt(1, "START");
    s.advance(INTERVAL);
    await s.scheduler.fire(retryKey(1));
    const a = await s.attempts();
    expect(a[0].result).toBe("TIMEOUT");
    expect(a).toHaveLength(2);
  });

  it("records FAILED_NO_STATION, counts it and sends a notice when audio is missing (Req 32.9)", async () => {
    const s = setup();
    s.station.state = { audioGranted: false };
    await create(s);
    await s.sender.runAttempt(1, "START");
    expect((await s.attempts())[0].result).toBe("FAILED_NO_STATION");
    expect((await s.row()).attemptCount).toBe(1);
    expect(s.station.sent.some((m) => m.type === "notice")).toBe(true);
    expect(s.scheduler.jobs.has(retryKey(1))).toBe(true);
  });

  it("sets UNDELIVERED when the maximum attempts pass without an ACK", async () => {
    const s = setup();
    s.station.state = undefined;
    await create(s);
    await s.sender.runAttempt(1, "START");
    for (let i = 1; i < MAX; i++) {
      s.advance(INTERVAL);
      await s.scheduler.fire(retryKey(1));
    }
    expect((await s.row()).deliveryState).toBe("PENDING");
    expect(await s.attempts()).toHaveLength(MAX);
    s.advance(INTERVAL);
    await s.scheduler.fire(retryKey(1));
    const t = await s.row();
    expect(t.deliveryState).toBe("UNDELIVERED");
    expect(t.nextRetryAt).toBeNull();
    expect(await s.attempts()).toHaveLength(MAX);
    expect(s.scheduler.jobs.has(retryKey(1))).toBe(false);
  });

  it("never starts an attempt after an ACK cleared the retry", async () => {
    const s = setup();
    await create(s);
    await s.sender.runAttempt(1, "START");
    const job = s.scheduler.jobs.get(retryKey(1))!;
    await s.repo.updateTicket(1, 1, { deliveryState: "DELIVERED", nextRetryAt: null }); // what the ACK transaction does
    s.advance(INTERVAL);
    await job.run();
    expect(await s.attempts()).toHaveLength(1);
    expect((await s.row()).deliveryState).toBe("DELIVERED");
  });

  it("cancels the retries of earlier revisions and starts the new revision at attempt 1 (Req 32.18)", async () => {
    const s = setup();
    await create(s);
    await s.sender.runAttempt(1, "START");
    const old = s.scheduler.jobs.get(retryKey(1))!;
    const upd = await s.svc.update(1, input({ notes: "Gate C" }));
    expect(upd.ok).toBe(true);
    expect(s.scheduler.jobs.has(retryKey(1))).toBe(false);
    s.advance(INTERVAL);
    await old.run(); // a stale timer does nothing
    expect(await s.attempts(1, 1)).toHaveLength(1);
    await s.sender.runAttempt(1, "START");
    const r2 = await s.attempts(1, 2);
    expect(r2.map((x) => x.attemptNo)).toEqual([1]);
    expect((await s.row()).attemptCount).toBe(1);
  });

  it("does not start a second attempt when START runs twice for the same revision", async () => {
    const s = setup();
    await create(s);
    await s.sender.runAttempt(1, "START");
    await s.sender.runAttempt(1, "START");
    expect(await s.attempts()).toHaveLength(1);
  });
});

describe("TicketDownlinkSender resend, clear and restore (Req 31.14, 31.16, 36.4)", () => {
  it("resends only an UNDELIVERED ticket, resetting the count", async () => {
    const s = setup();
    await create(s);
    const early = await s.sender.resend(1);
    expect(early).toMatchObject({ ok: false, status: 409 });
    expect(await s.sender.resend(99)).toMatchObject({ ok: false, status: 404 });

    await s.repo.updateTicket(1, 1, { deliveryState: "UNDELIVERED", attemptCount: MAX, nextRetryAt: null });
    s.deferred.length = 0;
    const r = await s.sender.resend(1);
    expect(r.ok).toBe(true);
    const t = await s.row();
    expect([t.deliveryState, t.attemptCount]).toEqual(["PENDING", 0]);
    expect(s.deferred).toHaveLength(1);
    s.deferred[0]();
    await s.settle();
    expect((await s.row()).attemptCount).toBe(1);
  });

  it("clearTicketRetries cancels the timer and clears next_retry_at", async () => {
    const s = setup();
    await create(s);
    await s.sender.runAttempt(1, "START");
    await s.sender.clearTicketRetries(1);
    expect(s.scheduler.jobs.has(retryKey(1))).toBe(false);
    expect((await s.row()).nextRetryAt).toBeNull();
  });

  it("re-arms pending retries with their stored time after a restart", async () => {
    const s = setup();
    await create(s);
    await s.sender.runAttempt(1, "START");
    const due = (await s.row()).nextRetryAt!;
    await s.svc.create(input({ ticketId: 2 }));
    await s.sender.runAttempt(2, "START");
    await s.repo.updateTicket(2, 1, { deliveryState: "DELIVERED", nextRetryAt: null });

    const fresh = new FakeScheduler();
    new TicketDownlinkSender({
      repo: s.repo, config, scheduler: fresh, station: new FakeStation(), internet: new TicketPushQueue(),
      presence: { hasPresence: () => false }, now: () => s.clock.now, defer: () => undefined,
    });
    expect(fresh.startHooks).toHaveLength(1);
    await fresh.startHooks[0]();
    expect([...fresh.jobs.keys()]).toEqual([retryKey(1)]);
    expect(fresh.jobs.get(retryKey(1))?.at).toEqual(due);
  });
});
