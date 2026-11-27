import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { concatFragments } from "../../src/protocol/fragment";
import { parseFrame } from "../../src/protocol/frame";
import { decodeTicketBody } from "../../src/protocol/ticket-body";
import { StatusCode } from "../../src/protocol/types";
import { initServices, resetServices, type Services } from "../../src/server/container";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { Scheduler } from "../../src/server/scheduler";
import { parseClientMessage, type ServerMessage } from "../../src/server/sync/messages";
import { DOWNLINK_SESSION_LIMIT, type SyncClient, type SyncSession } from "../../src/server/sync/sync-hub";
import { retryKey } from "../../src/server/tickets/downlink-sender";

/** A scheduler that keeps the jobs so a test can fire a retry timer by hand. */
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
let logs: string[];

const input = (o: Record<string, unknown> = {}) => ({
  callSign: "TM-01", customer: "Acme Builders", jobSite: "Chaguanas Site", siteLat: 10.5, siteLon: -61.4,
  mixDesign: "M25", volumeM3: 6, batchTime: "2025-01-01T08:30:00Z", notes: "Gate B", ...o,
});

interface Dash { session: SyncSession; messages: ServerMessage[]; closed: () => boolean }

async function connect(): Promise<Dash> {
  const messages: ServerMessage[] = [];
  let closed = false;
  const client: SyncClient = { send: (m) => void messages.push(m), close: () => void (closed = true) };
  const session = await services.sync!.attach(client);
  return { session, messages, closed: () => closed };
}

async function until(cond: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!(await cond())) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for the condition.");
    await new Promise((r) => setTimeout(r, 5));
  }
}

const attempts = (ticketId = 1) => repo.listDeliveryAttempts(ticketId, 1);
const txCmds = (d: Dash) => d.messages.filter((m): m is Extract<ServerMessage, { type: "tx.cmd" }> => m.type === "tx.cmd");
const notices = (d: Dash) => d.messages.filter((m): m is Extract<ServerMessage, { type: "notice" }> => m.type === "notice");

async function createTicket(): Promise<void> {
  const r = await services.tickets!.create(input());
  expect(r.ok).toBe(true);
}

beforeEach(async () => {
  logs = [];
  services = await initServices({ configOptions: { loader: async () => systemConfig } });
  repo = new InMemoryRepo();
  services.registerIngest({ repo, probe: async () => {}, log: () => {} });
  scheduler = new ManualScheduler({ repo, config: services.config, setTimer: () => 0, clearTimer: () => {}, log: () => {} });
  services.registerScheduler(scheduler);
  services.registerSync({ log: (m) => void logs.push(m) });
  services.registerTicketDelivery();
});
afterEach(() => resetServices());

