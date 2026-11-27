import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { MAX_DISPATCHER_LENGTH } from "../../src/server/agent/corrections";
import {
  applyVolumeCorrection, validateVolumeCorrectionInput, validateVolumeCorrectionValues, type VolumeCorrectionInput,
} from "../../src/server/agent/volume-corrections";
import type { NewTicket } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";

const cfg = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!cfg.valid) throw new Error("default config invalid");
const config = { get: () => cfg.config };
const T = new Date(1_700_000_000_000);
const NOW = new Date(1_700_000_100_000);
const TICKET = 5;
const VOLUME = 60;
const TOLERANCE = cfg.config.derived.volumeToleranceTenths;
const LIMIT = VOLUME + TOLERANCE;
const REASONS = cfg.config.pour.returnReasons.map((r) => r.code);
const UNLISTED = Array.from({ length: 256 }, (_, i) => i).filter((c) => c !== 0 && !REASONS.includes(c));

const ticket: NewTicket = {
  ticketId: TICKET, revision: 1, action: "ISSUE", callSign: "MIX-01", customer: "K", jobSite: "ARIMA", siteLat: 10.6,
  siteLon: -61.3, mixDesign: "C25", volumeTenths: VOLUME, batchTime: T, notes: "", ticketStatus: "SENT",
  deliveryState: "DELIVERED", createdAt: T, nextRetryAt: T,
};

async function seed(withPour: boolean): Promise<InMemoryRepo> {
  const repo = new InMemoryRepo();
  await repo.insertTicket(ticket);
  if (withPour) {
    await repo.upsertPour({
      ticketId: TICKET, at: T, ticketRevision: 1, callSign: "MIX-01", orderedTenths: VOLUME, pouredTenths: 30,
      returnedTenths: 0, reasonCode: 0, pourCompleteAt: T,
    });
  }
  await repo.insertAlert({ type: "VOLUME_REVIEW", callSign: "MIX-01", ticketId: TICKET, createdAt: T, detail: {} });
  return repo;
}

const stateOf = async (repo: InMemoryRepo, id: string) => ({
  pour: await repo.getPour(TICKET),
  returned: await repo.getReturnedConcrete(TICKET),
  ticket: await repo.getTicketLatest(TICKET),
  alerts: await repo.findAlerts({}),
  audit: await repo.findVolumeAuditByCorrectionId(id),
  correctionId: await repo.findCorrectionId(id),
});

const run = (repo: InMemoryRepo, i: VolumeCorrectionInput) => applyVolumeCorrection({ repo, config, now: () => NOW }, i);

type Field = "newPouredTenths" | "newReturnedTenths" | "newReasonCode" | "dispatcher";
interface Case { input: Omit<VolumeCorrectionInput, "correctionId" | "ticketId">; valid: boolean; field?: Field }

const dispatcherArb = fc.string({ minLength: 1, maxLength: MAX_DISPATCHER_LENGTH });
const reasonArb = fc.constantFrom(...REASONS);
const badVolume = fc.oneof(
  fc.integer({ min: -1000, max: -1 }),
  fc.integer({ min: 0, max: LIMIT }).map((n) => n + 0.5),
  fc.constant(Number.NaN),
);

/** Valid: sum within limit, listed non-NONE reason only when something is returned (NONE or omitted otherwise). */
const validArb: fc.Arbitrary<Case> = fc
  .tuple(fc.integer({ min: 0, max: LIMIT }), fc.integer({ min: 0, max: LIMIT }), reasonArb, fc.boolean(), dispatcherArb)
  .map(([p, r0, reason, omit, dispatcher]) => {
    const r = Math.min(r0, LIMIT - p);
    const newReasonCode = r === 0 ? (omit ? undefined : 0) : reason;
    return { valid: true, input: { newPouredTenths: p, newReturnedTenths: r, dispatcher, ...(newReasonCode === undefined ? {} : { newReasonCode }) } };
  });

