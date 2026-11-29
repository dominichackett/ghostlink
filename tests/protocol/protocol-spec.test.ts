/**
 * Unit tests for the protocol module (task 3.9).
 * Req 3.5, 3.11, 3.13, 3.14, 3.17, 3.20, 3.25, 3.26, 3.29, 3.30, 3.31, 3.33.
 */
import { describe, expect, it } from "vitest";
import { encodeBeaconPayload } from "../../src/protocol/beacon-payload";
import { CRC16_CHECK_VALUE, HEADER_LEN, MAX_FRAME_LEN, MAX_PAYLOAD_LEN, MAX_POUR_COMPLETE_FRAME_LEN, OFFSET } from "../../src/protocol/constants";
import { crc16 } from "../../src/protocol/crc16";
import { fragment } from "../../src/protocol/fragment";
import { encodeFrame, parseFrame, type EncodeHeader } from "../../src/protocol/frame";
import { encodeLoadedPayload } from "../../src/protocol/loaded-payload";
import { encodePourPayload } from "../../src/protocol/pour-payload";
import { encodeTicketAckPayload } from "../../src/protocol/ticket-ack-payload";
import { encodeTicketBody } from "../../src/protocol/ticket-body";
import { encodeTicketDownlinkPayload } from "../../src/protocol/ticket-downlink";
import { encodeTicketRefPayload } from "../../src/protocol/ticket-ref-payload";
import { StatusCode } from "../../src/protocol/types";

const hdr = (status: number, over: Partial<EncodeHeader> = {}): EncodeHeader => ({
  callSign: "TRK07",
  source: 0x0001,
  destination: 0x0020,
  status: status as EncodeHeader["status"],
  lat: 10.5,
  lon: -61.25,
  timestamp: 1718000000,
  seq: 7,
  ...over,
});

const frame = (status: number, payload: Uint8Array = new Uint8Array(0), over: Partial<EncodeHeader> = {}) =>
  encodeFrame(hdr(status, over), payload);

/** Re-seal a frame after mutating bytes so only the payload-shape rules are exercised. */
function reseal(bytes: Uint8Array): Uint8Array {
  const out = bytes.slice();
  const n = out.length - 2;
  const c = crc16(out.subarray(0, n));
  out[n] = c >> 8;
  out[n + 1] = c & 0xff;
  return out;
}

const bothModes = ["decode", "ingest"] as const;
const pour = (over: Partial<Parameters<typeof encodePourPayload>[0]> = {}) =>
  encodePourPayload({ ticketId: 10482, revision: 1, pouredTenths: 60, returnedTenths: 0, reasonCode: 0, signee: "A. Ramdeen", ...over });

describe("frame size limits", () => {
  it("accepts a 286-byte frame and rejects 287 bytes", () => {
    const big = frame(StatusCode.TICKET_DOWNLINK, encodeTicketDownlinkPayload({
      ticketId: 1, revision: 1, fragIndex: 0, fragCount: 1, fragment: new Uint8Array(248).fill(1),
    }));
    expect(big.length).toBe(HEADER_LEN + 7 + 248 + 2);
    expect(MAX_FRAME_LEN).toBe(286);
    expect(MAX_PAYLOAD_LEN + HEADER_LEN + 2).toBe(286);
    expect(parseFrame(big, { mode: "decode" }).ok).toBe(true);
    const tooLong = new Uint8Array(287);
    expect(parseFrame(tooLong, { mode: "decode" })).toMatchObject({ ok: false, reason: "length" });
    expect(parseFrame(new Uint8Array(30), { mode: "decode" })).toMatchObject({ ok: false, reason: "length" });
  });

  it("rejects a payload over 255 bytes at encode time", () => {
    expect(() => frame(StatusCode.LOADED, new Uint8Array(256))).toThrow(RangeError);
  });
});

