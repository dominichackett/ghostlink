import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FrameAssembler } from "../../src/driver/frame-assembler";
import type { FixSource, GpsFix } from "../../src/driver/geo-service";
import { SessionStore } from "../../src/driver/session-store";
import { ackRefFor } from "../../src/driver/ticket-receiver";
import { parseFrame } from "../../src/protocol/frame";
import { decodeTicketAckPayload } from "../../src/protocol/ticket-ack-payload";
import { StatusCode } from "../../src/protocol/types";
import { memoryStorage } from "./memory-storage";

const callSignArb = fc.stringMatching(/^[A-Z0-9-]{1,8}$/);
const fixArb: fc.Arbitrary<GpsFix | null> = fc.oneof(
  fc.constant(null), // no fix, or a stale fix that the geo service reports as unavailable
  fc.record({
    lat: fc.integer({ min: -89_000, max: 89_000 }).map((n) => n / 1000),
    lon: fc.integer({ min: -179_000, max: 179_000 }).map((n) => n / 1000),
    timestampMs: fc.constant(1_700_000_000_000),
  }),
);

// Feature: radio-kiro, Property 35: Ticket ACK assembly
describe("Property 35: Ticket ACK assembly", () => {
  // Validates: Requirements 33.13, 33.14, 33.19, 3.24
  it("assembles a valid ACK with the stored call sign, ticket ID and revision, fix rules and persisted next Sequence Number", async () => {
    await fc.assert(
      fc.asyncProperty(
        callSignArb,
        fc.array(fc.record({ ticketId: fc.integer({ min: 0, max: 0xffffffff }), revision: fc.integer({ min: 0, max: 255 }) }), {
          minLength: 1,
          maxLength: 6,
        }),
        fc.array(fixArb, { minLength: 6, maxLength: 6 }),
        fc.integer({ min: 0, max: 65_535 }),
        fc.integer({ min: 1_000_000_000, max: 2_000_000_000 }),
        async (callSign, tickets, fixes, startSeq, nowSec) => {
          const storage = memoryStorage();
          const session = new SessionStore(storage);
          session.setCallSign(callSign);
          for (let i = 0; i < startSeq % 50; i++) session.nextSeq(callSign);
          let fix: GpsFix | null = null;
          const geo: FixSource = { getFix: async () => fix, latestFix: () => fix, isStale: () => fix === null };
          const assembler = new FrameAssembler({ session, geo, now: () => nowSec * 1000 });

          for (const [i, t] of tickets.entries()) {
            fix = fixes[i];
            const before = session.peekSeq(callSign);
            const ack = await assembler.buildTicketAck(ackRefFor(t));
            const parsed = parseFrame(ack.bytes, { mode: "ingest" });
            expect(parsed.ok).toBe(true); // valid CRC and structure
            if (!parsed.ok) return;
            expect(parsed.header.status).toBe(StatusCode.TICKET_ACK);
            expect(parsed.header.callSign).toBe(callSign);
            expect(parsed.header.timestamp).toBe(nowSec);
            // Req 3.24: 5-byte payload equal to the Ticket ID and revision.
            expect(parsed.payload.length).toBe(5);
            const body = decodeTicketAckPayload(parsed.payload);
            expect(body.ok).toBe(true);
            if (body.ok) expect(body.value).toEqual({ ticketId: t.ticketId, revision: t.revision });
            // Req 5.3, 5.4: current fix, or 0.0/0.0 with the no-fix notice.
            if (fix) {
              expect(ack.noFix).toBe(false);
              expect(parsed.header.lat).toBeCloseTo(fix.lat, 4);
              expect(parsed.header.lon).toBeCloseTo(fix.lon, 4);
            } else {
              expect(ack.noFix).toBe(true);
              expect(parsed.header.lat).toBe(0);
              expect(parsed.header.lon).toBe(0);
            }
            // Req 33.14: next Sequence Number, persisted.
            const expected = (before + 1) % 65_536;
            expect(parsed.header.seq).toBe(expected);
            expect(ack.seq).toBe(expected);
            expect(session.peekSeq(callSign)).toBe(expected);
            expect(new SessionStore(storage).peekSeq(callSign)).toBe(expected);
          }
        },
      ),
      { numRuns: 150 },
    );
  });
});
