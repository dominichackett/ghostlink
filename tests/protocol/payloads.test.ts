import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { decodeLoadedPayload, encodeLoadedPayload } from "../../src/protocol/loaded-payload";
import { decodeBeaconPayload, encodeBeaconPayload } from "../../src/protocol/beacon-payload";
import { decodeTicketRefPayload, encodeTicketRefPayload } from "../../src/protocol/ticket-ref-payload";
import { decodeTicketAckPayload, encodeTicketAckPayload } from "../../src/protocol/ticket-ack-payload";
import { decodePourPayload, encodePourPayload } from "../../src/protocol/pour-payload";

const u16 = fc.integer({ min: 0, max: 0xffff });
const u8 = fc.integer({ min: 0, max: 0xff });
const u32 = fc.integer({ min: 0, max: 0xffffffff });

describe("loaded payload (Req 3.15, 3.17)", () => {
  it("encodes a known vector", () => {
    expect(Array.from(encodeLoadedPayload({ volumeTenths: 185, loadTicket: "A-1" }))).toEqual([0, 185, 3, 0x41, 0x2d, 0x31]);
  });
  it("keeps the wire bytes identical to those captured before the field rename (haul-cubic-yards Req 2.2)", () => {
    // Hex captured from encodeLoadedPayload({ tonnageTenths: 185, scaleTicket: "ST-0042" }) before the rename.
    const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
    expect(hex(encodeLoadedPayload({ volumeTenths: 185, loadTicket: "ST-0042" }))).toBe("00b90753542d30303432");
    expect(hex(encodeLoadedPayload({ volumeTenths: 0xffff, loadTicket: "A-1" }))).toBe("ffff03412d31");
  });
  it("round-trips, including out-of-range tonnage", () => {
    fc.assert(
      fc.property(u16, fc.stringMatching(/^[A-Za-z0-9-]{0,16}$/), (t, s) => {
        const r = decodeLoadedPayload(encodeLoadedPayload({ volumeTenths: t, loadTicket: s }));
        expect(r).toEqual({ ok: true, value: { volumeTenths: t, loadTicket: s } });
      }),
      { numRuns: 100 },
    );
  });
  it("rejects length mismatch, N > 16, and bad characters", () => {
    expect(decodeLoadedPayload(Uint8Array.of(0, 1, 2, 0x41)).ok).toBe(false);
    expect(decodeLoadedPayload(Uint8Array.of(0, 1)).ok).toBe(false);
    expect(decodeLoadedPayload(new Uint8Array([0, 1, 17, ...new Array(17).fill(0x41)])).ok).toBe(false);
    expect(decodeLoadedPayload(Uint8Array.of(0, 1, 1, 0x5f)).ok).toBe(false);
  });
});

describe("beacon payload (Req 3.11)", () => {
  it("caps speed at 255 and rounds", () => {
    expect(encodeBeaconPayload({ speedKmh: 300, headingDeg: 359, lastStatus: 0xd3 })[0]).toBe(255);
    expect(encodeBeaconPayload({ speedKmh: 40.6, headingDeg: 0, lastStatus: 0 })[0]).toBe(41);
  });
  it("round-trips valid values", () => {
    fc.assert(
      fc.property(u8, fc.integer({ min: 0, max: 359 }), fc.constantFrom(0, 0xa0, 0xa1, 0xa2, 0xa3, 0xd0, 0xd1, 0xd2, 0xd3), (s, h, l) => {
        const r = decodeBeaconPayload(encodeBeaconPayload({ speedKmh: s, headingDeg: h, lastStatus: l }));
        expect(r).toEqual({ ok: true, value: { speedKmh: s, headingDeg: h, lastStatus: l } });
      }),
      { numRuns: 100 },
    );
  });
  it("rejects bad length, heading, and last status", () => {
    expect(decodeBeaconPayload(Uint8Array.of(1, 0, 0)).ok).toBe(false);
    expect(decodeBeaconPayload(Uint8Array.of(1, 0x01, 0x68, 0)).ok).toBe(false); // 360
    expect(decodeBeaconPayload(Uint8Array.of(1, 0, 0, 0xa4)).ok).toBe(false);
    expect(decodeBeaconPayload(Uint8Array.of(1, 0, 0, 0xb0)).ok).toBe(false);
  });
});

describe("ticket reference and ACK payloads (Req 3.24, 3.29)", () => {
  it("round-trips and allows 0/0", () => {
    fc.assert(
      fc.property(u32, u8, (ticketId, revision) => {
        expect(decodeTicketRefPayload(encodeTicketRefPayload({ ticketId, revision }))).toEqual({
          ok: true,
          value: { ticketId, revision },
        });
        expect(decodeTicketAckPayload(encodeTicketAckPayload({ ticketId, revision })).ok).toBe(true);
      }),
      { numRuns: 100 },
    );
    expect(decodeTicketRefPayload(new Uint8Array(5))).toEqual({ ok: true, value: { ticketId: 0, revision: 0 } });
  });
  it("rejects any length other than 5", () => {
    expect(decodeTicketRefPayload(new Uint8Array(4)).ok).toBe(false);
    expect(decodeTicketRefPayload(new Uint8Array(6)).ok).toBe(false);
    expect(decodeTicketAckPayload(new Uint8Array(6)).ok).toBe(false);
  });
});

describe("pour payload (Req 3.30, 3.31)", () => {
  it("round-trips any volumes and reason code", () => {
    fc.assert(
      fc.property(u32, u8, u16, u16, u8, fc.string({ maxLength: 8 }), (ticketId, revision, pouredTenths, returnedTenths, reasonCode, signee) => {
        const p = { ticketId, revision, pouredTenths, returnedTenths, reasonCode, signee };
        const bytes = encodePourPayload(p);
        expect(bytes.length).toBe(11 + new TextEncoder().encode(signee).length);
        expect(decodePourPayload(bytes)).toEqual({ ok: true, value: p });
      }),
      { numRuns: 100 },
    );
  });
  it("accepts empty and 32-byte signee, rejects longer on encode", () => {
    const base = { ticketId: 0, revision: 0, pouredTenths: 0, returnedTenths: 0, reasonCode: 0 };
    expect(encodePourPayload({ ...base, signee: "" }).length).toBe(11);
    expect(encodePourPayload({ ...base, signee: "x".repeat(32) }).length).toBe(43);
    expect(() => encodePourPayload({ ...base, signee: "x".repeat(33) })).toThrow(RangeError);
  });
  it("rejects length mismatch, N > 32, and invalid UTF-8", () => {
    const mk = (n: number, tail: number[]) => Uint8Array.of(0, 0, 0, 1, 1, 0, 10, 0, 0, 0, n, ...tail);
    expect(decodePourPayload(mk(2, [0x41])).ok).toBe(false);
    expect(decodePourPayload(mk(0, [0x41])).ok).toBe(false);
    expect(decodePourPayload(mk(33, new Array(33).fill(0x41))).ok).toBe(false);
    expect(decodePourPayload(mk(1, [0xff])).ok).toBe(false);
    expect(decodePourPayload(new Uint8Array(10)).ok).toBe(false);
  });
});