describe("status code allow-list", () => {
  it("rejects every unlisted status byte in both modes", () => {
    const listed = new Set<number>(Object.values(StatusCode));
    for (let s = 0; s <= 0xff; s++) {
      if (listed.has(s)) continue;
      const bytes = frame(s);
      for (const mode of bothModes) {
        expect(parseFrame(bytes, { mode })).toMatchObject({ ok: false, reason: "status_not_allowed" });
      }
    }
  });

  it("accepts 0xC0 in decode mode and rejects it in ingest mode", () => {
    const bytes = frame(
      StatusCode.TICKET_DOWNLINK,
      encodeTicketDownlinkPayload({ ticketId: 5, revision: 1, fragIndex: 0, fragCount: 1, fragment: new Uint8Array(4).fill(9) }),
      { source: 0, destination: 0, lat: 0, lon: 0 },
    );
    expect(parseFrame(bytes, { mode: "decode" }).ok).toBe(true);
    expect(parseFrame(bytes, { mode: "ingest" })).toMatchObject({ ok: false, reason: "status_not_allowed" });
  });

  it("accepts 0xC1 and the A0-A3, B0 statuses in both modes", () => {
    const ok: [number, Uint8Array][] = [
      [StatusCode.EN_ROUTE, new Uint8Array(0)],
      [StatusCode.DUMPED_AT_HOPPER, new Uint8Array(0)],
      [StatusCode.RETURNING, new Uint8Array(0)],
      [StatusCode.TICKET_ACK, encodeTicketAckPayload({ ticketId: 3, revision: 2 })],
      [StatusCode.POSITION_BEACON, encodeBeaconPayload({ speedKmh: 40, headingDeg: 90, lastStatus: 0xa1 })],
    ];
    for (const [s, p] of ok) for (const mode of bothModes) expect(parseFrame(frame(s, p), { mode }).ok).toBe(true);
  });
});

describe("CRC check vector", () => {
  it("CRC-16/CCITT-FALSE of \"123456789\" is 0x29B1, unchanged by the haul field rename", () => {
    expect(CRC16_CHECK_VALUE).toBe(0x29b1);
    expect(crc16(new TextEncoder().encode("123456789"))).toBe(CRC16_CHECK_VALUE);
  });
});

describe("malformed payloads", () => {
  it("accepts LOADED with an empty payload and with haul volume and load ticket", () => {
    expect(parseFrame(frame(StatusCode.LOADED), { mode: "ingest" }).ok).toBe(true);
    const r = parseFrame(frame(StatusCode.LOADED, encodeLoadedPayload({ volumeTenths: 185, loadTicket: "ST-0042" })), { mode: "ingest" });
    expect(r).toMatchObject({ ok: true, body: { payload: { volumeTenths: 185, loadTicket: "ST-0042" } } });
  });

  it.each([
    ["1 byte", [0x00]],
    ["2 bytes", [0x00, 0xb9]],
    ["length byte above 16", [0x00, 0xb9, 17, ...new Array(17).fill(0x41)]],
    ["length byte larger than data", [0x00, 0xb9, 4, 0x41]],
    ["trailing bytes", [0x00, 0xb9, 1, 0x41, 0x42]],
    ["non-alphanumeric character", [0x00, 0xb9, 2, 0x41, 0x20]],
    ["non-ASCII byte", [0x00, 0xb9, 1, 0xc3]],
  ])("rejects LOADED payload: %s", (_n, bytes) => {
    for (const mode of bothModes) {
      expect(parseFrame(frame(StatusCode.LOADED, Uint8Array.from(bytes)), { mode })).toMatchObject({ ok: false, reason: "payload_shape" });
    }
  });

  it("rejects EN_ROUTE, DUMPED_AT_HOPPER and RETURNING with a payload", () => {
    for (const s of [StatusCode.EN_ROUTE, StatusCode.DUMPED_AT_HOPPER, StatusCode.RETURNING]) {
      expect(parseFrame(frame(s, Uint8Array.of(1)), { mode: "ingest" })).toMatchObject({ ok: false, reason: "payload_shape" });
    }
  });

  it.each([
    ["empty", []],
    ["3 bytes", [1, 0, 0]],
    ["5 bytes", [1, 0, 0, 0, 0]],
    ["heading 360", [1, 0x01, 0x68, 0]],
    ["heading 0xFFFF", [1, 0xff, 0xff, 0]],
    ["last status 0xA4", [1, 0, 0, 0xa4]],
    ["last status 0xB0", [1, 0, 0, 0xb0]],
    ["last status 0xC0", [1, 0, 0, 0xc0]],
    ["last status 0xD4", [1, 0, 0, 0xd4]],
    ["last status 0x01", [1, 0, 0, 0x01]],
  ])("rejects beacon payload: %s", (_n, bytes) => {
    for (const mode of bothModes) {
      expect(parseFrame(frame(StatusCode.POSITION_BEACON, Uint8Array.from(bytes)), { mode })).toMatchObject({ ok: false, reason: "payload_shape" });
    }
  });

  it("accepts a beacon with last status 0x00, 0xA0-0xA3 and 0xD0-0xD3 and caps speed at 255", () => {
    for (const last of [0x00, 0xa0, 0xa1, 0xa2, 0xa3, 0xd0, 0xd1, 0xd2, 0xd3]) {
      const r = parseFrame(frame(StatusCode.POSITION_BEACON, encodeBeaconPayload({ speedKmh: 12, headingDeg: 359, lastStatus: last })), { mode: "ingest" });
      expect(r).toMatchObject({ ok: true, body: { payload: { lastStatus: last, headingDeg: 359 } } });
    }
    expect(encodeBeaconPayload({ speedKmh: 900, headingDeg: 0, lastStatus: 0 })[0]).toBe(255);
  });

  it.each([
    ["shorter than 8 bytes", Uint8Array.of(0, 0, 0, 1, 1, 0, 1)],
    ["Ticket ID 0", Uint8Array.of(0, 0, 0, 0, 1, 0, 1, 9)],
    ["revision 0", Uint8Array.of(0, 0, 0, 1, 0, 0, 1, 9)],
    ["fragment count 0", Uint8Array.of(0, 0, 0, 1, 1, 0, 0, 9)],
    ["index not below count", Uint8Array.of(0, 0, 0, 1, 1, 2, 2, 9)],
  ])("rejects 0xC0 payload: %s", (_n, payload) => {
    const bytes = frame(StatusCode.TICKET_DOWNLINK, payload, { source: 0, destination: 0, lat: 0, lon: 0 });
    expect(parseFrame(bytes, { mode: "decode" })).toMatchObject({ ok: false, reason: "payload_shape" });
  });

  it.each([
    ["empty", []],
    ["4 bytes", [0, 0, 0, 1]],
    ["6 bytes", [0, 0, 0, 1, 1, 0]],
  ])("rejects 0xC1 payload: %s", (_n, bytes) => {
    for (const mode of bothModes) {
      expect(parseFrame(frame(StatusCode.TICKET_ACK, Uint8Array.from(bytes)), { mode })).toMatchObject({ ok: false, reason: "payload_shape" });
    }
  });
});

