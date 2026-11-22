import { describe, expect, it } from "vitest";
import { FrameAssembler, type AssembledFrame } from "../../src/driver/frame-assembler";
import type { FixSource } from "../../src/driver/geo-service";
import { MemoryStorage, Outbox } from "../../src/driver/outbox";
import { SessionStore } from "../../src/driver/session-store";
import {
  TicketReceiver,
  ackRefFor,
  decideReceive,
  ticketFragmentFor,
  type DeliveryTicket,
  type EventSourceLike,
  type ReceivedTicket,
} from "../../src/driver/ticket-receiver";
import { encodeFrame } from "../../src/protocol/frame";
import { fragment } from "../../src/protocol/fragment";
import { parseFrame } from "../../src/protocol/frame";
import { encodeTicketBody } from "../../src/protocol/ticket-body";
import { encodeTicketDownlinkPayload } from "../../src/protocol/ticket-downlink";
import { StatusCode, type TicketBody } from "../../src/protocol/types";
import { memoryStorage } from "./memory-storage";

const NOW = 1_700_000_000_000;
const CS = "RM-07";

const BODY: TicketBody = {
  action: 0,
  batchTime: 1_700_000_000,
  siteLat: 10.5,
  siteLon: -61.25,
  volumeTenths: 60,
  mixDesign: "C25",
  customer: "Acme Builders",
  jobSite: "Chaguanas Block 4",
  notes: "Call on arrival",
};

function frames(ticketId: number, revision: number, body: TicketBody, fragSize: number, callSign = CS): Uint8Array[] {
  const parts = fragment(encodeTicketBody(body), fragSize);
  return parts.map((p, i) =>
    encodeFrame(
      { callSign, source: 0, destination: 0, status: StatusCode.TICKET_DOWNLINK, lat: 0, lon: 0, timestamp: NOW / 1000, seq: i },
      encodeTicketDownlinkPayload({ ticketId, revision, fragIndex: i, fragCount: parts.length, fragment: p }),
    ),
  );
}

