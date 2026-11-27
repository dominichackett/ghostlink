import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  defaultReturned,
  effectiveReasonCode,
  pourConfigFrom,
  validatePourEntry,
} from "../../src/driver/pour-validation";
import { ReturnReason } from "../../src/protocol/return-reasons";
import { testConfig as systemConfig } from "../fixtures/test-config";

const { toleranceTenths, reasonCodes } = pourConfigFrom(systemConfig.pour);
const MAX_TENTHS = 65535;

// Ticket volume and a Volume Poured from 0 to the ticket volume, in integer tenths.
const pairArb = fc
  .integer({ min: 0, max: MAX_TENTHS })
  .chain((ticket) => fc.tuple(fc.constant(ticket), fc.integer({ min: 0, max: ticket })));
const runs = { numRuns: 300 };

// Feature: radio-kiro, Property 42: Default Volume Returned is exact
// **Validates: Requirements 35.3, 35.5, 35.8, 12.29**
describe("Property 42: Default Volume Returned is exact", () => {
  it("equals ticket minus poured exactly in integer tenths", () => {
    fc.assert(
      fc.property(pairArb, ([ticket, poured]) => {
        const r = defaultReturned(ticket, poured);
        expect(Number.isInteger(r)).toBe(true);
        expect(r).toBe(ticket - poured); // independent integer oracle
        expect(r).toBeGreaterThanOrEqual(0);
      }),
      runs,
    );
  });

  it("the prefill (poured = ticket) gives 0.0 m³ and reason NONE", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: MAX_TENTHS }), (ticket) => {
        const r = defaultReturned(ticket, ticket);
        expect(r).toBe(0);
        expect(effectiveReasonCode(r, null)).toBe(ReturnReason.NONE);
        // Even a stale selected reason is sent as NONE when nothing is returned.
        expect(effectiveReasonCode(r, [...reasonCodes][0])).toBe(ReturnReason.NONE);
      }),
      runs,
    );
  });

  it("the default never makes the entry invalid (total within ticket + tolerance)", () => {
    fc.assert(
      fc.property(pairArb, fc.constantFrom(...reasonCodes), ([ticket, poured], reason) => {
        const returned = defaultReturned(ticket, poured);
        expect(poured + returned).toBeLessThanOrEqual(ticket + toleranceTenths);
        const result = validatePourEntry({
          ticketTenths: ticket,
          pouredTenths: poured,
          returnedTenths: returned,
          reasonCode: effectiveReasonCode(returned, reason),
          signee: "",
          toleranceTenths,
          reasonCodes,
        });
        // Valid when returned is 0, or when a valid reason is chosen (the driver must pick one).
        expect(result.ok).toBe(true);
      }),
      runs,
    );
  });
});
