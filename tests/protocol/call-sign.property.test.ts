import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { isValidCallSign, normaliseCallSignInput } from "../../src/protocol/call-sign";
import { encodeFrame } from "../../src/protocol/frame";
import { StatusCode } from "../../src/protocol/types";

// Feature: ghostlink-admin-maps, Property 5: Call sign validation agrees with the frame encoder
// **Validates: Requirements 5.1, 5.2**

function encoderAccepts(callSign: string): boolean {
  try {
    encodeFrame({
      callSign,
      seq: 0,
      timestamp: 0,
      lat: 0,
      lon: 0,
      status: StatusCode.EN_ROUTE,
      source: 0,
      destination: 0,
    });
    return true;
  } catch {
    return false;
  }
}

const callSignChars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-abc _.\n".split("");
const candidate = fc.oneof(
  fc.string({ maxLength: 12 }),
  fc.array(fc.constantFrom(...callSignChars), { maxLength: 10 }).map((c) => c.join("")),
);

describe("call sign validation", () => {
  it("Property 5: isValidCallSign agrees with encodeFrame", () => {
    fc.assert(
      fc.property(candidate, (s) => {
        expect(isValidCallSign(s)).toBe(encoderAccepts(s));
      }),
      { numRuns: 500 },
    );
  });

  it("normaliseCallSignInput uppercases", () => {
    expect(normaliseCallSignInput("tef-5690")).toBe("TEF-5690");
  });
});
