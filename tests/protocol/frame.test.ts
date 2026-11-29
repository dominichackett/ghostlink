import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { encodeFrame, parseFrame, type EncodeHeader } from "../../src/protocol/frame";
import { encodePourPayload } from "../../src/protocol/pour-payload";
import { encodeTicketRefPayload } from "../../src/protocol/ticket-ref-payload";
import { encodeBeaconPayload } from "../../src/protocol/beacon-payload";
import { encodeLoadedPayload } from "../../src/protocol/loaded-payload";
import { encodeTicketDownlinkPayload } from "../../src/protocol/ticket-downlink";
import { crc16 } from "../../src/protocol/crc16";
import { StatusCode } from "../../src/protocol/types";

const base: EncodeHeader = {
  callSign: "QTZ-01",
  source: 1,
  destination: 0x10,
  status: StatusCode.EN_ROUTE,
  lat: 10.5,
  lon: -61.25,
  timestamp: 1_700_000_000,
  seq: 7,
};

const withCrc = (b: Uint8Array) => {
  const out = b.slice();
  const c = crc16(out.subarray(0, out.length - 2));
  out[out.length - 2] = c >> 8;
  out[out.length - 1] = c & 0xff;
  return out;
};

describe("encodeFrame / parseFrame", () => {
  it("round-trips an empty-payload status frame", () => {
    const bytes = encodeFrame(base);
    expect(bytes.length).toBe(31);
    const r = parseFrame(bytes, { mode: "ingest" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.header).toMatchObject({ ...base, version: 2, payloadLen: 0 });
      expect(r.body).toEqual({ status: StatusCode.EN_ROUTE, payload: null });
    }
  });

  it("is big-endian", () => {
    const bytes = encodeFrame({ ...base, seq: 0x1234, timestamp: 0x01020304 });
    expect([...bytes.slice(22, 26)]).toEqual([1, 2, 3, 4]);
    expect([...bytes.slice(26, 28)]).toEqual([0x12, 0x34]);
  });

  it("rejects bad length, version, CRC in order", () => {
    const good = encodeFrame(base);
    expect(parseFrame(good.slice(0, 30), { mode: "decode" })).toMatchObject({ ok: false, reason: "length" });
    expect(parseFrame(new Uint8Array(287), { mode: "decode" })).toMatchObject({ reason: "length" });
    const badVer = good.slice();
    badVer[0] = 1;
    expect(parseFrame(badVer, { mode: "decode" })).toMatchObject({ reason: "version" });
    const badCrc = good.slice();
    badCrc[5] ^= 0xff;
    expect(parseFrame(badCrc, { mode: "decode" })).toMatchObject({ reason: "crc" });
  });

  it("rejects disallowed status codes, and 0xC0 in ingest mode", () => {
    const unknown = withCrc(encodeFrame({ ...base, status: 0x55 as never }));
    expect(parseFrame(unknown, { mode: "decode" })).toMatchObject({ reason: "status_not_allowed" });
    const c0 = encodeFrame(
      { ...base, source: 0, destination: 0, lat: 0, lon: 0, status: StatusCode.TICKET_DOWNLINK },
      encodeTicketDownlinkPayload({ ticketId: 5, revision: 1, fragIndex: 0, fragCount: 1, fragment: Uint8Array.of(1) }),
    );
    expect(parseFrame(c0, { mode: "ingest" })).toMatchObject({ reason: "status_not_allowed" });
    const d = parseFrame(c0, { mode: "decode" });
    expect(d.ok).toBe(true);
    if (d.ok) expect(d.header).toMatchObject({ source: 0, destination: 0, lat: 0, lon: 0 });
  });

  it("rejects payload shape errors per status", () => {
    const ref = encodeFrame({ ...base, status: StatusCode.POUR_STARTED }, Uint8Array.of(1, 2, 3));
    expect(parseFrame(ref, { mode: "ingest" })).toMatchObject({ reason: "payload_shape" });
    const empty = encodeFrame({ ...base, status: StatusCode.EN_ROUTE }, Uint8Array.of(1));
    expect(parseFrame(empty, { mode: "ingest" })).toMatchObject({ reason: "payload_shape" });
    const badPour = encodeFrame({ ...base, status: StatusCode.POUR_COMPLETE }, new Uint8Array(11).fill(0, 0, 10).fill(3, 10));
    expect(parseFrame(badPour, { mode: "ingest" })).toMatchObject({ reason: "payload_shape" });
  });

  it("rejects payloadLen that disagrees with frame length", () => {
    const b = encodeFrame(base).slice();
    b[28] = 3;
    expect(parseFrame(withCrc(b), { mode: "ingest" })).toMatchObject({ reason: "payload_length" });
  });

  it("parses LOADED with and without haul volume payload", () => {
    const withT = encodeFrame(
      { ...base, status: StatusCode.LOADED },
      encodeLoadedPayload({ volumeTenths: 185, loadTicket: "AB-12" }),
    );
    const r = parseFrame(withT, { mode: "ingest" });
    expect(r.ok && r.body.payload).toEqual({ volumeTenths: 185, loadTicket: "AB-12" });
    const none = parseFrame(encodeFrame({ ...base, status: StatusCode.LOADED }), { mode: "ingest" });
    expect(none.ok && none.body.payload).toBeNull();
  });

  it("parses beacon and 0xD0 ticket ref frames", () => {
    const bc = encodeFrame(
      { ...base, status: StatusCode.POSITION_BEACON },
      encodeBeaconPayload({ speedKmh: 300, headingDeg: 359, lastStatus: 0xd1 }),
    );
    const r = parseFrame(bc, { mode: "ingest" });
    expect(r.ok && r.body.payload).toEqual({ speedKmh: 255, headingDeg: 359, lastStatus: 0xd1 });
    const d0 = encodeFrame({ ...base, status: StatusCode.ARRIVED_ON_SITE }, encodeTicketRefPayload({ ticketId: 0, revision: 0 }));
    expect(d0.length).toBe(36);
    expect(parseFrame(d0, { mode: "ingest" }).ok).toBe(true);
  });

  it("POUR_COMPLETE accepts any reason code and volumes, max frame 74 bytes", () => {
    const payload = encodePourPayload({
      ticketId: 9, revision: 2, pouredTenths: 65535, returnedTenths: 65535, reasonCode: 0xee, signee: "é".repeat(16),
    });
    const bytes = encodeFrame({ ...base, status: StatusCode.POUR_COMPLETE }, payload);
    expect(bytes.length).toBe(74);
    const r = parseFrame(bytes, { mode: "ingest" });
    expect(r.ok).toBe(true);
  });

  it("property: encode then parse returns the header and payload (Req 3.34)", () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Z0-9-]{1,8}$/),
        fc.integer({ min: 0, max: 0xffff }),
        fc.integer({ min: 0, max: 0xffff }),
        fc.integer({ min: 0, max: 0xffffffff }),
        fc.integer({ min: 0, max: 0xff }),
        fc.integer({ min: 0, max: 0xffffffff }),
        fc.integer({ min: 0, max: 0xffff }),
        (callSign, seq, source, timestamp, revision, ticketId, destination) => {
          const header: EncodeHeader = {
            ...base, callSign, seq, source, destination, timestamp, status: StatusCode.RETURNED_TO_PLANT,
          };
          const payload = encodeTicketRefPayload({ ticketId, revision });
          const bytes = encodeFrame(header, payload);
          expect(encodeFrame(header, payload)).toEqual(bytes);
          const r = parseFrame(bytes, { mode: "ingest" });
          expect(r.ok).toBe(true);
          if (r.ok) {
            expect(r.header).toMatchObject({ callSign, seq, source, destination, timestamp });
            expect(r.body.payload).toEqual({ ticketId, revision });
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
