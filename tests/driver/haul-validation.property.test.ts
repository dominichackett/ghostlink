import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  validateEntry,
  validateLoadTicket,
  validateHaulEntry,
  parseHaulVolumeTenths,
  prefillTenths,
  boundsFromTons,
} from "../../src/driver/haul-validation";
import { MAX_SCALE_TICKET_LEN } from "../../src/protocol/constants";
import { encodeLoadedPayload, decodeLoadedPayload } from "../../src/protocol/loaded-payload";
// Independent oracle: tenths are accepted iff 1..65535 and within inclusive bounds.
const fmt = (tenths: number) => `${Math.floor(tenths / 10)}.${tenths % 10}\u00a0yd³`; // formatQuantity uses a no-break space
const oracle = (t: number, min: number | null, max: number | null) =>
  Number.isInteger(t) && t >= 1 && t <= 65535 && (min === null || t >= min) && (max === null || t <= max);
const boundsArb = fc
  .tuple(fc.integer({ min: 1, max: 65535 }), fc.integer({ min: 1, max: 65535 }))
  .map(([a, b]) => ({ min: Math.min(a, b), max: Math.max(a, b) }));
const optBound = fc.option(fc.integer({ min: 1, max: 65535 }), { nil: null });
const ticketChars = "ABCxyz019-";
const ticketArb = fc.string({ unit: fc.constantFrom(...ticketChars.split("")), minLength: 0, maxLength: 16 });
const runs = { numRuns: 200 };

