import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { Reassembler } from "../../src/protocol/reassembler";
import { fragment } from "../../src/protocol/fragment";
import { encodeTicketBody } from "../../src/protocol/ticket-body";
import type { TicketBody, TicketDownlinkPayload } from "../../src/protocol/types";

// Feature: radio-kiro, Property 30: Reassembly discards inconsistent partials
// **Validates: Requirements 3.23, 33.7, 33.8, 33.9**

const RUNS = { numRuns: 100 };
const TIMEOUT_MS = 600_000;

const asciiArb = (max: number) =>
  fc.array(fc.constantFrom(..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 "), { maxLength: max }).map((c) => c.join(""));

const bodyArb: fc.Arbitrary<TicketBody> = fc.record({
  action: fc.constantFrom<0 | 1>(0, 1),
  batchTime: fc.integer({ min: 0, max: 0x7fffffff }),
  siteLat: fc.constant(10.5),
  siteLon: fc.constant(-61.25),
  volumeTenths: fc.integer({ min: 1, max: 120 }),
  mixDesign: asciiArb(16).filter((s) => s.length > 0),
  customer: asciiArb(64),
  jobSite: asciiArb(64),
  notes: asciiArb(200),
});

/** A body split into at least two fragments. */
const fragsArb = fc
  .record({ body: bodyArb, fragSize: fc.integer({ min: 16, max: 40 }) })
  .map(({ body, fragSize }) => ({ body, bytes: encodeTicketBody(body), frags: fragment(encodeTicketBody(body), fragSize) }))
  .filter((x) => x.frags.length >= 2);

const idArb = fc.integer({ min: 1, max: 0xfffffff });

function payload(ticketId: number, revision: number, frags: Uint8Array[], i: number, fragCount = frags.length): TicketDownlinkPayload {
  return { ticketId, revision, fragIndex: i, fragCount, fragment: frags[i] };
}

describe("Property 30: Reassembly discards inconsistent partials", () => {
  it("completes iff every index was received, in any order with repeats", () => {
    fc.assert(
      fc.property(
        fragsArb,
        idArb,
        fc.integer({ min: 1, max: 200 }),
        fc.infiniteStream(fc.nat()),
        fc.nat({ max: 10 }),
        ({ bytes, frags }, ticketId, revision, rnd, extra) => {
          const r = new Reassembler({ now: () => 0 });
          const n = frags.length;
          // Random order, then drop one index to check non-completion.
          const order = [...Array(n).keys()];
          const it = rnd[Symbol.iterator]();
          for (let i = n - 1; i > 0; i--) {
            const j = it.next().value! % (i + 1);
            [order[i], order[j]] = [order[j], order[i]];
          }
          const missing = order[n - 1];
          for (const i of order.slice(0, n - 1)) {
            expect(r.receive(payload(ticketId, revision, frags, i)).kind).toBe("pending");
            for (let k = 0; k < extra % 3; k++) {
              expect(r.receive(payload(ticketId, revision, frags, i)).kind).toBe("pending");
            }
          }
          const res = r.receive(payload(ticketId, revision, frags, missing));
          expect(res.kind).toBe("complete");
          if (res.kind === "complete") expect(Array.from(res.body)).toEqual(Array.from(bytes));
        },
      ),
      RUNS,
    );
  });

  it("discards held fragments and the new one when the fragment count differs", () => {
    fc.assert(
      fc.property(fragsArb, idArb, fc.integer({ min: 1, max: 200 }), ({ frags }, ticketId, revision) => {
        const r = new Reassembler({ now: () => 0 });
        r.receive(payload(ticketId, revision, frags, 0));
        const bad = r.receive(payload(ticketId, revision, frags, 1, frags.length + 1));
        expect(bad).toEqual({ kind: "discarded", reason: "count_mismatch" });
        expect(r.size).toBe(0);
        // Fragment 0 was discarded, so the remaining original fragments alone cannot complete the body.
        for (let i = 1; i < frags.length; i++) {
          expect(r.receive(payload(ticketId, revision, frags, i)).kind).toBe("pending");
        }
        expect(r.size).toBe(1);
      }),
      RUNS,
    );
  });

  it("discards the partial when a higher revision of the same Ticket ID arrives", () => {
    fc.assert(
      fc.property(fragsArb, idArb, fc.integer({ min: 1, max: 200 }), ({ frags }, ticketId, revision) => {
        const r = new Reassembler({ now: () => 0 });
        for (let i = 0; i < frags.length - 1; i++) r.receive(payload(ticketId, revision, frags, i));
        expect(r.size).toBe(1);
        expect(r.receive(payload(ticketId, revision + 1, frags, 0)).kind).toBe("pending");
        expect(r.size).toBe(1); // only the new revision's partial remains
        // The old revision can no longer complete.
        const late = r.receive(payload(ticketId, revision, frags, frags.length - 1));
        expect(late).toEqual({ kind: "discarded", reason: "lower_revision" });
      }),
      RUNS,
    );
  });

  it("discards a partial held longer than the timeout", () => {
    fc.assert(
      fc.property(
        fragsArb,
        idArb,
        fc.integer({ min: 1, max: 200 }),
        fc.integer({ min: 1, max: 100_000 }),
        ({ frags }, ticketId, revision, over) => {
          let t = 1_000;
          const r = new Reassembler({ timeoutMs: TIMEOUT_MS, now: () => t });
          for (let i = 0; i < frags.length - 1; i++) r.receive(payload(ticketId, revision, frags, i));
          t += TIMEOUT_MS + over;
          const res = r.receive(payload(ticketId, revision, frags, frags.length - 1));
          expect(res.kind).toBe("pending");
          expect(r.size).toBe(1); // fresh partial holds only the last fragment
        },
      ),
      RUNS,
    );
  });

  it("keeps a partial held within the timeout", () => {
    fc.assert(
      fc.property(fragsArb, idArb, fc.integer({ min: 1, max: 200 }), ({ frags }, ticketId, revision) => {
        let t = 1_000;
        const r = new Reassembler({ timeoutMs: TIMEOUT_MS, now: () => t });
        for (let i = 0; i < frags.length - 1; i++) r.receive(payload(ticketId, revision, frags, i));
        t += TIMEOUT_MS;
        expect(r.receive(payload(ticketId, revision, frags, frags.length - 1)).kind).toBe("complete");
      }),
      RUNS,
    );
  });
});
