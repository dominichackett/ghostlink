import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeFrame } from "../../src/protocol/frame";
import { encodeTicketAckPayload } from "../../src/protocol/ticket-ack-payload";
import { StatusCode } from "../../src/protocol/types";
import type { AgentEvent } from "../../src/server/agent/crew-agent";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { IngestService, type IngestChannel } from "../../src/server/ingest/ingest-service";
import type { StationMessage } from "../../src/server/sync/messages";
import type { StationReport } from "../../src/server/sync/sync-hub";
import { retryKey, TicketDownlinkSender, type SchedulerPort, type StationChannel } from "../../src/server/tickets/downlink-sender";
import { TicketPushQueue } from "../../src/server/tickets/presence";
import { TicketService } from "../../src/server/tickets/ticket-service";
import type { TicketInput } from "../../src/server/tickets/ticket-validation";

// Feature: radio-kiro, Property 31: Ticket delivery retry and ACK state machine
// **Validates: Requirements 12.26, 31.14, 32.13, 32.14, 32.15, 32.16, 32.17, 32.18**

const base = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!base.valid) throw new Error("default config invalid");

const T0 = new Date("2025-01-01T10:00:00.000Z").getTime();
const input = (): TicketInput => ({
  callSign: "TM-01", customer: "Acme Builders", jobSite: "Chaguanas Site", siteLat: 10.5, siteLon: -61.4,
  mixDesign: "M25", volumeM3: 6, batchTime: "2025-01-01T08:30:00Z", notes: "Gate B",
});

type AckKind = "current" | "older" | "future" | "unknown" | "wrong";
type Ev =
  | { t: "timer"; extra: number }
  | { t: "start" }
  | { t: "ack"; kind: AckKind; ch: IngestChannel; reuse: number | null }
  | { t: "tx"; idx: number; done: boolean; back: number }
  | { t: "update" } | { t: "cancel" } | { t: "resend" }
  | { t: "station"; mode: 0 | 1 | 2 }
  | { t: "presence"; on: boolean }
  | { t: "advance"; sec: number };

const evArb: fc.Arbitrary<Ev> = fc.oneof(
  { weight: 4, arbitrary: fc.record({ t: fc.constant("timer" as const), extra: fc.integer({ min: 0, max: 100 }) }) },
  { weight: 3, arbitrary: fc.constant<Ev>({ t: "start" }) },
  {
    weight: 3,
    arbitrary: fc.record({
      t: fc.constant("ack" as const),
      kind: fc.constantFrom<AckKind>("current", "current", "older", "future", "unknown", "wrong"),
      ch: fc.constantFrom<IngestChannel>("RADIO", "INTERNET"),
      reuse: fc.option(fc.nat(20), { nil: null }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      t: fc.constant("tx" as const), idx: fc.nat(20), done: fc.boolean(), back: fc.integer({ min: 0, max: 30 }),
    }),
  },
  { weight: 1, arbitrary: fc.constant<Ev>({ t: "update" }) },
  { weight: 1, arbitrary: fc.constant<Ev>({ t: "cancel" }) },
  { weight: 2, arbitrary: fc.constant<Ev>({ t: "resend" }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant("station" as const), mode: fc.constantFrom<0 | 1 | 2>(0, 1, 2) }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant("presence" as const), on: fc.boolean() }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant("advance" as const), sec: fc.integer({ min: 0, max: 200 }) }) },
);

class FakeScheduler implements SchedulerPort {
  readonly jobs = new Map<string, { at: Date; run: () => Promise<void> }>();
  schedule(key: string, at: Date, run: () => Promise<void>) { this.jobs.set(key, { at, run }); }
  cancel(key: string) { this.jobs.delete(key); }
  onStart() { /* not used */ }
  async fire(key: string) {
    const j = this.jobs.get(key);
    if (!j) throw new Error(`no job ${key}`);
    this.jobs.delete(key);
    await j.run();
  }
}