// Feature: haul-cubic-yards, Property 5: Haul Entry acceptance rule
// **Validates: Requirements 3.4, 3.5, 3.10**
describe("Feature: haul-cubic-yards, Property 5: Haul Entry acceptance rule", () => {
  it("validateEntry accepts iff the tenths are a positive integer in the inclusive bounds", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.integer({ min: -5, max: 70000 }),
          fc.double({ min: -5, max: 70000, noNaN: true }),
          fc.constant(Number.NaN),
        ),
        optBound,
        optBound,
        (t, min, max) => {
          const r = validateEntry(t, { minTenths: min, maxTenths: max });
          expect(r.ok).toBe(oracle(t, min, max));
          if (!r.ok) {
            expect(r.message).toBeTruthy();
            expect(r.error).toBe(
              Number.isNaN(t) ? "NOT_A_NUMBER" : !Number.isInteger(t) ? "NOT_TENTHS" : t <= 0 ? "NOT_POSITIVE" : "OUT_OF_RANGE",
            );
          }
        },
      ),
      runs,
    );
  });

  it("keypad text is accepted iff it is a decimal with at most one digit that lands in the bounds", () => {
    const textArb = fc.oneof(
      fc.tuple(fc.nat(7000), fc.option(fc.integer({ min: 0, max: 9 }), { nil: undefined })).map(([i, d]) => (d === undefined ? `${i}` : `${i}.${d}`)),
      fc.tuple(fc.nat(999), fc.nat(99)).map(([i, d]) => `${i}.${String(d).padStart(2, "0")}`),
      fc.string({ unit: fc.constantFrom(..."0123456789.-x ".split("")), maxLength: 8 }),
    );
    fc.assert(
      fc.property(textArb, optBound, optBound, (text, min, max) => {
        const m = /^(\d+)(?:\.(\d?))?$/.exec(text.trim());
        const expectedTenths = m ? Number(m[1]) * 10 + Number(m[2] ?? 0) : Number.NaN;
        const r = validateEntry(parseHaulVolumeTenths(text), { minTenths: min, maxTenths: max });
        expect(r.ok).toBe(Number.isNaN(expectedTenths) ? false : oracle(expectedTenths, min, max));
      }),
      runs,
    );
    expect(parseHaulVolumeTenths("18.55")).toBeNaN();
    expect(parseHaulVolumeTenths("18.5")).toBe(185);
  });

  it("an out-of-bounds rejection names the entered value and the violated bound in yd³", () => {
    fc.assert(
      fc.property(boundsArb, fc.integer({ min: 1, max: 65535 }), ({ min, max }, t) => {
        fc.pre(t < min || t > max);
        const r = validateEntry(t, { minTenths: min, maxTenths: max });
        expect(r.ok).toBe(false);
        expect(r.error).toBe("OUT_OF_RANGE");
        expect(r.message).toContain(fmt(t));
        // Only the violated bound is named.
        if (t > max) {
          expect(r.message).toContain(fmt(max));
          expect(r.message).not.toContain("minimum");
        } else {
          expect(r.message).toContain(fmt(min));
          expect(r.message).not.toContain("maximum");
        }
      }),
      runs,
    );
  });

  it("exact boundaries: min, max, min-1, max+1, 65535, 65536", () => {
    fc.assert(
      fc.property(boundsArb, ({ min, max }) => {
        const b = { minTenths: min, maxTenths: max };
        expect(validateEntry(min, b).ok).toBe(true);
        expect(validateEntry(max, b).ok).toBe(true);
        expect(validateEntry(min - 1, b).ok).toBe(false);
        expect(validateEntry(max + 1, b).ok).toBe(false);
        expect(validateEntry(65536, b).ok).toBe(false);
        expect(validateEntry(65535, {}).ok).toBe(true);
        expect(validateEntry(65536, {}).ok).toBe(false);
        expect(validateEntry(65535, b).ok).toBe(max === 65535);
      }),
      runs,
    );
  });

  it("boundsFromTons converts config yd³ values to inclusive tenths", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 3000 }), fc.integer({ min: 1, max: 3000 }), (a, b) => {
        const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
        expect(boundsFromTons(lo / 10, hi / 10)).toEqual({ minTenths: lo, maxTenths: hi });
      }),
      runs,
    );
  });

  it("validateLoadTicket accepts exactly 0-16 characters of letters, digits and hyphen", () => {
    expect(MAX_SCALE_TICKET_LEN).toBe(16);
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string({ maxLength: 20 }),
          fc.string({ unit: fc.constantFrom(...(ticketChars + "_ .#é").split("")), maxLength: 20 }),
          ticketArb,
        ),
        (s) => {
          const expected = s.length <= 16 && [...s].every((c) => /[A-Za-z0-9-]/.test(c));
          const r = validateLoadTicket(s);
          expect(r.ok).toBe(expected);
          if (!r.ok) {
            expect(["TOO_LONG", "BAD_CHARACTER"]).toContain(r.error);
            expect(r.message).toBeTruthy();
          }
        },
      ),
      runs,
    );
  });

  it("load ticket length boundary: 16 accepted, 17 rejected as TOO_LONG", () => {
    expect(validateLoadTicket("A".repeat(16)).ok).toBe(true);
    const r = validateLoadTicket("A".repeat(17));
    expect(r.ok).toBe(false);
    expect(r.error).toBe("TOO_LONG");
    expect(validateLoadTicket("").ok).toBe(true);
  });

  it("an accepted entry encodes as a LOADED payload and decodes to the same tenths and ticket", () => {
    fc.assert(
      fc.property(boundsArb, fc.integer({ min: 1, max: 65535 }), ticketArb, ({ min, max }, t, ticket) => {
        const b = { minTenths: min, maxTenths: max };
        const r = validateHaulEntry({ tenths: t, loadTicket: ticket }, b);
        expect(r.ok).toBe(oracle(t, min, max));
        // Out-of-bounds but structurally valid volume still encodes (Req 2.4), so ingest has no volume 400.
        const dec = decodeLoadedPayload(encodeLoadedPayload({ volumeTenths: t, loadTicket: ticket }));
        expect(dec.ok).toBe(true);
        if (dec.ok) expect(dec.value).toEqual({ volumeTenths: t, loadTicket: ticket });
      }),
      runs,
    );
  });
});

// Feature: haul-cubic-yards, Property 6: Haul Entry prefill rule
// **Validates: Requirements 3.3**
describe("Feature: haul-cubic-yards, Property 6: Haul Entry prefill rule", () => {
  it("prefillTenths returns the stored last haul volume, else the Nominal Load in tenths, else null", () => {
    fc.assert(
      fc.property(
        fc.option(fc.integer({ min: 1, max: 65535 }), { nil: null }),
        fc.option(fc.integer({ min: 1, max: 3000 }), { nil: null }),
        (last, nominalTenths) => {
          const got = prefillTenths(last, nominalTenths === null ? null : nominalTenths / 10);
          expect(got).toBe(last ?? nominalTenths);
        },
      ),
      runs,
    );
  });

  it("an absent Nominal Load (undefined) gives null when nothing is stored", () => {
    expect(prefillTenths(null, undefined)).toBeNull();
    expect(prefillTenths(null, null)).toBeNull();
  });
});
