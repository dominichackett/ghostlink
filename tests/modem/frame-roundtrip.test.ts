import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { AfskDemodulator, type DemodEvent } from "../../src/modem/demodulator";
import { AfskModulator, RENDER_QUANTUM } from "../../src/modem/modulator";
import { encodeBeaconPayload } from "../../src/protocol/beacon-payload";
import { encodeFrame, parseFrame, type EncodeHeader } from "../../src/protocol/frame";
import { encodeLoadedPayload } from "../../src/protocol/loaded-payload";
import { encodePourPayload } from "../../src/protocol/pour-payload";
import { encodeTicketAckPayload } from "../../src/protocol/ticket-ack-payload";
import { encodeTicketDownlinkPayload } from "../../src/protocol/ticket-downlink";
import { encodeTicketRefPayload } from "../../src/protocol/ticket-ref-payload";
import { MAX_SIGNEE_LEN, MAX_TICKET_FRAGMENT_LEN } from "../../src/protocol/constants";
import { StatusCode } from "../../src/protocol/types";

const RATES = [44100, 48000] as const;
const PAD = 2048;

function modulate(bytes: Uint8Array, sr: number): Float32Array {
  const m = new AfskModulator(sr);
  m.load(bytes);
  const out = new Float32Array(Math.ceil(m.length / RENDER_QUANTUM) * RENDER_QUANTUM + PAD * 2);
  const q = new Float32Array(RENDER_QUANTUM);
  let pos = PAD;
  let more = true;
  while (more) {
    more = m.render(q);
    out.set(q, pos);
    pos += RENDER_QUANTUM;
  }
  return out;
}

function demodulate(audio: Float32Array, sr: number): DemodEvent[] {
  const d = new AfskDemodulator(sr);
  const events: DemodEvent[] = [];
  for (let i = 0; i + RENDER_QUANTUM <= audio.length; i += RENDER_QUANTUM) {
    events.push(...d.process(audio.subarray(i, i + RENDER_QUANTUM)));
  }
  return events;
}

const callSign = fc.stringMatching(/^[A-Z0-9-]{1,8}$/);
const u16 = fc.integer({ min: 0, max: 0xffff });
const u8 = fc.integer({ min: 0, max: 0xff });
const u32 = fc.integer({ min: 0, max: 0xffffffff });
const f32 = fc.float({ noNaN: true, noDefaultInfinity: true });
const scaleTicket = fc.stringMatching(/^[A-Za-z0-9-]{0,16}$/);
const beaconStatus = fc.constantFrom(0x00, 0xa0, 0xa1, 0xa2, 0xa3, 0xd0, 0xd1, 0xd2, 0xd3);

const headerFor = (status: number) =>
  fc.record({ callSign, source: u16, destination: u16, lat: f32, lon: f32, timestamp: u32, seq: u16 }).map(
    (h): EncodeHeader => ({ ...h, status: status as EncodeHeader["status"] }),
  );

interface Sample {
  header: EncodeHeader;
  payload: Uint8Array;
}

function withPayload(status: number, payload: fc.Arbitrary<Uint8Array>): fc.Arbitrary<Sample> {
  return fc.record({ header: headerFor(status), payload });
}

const none = fc.constant(new Uint8Array(0));