class FakeStation implements StationChannel {
  state: { audioGranted: boolean } | undefined;
  readonly sent: StationMessage[] = [];
  private listeners = new Set<(r: StationReport) => void>();
  get() { return this.state; }
  send(m: StationMessage) { this.sent.push(m); return true; }
  onReport(l: (r: StationReport) => void) { this.listeners.add(l); return () => void this.listeners.delete(l); }
  report(r: StationReport) { for (const l of this.listeners) l(r); }
  cmds() { return this.sent.filter((m): m is Extract<StationMessage, { type: "tx.cmd" }> => m.type === "tx.cmd"); }
}

/** Independent model written from the design's delivery algorithm. */
interface Model {
  interval: number; max: number;
  now: number; rev: number; cancelled: boolean; status: string; delivery: "PENDING" | "DELIVERED" | "UNDELIVERED";
  count: number; nextRetryAt: number | null; timer: number | null; starts: number;
  cycle: Array<"INTERNET" | "VHF">; // transports of the attempts of the current cycle of the latest revision
  history: Map<number, Array<{ no: number; transport: string }>>;
  tx: Array<{ rev: number; open: boolean }>;
  presence: boolean; station: 0 | 1 | 2; // 0 none, 1 no audio, 2 audio
  pushed: number; ticketEvents: number; delivered: number; rejected: string[];
  seen: number; // ACK frames stored
}