describe("Transmit Station command channel (Req 32.6, 32.8, 32.9)", () => {
  it("enables one station, which starts without audio until station.state arrives", async () => {
    const a = await connect();
    expect(services.sync!.enableStation(a.session.id)).toBe(true);
    expect(services.sync!.getStation()).toEqual({ sessionId: a.session.id, audioGranted: false });
    a.session.receive({ type: "station.state", audioGranted: true });
    expect(services.sync!.getStation()?.audioGranted).toBe(true);
  });

  it("sends a VHF ticket as tx.cmd whose frames decode back to the ticket (Req 32.6)", async () => {
    const dash = await connect();
    const st = await connect();
    services.sync!.enableStation(st.session.id);
    st.session.receive({ type: "station.state", audioGranted: true });

    await createTicket();
    await until(() => txCmds(st).length === 1);

    const cmd = txCmds(st)[0];
    expect(txCmds(dash)).toHaveLength(0); // the command goes to the station only
    const [a] = await attempts();
    expect(a).toMatchObject({ id: cmd.attemptId, transport: "VHF", result: "TX_PENDING" });

    const fragments: Uint8Array[] = [];
    cmd.frames.forEach((b64, i) => {
      const parsed = parseFrame(new Uint8Array(Buffer.from(b64 as string, "base64")), { mode: "decode" });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok || parsed.body.status !== StatusCode.TICKET_DOWNLINK) throw new Error("not a 0xC0 frame");
      expect(parsed.header.callSign).toBe("TM-01");
      expect(parsed.body.payload).toMatchObject({ ticketId: 1, revision: 1, fragIndex: i, fragCount: cmd.frames.length });
      fragments.push(parsed.body.payload.fragment);
    });
    expect(decodeTicketBody(concatFragments(fragments))).toMatchObject({
      customer: "Acme Builders", jobSite: "Chaguanas Site", mixDesign: "M25", volumeTenths: 60, notes: "Gate B",
    });
  });

  it("tx.done records SENT and re-arms the retry at the end of the transmission (Req 32.3)", async () => {
    const st = await connect();
    services.sync!.enableStation(st.session.id);
    st.session.receive({ type: "station.state", audioGranted: true });
    await createTicket();
    await until(() => txCmds(st).length === 1);

    const endedAt = new Date(Date.now() + 30_000);
    st.session.receive({ type: "tx.done", attemptId: txCmds(st)[0].attemptId, endedAt: endedAt.toISOString() });
    await until(async () => (await attempts())[0].result === "SENT");

    const interval = systemConfig.tickets.retryIntervalSec * 1000;
    await until(() => scheduler.dueAt(retryKey(1))?.getTime() === endedAt.getTime() + interval);
    expect((await repo.getTicketLatest(1))?.nextRetryAt?.getTime()).toBe(endedAt.getTime() + interval);
  });

  it("tx.failed ends the attempt at once and still counts it", async () => {
    const st = await connect();
    services.sync!.enableStation(st.session.id);
    st.session.receive({ type: "station.state", audioGranted: true });
    await createTicket();
    await until(() => txCmds(st).length === 1);

    st.session.receive({ type: "tx.failed", attemptId: txCmds(st)[0].attemptId, reason: "NO_AUDIO" });
    await until(async () => (await attempts())[0].result === "FAILED_TX");
    expect((await repo.getTicketLatest(1))?.attemptCount).toBe(1);
    expect(scheduler.dueAt(retryKey(1))).toBeDefined();
  });

  it("with no station, records FAILED_NO_STATION and the notice reaches every dashboard (Req 32.9)", async () => {
    const d1 = await connect();
    const d2 = await connect();
    await createTicket();
    await until(() => notices(d1).length === 1);

    expect((await attempts())[0].result).toBe("FAILED_NO_STATION");
    expect((await repo.getTicketLatest(1))?.attemptCount).toBe(1);
    expect(notices(d1)[0]).toMatchObject({ code: "NO_TRANSMIT_STATION" });
    expect(notices(d1)[0].message).toContain("Ticket 1");
    expect(notices(d2)).toHaveLength(1);
  });

  it("with a station that has no audio, records FAILED_NO_STATION and notifies every dashboard", async () => {
    const d = await connect();
    const st = await connect();
    services.sync!.enableStation(st.session.id); // no station.state yet, so no audio
    await createTicket();
    await until(() => notices(d).length === 1);

    expect((await attempts())[0].result).toBe("FAILED_NO_STATION");
    expect(notices(d)[0]).toMatchObject({ code: "NO_AUDIO_PERMISSION" });
    expect(notices(st)).toHaveLength(1); // the station is a dashboard client too
    expect(txCmds(st)).toHaveLength(0);
  });

  it("a station that disconnects mid-attempt leaves TX_PENDING until the retry timer, then TIMEOUT counts (Req 32.3, 32.9)", async () => {
    const d = await connect();
    const st = await connect();
    services.sync!.enableStation(st.session.id);
    st.session.receive({ type: "station.state", audioGranted: true });
    await createTicket();
    await until(() => txCmds(st).length === 1);
    const attemptId = txCmds(st)[0].attemptId;

    st.session.detach();
    expect(services.sync!.getStation()).toBeUndefined();
    expect((await attempts())[0].result).toBe("TX_PENDING");

    await scheduler.runs.get(retryKey(1))!();
    const rows = await attempts();
    expect(rows[0].result).toBe("TIMEOUT");
    expect(rows[1]).toMatchObject({ attemptNo: 2, result: "FAILED_NO_STATION" });
    expect((await repo.getTicketLatest(1))?.attemptCount).toBe(2);
    expect(notices(d).some((n) => n.code === "NO_TRANSMIT_STATION")).toBe(true);

    // A late report for the old attempt changes nothing.
    st.session.receive({ type: "tx.done", attemptId });
    await new Promise((r) => setTimeout(r, 20));
    expect((await attempts())[0].result).toBe("TIMEOUT");
  });

  it("a second station takes over and the first gets STATION_DISABLED (Req 32.8)", async () => {
    const a = await connect();
    const b = await connect();
    services.sync!.enableStation(a.session.id);
    a.session.receive({ type: "station.state", audioGranted: true });
    services.sync!.enableStation(b.session.id);

    expect(notices(a).at(-1)).toMatchObject({ code: "STATION_DISABLED" });
    expect(services.sync!.getStation()).toEqual({ sessionId: b.session.id, audioGranted: false });

    b.session.receive({ type: "station.state", audioGranted: true });
    await createTicket();
    await until(() => txCmds(b).length === 1);
    expect(txCmds(a)).toHaveLength(0);
  });

  it("ignores and logs reports from a session that is not the station", async () => {
    const st = await connect();
    const other = await connect();
    services.sync!.enableStation(st.session.id);
    st.session.receive({ type: "station.state", audioGranted: true });
    await createTicket();
    await until(() => txCmds(st).length === 1);

    other.session.receive({ type: "tx.done", attemptId: txCmds(st)[0].attemptId });
    other.session.receive({ type: "station.state", audioGranted: false });
    await new Promise((r) => setTimeout(r, 20));

    expect((await attempts())[0].result).toBe("TX_PENDING");
    expect(services.sync!.getStation()?.audioGranted).toBe(true);
    expect(logs.some((l) => l.includes("not the Transmit Station"))).toBe(true);
  });

  const seenMsg = (o: Record<string, unknown> = {}) =>
    ({ type: "decoder.downlinkSeen", callSign: "TM-01", ticketId: 1, revision: 1, fragIndex: 0, ...o }) as never;

  it("logs a valid decoder.downlinkSeen as one DOWNLINK_SEEN row (Req 32.22)", async () => {
    const d = await connect();
    d.session.receive(seenMsg({ receivedAt: "2025-01-01T08:30:00Z" }));
    await until(async () => (await repo.listEventLog("DOWNLINK_SEEN")).length === 1);
    const rows = await repo.listEventLog("DOWNLINK_SEEN");
    expect(rows[0].detail).toMatchObject({ callSign: "TM-01", ticketId: 1, revision: 1, fragIndex: 0 });
  });

  it("drops a malformed decoder.downlinkSeen", () => {
    expect(parseClientMessage({ type: "decoder.downlinkSeen", callSign: "TM-01", ticketId: -1, revision: 1, fragIndex: 0 })).toBeUndefined();
    expect(parseClientMessage({ type: "decoder.downlinkSeen", callSign: "mix 01", ticketId: 1, revision: 1, fragIndex: 0 })).toBeUndefined();
    expect(parseClientMessage({ type: "decoder.downlinkSeen", callSign: "TM-01", ticketId: 1, revision: 1 })).toBeUndefined();
    expect(parseClientMessage({ type: "decoder.downlinkSeen", callSign: "TM-01", ticketId: 1, revision: 1, fragIndex: 0, receivedAt: "nope" })).toBeUndefined();
    expect(parseClientMessage(seenMsg())).toMatchObject({ type: "decoder.downlinkSeen", ticketId: 1 });
  });

  it("ignores exact repeats and limits each session", async () => {
    const a = await connect();
    const b = await connect();
    a.session.receive(seenMsg());
    b.session.receive(seenMsg()); // another dashboard heard the same transmission
    a.session.receive(seenMsg()); // retry
    await until(async () => (await repo.listEventLog("DOWNLINK_SEEN")).length === 1);
    await new Promise((r) => setTimeout(r, 20));
    expect(await repo.listEventLog("DOWNLINK_SEEN")).toHaveLength(1);

    for (let i = 0; i < DOWNLINK_SESSION_LIMIT + 10; i++) a.session.receive(seenMsg({ ticketId: 100 + i }));
    await new Promise((r) => setTimeout(r, 50));
    expect(await repo.listEventLog("DOWNLINK_SEEN")).toHaveLength(DOWNLINK_SESSION_LIMIT);
  });

  it("rejects a 0xC0 frame POSTed to ingest with 400 and writes no event log row (Req 3.26)", async () => {
    const st = await connect();
    services.sync!.enableStation(st.session.id);
    st.session.receive({ type: "station.state", audioGranted: true });
    await createTicket();
    await until(() => txCmds(st).length === 1);
    const bytes = new Uint8Array(Buffer.from(txCmds(st)[0].frames[0] as string, "base64"));

    const r = await services.ingest!.ingest(bytes, "RADIO", new Date());
    expect(r.ok).toBe(false);
    expect(r.status).toBe(400);
    expect(await repo.listEventLog("DOWNLINK_SEEN")).toHaveLength(0);
    expect(await repo.getFrameByFrameId("anything")).toBeUndefined();
    expect((await repo.listTrucks()).length).toBe(0);
  });

  it("ignores a report for an unknown attempt and a repeated report", async () => {
    const st = await connect();
    services.sync!.enableStation(st.session.id);
    st.session.receive({ type: "station.state", audioGranted: true });
    await createTicket();
    await until(() => txCmds(st).length === 1);
    const attemptId = txCmds(st)[0].attemptId;

    st.session.receive({ type: "tx.done", attemptId: 9999 });
    await new Promise((r) => setTimeout(r, 20));
    expect((await attempts())[0].result).toBe("TX_PENDING");

    st.session.receive({ type: "tx.done", attemptId });
    await until(async () => (await attempts())[0].result === "SENT");
    st.session.receive({ type: "tx.failed", attemptId }); // repeat for a finished attempt
    await new Promise((r) => setTimeout(r, 20));
    expect((await attempts())[0].result).toBe("SENT");
  });
});
