import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { encodeFrame, parseFrame } from "../../src/protocol/frame";
import { frameId } from "../../src/protocol/frame-id";
import { encodeLoadedPayload } from "../../src/protocol/loaded-payload";
import { StatusCode } from "../../src/protocol/types";

// Feature: radio-kiro, Property 2: Frame ID derives from header fields only
// **Validates: Requirements 3.9, 3.27, 12.9, 19.1**

const callSign = fc
  .array(fc.constantFrom(..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-".split("")), { minLength: 1, maxLength: 8 })
  .map((c) => c.join(""));
const seq = fc.integer({ min: 0, max: 0xffff });
const timestamp = fc.integer({ min: 0, max: 0xffffffff });
const coord = fc.float({ noNaN: true, noDefaultInfinity: true });
const source = fc.integer({ min: 0, max: 0xffff });
const payload = fc.oneof(
  fc.constant(new Uint8Array(0)),
  fc
    .record({
      tonnageTenths: fc.integer({ min: 0, max: 0xffff }),
      scaleTicket: fc.stringMatching(/^[A-Za-z0-9-]{0,16}$/),
    })
    .map(encodeLoadedPayload),
);

const variant = fc.record({ source, destination: source, lat: coord, lon: coord, payload });
type VariantValue = typeof variant extends fc.Arbitrary<infer T> ? T : never;

function build(id: { callSign: string; seq: number; timestamp: number }, v: VariantValue) {
  return encodeFrame(
    {
      callSign: id.callSign,
      seq: id.seq,
      timestamp: id.timestamp,
      source: v.source,
      destination: v.destination,
      status: StatusCode.LOADED,
      lat: v.lat,
      lon: v.lon,
    },
    v.payload,
  );
}

function idFromBytes(bytes: Uint8Array): string {
  const r = parseFrame(bytes, { mode: "decode" });
  if (!r.ok) throw new Error(`unexpected rejection: ${r.reason}`);
  return frameId(r.header.callSign, r.header.seq, r.header.timestamp);
}

describe("Property 2: Frame ID derives from header fields only", () => {
  it("ID from original fields equals ID from encoded bytes, regardless of payload, route or coordinates", () => {
    fc.assert(
      fc.property(callSign, seq, timestamp, variant, variant, (cs, sq, ts, a, b) => {
        const id = { callSign: cs, seq: sq, timestamp: ts };
        const expected = frameId(cs, sq, ts);
        const bytesA = build(id, a);
        const bytesB = build(id, b);
        expect(idFromBytes(bytesA)).toBe(expected);
        expect(idFromBytes(bytesB)).toBe(expected);
        expect(idFromBytes(bytesA)).toBe(idFromBytes(bytesB));
      }),
      { numRuns: 200 },
    );
  });

  it("uses a 5-digit zero-padded sequence number", () => {
    expect(frameId("TRK-01", 7, 1700000000)).toBe("TRK-01:00007:1700000000");
  });
});