describe("Property 31: Ticket delivery retry and ACK state machine", () => {
  it("matches the design's delivery algorithm over random interleavings", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 120 }), fc.integer({ min: 1, max: 6 }), fc.array(evArb, { maxLength: 45 }),
        async (interval, max, events) => {
          const config = { get: () => ({ ...base.config, tickets: { ...base.config.tickets, retryIntervalSec: interval, maxAttempts: max } }) };
          const clock = { ms: T0 };
          const repo = new InMemoryRepo();
          const scheduler = new FakeScheduler();
          const station = new FakeStation();
          const push = new TicketPushQueue();
          let pushed = 0;
          push.subscribe("TM-01", () => void pushed++);
          const presence = { on: false };
          const published: AgentEvent[] = [];
          const deferred: Array<() => void> = [];
          const sender = new TicketDownlinkSender({
            repo, config, scheduler, station, internet: push, presence: { hasPresence: () => presence.on },
            publish: (e) => void published.push(...e), now: () => new Date(clock.ms), defer: (fn) => void deferred.push(fn),
          });
          const svc = new TicketService({ repo, config, now: () => new Date(clock.ms) });
          sender.attach(svc);
          const ingest = new IngestService({
            repo, config,
            publish: (es) => {
              published.push(...es);
              for (const e of es) if (e.type === "ticket" && e.delivered) void sender.clearTicketRetries(e.ticketId);
            },
          });
          const settle = async () => { for (let i = 0; i < 3; i++) await new Promise<void>((r) => setImmediate(r)); };
          const ticketEvents = () => published.filter((e) => e.type === "ticket").length;
          const deliveredEvents = () => published.filter((e) => e.type === "ticket" && e.delivered).length;

          const created = await svc.create(input());
          if (!created.ok) throw new Error("create failed");
          const m: Model = {
            interval, max, now: clock.ms, rev: 1, cancelled: false, status: "CREATED", delivery: "PENDING", count: 0,
            nextRetryAt: null, timer: null, starts: 1, cycle: [], history: new Map(), tx: [], presence: false, station: 0,
            pushed: 0, ticketEvents: 0, delivered: 0, rejected: [], seen: 0,
          };
          const frames: Array<{ bytes: Uint8Array; key: string }> = [];
          let seq = 0;

          /** Model of one attempt due on the latest revision (design runAttempt). */
          const attempt = (): void => {
            for (const x of m.tx) if (x.rev === m.rev) x.open = false; // unreported VHF attempts become TIMEOUT
            if (m.delivery !== "PENDING") return;
            if (m.count >= m.max) { // Req 32.16
              m.delivery = "UNDELIVERED"; m.nextRetryAt = null; m.timer = null; m.ticketEvents++;
              return;
            }
            const n = m.count + 1;
            const prev = n > 1 ? m.cycle[n - 2] : undefined;
            const transport = m.presence && prev !== "INTERNET" ? "INTERNET" : "VHF";
            if (n === 1 && m.status === "CREATED") m.status = "SENT";
            if (transport === "INTERNET") m.pushed++;
            else if (m.station === 2) m.tx.push({ rev: m.rev, open: true });
            m.cycle.push(transport);
            const h = m.history.get(m.rev) ?? [];
            h.push({ no: n, transport });
            m.history.set(m.rev, h);
            m.count = n;
            m.nextRetryAt = m.now + m.interval * 1000;
            m.timer = m.nextRetryAt;
            m.ticketEvents++;
          };
          const newRevision = (cancel: boolean): void => {
            m.rev++; m.delivery = "PENDING"; m.count = 0; m.nextRetryAt = null; m.timer = null; m.cycle = [];
            m.cancelled = cancel; m.status = cancel ? "CANCELLED" : "CREATED"; m.starts++;
          };

          const check = async (label: string, noOp: boolean, before: { ticketEvents: number; rows: string }) => {
            const t = (await repo.getTicketLatest(1))!;
            expect(t.revision, label).toBe(m.rev);
            expect(t.deliveryState, label).toBe(m.delivery);
            expect(t.attemptCount, label).toBe(m.count);
            expect(t.attemptCount, label).toBeLessThanOrEqual(max);
            expect(t.nextRetryAt?.getTime() ?? null, label).toBe(m.nextRetryAt);
            expect(t.ticketStatus, label).toBe(m.status);
            const job = scheduler.jobs.get(retryKey(1));
            expect(job?.at.getTime() ?? null, label).toBe(m.timer);
            expect(deferred.length, label).toBe(m.starts);
            for (const [rev, h] of m.history) {
              const real = (await repo.listDeliveryAttempts(1, rev)).map((a) => ({ no: a.attemptNo, transport: a.transport }));
              expect(real, `${label} rev ${rev}`).toEqual(h);
            }
            expect(pushed, label).toBe(m.pushed);
            expect(station.cmds().length, label).toBe(m.tx.length);
            expect(ticketEvents(), label).toBe(m.ticketEvents);
            expect(deliveredEvents(), label).toBe(m.delivered);
            const rejects = (await repo.listEventLog("ACK_REJECTED")).map((e) => (e.detail as { reason: string }).reason);
            expect(rejects, label).toEqual(m.rejected);
            if (noOp) {
              expect(ticketEvents(), label).toBe(before.ticketEvents);
              expect(JSON.stringify(t), label).toBe(before.rows);
            }
          };

          for (const ev of events) {
            const before = { ticketEvents: ticketEvents(), rows: JSON.stringify((await repo.getTicketLatest(1))!) };
            let noOp = false;
            if (ev.t === "advance") {
              clock.ms += ev.sec * 1000; m.now = clock.ms; noOp = true;
            } else if (ev.t === "presence") {
              presence.on = ev.on; m.presence = ev.on; noOp = true;
            } else if (ev.t === "station") {
              station.state = ev.mode === 0 ? undefined : { audioGranted: ev.mode === 2 }; m.station = ev.mode; noOp = true;
            } else if (ev.t === "start") {
              const fn = deferred.shift();
              if (fn) {
                fn(); await settle(); m.starts--;
                if (m.delivery === "PENDING" && m.count === 0) attempt(); else noOp = true;
              } else noOp = true;
            } else if (ev.t === "timer") {
              if (m.timer === null) noOp = true;
              else {
                clock.ms = Math.max(clock.ms, m.timer) + ev.extra * 1000; m.now = clock.ms;
                m.timer = null;
                await scheduler.fire(retryKey(1)); await settle();
                if (m.delivery === "PENDING" && m.nextRetryAt !== null) attempt(); else noOp = true;
              }
            } else if (ev.t === "tx") {
              if (m.tx.length === 0) noOp = true;
              else {
                const k = ev.idx % m.tx.length;
                const x = m.tx[k];
                const endedAt = new Date(clock.ms - ev.back * 1000);
                station.report(ev.done
                  ? { type: "tx.done", attemptId: station.cmds()[k].attemptId, endedAt: endedAt.toISOString() }
                  : { type: "tx.failed", attemptId: station.cmds()[k].attemptId });
                await settle();
                if (x.open) {
                  x.open = false;
                  if (x.rev === m.rev && m.delivery === "PENDING" && m.nextRetryAt !== null) {
                    m.nextRetryAt = (ev.done ? endedAt.getTime() : m.now) + m.interval * 1000;
                    m.timer = m.nextRetryAt;
                  }
                } else noOp = true;
              }
            } else if (ev.t === "update" || ev.t === "cancel") {
              const r = ev.t === "update" ? await svc.update(1, input()) : await svc.cancel(1);
              expect(r.ok, ev.t).toBe(!m.cancelled);
              if (!m.cancelled) newRevision(ev.t === "cancel"); else noOp = true;
            } else if (ev.t === "resend") {
              const r = await sender.resend(1);
              expect(r.ok, "resend").toBe(m.delivery === "UNDELIVERED"); // Req 31.14
              await settle();
              if (m.delivery === "UNDELIVERED") {
                m.delivery = "PENDING"; m.count = 0; m.nextRetryAt = null; m.timer = null; m.cycle = []; m.starts++; m.ticketEvents++;
              } else noOp = true;
            } else {
              let bytes: Uint8Array;
              let reused = false;
              const rev = m.rev;
              if (ev.reuse !== null && frames.length > 0) {
                bytes = frames[ev.reuse % frames.length].bytes; reused = true;
              } else {
                const ticketId = ev.kind === "unknown" ? 99 : 1;
                const revision = ev.kind === "older" && rev > 1 ? rev - 1 : ev.kind === "older" || ev.kind === "future" ? rev + 1 : rev;
                bytes = encodeFrame({
                  callSign: ev.kind === "wrong" ? "TM-02" : "TM-01", source: 0, destination: 0, status: StatusCode.TICKET_ACK,
                  lat: 10.5, lon: -61.5, timestamp: Math.floor(clock.ms / 1000), seq: ++seq % 65536,
                }, encodeTicketAckPayload({ ticketId, revision }));
                frames.push({ bytes, key: `${ticketId}/${revision}/${ev.kind}` });
              }
              const res = await ingest.ingest(bytes, ev.ch, new Date(clock.ms));
              await settle();
              expect(res.ok).toBe(true);
              if (reused) {
                expect(res.ok && res.outcome).toBe("duplicate");
                noOp = true;
              } else {
                const kind = frames[frames.length - 1].key.split("/")[2] as AckKind;
                const revision = Number(frames[frames.length - 1].key.split("/")[1]);
                if (kind === "unknown") { m.rejected.push("UNKNOWN_TICKET"); noOp = true; }
                else if (kind === "wrong") { m.rejected.push("WRONG_CALL_SIGN"); noOp = true; }
                else if (revision < rev) { m.rejected.push("STALE_REVISION"); noOp = true; }
                else if (revision > rev) { m.rejected.push("FUTURE_REVISION"); noOp = true; }
                else if (m.delivery === "DELIVERED") noOp = true; // a second ACK changes nothing
                else {
                  m.delivery = "DELIVERED"; m.nextRetryAt = null; m.timer = null; m.delivered++; m.ticketEvents++;
                  if (m.status === "CREATED" || m.status === "SENT") m.status = "ACKNOWLEDGED";
                }
              }
            }
            const attemptsBefore = m.history.get(m.rev)?.length ?? 0;
            await check(JSON.stringify(ev), noOp, before);
            if (m.delivery === "DELIVERED") expect((m.history.get(m.rev)?.length ?? 0)).toBe(attemptsBefore);
          }
        },
      ),
      { numRuns: 150 },
    );
  }, 120_000);
});