const frames: fc.Arbitrary<Sample> = fc.oneof(
  withPayload(StatusCode.EN_ROUTE, none),
  withPayload(StatusCode.DUMPED_AT_HOPPER, none),
  withPayload(StatusCode.RETURNING, none),
  withPayload(StatusCode.LOADED, none),
  withPayload(
    StatusCode.LOADED,
    fc
      .record({ volumeTenths: u16, loadTicket: scaleTicket })
      .map((p) => encodeLoadedPayload(p)),
  ),
  withPayload(
    StatusCode.POSITION_BEACON,
    fc
      .record({
        speedKmh: fc.integer({ min: 0, max: 255 }),
        headingDeg: fc.integer({ min: 0, max: 359 }),
        lastStatus: beaconStatus,
      })
      .map((p) => encodeBeaconPayload(p)),
  ),
  withPayload(
    StatusCode.TICKET_ACK,
    fc.record({ ticketId: u32, revision: u8 }).map((p) => encodeTicketAckPayload(p)),
  ),
  withPayload(
    StatusCode.TICKET_DOWNLINK,
    fc
      .record({
        ticketId: fc.integer({ min: 1, max: 0xffffffff }),
        revision: fc.integer({ min: 1, max: 255 }),
        fragCount: fc.integer({ min: 1, max: 255 }),
        fragIndexSeed: fc.nat(),
        fragment: fc.uint8Array({ minLength: 1, maxLength: MAX_TICKET_FRAGMENT_LEN }),
      })
      .map(({ fragIndexSeed, ...p }) => encodeTicketDownlinkPayload({ ...p, fragIndex: fragIndexSeed % p.fragCount })),
  ),
  ...[StatusCode.ARRIVED_ON_SITE, StatusCode.POUR_STARTED, StatusCode.RETURNED_TO_PLANT].map((s) =>
    withPayload(s, fc.record({ ticketId: u32, revision: u8 }).map((p) => encodeTicketRefPayload(p))),
  ),
  withPayload(
    StatusCode.POUR_COMPLETE,
    fc
      .record({
        ticketId: u32,
        revision: u8,
        pouredTenths: u16,
        returnedTenths: u16,
        reasonCode: u8,
        signee: fc.string({ unit: "grapheme-ascii", maxLength: MAX_SIGNEE_LEN }),
      })
      .map((p) => encodePourPayload(p)),
  ),
);

describe("frame round trip over bytes and AFSK audio", () => {
  // Feature: radio-kiro, Property 1: Frame round trip over bytes and AFSK audio
  // Validates: Requirements 1.2, 1.3, 1.5, 2.2, 2.3, 3.1, 3.9, 3.11, 3.12, 3.15, 3.19, 3.20, 3.24, 3.27, 3.28, 3.29, 3.32, 3.34, 12.1, 12.9, 12.12, 12.18, 22.5, 29.7
  it("Feature: radio-kiro, Property 1: Frame round trip over bytes and AFSK audio", () => {
    fc.assert(
      fc.property(frames, ({ header, payload }) => {
        const bytes = encodeFrame(header, payload);

        // Bytes: encode then parse recovers every header field and the payload.
        const parsed = parseFrame(bytes, { mode: "decode" });
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        expect(parsed.header.callSign).toBe(header.callSign);
        expect(parsed.header.source).toBe(header.source);
        expect(parsed.header.destination).toBe(header.destination);
        expect(parsed.header.status).toBe(header.status);
        expect(parsed.header.lat).toBe(Math.fround(header.lat));
        expect(parsed.header.lon).toBe(Math.fround(header.lon));
        expect(parsed.header.timestamp).toBe(header.timestamp);
        expect(parsed.header.seq).toBe(header.seq);
        expect(parsed.payload).toEqual(payload);

        // Audio: modulate then demodulate returns the identical bytes at both rates.
        for (const sr of RATES) {
          const events = demodulate(modulate(bytes, sr), sr);
          expect(events).toEqual([{ type: "frame", bytes }]);
        }
      }),
      { numRuns: 500 },
    );
  }, 600_000);

  it("covers beacons for every last status value and ready-mix frames with extreme ids", () => {
    const hdr = { callSign: "RM-1", source: 1, destination: 0x20, lat: 10.5, lon: -61.4, timestamp: 1, seq: 1 };
    const samples: Sample[] = [
      ...[0x00, 0xa0, 0xa1, 0xa2, 0xa3, 0xd0, 0xd1, 0xd2, 0xd3].map((lastStatus) => ({
        header: { ...hdr, status: StatusCode.POSITION_BEACON },
        payload: encodeBeaconPayload({ speedKmh: 40, headingDeg: 359, lastStatus }),
      })),
      ...[StatusCode.ARRIVED_ON_SITE, StatusCode.POUR_STARTED, StatusCode.RETURNED_TO_PLANT].map((status) => ({
        header: { ...hdr, status },
        payload: encodeTicketRefPayload({ ticketId: 0xffffffff, revision: 255 }),
      })),
    ];
    for (const { header, payload } of samples) {
      const bytes = encodeFrame(header, payload);
      for (const sr of RATES) {
        expect(demodulate(modulate(bytes, sr), sr)).toEqual([{ type: "frame", bytes }]);
      }
    }
  }, 30_000); // property run; parallel load can exceed the 5 s default
});
