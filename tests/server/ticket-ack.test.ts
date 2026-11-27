import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeFrame } from "../../src/protocol/frame";
import { encodeTicketAckPayload } from "../../src/protocol/ticket-ack-payload";
import { StatusCode } from "../../src/protocol/types";
import type { AgentEvent } from "../../src/server/agent/crew-agent";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { IngestService, type IngestChannel } from "../../src/server/ingest/ingest-service";
import { retryKey, TicketDownlinkSender, type SchedulerPort, type StationChannel } from "../../src/server/tickets/downlink-sender";
import { TicketPushQueue } from "../../src/server/tickets/presence";
import { TicketService } from "../../src/server/tickets/ticket-service";
import type { TicketInput } from "../../src/server/tickets/ticket-validation";

const cfg = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!cfg.valid) throw new Error("default config invalid");
const config = { get: () => ({ ...cfg.config, tickets: { ...cfg.config.tickets, retryIntervalSec: 60, maxAttempts: 3 } }) };

const T0 = new Date("2025-01-01T10:00:00.000Z");
const TS = Math.floor(T0.getTime() / 1000);

const input = (): TicketInput => ({
  callSign: "TM-01", customer: "Acme Builders", jobSite: "Chaguanas Site", siteLat: 10.5, siteLon: -61.4,
  mixDesign: "M25", volumeM3: 6, batchTime: "2025-01-01T08:30:00Z", notes: "Gate B",
});

class FakeScheduler implements SchedulerPort {
  readonly jobs = new Map<string, { at: Date; run: () => Promise<void> }>();
  schedule(key: string, at: Date, run: () => Promise<void>) { this.jobs.set(key, { at, run }); }
  cancel(key: string) { this.jobs.delete(key); }
  onStart() { /* not used */ }
}

const station: StationChannel = {
  get: () => ({ audioGranted: true }), send: () => true, onReport: () => () => undefined,
};

function setup() {
  const repo = new InMemoryRepo();
  const scheduler = new FakeScheduler();
  const published: AgentEvent[] = [];
  const sender = new TicketDownlinkSender({
    repo, config, scheduler, station, internet: new TicketPushQueue(), presence: { hasPresence: () => false },
    publish: () => undefined, now: () => T0, defer: () => undefined,
  });
  const svc = new TicketService({ repo, config, now: () => T0 });
  sender.attach(svc);
  // Mirrors the container: events publish after commit and a delivering ACK stops the retry timer.
  const ingest = new IngestService({
    repo, config,
    publish: (events) => {
      published.push(...events);
      for (const e of events) if (e.type === "ticket" && e.delivered) void sender.clearTicketRetries(e.ticketId);
    },
  });
  let seq = 0;
  const ack = (ticketId: number, revision: number, o: { callSign?: string; channel?: IngestChannel; at?: number } = {}) => {
    const bytes = encodeFrame({
      callSign: o.callSign ?? "TM-01", source: 0, destination: 0, status: StatusCode.TICKET_ACK, lat: 10.5, lon: -61.5,
      timestamp: o.at ?? TS, seq: ++seq,
    }, encodeTicketAckPayload({ ticketId, revision }));
    return { bytes, send: (ch: IngestChannel = o.channel ?? "INTERNET") => ingest.ingest(bytes, ch, new Date((o.at ?? TS) * 1000 + 5000)) };
  };
  const row = async (id = 1) => (await repo.getTicketLatest(id))!;
  const create = async () => {
    const r = await svc.create(input());
    if (!r.ok) throw new Error("create failed");
    await sender.runAttempt(r.value.ticketId, "START"); // SENT, retry timer armed
  };
  const rejected = async () => (await repo.listEventLog("ACK_REJECTED")).map((e) => (e.detail as { reason: string }).reason);
  return { repo, scheduler, published, sender, svc, ack, row, create, rejected };
}

