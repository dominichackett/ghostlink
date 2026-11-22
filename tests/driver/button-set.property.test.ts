import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { buttonsForCallSign } from "../../src/driver/button-set";
import { StatusCode } from "../../src/protocol/types";

// Oracle from design.md Property 54 (literal codes per src/protocol/types.ts).
const DUMP_TABLE = [0xa0, 0xa1, 0xa2, 0xa3];
const READY_MIX_TABLE = [0xa0, 0xa1, 0xd0, 0xd1, 0xd2, 0xa3, 0xd3];

const kindArb = fc.constantFrom<"DUMP" | "READY_MIX" | "BOGUS" | null | undefined>(
  "DUMP",
  "READY_MIX",
  "BOGUS",
  null,
  undefined,
);

describe("button set by Vehicle Class", () => {
  // Feature: radio-kiro, Property 54: Status buttons follow the Vehicle Class
  // **Validates: Requirements 5.1, 5.11**
  it("Feature: radio-kiro, Property 54: Status buttons follow the Vehicle Class", () => {
    fc.assert(
      fc.property(
        fc.dictionary(fc.string({ minLength: 1, maxLength: 6 }), kindArb.map((kind) => (kind === undefined ? {} : { kind }))),
        fc.string({ minLength: 0, maxLength: 6 }),
        (callSigns, probe) => {
          const config = { callSigns: callSigns as never };
          const keys = [...Object.keys(callSigns), probe];
          for (const cs of keys) {
            const got = buttonsForCallSign(config, cs);
            const entry = Object.prototype.hasOwnProperty.call(callSigns, cs) ? (callSigns[cs] as { kind?: unknown }) : undefined;
            const kind = entry?.kind;
            if (kind === "DUMP") {
              expect(got).toEqual(DUMP_TABLE);
              expect(got).not.toContain(StatusCode.ARRIVED_ON_SITE);
            } else if (kind === "READY_MIX") {
              expect(got).toEqual(READY_MIX_TABLE);
              expect(got).not.toContain(StatusCode.DUMPED_AT_HOPPER);
            } else {
              expect(got).toBeNull();
            }
            if (got) expect(new Set(got).size).toBe(got.length);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it("Property 54: sets differ as specified and null config yields null", () => {
    const cfg = { callSigns: { D: { kind: "DUMP" as const }, R: { kind: "READY_MIX" as const } } };
    const d = buttonsForCallSign(cfg, "D")!;
    const r = buttonsForCallSign(cfg, "R")!;
    expect(d.length).toBe(4);
    expect(r.length).toBe(7);
    expect(d).toContain(StatusCode.DUMPED_AT_HOPPER);
    expect(r).not.toContain(StatusCode.DUMPED_AT_HOPPER);
    expect(buttonsForCallSign(null, "D")).toBeNull();
  });
});
