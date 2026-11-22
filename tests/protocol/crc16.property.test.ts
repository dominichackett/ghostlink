import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { crc16 } from "../../src/protocol/crc16";

describe("crc16 property", () => {
  // Feature: radio-kiro, Property 3: CRC-16 detects any single-byte difference
  // **Validates: Requirements 3.5, 12.2**
  it("Property 3: CRC-16 detects any single-byte difference", () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 1, maxLength: 256 }),
        fc.nat(),
        fc.integer({ min: 1, max: 255 }),
        (body, posSeed, delta) => {
          const pos = posSeed % body.length;
          const changed = Uint8Array.from(body);
          changed[pos] = (body[pos] + delta) & 0xff; // always differs from original
          expect(changed[pos]).not.toBe(body[pos]);
          expect(crc16(changed)).not.toBe(crc16(body));
        },
      ),
      { numRuns: 500 },
    );
  });
});
