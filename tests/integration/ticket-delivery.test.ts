import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeFrame, parseFrame } from "../../src/protocol/frame";
import { encodeTicketAckPayload } from "../../src/protocol/ticket-ack-payload";
import { StatusCode } from "../../src/protocol/types";
import { initServices, resetServices, type Services } from "../../src/server/container";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { Scheduler } from "../../src/server/scheduler";
import type { ServerMessage } from "../../src/server/sync/messages";
import type { SyncClient, SyncSession } from "../../src/server/sync/sync-hub";
import { retryKey } from "../../src/server/tickets/downlink-sender";

// Feature: radio-kiro, task 14.9: create, deliver (Internet or VHF), ACK, restart (Req 31.16, 32.3, 32.4, 32.7, 32.13).

/** Real Scheduler that never arms a timer, so a test fires a retry by hand. */
class ManualScheduler extends Scheduler {
  readonly runs = new Map<string, () => Promise<void>>();
  override schedule(key: string, at: Date, run: () => Promise<void>): void {
    this.runs.set(key, run);
    super.schedule(key, at, run);
  }
}

let services: Services;
let repo: InMemoryRepo;
let scheduler: ManualScheduler;

const input = (o: Record<string, unknown> = {}) => ({
  callSign: "TM-01", customer: "Acme Builders", jobSite: "Chaguanas Site", siteLat: 10.5, siteLon: -61.4,
  mixDesign: "M25", volumeM3: 6, batchTime: "2025-01-01T08:30:00Z", notes: "Gate B", ...o,
});

/** Builds the container the way server.ts does, over the given repo. */
async function boot(r: InMemoryRepo): Promise<void> {
  services = await initServices({ configOptions: { loader: async () => systemConfig } });
  repo = r;
  services.registerIngest({ repo, probe: async () => {}, log: () => {} });
  scheduler = new ManualScheduler({ repo, config: services.config, setTimer: () => 0, clearTimer: () => {}, log: () => {} });
  services.registerScheduler(scheduler);
  services.registerSync({ log: () => {} });
  services.registerTicketDelivery();
}

beforeEach(() => boot(new InMemoryRepo()));
afterEach(() => resetServices());

async function until(cond: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!(await cond())) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for the condition.");
    await new Promise((r) => setTimeout(r, 5));
  }
}

async function connectStation(): Promise<{ session: SyncSession; cmds: Array<Extract<ServerMessage, { type: "tx.cmd" }>> }> {
  const cmds: Array<Extract<ServerMessage, { type: "tx.cmd" }>> = [];
  const client: SyncClient = { send: (m) => void (m.type === "tx.cmd" && cmds.push(m)), close: () => undefined };
  const session = await services.sync!.attach(client);
  services.sync!.enableStation(session.id);
  session.receive({ type: "station.state", audioGranted: true });
  return { session, cmds };
}

let seq = 0;
const ackBytes = (ticketId: number, revision: number) => encodeFrame({
  callSign: "TM-01", source: 0, destination: 0, status: StatusCode.TICKET_ACK, lat: 10.5, lon: -61.5,
  timestamp: Math.floor(Date.now() / 1000), seq: ++seq,
}, encodeTicketAckPayload({ ticketId, revision }));

const create = async (o: Record<string, unknown> = {}) => {
  const r = await services.tickets!.create(input(o));
  if (!r.ok) throw new Error("create failed");
  return r.value;
};

describe("ticket delivery end to end (Req 32, 31.6)", () => {
  it("delivers over VHF through the Transmit Station, then an ACK over RADIO sets DELIVERED", async () => {
    const st = await connectStation();
    const t = await create();
    await until(() => st.cmds.length === 1);
    expect((await repo.listDeliveryAttempts(t.ticketId, 1))[0]).toMatchObject({ transport: "VHF", result: "TX_PENDING" });
    expect(scheduler.dueAt(retryKey(t.ticketId))).toBeDefined();

    st.session.receive({ type: "tx.done", attemptId: st.cmds[0].attemptId, endedAt: new Date().toISOString() });
    await until(async () => (await repo.listDeliveryAttempts(t.ticketId, 1))[0].result === "SENT");

    const res = await services.ingest!.ingest(ackBytes(t.ticketId, 1), "RADIO", new Date());
    expect(res.ok && res.outcome).toBe("accepted");
    expect(await repo.getTicketLatest(t.ticketId)).toMatchObject({
      deliveryState: "DELIVERED", ticketStatus: "ACKNOWLEDGED", ackChannel: "RADIO", nextRetryAt: null,
    });
    await until(() => scheduler.dueAt(retryKey(t.ticketId)) === undefined); // the retry timer is cancelled
  });

  it("delivers over the Internet to a driver with presence, then an ACK over INTERNET sets DELIVERED", async () => {
    const got: number[] = [];
    services.ticketPush!.subscribe("TM-01", (row) => void got.push(row.ticketId));
    services.sync!.recordPoll("TM-01");
    const t = await create();
    await until(() => got.length === 1);
    expect((await repo.listDeliveryAttempts(t.ticketId, 1))[0]).toMatchObject({ transport: "INTERNET", result: "PUSHED" });

    const res = await services.ingest!.ingest(ackBytes(t.ticketId, 1), "INTERNET", new Date());
    expect(res.ok && res.outcome).toBe("accepted");
    expect(await repo.getTicketLatest(t.ticketId)).toMatchObject({ deliveryState: "DELIVERED", ackChannel: "INTERNET" });
  });

  it("takes consecutive downlink sequence numbers across tickets (Req 32.7)", async () => {
    const st = await connectStation();
    await create();
    await until(() => st.cmds.length === 1);
    await create();
    await until(() => st.cmds.length === 2);
    const seqs = st.cmds.flatMap((c) => c.frames.map((b) => {
      const p = parseFrame(new Uint8Array(Buffer.from(b as string, "base64")), { mode: "decode" });
      if (!p.ok) throw new Error("bad frame");
      return p.header.seq;
    }));
    seqs.slice(1).forEach((s, i) => expect(s).toBe((seqs[i] + 1) % 65536));
  });
});

describe("restart re-arms pending retries (Req 31.16)", () => {
  it("restores an unacknowledged ticket's retry with its stored time and runs the next attempt", async () => {
    const t = await create(); // no station: FAILED_NO_STATION, retry armed
    await until(async () => (await repo.getTicketLatest(t.ticketId))?.attemptCount === 1);
    const stored = (await repo.getTicketLatest(t.ticketId))!.nextRetryAt!;
    expect(stored).toBeInstanceOf(Date);

    const sameRepo = repo;
    resetServices(); // simulated restart: every in-memory timer is gone
    await boot(sameRepo);
    expect(scheduler.dueAt(retryKey(t.ticketId))).toBeUndefined();
    await services.notifyPoolConnected(); // scheduler start runs the restore hook
    expect(scheduler.dueAt(retryKey(t.ticketId))?.getTime()).toBe(stored.getTime());

    await scheduler.runs.get(retryKey(t.ticketId))!();
    expect((await repo.getTicketLatest(t.ticketId))?.attemptCount).toBe(2);
  });

  it("does not re-arm a delivered ticket", async () => {
    const t = await create();
    await until(async () => (await repo.getTicketLatest(t.ticketId))?.attemptCount === 1);
    await services.ingest!.ingest(ackBytes(t.ticketId, 1), "INTERNET", new Date());

    const sameRepo = repo;
    resetServices();
    await boot(sameRepo);
    await services.notifyPoolConnected();
    expect(scheduler.dueAt(retryKey(t.ticketId))).toBeUndefined();
  });
});
