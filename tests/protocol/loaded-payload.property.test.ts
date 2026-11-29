import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { decodeLoadedPayload, encodeLoadedPayload } from "../../src/protocol/loaded-payload";

const volumeTenths = fc.integer({ min: 0, max: 0xffff });
const loadTicket = fc.stringMatching(/^[A-Za-z0-9-]{0,16}$/);

describe("LOADED payload properties", () => {
  /**
   * Feature: haul-cubic-yards, Property 3: LOADED payload round trip
   * For every valid LoadedPayload (volumeTenths 0 to 65535, loadTicket 0-16 characters of [A-Za-z0-9-]),
   * decodeLoadedPayload(encodeLoadedPayload(p)) returns a payload equal to p.
   * **Validates: Requirements 2.1, 2.3, 2.8**
   */
  it("Feature: haul-cubic-yards, Property 3: LOADED payload round trip", () => {
    fc.assert(
      fc.property(volumeTenths, loadTicket, (v, t) => {
        const p = { volumeTenths: v, loadTicket: t };
        expect(decodeLoadedPayload(encodeLoadedPayload(p))).toEqual({ ok: true, value: p });
      }),
      { numRuns: 500 },
    );
  });

  /**
   * Feature: haul-cubic-yards, Property 4: encodeLoadedPayload enforces no Haul Volume Bounds
   * For any volumeTenths from 0 to 65535 and any Haul Volume Bounds (including bounds that exclude it),
   * encodeLoadedPayload succeeds and produces the same bytes it would with no bounds at all; only a
   * volumeTenths outside [0, 65535] or a malformed loadTicket raises.
   * **Validates: Requirements 2.4**
   */
  it("Feature: haul-cubic-yards, Property 4: encodeLoadedPayload enforces no Haul Volume Bounds", () => {
    fc.assert(
      fc.property(volumeTenths, loadTicket, (v, t) => {
        // The encoder takes no bounds argument, so every value from 0 to 65535 encodes to the plain bytes,
        // including values outside any configured Haul Volume Bounds.
        const expected = [v >> 8, v & 0xff, t.length, ...Array.from(t, (c) => c.charCodeAt(0))];
        expect(Array.from(encodeLoadedPayload({ volumeTenths: v, loadTicket: t }))).toEqual(expected);
      }),
      { numRuns: 100 },
    );
    // Only the uint16 range and the ticket format raise.
    fc.assert(
      fc.property(fc.oneof(fc.integer({ min: -1000, max: -1 }), fc.integer({ min: 0x10000, max: 0x20000 })), (v) => {
        expect(() => encodeLoadedPayload({ volumeTenths: v, loadTicket: "A" })).toThrow(RangeError);
      }),
      { numRuns: 100 },
    );
    expect(() => encodeLoadedPayload({ volumeTenths: 1, loadTicket: "A_B" })).toThrow(RangeError);
    expect(() => encodeLoadedPayload({ volumeTenths: 1, loadTicket: "A".repeat(17) })).toThrow(RangeError);
  });
});
