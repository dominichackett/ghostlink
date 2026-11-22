import "fake-indexeddb/auto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FrameAssembler, type AssembledFrame } from "../../src/driver/frame-assembler";
import type { FixSource } from "../../src/driver/geo-service";
import { MemoryStorage, Outbox, type OutboxStorage } from "../../src/driver/outbox";
import { PourEntryStore } from "../../src/driver/pour-entry-store";
import { SessionStore } from "../../src/driver/session-store";
import { TicketRefStore } from "../../src/driver/ticket-ref-store";
import { TicketReceiver, type DeliveryTicket } from "../../src/driver/ticket-receiver";
import { parseFrame } from "../../src/protocol/frame";
import { ReturnReason } from "../../src/protocol/return-reasons";
import { StatusCode } from "../../src/protocol/types";
import { memoryStorage } from "./memory-storage";

const CS = "RM-07";
const ROUTE = { source: 0x01, destination: 0x20 };

const row = (ticketId: number, revision: number, action: "ISSUE" | "CANCEL"): DeliveryTicket => ({
  ticketId,
  revision,
  action,
  callSign: CS,
  customer: "Acme Builders",
  jobSite: "Chaguanas Block 4",
  siteLat: 10.5,
  siteLon: -61.25,
  mixDesign: "C25",
  volumeTenths: 60,
  batchTime: "2023-11-14T22:13:20.000Z",
  notes: "",
});

interface Rig {
  rx: TicketReceiver;
  store: TicketRefStore;
  outbox: Outbox;
  fail: { on: boolean };
}

function build(storage: OutboxStorage, clock: { t: number }, session: SessionStore): Rig {
  const outbox = new Outbox({ storage, now: () => clock.t, staleBeaconAgeSec: () => 60 });
  const geo: FixSource = { getFix: async () => null, latestFix: () => null, isStale: () => true };
  const assembler = new FrameAssembler({ session, geo, now: () => clock.t });
  const fail = { on: false };
  const selector = {
    send: async (_f: AssembledFrame) => {
      if (fail.on) throw new Error("selector down");
    },
    reachable: async () => false,
  };
  let store!: TicketRefStore;
  const rx = new TicketReceiver({
    outbox,
    assembler,
    selector,
    callSign: () => CS,
    now: () => clock.t,
    timers: { setTimeout: () => 0, clearTimeout: () => undefined },
    isOnline: () => false,
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
    createEventSource: () => {
      throw new Error("no SSE in this test");
    },
    pollIntervalSec: () => 15,
    reassemblyTimeoutSec: () => 600,
    onDisplay: (t) => store.onDisplay(t),
    onCancel: (t, i) => store.onCancel(t, i),
  });
  store = new TicketRefStore({ outbox, tickets: rx, pourEntries: new PourEntryStore({ outbox }), assembler, selector });
  return { rx, store, outbox, fail };
}

type Ref = { ticketId: number; revision: number };
type Ev =
  | { k: "display"; id: number; rev: number }
  | { k: "cancel"; id: number; rev: number }
  | { k: "pour"; mode: "target" | "other" | "none"; id: number; rev: number }
  | { k: "d3"; fails: boolean }
  | { k: "d0" }
  | { k: "d1" }
  | { k: "reload" }
  | { k: "changeDriver" };

const evArb: fc.Arbitrary<Ev> = fc.oneof(
  fc.record({ k: fc.constant("display" as const), id: fc.integer({ min: 1, max: 3 }), rev: fc.integer({ min: 1, max: 5 }) }),
  fc.record({ k: fc.constant("cancel" as const), id: fc.integer({ min: 1, max: 3 }), rev: fc.integer({ min: 1, max: 6 }) }),
  fc.record({
    k: fc.constant("pour" as const),
    mode: fc.constantFrom("target" as const, "other" as const, "none" as const),
    id: fc.integer({ min: 1, max: 3 }),
    rev: fc.integer({ min: 1, max: 5 }),
  }),
  fc.record({ k: fc.constant("d3" as const), fails: fc.boolean() }),
  fc.constant({ k: "d0" as const }),
  fc.constant({ k: "d1" as const }),
  fc.constant({ k: "reload" as const }),
  fc.constant({ k: "changeDriver" as const }),
);

// Oracle from design.md's event table (Req 5.12, 5.14, 33.25, 33.26, 35.13).
interface OTicket {
  rev: number;
  cancel: boolean;
  poured: boolean;
  at: number;
}
class Oracle {
  tickets = new Map<number, OTicket>();
  lastPoured: Ref | null = null;
  seq = 0;
  active(): Ref | null {
    let best: { id: number; t: OTicket } | null = null;
    for (const [id, t] of this.tickets) if (!t.cancel && !t.poured && (!best || t.at > best.t.at)) best = { id, t };
    return best ? { ticketId: best.id, revision: best.t.rev } : null;
  }
  receive(id: number, rev: number, cancel: boolean): void {
    const held = this.tickets.get(id)?.rev ?? 0;
    if (rev <= held) return;
    this.tickets.set(id, { rev, cancel, poured: false, at: ++this.seq });
  }
  pourTarget(): Ref | null {
    return this.active() ?? this.lastPoured;
  }
  confirm(ref: Ref | null): void {
    if (!ref) return;
    this.lastPoured = ref;
    const a = this.active();
    if (a && a.ticketId === ref.ticketId) this.tickets.get(ref.ticketId)!.poured = true;
  }
}

