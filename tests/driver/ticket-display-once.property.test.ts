import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FrameAssembler, type AssembledFrame } from "../../src/driver/frame-assembler";
import type { FixSource } from "../../src/driver/geo-service";
import { MemoryStorage, Outbox } from "../../src/driver/outbox";
import { SessionStore } from "../../src/driver/session-store";
import { TicketReceiver, type DeliveryTicket } from "../../src/driver/ticket-receiver";
import { encodeFrame } from "../../src/protocol/frame";
import { fragment } from "../../src/protocol/fragment";
import { encodeTicketBody } from "../../src/protocol/ticket-body";
import { encodeTicketDownlinkPayload } from "../../src/protocol/ticket-downlink";
import { StatusCode, type TicketBody } from "../../src/protocol/types";
import { memoryStorage } from "./memory-storage";

const BASE = 1_700_000_000_000;
const CS = "RM-07";

interface Ev {
  tid: number;
  rev: number;
  cancel: boolean;
  internet: boolean;
  fragSize: number;
  seed: number;
  dups: number[];
  reloadBefore: boolean;
}

const evArb: fc.Arbitrary<Ev> = fc.record({
  tid: fc.integer({ min: 1, max: 3 }),
  rev: fc.integer({ min: 1, max: 5 }),
  cancel: fc.boolean(),
  internet: fc.boolean(),
  fragSize: fc.constantFrom(16, 24, 64),
  seed: fc.nat(100000),
  dups: fc.array(fc.nat(50), { maxLength: 4 }),
  reloadBefore: fc.integer({ min: 0, max: 5 }).map((n) => n === 0),
});

function bodyOf(e: Ev): TicketBody {
  return {
    action: e.cancel ? 1 : 0,
    batchTime: 1_700_000_000,
    siteLat: 10.5,
    siteLon: -61.25,
    volumeTenths: 60,
    mixDesign: "C25",
    customer: `Customer ${e.tid}`,
    jobSite: `Site ${e.tid}-${e.rev}`,
    notes: "n",
  };
}

function vhfFrames(e: Ev): Uint8Array[] {
  const parts = fragment(encodeTicketBody(bodyOf(e)), e.fragSize);
  const frames = parts.map((p, i) =>
    encodeFrame(
      { callSign: CS, source: 0, destination: 0, status: StatusCode.TICKET_DOWNLINK, lat: 0, lon: 0, timestamp: BASE / 1000, seq: i },
      encodeTicketDownlinkPayload({ ticketId: e.tid, revision: e.rev, fragIndex: i, fragCount: parts.length, fragment: p }),
    ),
  );
  const all = [...frames, ...e.dups.map((d) => frames[d % frames.length])];
  let s = e.seed + 1;
  const keyed = all.map((f) => ({ f, k: (s = (s * 1103515245 + 12345) % 2147483648) }));
  return keyed.sort((a, b) => a.k - b.k).map((x) => x.f);
}

function delivery(e: Ev): DeliveryTicket {
  const b = bodyOf(e);
  return {
    ticketId: e.tid, revision: e.rev, action: e.cancel ? "CANCEL" : "ISSUE", callSign: CS, customer: b.customer,
    jobSite: b.jobSite, siteLat: b.siteLat, siteLon: b.siteLon, mixDesign: b.mixDesign, volumeTenths: b.volumeTenths,
    batchTime: b.batchTime, notes: b.notes,
  };
}

let withReplacement = 0;
let runs = 0;