class ManualTimers {
  now = 0;
  private seq = 0;
  private items = new Map<number, { at: number; fn: () => void }>();
  setTimeout(fn: () => void, ms: number): unknown {
    const id = ++this.seq;
    this.items.set(id, { at: this.now + ms, fn });
    return id;
  }
  clearTimeout(h: unknown): void {
    this.items.delete(h as number);
  }
  async advance(ms: number): Promise<void> {
    const end = this.now + ms;
    for (;;) {
      const due = [...this.items.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      this.items.delete(due[0]);
      this.now = due[1].at;
      due[1].fn();
      await flush();
    }
    this.now = end;
  }
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

class FakeEventSource implements EventSourceLike {
  static all: FakeEventSource[] = [];
  readyState = 0;
  onopen: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeEventSource.all.push(this);
  }
  close() {
    this.closed = true;
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  push(t: DeliveryTicket) {
    this.onmessage?.({ data: JSON.stringify(t) });
  }
  fail() {
    this.onerror?.({});
  }
}

function setup(opts: { storage?: MemoryStorage; online?: boolean; reachable?: boolean; callSign?: string | null } = {}) {
  FakeEventSource.all = [];
  const storage = opts.storage ?? new MemoryStorage();
  const outbox = new Outbox({ storage, now: () => NOW, staleBeaconAgeSec: () => 60 });
  const session = new SessionStore(memoryStorage());
  if (opts.callSign !== null) session.setCallSign(opts.callSign ?? CS);
  const geo: FixSource = { getFix: async () => null, latestFix: () => null, isStale: () => true };
  const assembler = new FrameAssembler({ session, geo, now: () => NOW });
  const sent: AssembledFrame[] = [];
  const state = { online: opts.online ?? true, reachable: opts.reachable ?? true, pending: [] as DeliveryTicket[], fetchUrls: [] as string[] };
  const timers = new ManualTimers();
  const displayed: ReceivedTicket[] = [];
  const cancelled: { t: ReceivedTicket; wasActive: boolean }[] = [];
  const rx = new TicketReceiver({
    outbox,
    assembler,
    selector: {
      send: async (f) => void sent.push(f),
      reachable: async () => state.reachable,
    },
    callSign: () => session.getCallSign(),
    now: () => NOW + timers.now,
    timers,
    isOnline: () => state.online,
    fetch: async (url) => {
      state.fetchUrls.push(url);
      return { ok: true, status: 200, json: async () => ({ tickets: state.pending }) };
    },
    createEventSource: (url) => new FakeEventSource(url),
    pollIntervalSec: () => 15,
    reassemblyTimeoutSec: () => 600,
    onDisplay: (t) => displayed.push(t),
    onCancel: (t, i) => cancelled.push({ t, wasActive: i.wasActive }),
  });
  const feed = (bytes: Uint8Array[]) => bytes.forEach((b) => rx.onRadioBytes(b));
  return { storage, outbox, rx, sent, state, timers, displayed, cancelled, feed, session };
}

const ackOf = (f: AssembledFrame) => {
  const r = parseFrame(f.bytes, { mode: "ingest" });
  if (!r.ok || r.body.status !== StatusCode.TICKET_ACK) throw new Error("not an ACK");
  return r.body.payload;
};

const row = (ticketId: number, revision: number, over: Partial<DeliveryTicket> = {}): DeliveryTicket => ({
  ticketId,
  revision,
  action: "ISSUE",
  callSign: CS,
  customer: "Acme Builders",
  jobSite: "Chaguanas Block 4",
  siteLat: 10.5,
  siteLon: -61.25,
  mixDesign: "C25",
  volumeTenths: 60,
  batchTime: "2023-11-14T22:13:20.000Z",
  notes: "",
  ...over,
});

describe("pure rules", () => {
  it("decideReceive", () => {
    expect(decideReceive(3, 2)).toBe("discard");
    expect(decideReceive(3, 3)).toBe("ack_only");
    expect(decideReceive(3, 4)).toBe("display");
    expect(decideReceive(0, 1)).toBe("display");
  });
  it("ackRefFor carries Ticket ID and revision", () => {
    expect(ackRefFor({ ticketId: 9, revision: 2 })).toEqual({ ticketId: 9, revision: 2 });
  });
  it("ticketFragmentFor accepts only 0xC0 for the stored call sign", () => {
    const [f] = frames(1, 1, BODY, 200);
    const p = parseFrame(f, { mode: "decode" });
    if (!p.ok) throw new Error("parse");
    expect(ticketFragmentFor(p, CS)?.ticketId).toBe(1);
    expect(ticketFragmentFor(p, "RM-08")).toBeNull();
    expect(ticketFragmentFor(p, null)).toBeNull();
  });
});

describe("VHF reception", () => {
  it("reassembles fragments in any order with duplicates, displays once and ACKs once", async () => {
    const t = setup();
    const fs = frames(100, 1, BODY, 16);
    expect(fs.length).toBeGreaterThan(2);
    const order = [fs[2], fs[0], fs[2], ...fs.slice(3), fs[1], fs[0]];
    t.feed(order);
    await t.rx.idle();
    expect(t.displayed).toHaveLength(1);
    expect(t.displayed[0]).toMatchObject({ ticketId: 100, revision: 1, customer: "Acme Builders", jobSite: "Chaguanas Block 4", channel: "RADIO" });
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0].status).toBe(StatusCode.TICKET_ACK);
    expect(ackOf(t.sent[0])).toEqual({ ticketId: 100, revision: 1 });
    expect(t.rx.activeTicket()?.ticketId).toBe(100);
  });

  it("shows nothing and does not ACK while a fragment is missing, and keeps the partial", async () => {
    const t = setup();
    const fs = frames(101, 1, BODY, 16);
    t.feed(fs.slice(1));
    await t.rx.idle();
    expect(t.displayed).toHaveLength(0);
    expect(t.sent).toHaveLength(0);
    expect(await t.outbox.allPartials()).toHaveLength(1);
    t.feed([fs[0]]);
    await t.rx.idle();
    expect(t.displayed).toHaveLength(1);
    expect(await t.outbox.allPartials()).toHaveLength(0);
  });

  it("drops a partial after the reassembly timeout", async () => {
    const t = setup();
    await t.rx.init();
    t.feed(frames(102, 1, BODY, 16).slice(1));
    await t.rx.idle();
    expect(await t.outbox.allPartials()).toHaveLength(1);
    await t.timers.advance(600_000 + 60_000);
    await t.rx.idle();
    expect(await t.outbox.allPartials()).toHaveLength(0);
  });

  it("ignores a foreign call sign, non-ticket frames and garbage with no display, storage or ACK", async () => {
    const t = setup();
    t.feed(frames(103, 1, BODY, 200, "RM-08"));
    t.feed([
      encodeFrame({ callSign: CS, source: 0, destination: 0, status: StatusCode.EN_ROUTE, lat: 0, lon: 0, timestamp: 1, seq: 1 }),
      new Uint8Array([1, 2, 3]),
    ]);
    await t.rx.idle();
    expect(t.displayed).toHaveLength(0);
    expect(t.sent).toHaveLength(0);
    expect(await t.outbox.allTickets()).toHaveLength(0);
    expect(await t.outbox.allPartials()).toHaveLength(0);
  });

  it("ignores everything with no stored call sign", async () => {
    const t = setup({ callSign: null });
    t.feed(frames(104, 1, BODY, 200));
    await t.rx.idle();
    expect(t.displayed).toHaveLength(0);
    expect(t.sent).toHaveLength(0);
  });

  it("a higher revision replaces a lower one, and a lower one arriving later is ignored without ACK", async () => {
    const t = setup();
    t.feed(frames(105, 1, BODY, 200));
    t.feed(frames(105, 2, { ...BODY, volumeTenths: 80 }, 200));
    await t.rx.idle();
    expect(t.displayed.map((d) => d.revision)).toEqual([1, 2]);
    expect(t.sent.map((f) => ackOf(f).revision)).toEqual([1, 2]);
    t.feed(frames(105, 1, BODY, 200));
    await t.rx.idle();
    expect(t.displayed).toHaveLength(2);
    expect(t.sent).toHaveLength(2);
    expect(t.rx.activeTicket()).toMatchObject({ revision: 2, volumeTenths: 80 });
    expect(await t.outbox.allTickets()).toHaveLength(1);
  });

  it("ACKs a repeated revision again without displaying it again", async () => {
    const t = setup();
    t.feed(frames(106, 1, BODY, 200));
    await t.rx.idle();
    t.feed(frames(106, 1, BODY, 200));
    await t.rx.idle();
    expect(t.displayed).toHaveLength(1);
    expect(t.sent).toHaveLength(2);
    expect(t.sent.map((f) => ackOf(f))).toEqual([
      { ticketId: 106, revision: 1 },
      { ticketId: 106, revision: 1 },
    ]);
  });

  it("a cancellation of the Active Ticket clears it, reports it and is ACKed", async () => {
    const t = setup();
    t.feed(frames(107, 1, BODY, 200));
    t.feed(frames(107, 2, { ...BODY, action: 1 }, 200));
    await t.rx.idle();
    expect(t.cancelled).toHaveLength(1);
    expect(t.cancelled[0]).toMatchObject({ wasActive: true });
    expect(t.cancelled[0].t).toMatchObject({ customer: "Acme Builders", jobSite: "Chaguanas Block 4", action: "CANCEL" });
    expect(t.displayed).toHaveLength(1);
    expect(t.rx.activeTicket()).toBeNull();
    expect(ackOf(t.sent[1])).toEqual({ ticketId: 107, revision: 2 });
  });

  it("a cancellation of a ticket that is not the Active Ticket is reported with wasActive false", async () => {
    const t = setup();
    t.feed(frames(108, 1, BODY, 200));
    t.feed(frames(109, 1, BODY, 200));
    await t.rx.idle();
    // Receipt order decides the Active Ticket; make 109 later.
    t.feed(frames(108, 2, { ...BODY, action: 1 }, 200));
    await t.rx.idle();
    expect(t.cancelled[0].wasActive).toBe(false);
    expect(t.rx.activeTicket()?.ticketId).toBe(109);
    expect(t.sent).toHaveLength(3);
  });

  it("stores the ticket before the ACK is sent", async () => {
    const t = setup();
    let storedAtSend = -1;
    const orig = t.sent.push.bind(t.sent);
    t.sent.push = (f) => {
      void t.outbox.allTickets().then((a) => (storedAtSend = a.length));
      return orig(f);
    };
    t.feed(frames(110, 1, BODY, 200));
    await t.rx.idle();
    await flush();
    expect(storedAtSend).toBe(1);
  });
});