/** Invalid: exactly one rule broken, with the field that must be named. */
const invalidArb: fc.Arbitrary<Case> = fc.oneof(
  // Poured negative or not a multiple of 0.1
  fc.tuple(badVolume, fc.integer({ min: 0, max: 5 }), dispatcherArb).map(([p, r, dispatcher]): Case => (
    { valid: false, field: "newPouredTenths", input: { newPouredTenths: p, newReturnedTenths: r, dispatcher, ...(r > 0 ? { newReasonCode: REASONS[0]! } : {}) } })),
  // Returned negative or not a multiple of 0.1
  fc.tuple(badVolume, fc.integer({ min: 0, max: 5 }), dispatcherArb).map(([r, p, dispatcher]): Case => (
    { valid: false, field: "newReturnedTenths", input: { newPouredTenths: p, newReturnedTenths: r, dispatcher, newReasonCode: REASONS[0]! } })),
  // Sum above ticket volume plus tolerance
  fc.tuple(fc.integer({ min: 0, max: LIMIT }), fc.integer({ min: 1, max: 50 }), reasonArb, dispatcherArb).map(([p, extra, reason, dispatcher]): Case => {
    const r = LIMIT - p + extra;
    return { valid: false, field: "newPouredTenths", input: { newPouredTenths: p, newReturnedTenths: r, dispatcher, newReasonCode: reason } };
  }),
  // Returned above zero with NONE, an unlisted code or (no stored reason) an omitted code
  fc.tuple(fc.integer({ min: 0, max: LIMIT - 1 }), fc.integer({ min: 1, max: LIMIT }), fc.constantFrom(0, undefined, ...UNLISTED), dispatcherArb)
    .map(([p, r0, reason, dispatcher]): Case => ({
      valid: false, field: "newReasonCode",
      input: { newPouredTenths: p, newReturnedTenths: Math.min(r0, LIMIT - p), dispatcher, ...(reason === undefined ? {} : { newReasonCode: reason }) },
    })),
  // Zero returned with an explicit non-zero reason
  fc.tuple(fc.integer({ min: 0, max: LIMIT }), fc.integer({ min: 1, max: 255 }), dispatcherArb)
    .map(([p, reason, dispatcher]): Case => ({ valid: false, field: "newReasonCode", input: { newPouredTenths: p, newReturnedTenths: 0, dispatcher, newReasonCode: reason } })),
  // Dispatcher empty or longer than 64 characters
  fc.tuple(fc.constantFrom("", "x".repeat(MAX_DISPATCHER_LENGTH + 1), "y".repeat(MAX_DISPATCHER_LENGTH + 30))).map(([dispatcher]): Case => (
    { valid: false, field: "dispatcher", input: { newPouredTenths: 10, newReturnedTenths: 0, dispatcher, newReasonCode: 0 } })),
);

const valuesCtx = (current: number | null) => ({
  ticketVolumeTenths: VOLUME, toleranceTenths: TOLERANCE, reasonCodes: REASONS, currentReasonCode: current,
});

describe("volume correction validation", () => {
  it("Feature: radio-kiro, Property 51: Volume correction validation", async () => {
    // **Validates: Requirements 38.1, 38.6**
    await fc.assert(
      fc.asyncProperty(fc.boolean(), fc.oneof(validArb, invalidArb), async (withPour, c) => {
        const repo = await seed(withPour);
        const input: VolumeCorrectionInput = { correctionId: "c-new", ticketId: TICKET, ...c.input };
        const before = await stateOf(repo, input.correctionId);
        const r = await run(repo, input);
        const after = await stateOf(repo, input.correctionId);

        // Pure validators agree with the API.
        const structural = validateVolumeCorrectionInput(input);
        const values = structural ? undefined : validateVolumeCorrectionValues(input, valuesCtx(before.pour?.reasonCode ?? null));
        expect(!structural && values?.ok === true).toBe(c.valid);

        if (c.valid) {
          expect(r.ok).toBe(true);
          expect(after.correctionId !== undefined || after.audit !== undefined || (r.ok && r.outcome === "unchanged")).toBe(true);
        } else {
          expect(r).toMatchObject({ ok: false, kind: "invalid", status: 400, field: c.field });
          expect((structural?.kind === "invalid" ? structural.field : undefined) ?? (values && !values.ok && values.kind === "invalid" ? values.field : undefined)).toBe(c.field);
          expect(r.ok === false && "events" in r).toBe(false);
          expect(after).toEqual(before); // nothing changed, rejected Correction ID not recorded
          expect(after.correctionId).toBeUndefined();
          expect(after.audit).toBeUndefined();
        }
      }),
      { numRuns: 300 },
    );
  }, 60_000);

  it("accepts a sum equal to ticket volume plus tolerance and rejects one tenth more", async () => {
    const ok = await run(await seed(false), { correctionId: "c-a", ticketId: TICKET, newPouredTenths: LIMIT - 5, newReturnedTenths: 5, newReasonCode: REASONS[0]!, dispatcher: "Dee" });
    expect(ok).toMatchObject({ ok: true, outcome: "applied" });
    const over = await run(await seed(false), { correctionId: "c-b", ticketId: TICKET, newPouredTenths: LIMIT - 4, newReturnedTenths: 5, newReasonCode: REASONS[0]!, dispatcher: "Dee" });
    expect(over).toMatchObject({ ok: false, status: 400, field: "newPouredTenths" });
  });

  it("accepts a 64 character dispatcher and rejects 65", async () => {
    const base = { ticketId: TICKET, newPouredTenths: 10, newReturnedTenths: 0 };
    expect(await run(await seed(false), { ...base, correctionId: "c-c", dispatcher: "d".repeat(64) })).toMatchObject({ ok: true });
    expect(await run(await seed(false), { ...base, correctionId: "c-d", dispatcher: "d".repeat(65) })).toMatchObject({ ok: false, status: 400, field: "dispatcher" });
  });
});