// Feature: radio-kiro, Property 29: A ticket revision is displayed once and the highest revision is kept
describe("Property 29: A ticket revision is displayed once and the highest revision is kept", () => {
  // Validates: Requirements 12.25, 12.27, 33.10, 33.11, 33.12
  it("displays each accepted revision once, keeps the highest, ACKs repeats and never ACKs lower revisions", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(evArb, { minLength: 2, maxLength: 10 }), async (events) => {
        const storage = new MemoryStorage();
        let clock = BASE;
        const shown: string[] = [];
        const acks: string[] = [];
        const session = new SessionStore(memoryStorage());
        session.setCallSign(CS);
        const geo: FixSource = { getFix: async () => null, latestFix: () => null, isStale: () => true };
        const assembler = new FrameAssembler({ session, geo, now: () => BASE });
        const build = assembler.buildTicketAck.bind(assembler);
        assembler.buildTicketAck = async (ref) => (acks.push(`${ref.ticketId}:${ref.revision}`), build(ref));
        const make = () =>
          new TicketReceiver({
            outbox: new Outbox({ storage, now: () => BASE, staleBeaconAgeSec: () => 60 }),
            assembler,
            selector: { send: async (_f: AssembledFrame) => undefined, reachable: async () => true },
            callSign: () => CS,
            now: () => clock,
            timers: { setTimeout: () => 0, clearTimeout: () => undefined },
            isOnline: () => false,
            fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
            createEventSource: () => {
              throw new Error("unused");
            },
            pollIntervalSec: () => 15,
            reassemblyTimeoutSec: () => 600,
            onDisplay: (t) => shown.push(`D${t.ticketId}:${t.revision}`),
            onCancel: (t) => shown.push(`C${t.ticketId}:${t.revision}`),
          });

        let rx = make();
        await rx.init();
        // Independent model.
        const model = new Map<number, { rev: number; cancel: boolean; at: number }>();
        const expectShown: string[] = [];
        let replaced = false;
        const sizes = new Map<string, number>();

        for (let i = 0; i < events.length; i++) {
          // One Fragment Size per (Ticket ID, revision): the server fragments a revision with the
          // configured Fragment Size, and Req 33.8 discards held fragments when a fragment count
          // differs, so a repeat with another size may legitimately be blocked by a stale fragment.
          const raw = events[i];
          const sizeKey = `${raw.tid}:${raw.rev}`;
          if (!sizes.has(sizeKey)) sizes.set(sizeKey, raw.fragSize);
          const e: Ev = { ...raw, fragSize: sizes.get(sizeKey) as number };
          clock = BASE + (i + 1) * 1000;
          if (e.reloadBefore) {
            rx = make();
            await rx.init();
          }
          shown.length = 0;
          acks.length = 0;
          const held = model.get(e.tid)?.rev ?? 0;
          if (e.internet) rx.onInternetTicket(delivery(e));
          else vhfFrames(e).forEach((b) => rx.onRadioBytes(b));
          await rx.idle();

          const ref = `${e.tid}:${e.rev}`;
          if (e.rev > held) {
            if (held > 0) replaced = true;
            model.set(e.tid, { rev: e.rev, cancel: e.cancel, at: clock });
            expect(shown).toEqual([`${e.cancel ? "C" : "D"}${ref}`]);
            expectShown.push(...shown);
            expect(acks.length).toBeGreaterThan(0);
          } else if (e.rev === held) {
            expect(shown).toEqual([]); // repeat: no second display
            expect(acks.length).toBeGreaterThan(0); // but ACKed again
          } else {
            expect(shown).toEqual([]); // lower: nothing changes
            expect(acks).toEqual([]); // and no ACK
          }
          for (const a of acks) expect(a).toBe(ref);

          // Stored = highest revision per Ticket ID.
          const stored = rx.storedTickets();
          expect(stored.length).toBe(model.size);
          for (const t of stored) expect(t.revision).toBe(model.get(t.ticketId)?.rev);
          const persisted = await new Outbox({ storage, now: () => BASE, staleBeaconAgeSec: () => 60 }).allTickets<{ ticketId: number; revision: number }>();
          for (const t of persisted) expect(t.revision).toBe(model.get(t.ticketId)?.rev);
          expect(persisted.length).toBe(model.size);

          // Active Ticket oracle: latest-stored non-cancel highest revision.
          let want: [number, number] | null = null;
          let wantAt = -1;
          for (const [tid, m] of model) if (!m.cancel && m.at > wantAt) ((wantAt = m.at), (want = [tid, m.rev]));
          const active = rx.activeTicket();
          expect(active ? [active.ticketId, active.revision] : null).toEqual(want);
        }
        runs++;
        if (replaced) withReplacement++;
      }),
      { numRuns: 150 },
    );
    console.log(`Property 29 coverage: ${withReplacement}/${runs} runs had a higher-revision replacement`);
  });
});
