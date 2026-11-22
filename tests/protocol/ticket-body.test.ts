import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { encodeTicketBody, decodeTicketBody, TicketBodyError } from "../../src/protocol/ticket-body";
import { fragment, concatFragments } from "../../src/protocol/fragment";
import { encodeTicketDownlinkPayload, decodeTicketDownlinkPayload } from "../../src/protocol/ticket-downlink";
import type { TicketBody } from "../../src/protocol/types";

const utf8Max = (max: number) =>
  fc.string({ maxLength: max }).filter((s) => new TextEncoder().encode(s).length <= max && (s as string & { isWellFormed(): boolean }).isWellFormed());

const bodyArb: fc.Arbitrary<TicketBody> = fc.record({
  action: fc.constantFrom<0 | 1>(0, 1),
  batchTime: fc.integer({ min: 0, max: 0xffffffff }),
  siteLat: fc.float({ noNaN: true, noDefaultInfinity: true }).map(Math.fround),
  siteLon: fc.float({ noNaN: true, noDefaultInfinity: true }).map(Math.fround),
  volumeTenths: fc.integer({ min: 0, max: 0xffff }),
  mixDesign: fc.stringMatching(/^[ -~]{0,16}$/),
  customer: utf8Max(64),
  jobSite: utf8Max(64),
  notes: utf8Max(255),
});

describe("Ticket Body codec", () => {
  it("Feature: radio-kiro, Property 27: body and fragment round trip", () => {
    fc.assert(
      fc.property(bodyArb, fc.integer({ min: 16, max: 248 }), (body, size) => {
        const bytes = encodeTicketBody(body);
        const parts = fragment(bytes, size);
        expect(parts.every((p) => p.length >= 1 && p.length <= size)).toBe(true);
        expect(concatFragments(parts)).toEqual(bytes);
        expect(decodeTicketBody(concatFragments(parts))).toEqual(body);
      }),
      { numRuns: 200 },
    );
  });

  it("largest body is 418 bytes and gives 27 fragments at size 16", () => {
    const bytes = encodeTicketBody({
      action: 0, batchTime: 1, siteLat: 1, siteLon: 2, volumeTenths: 60,
      mixDesign: "a".repeat(16), customer: "c".repeat(64), jobSite: "j".repeat(64), notes: "n".repeat(255),
    });
    expect(bytes.length).toBe(418);
    expect(fragment(bytes, 16).length).toBe(27);
  });

  it("rejects oversize fields, bad action, truncation and trailing bytes", () => {
    const ok: TicketBody = { action: 0, batchTime: 1, siteLat: 1, siteLon: 2, volumeTenths: 5, mixDesign: "M25", customer: "é", jobSite: "x", notes: "" };
    expect(() => encodeTicketBody({ ...ok, mixDesign: "a".repeat(17) })).toThrow(TicketBodyError);
    const bytes = encodeTicketBody(ok);
    expect(() => decodeTicketBody(bytes.subarray(0, bytes.length - 1))).toThrow(TicketBodyError);
    expect(() => decodeTicketBody(new Uint8Array([...bytes, 0]))).toThrow(TicketBodyError);
    const bad = bytes.slice();
    bad[0] = 2;
    expect(() => decodeTicketBody(bad)).toThrow(TicketBodyError);
  });

  it("fragment rejects sizes outside 16..248", () => {
    expect(() => fragment(new Uint8Array(5), 15)).toThrow();
    expect(() => fragment(new Uint8Array(5), 249)).toThrow();
  });
});

describe("0xC0 payload codec", () => {
  it("round trips and rejects malformed payloads", () => {
    const p = { ticketId: 4294967295, revision: 3, fragIndex: 1, fragCount: 2, fragment: new Uint8Array([1, 2, 3]) };
    const bytes = encodeTicketDownlinkPayload(p);
    expect(bytes.length).toBe(10);
    expect(decodeTicketDownlinkPayload(bytes)).toEqual(p);
    expect(decodeTicketDownlinkPayload(bytes.subarray(0, 7))).toBeNull();
    expect(decodeTicketDownlinkPayload(new Uint8Array(256))).toBeNull();
    const zeroRev = bytes.slice();
    zeroRev[4] = 0;
    expect(decodeTicketDownlinkPayload(zeroRev)).toBeNull();
    const badIdx = bytes.slice();
    badIdx[5] = 2;
    expect(decodeTicketDownlinkPayload(badIdx)).toBeNull();
    expect(() => encodeTicketDownlinkPayload({ ...p, fragment: new Uint8Array(0) })).toThrow();
  });
});