describe("persistence", () => {
  it("restores stored tickets and partial bodies after a reload", async () => {
    const storage = new MemoryStorage();
    const a = setup({ storage });
    a.feed(frames(120, 1, BODY, 200));
    const partial = frames(121, 1, BODY, 16);
    a.feed(partial.slice(1));
    await a.rx.idle();

    const b = setup({ storage });
    await b.rx.init();
    expect(b.rx.activeTicket()?.ticketId).toBe(120);
    // The stored revision is not displayed again, but is ACKed again.
    b.feed(frames(120, 1, BODY, 200));
    await b.rx.idle();
    expect(b.displayed).toHaveLength(0);
    expect(b.sent).toHaveLength(1);
    // The missing fragment completes the restored partial.
    b.feed([partial[0]]);
    await b.rx.idle();
    expect(b.displayed.map((d) => d.ticketId)).toEqual([121]);
  });

  it("reset deletes tickets and partial bodies (Change Driver)", async () => {
    const t = setup();
    t.feed(frames(130, 1, BODY, 200));
    t.feed(frames(131, 1, BODY, 16).slice(1));
    await t.rx.idle();
    await t.rx.reset();
    expect(await t.outbox.allTickets()).toHaveLength(0);
    expect(await t.outbox.allPartials()).toHaveLength(0);
    expect(t.rx.activeTicket()).toBeNull();
  });
});