const decode = (f: AssembledFrame, status: number): Ref => {
  const r = parseFrame(f.bytes, { mode: "ingest" });
  if (!r.ok) throw new Error("frame did not parse");
  expect(r.body.status).toBe(status);
  const p = r.body.payload as { ticketId: number; revision: number };
  return { ticketId: p.ticketId, revision: p.revision };
};
const norm = (r: Ref | null): Ref => r ?? { ticketId: 0, revision: 0 };

describe("ticket reference in ready-mix frames", () => {
  it("Feature: radio-kiro, Property 55: Ticket reference carried by ready-mix status frames", async () => {
    // **Validates: Requirements 5.12, 5.14, 33.25, 33.26, 35.13**
    await fc.assert(
      fc.asyncProperty(fc.array(evArb, { maxLength: 25 }), async (events) => {
        const storage = new MemoryStorage();
        const clock = { t: 1_700_000_000_000 };
        const session = new SessionStore(memoryStorage());
        session.setCallSign(CS);
        session.setRoute(ROUTE);
        let rig = build(storage, clock, session);
        await rig.store.init();
        const o = new Oracle();

        const deliver = async (id: number, rev: number, action: "ISSUE" | "CANCEL") => {
          clock.t += 1000;
          rig.rx.onInternetTicket(row(id, rev, action));
          await rig.rx.idle();
          o.receive(id, rev, action === "CANCEL");
        };
        const send = async (status: 0xd0 | 0xd1 | 0xd3): Promise<Ref> => {
          const f = await rig.store.sendTicketRef(status);
          return decode(f, status);
        };

        for (const e of events) {
          clock.t += 1;
          const activeBefore = o.active();
          const lastBefore = o.lastPoured;
          switch (e.k) {
            case "display":
              await deliver(e.id, e.rev, "ISSUE");
              expect(o.lastPoured).toEqual(lastBefore);
              break;
            case "cancel":
              await deliver(e.id, e.rev, "CANCEL");
              break;
            case "pour": {
              const ref: Ref | null =
                e.mode === "target" ? o.pourTarget() : e.mode === "other" ? { ticketId: e.id, revision: e.rev } : null;
              await rig.store.confirmPour({
                ticketId: ref?.ticketId ?? 0,
                revision: ref?.revision ?? 0,
                pouredTenths: ref ? 60 : 0,
                returnedTenths: 0,
                reasonCode: ReturnReason.NONE,
                signee: ref ? "J. Ramkissoon" : "",
              });
              o.confirm(ref);
              break;
            }
            case "d0":
            case "d1": {
              const status = e.k === "d0" ? StatusCode.ARRIVED_ON_SITE : StatusCode.POUR_STARTED;
              expect(await send(status)).toEqual(norm(activeBefore));
              expect(o.lastPoured).toEqual(lastBefore);
              break;
            }
            case "d3":
              if (e.fails) {
                rig.fail.on = true;
                await expect(rig.store.sendTicketRef(StatusCode.RETURNED_TO_PLANT)).rejects.toThrow("selector down");
                rig.fail.on = false;
              } else {
                expect(await send(StatusCode.RETURNED_TO_PLANT)).toEqual(norm(lastBefore));
                o.lastPoured = null;
                // A second 0xD3 after a successful one carries 0/0.
                expect(await send(StatusCode.RETURNED_TO_PLANT)).toEqual({ ticketId: 0, revision: 0 });
              }
              break;
            case "reload":
              rig = build(storage, clock, session);
              await rig.rx.init();
              await rig.store.init();
              break;
            case "changeDriver":
              await rig.rx.reset();
              await rig.store.reset();
              o.tickets.clear();
              o.lastPoured = null;
              break;
          }
          // Pour frames and 0xD3 never affect the Active Ticket (confirmPour excepted, via the oracle).
          if (e.k === "d0" || e.k === "d1" || e.k === "d3") expect(o.active()).toEqual(activeBefore);
          // After every event the references carried by fresh frames match the oracle.
          expect(rig.store.activeRef()).toEqual(o.active());
          expect(rig.store.lastPouredTicket()).toEqual(o.lastPoured);
          expect(rig.store.refFor(StatusCode.ARRIVED_ON_SITE)).toEqual(o.active());
          expect(rig.store.refFor(StatusCode.RETURNED_TO_PLANT)).toEqual(o.lastPoured);
        }
        // Final frames reflect the oracle.
        expect(await send(StatusCode.ARRIVED_ON_SITE)).toEqual(norm(o.active()));
        expect(await send(StatusCode.POUR_STARTED)).toEqual(norm(o.active()));
        expect(await send(StatusCode.RETURNED_TO_PLANT)).toEqual(norm(o.lastPoured));
      }),
      { numRuns: 100 },
    );
  }, 60_000);
});