describe("ticket body fragmentation", () => {
  it("splits the largest Ticket Body (418 bytes) at Fragment Size 16 into 27 fragments", () => {
    const body = encodeTicketBody({
      action: 0,
      batchTime: 1718000000,
      siteLat: 10.6,
      siteLon: -61.3,
      volumeTenths: 60,
      mixDesign: "M".repeat(16),
      customer: "C".repeat(64),
      jobSite: "J".repeat(64),
      notes: "N".repeat(255),
    });
    expect(body.length).toBe(418);
    const parts = fragment(body, 16);
    expect(parts.length).toBe(27);
    expect(parts[26].length).toBe(418 - 26 * 16);
  });
});

describe("ready-mix frames 0xD0, 0xD1, 0xD3", () => {
  it.each([StatusCode.ARRIVED_ON_SITE, StatusCode.POUR_STARTED, StatusCode.RETURNED_TO_PLANT])("status %d is 36 bytes and parses", (s) => {
    const bytes = frame(s, encodeTicketRefPayload({ ticketId: 10482, revision: 3 }));
    expect(bytes.length).toBe(36);
    for (const mode of bothModes) {
      expect(parseFrame(bytes, { mode })).toMatchObject({ ok: true, body: { status: s, payload: { ticketId: 10482, revision: 3 } } });
    }
  });

  it("accepts Ticket ID 0 and revision 0 as no ticket", () => {
    const r = parseFrame(frame(StatusCode.POUR_STARTED, encodeTicketRefPayload({ ticketId: 0, revision: 0 })), { mode: "ingest" });
    expect(r).toMatchObject({ ok: true, body: { payload: { ticketId: 0, revision: 0 } } });
  });

  it.each([[0], [4], [6], [11]])("rejects a %i-byte payload in both modes", (n) => {
    for (const s of [StatusCode.ARRIVED_ON_SITE, StatusCode.POUR_STARTED, StatusCode.RETURNED_TO_PLANT]) {
      for (const mode of bothModes) {
        expect(parseFrame(frame(s, new Uint8Array(n)), { mode })).toMatchObject({ ok: false, reason: "payload_shape" });
      }
    }
  });

  it("carries version 0x02, call sign, route, GPS fix and Sequence Number in the header", () => {
    const bytes = frame(StatusCode.ARRIVED_ON_SITE, encodeTicketRefPayload({ ticketId: 1, revision: 1 }), { seq: 65535, destination: 0x0024 });
    expect(bytes[OFFSET.version]).toBe(0x02);
    const r = parseFrame(bytes, { mode: "ingest" });
    expect(r.ok && r.header).toMatchObject({ version: 2, callSign: "TRK07", source: 1, destination: 0x24, lat: 10.5, lon: -61.25, seq: 65535 });
  });
});