describe("Internet delivery", () => {
  it("holds the SSE stream, displays pushed tickets and ACKs them", async () => {
    const t = setup();
    t.rx.startInternet();
    await flush();
    const es = FakeEventSource.all[0];
    expect(es.url).toBe(`/api/tickets/stream?callSign=${CS}`);
    es.open();
    es.push(row(140, 1));
    es.push(row(141, 1, { callSign: "RM-08" }));
    await t.rx.idle();
    expect(t.displayed.map((d) => [d.ticketId, d.channel])).toEqual([[140, "INTERNET"]]);
    expect(ackOf(t.sent[0])).toEqual({ ticketId: 140, revision: 1 });
    await t.timers.advance(60_000);
    expect(t.state.fetchUrls).toHaveLength(0);
    expect(t.rx.activeTicket()?.batchTime).toBe(1_700_000_000);
  });

  it("falls back to polling at the poll interval when SSE fails, then reconnects", async () => {
    const t = setup();
    t.state.pending = [row(150, 1)];
    t.rx.startInternet();
    await flush();
    FakeEventSource.all[0].fail();
    await flush();
    await t.rx.idle();
    expect(t.state.fetchUrls).toEqual([`/api/tickets/pending?callSign=${CS}`]);
    expect(t.displayed.map((d) => d.ticketId)).toEqual([150]);
    await t.timers.advance(15_000);
    expect(t.state.fetchUrls.length).toBeGreaterThanOrEqual(2);
    // Polling again gives the same revision: ACK again, no second display.
    await t.rx.idle();
    expect(t.displayed).toHaveLength(1);
    expect(t.sent.length).toBeGreaterThanOrEqual(2);
    // The stream is retried and polling stops once it opens.
    expect(FakeEventSource.all.length).toBeGreaterThanOrEqual(2);
    const es2 = FakeEventSource.all[FakeEventSource.all.length - 1];
    es2.open();
    const polls = t.state.fetchUrls.length;
    await t.timers.advance(60_000);
    expect(t.state.fetchUrls.length).toBe(polls);
  });

  it("reconnects after an interrupted open stream", async () => {
    const t = setup();
    t.rx.startInternet();
    await flush();
    FakeEventSource.all[0].open();
    FakeEventSource.all[0].fail();
    await t.timers.advance(5_000);
    expect(FakeEventSource.all.length).toBe(2);
  });

  it("polls when the server is unreachable and does nothing while offline", async () => {
    const t = setup({ reachable: false });
    t.rx.startInternet();
    await flush();
    expect(FakeEventSource.all).toHaveLength(0);
    expect(t.state.fetchUrls).toHaveLength(1);
    const off = setup({ online: false });
    off.rx.startInternet();
    await flush();
    expect(FakeEventSource.all).toHaveLength(0);
    expect(off.state.fetchUrls).toHaveLength(0);
  });
});