describe("Ticket ACK handling (Req 31.6, 32.12-32.14, 32.17, 32.20, 32.21)", () => {
  it("delivers the latest revision, moves SENT to ACKNOWLEDGED and disarms the retry timer (Req 31.6, 32.13)", async () => {
    const s = setup();
    await s.create();
    expect((await s.row()).ticketStatus).toBe("SENT");
    const job = s.scheduler.jobs.get(retryKey(1))!;
    expect(job).toBeDefined();
    expect((await s.row()).nextRetryAt).not.toBeNull();

    const before = await s.repo.getTruck("TM-01");
    const r = await s.ack(1, 1).send("RADIO");
    expect(r.ok && r.outcome).toBe("accepted");
    const t = await s.row();
    expect(t).toMatchObject({ deliveryState: "DELIVERED", ticketStatus: "ACKNOWLEDGED", ackChannel: "RADIO", nextRetryAt: null });
    expect(t.ackedAt).toEqual(new Date(TS * 1000 + 5000));
    expect(await s.rejected()).toEqual([]);

    // Published after commit: the ack count event and a ticket event for SyncHub.
    expect(s.published).toContainEqual({ type: "ack", callSign: "TM-01", frameId: expect.any(String), channel: "RADIO" });
    expect(s.published).toContainEqual({ type: "ticket", ticketId: 1, ticketStatus: "ACKNOWLEDGED", delivered: true });

    // Eager cancel after commit, and a timer that fires anyway does nothing (Req 32.13).
    await new Promise<void>((x) => setImmediate(x));
    expect(s.scheduler.jobs.has(retryKey(1))).toBe(false);
    await job.run();
    expect(await s.repo.listDeliveryAttempts(1)).toHaveLength(1);
    expect((await s.row()).deliveryState).toBe("DELIVERED");

    // last_seen_at moves and last_status is unchanged (Req 32.20, 32.21).
    const truck = await s.repo.getTruck("TM-01");
    expect(truck?.lastSeenAt).toEqual(new Date(TS * 1000 + 5000));
    expect(truck?.lastStatus ?? null).toBe(before?.lastStatus ?? null);
  });

  it("treats the same ACK on the other Channel as a duplicate and changes nothing (Req 19.4)", async () => {
    const s = setup();
    await s.create();
    const a = s.ack(1, 1);
    await a.send("RADIO");
    const first = await s.row();
    const published = s.published.length;
    const r = await a.send("INTERNET");
    expect(r.ok && r.outcome).toBe("duplicate");
    expect(await s.row()).toEqual(first);
    expect(s.published).toHaveLength(published);
    expect(await s.rejected()).toEqual([]);
  });

  it("keeps the first ACK time and Channel when a second ACK frame arrives for a delivered revision", async () => {
    const s = setup();
    await s.create();
    await s.ack(1, 1, { at: TS }).send("RADIO");
    await s.ack(1, 1, { at: TS + 30 }).send("INTERNET");
    expect(await s.row()).toMatchObject({ deliveryState: "DELIVERED", ackChannel: "RADIO", ackedAt: new Date(TS * 1000 + 5000) });
    expect(await s.rejected()).toEqual([]);
  });

  it("rejects an ACK for an older revision and delivers the latest one (Req 32.14)", async () => {
    const s = setup();
    await s.create();
    expect((await s.svc.update(1, input())).ok).toBe(true); // revision 2, CREATED, PENDING
    const r = await s.ack(1, 1).send();
    expect(r.ok && r.outcome).toBe("accepted"); // the frame is stored and the truck seen
    expect(await s.row()).toMatchObject({ revision: 2, deliveryState: "PENDING", ticketStatus: "CREATED", ackedAt: null });
    expect((await s.repo.getTicketRevision(1, 1))?.deliveryState).not.toBe("DELIVERED");
    expect(await s.rejected()).toEqual(["STALE_REVISION"]);
    expect((await s.repo.getTruck("TM-01"))?.lastSeenAt).not.toBeNull();

    await s.ack(1, 2).send();
    expect(await s.row()).toMatchObject({ revision: 2, deliveryState: "DELIVERED", ticketStatus: "ACKNOWLEDGED" });
  });

  it("rejects an ACK for an unknown ticket (Req 32.14)", async () => {
    const s = setup();
    const r = await s.ack(99, 1).send();
    expect(r.ok).toBe(true);
    expect(await s.repo.getTicketLatest(99)).toBeUndefined();
    const [e] = await s.repo.listEventLog("ACK_REJECTED");
    expect(e.detail).toMatchObject({ reason: "UNKNOWN_TICKET", ticketId: 99, revision: 1, callSign: "TM-01" });
    expect((await s.repo.getTruck("TM-01"))?.lastSeenAt).toEqual(new Date(TS * 1000 + 5000));
  });

  it("rejects an ACK from a call sign that is not the ticket target and updates that call sign's last-seen (Req 32.14)", async () => {
    const s = setup();
    await s.create();
    const before = await s.row();
    await s.ack(1, 1, { callSign: "TM-02" }).send();
    expect(await s.row()).toEqual(before);
    expect(s.scheduler.jobs.has(retryKey(1))).toBe(true);
    expect(await s.rejected()).toEqual(["WRONG_CALL_SIGN"]);
    expect((await s.repo.getTruck("TM-02"))?.lastSeenAt).toEqual(new Date(TS * 1000 + 5000));
    expect(s.published.some((e) => e.type === "ticket" && e.delivered)).toBe(false);
  });

  it("rejects an ACK for a revision above the latest", async () => {
    const s = setup();
    await s.create();
    await s.ack(1, 2).send();
    expect((await s.row()).deliveryState).toBe("PENDING");
    expect(await s.rejected()).toEqual(["FUTURE_REVISION"]);
  });

  it("accepts a late ACK after UNDELIVERED and moves the ticket to DELIVERED (Req 32.17)", async () => {
    const s = setup();
    await s.create();
    await s.repo.updateTicket(1, 1, { deliveryState: "UNDELIVERED", nextRetryAt: null });
    await s.ack(1, 1).send("RADIO");
    expect(await s.row()).toMatchObject({ deliveryState: "DELIVERED", ticketStatus: "ACKNOWLEDGED", ackChannel: "RADIO" });
    expect(await s.rejected()).toEqual([]);
  });

  it("delivers a cancel revision without changing its CANCELLED status (Req 31.6)", async () => {
    const s = setup();
    await s.create();
    expect((await s.svc.cancel(1)).ok).toBe(true);
    await s.ack(1, 2).send();
    expect(await s.row()).toMatchObject({ revision: 2, deliveryState: "DELIVERED", ticketStatus: "CANCELLED" });
  });

  it("leaves a ticket that is already ARRIVED_POURING at that status when a late ACK delivers it", async () => {
    const s = setup();
    await s.create();
    await s.repo.updateTicket(1, 1, { ticketStatus: "ARRIVED_POURING" });
    await s.ack(1, 1).send();
    expect(await s.row()).toMatchObject({ deliveryState: "DELIVERED", ticketStatus: "ARRIVED_POURING" });
  });
});