describe("POUR_COMPLETE 0xD2", () => {
  it("is 42 bytes with an empty signee and 74 bytes with a 32-byte signee", () => {
    expect(frame(StatusCode.POUR_COMPLETE, pour({ signee: "" })).length).toBe(42);
    const max = frame(StatusCode.POUR_COMPLETE, pour({ signee: "x".repeat(32) }));
    expect(max.length).toBe(74);
    expect(MAX_POUR_COMPLETE_FRAME_LEN).toBe(74);
    for (const mode of bothModes) expect(parseFrame(max, { mode }).ok).toBe(true);
  });

  it("round-trips a multi-byte UTF-8 signee", () => {
    const r = parseFrame(frame(StatusCode.POUR_COMPLETE, pour({ signee: "José Ramkissoon" })), { mode: "ingest" });
    expect(r).toMatchObject({ ok: true, body: { payload: { signee: "José Ramkissoon", ticketId: 10482 } } });
  });

  it("parses with any reason byte and any volumes", () => {
    for (const reasonCode of [0x00, 0x01, 0x06, 0x07, 0x80, 0xff]) {
      for (const [pouredTenths, returnedTenths] of [[0, 0], [0xffff, 0xffff], [10, 600], [0, 0xffff]]) {
        for (const mode of bothModes) {
          const r = parseFrame(frame(StatusCode.POUR_COMPLETE, pour({ reasonCode, pouredTenths, returnedTenths })), { mode });
          expect(r).toMatchObject({ ok: true, body: { payload: { reasonCode, pouredTenths, returnedTenths } } });
        }
      }
    }
  });

  it("rejects N above 32 in both modes", () => {
    const p = pour({ signee: "x".repeat(32) });
    const bad = new Uint8Array(p.length + 1);
    bad.set(p);
    bad[10] = 33;
    bad[bad.length - 1] = 0x78;
    for (const mode of bothModes) {
      expect(parseFrame(frame(StatusCode.POUR_COMPLETE, bad), { mode })).toMatchObject({ ok: false, reason: "payload_shape" });
    }
  });

  it("rejects a payload length that is not 11 + N in both modes", () => {
    const p = pour({ signee: "abc" });
    const longer = new Uint8Array(p.length + 1);
    longer.set(p);
    const shorter = p.slice(0, p.length - 1);
    for (const payload of [longer, shorter, new Uint8Array(10), new Uint8Array(0)]) {
      for (const mode of bothModes) {
        expect(parseFrame(frame(StatusCode.POUR_COMPLETE, payload), { mode })).toMatchObject({ ok: false, reason: "payload_shape" });
      }
    }
  });

  it("rejects an invalid UTF-8 signee in both modes", () => {
    for (const bad of [[0xff], [0xc3, 0x28], [0xe2, 0x82], [0xc0, 0xaf]]) {
      const p = pour({ signee: "" });
      const payload = new Uint8Array(11 + bad.length);
      payload.set(p.subarray(0, 10));
      payload[10] = bad.length;
      payload.set(bad, 11);
      for (const mode of bothModes) {
        expect(parseFrame(frame(StatusCode.POUR_COMPLETE, payload), { mode })).toMatchObject({ ok: false, reason: "payload_shape" });
      }
    }
  });

  it("encodes identical bytes on every call (same bytes for HTTP and VHF)", () => {
    expect(frame(StatusCode.POUR_COMPLETE, pour())).toEqual(frame(StatusCode.POUR_COMPLETE, pour()));
  });

  it("rejects a bad CRC and a bad version before looking at the payload", () => {
    const good = frame(StatusCode.POUR_COMPLETE, pour());
    const badCrc = good.slice();
    badCrc[badCrc.length - 1] ^= 0xff;
    expect(parseFrame(badCrc, { mode: "ingest" })).toMatchObject({ ok: false, reason: "crc" });
    const badVersion = reseal(Uint8Array.from(good, (b, i) => (i === 0 ? 0x01 : b)));
    expect(parseFrame(badVersion, { mode: "ingest" })).toMatchObject({ ok: false, reason: "version" });
  });
});
