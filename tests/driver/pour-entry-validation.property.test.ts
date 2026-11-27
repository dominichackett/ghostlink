import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { MAX_SIGNEE_LEN } from "../../src/protocol/constants";
import { encodeFrame } from "../../src/protocol/frame";
import { encodePourPayload } from "../../src/protocol/pour-payload";
import { DestinationCode, StatusCode } from "../../src/protocol/types";
import { pourConfigFrom, validatePourEntry } from "../../src/driver/pour-validation";
import type { NewTicket } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { IngestService } from "../../src/server/ingest/ingest-service";

const cfgResult = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!cfgResult.valid) throw new Error("default config invalid");
const cfg = cfgResult.config;
const config = { get: () => cfg };
const { toleranceTenths, reasonCodes } = pourConfigFrom(cfg.pour);
const configured = [...reasonCodes];

const bytes = (s: string) => new TextEncoder().encode(s).length;
const T0 = 1_700_000_000;
const RECV = new Date((T0 + 100_000) * 1000);
const CS = "TM-01";
const TICKET_TENTHS = 60;

const signeeArb = fc.oneof(
  fc.string({ maxLength: 40 }),
  fc.constantFrom("a".repeat(MAX_SIGNEE_LEN), "a".repeat(MAX_SIGNEE_LEN + 1), "é".repeat(16), "é".repeat(16) + "a"),
);
const reasonArb = fc.oneof(fc.constantFrom(0, ...configured), fc.integer({ min: 0, max: 255 }));

describe("Pour entry validation and suspect-volume acceptance", () => {
  it("Feature: radio-kiro, Property 43: Pour entry validation and suspect-volume acceptance (driver validation, Req 35.7, 35.10, 12.30)", () => {
    const volArb = (ticket: number) =>
      fc.oneof(
        { weight: 6, arbitrary: fc.integer({ min: 0, max: ticket + toleranceTenths + 2 }) },
        { weight: 1, arbitrary: fc.integer({ min: -5, max: -1 }) },
        { weight: 1, arbitrary: fc.double({ noInteger: true, noNaN: true, min: 0, max: 100 }) },
        { weight: 1, arbitrary: fc.constant(NaN) },
      );
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 200 }), signeeArb, reasonArb, fc.integer({ min: 0, max: 3 }),
        fc.nat({ max: 1000 }), fc.nat({ max: 1000 }),
        (ticket, signee, reasonCode, boundaryMode, s1, s2) =>
          fc.assert(fc.property(volArb(ticket), volArb(ticket), (p0, r0) => {
            const max = ticket + toleranceTenths;
            // exact-boundary variants: total = max, total = max + 1
            let poured = p0, returned = r0;
            if (boundaryMode === 1) { poured = s1 % (max + 1); returned = max - poured; }
            if (boundaryMode === 2) { poured = s2 % (max + 1); returned = max - poured + 1; }
            const input = { ticketTenths: ticket, pouredTenths: poured, returnedTenths: returned, reasonCode, signee, toleranceTenths, reasonCodes };
            const r = validatePourEntry(input);

            const volOk = [poured, returned].every((v) => Number.isInteger(v) && v >= 0);
            const totalOk = poured + returned <= max;
            const reasonOk = !(returned > 0) || (reasonCode !== 0 && reasonCodes.has(reasonCode));
            const signeeOk = bytes(signee) <= MAX_SIGNEE_LEN;
            const expected = !volOk ? "VOLUME" : !totalOk ? "TOTAL" : !reasonOk ? "REASON" : !signeeOk ? "SIGNEE" : null;

            if (expected === null) {
              expect(r).toEqual({ ok: true });
            } else {
              expect(r.ok).toBe(false);
              if (r.ok) return;
              expect(r.error).toBe(expected);
              expect(r.maxTotalTenths).toBe(max);
              const msg = r.message.replace(/\u00a0/g, " ");
              // Every invalid entry has the fixed values line with the entered volumes, the ticket volume and the
              // maximum total (Req 35.10). The message line holds none of the ticket volume or the maximum total.
              const q = (t: number) => (Number.isFinite(t) ? `${(Math.round(t) / 10).toFixed(1)} m³` : "not a number");
              expect(r.valuesLine.replace(/\u00a0/g, " ")).toBe(
                `Poured ${q(poured)} · Returned ${q(returned)} · Ticket ${q(ticket)} · Max total ${q(max)}`,
              );
              expect(msg).not.toContain("Max total");
              if (expected === "TOTAL") expect(msg).not.toMatch(/\d/);
            }
            // no ticket (Ticket ID 0): validation passes (Req 35.15)
            expect(validatePourEntry({ ...input, ticketTenths: null })).toEqual({ ok: true });
          }), { numRuns: 5 }),
      ),
      { numRuns: 100 },
    );
  });

  it("accepts exact boundaries: total = ticket + tolerance passes, one tenth over fails; signee 32 bytes passes, 33 fails", () => {
    const reason = configured[0];
    const base = { ticketTenths: TICKET_TENTHS, pouredTenths: 0, returnedTenths: 0, reasonCode: reason, signee: "", toleranceTenths, reasonCodes };
    const max = TICKET_TENTHS + toleranceTenths;
    expect(validatePourEntry({ ...base, pouredTenths: max - 1, returnedTenths: 1 }).ok).toBe(true);
    const over = validatePourEntry({ ...base, pouredTenths: max, returnedTenths: 1 });
    expect(over.ok === false && over.error).toBe("TOTAL");
    expect(validatePourEntry({ ...base, signee: "a".repeat(32) }).ok).toBe(true);
    const long = validatePourEntry({ ...base, signee: "a".repeat(33) });
    expect(long.ok === false && long.error).toBe("SIGNEE");
  });

  it("Feature: radio-kiro, Property 43: Pour entry validation and suspect-volume acceptance (server acceptance, Req 36.6, 35.7, 12.30)", async () => {
    const mk = (id: number, status: NewTicket["ticketStatus"]): NewTicket => ({
      ticketId: id, revision: 1, action: "ISSUE", callSign: CS, customer: "K", jobSite: "ARIMA", siteLat: 10.6, siteLon: -61.3,
      mixDesign: "C25", volumeTenths: TICKET_TENTHS, batchTime: new Date(T0 * 1000), notes: "", ticketStatus: status,
      deliveryState: "DELIVERED", createdAt: new Date(T0 * 1000), nextRetryAt: new Date(T0 * 1000),
    });
    const kinds = ["LINKED", "CANCELLED", "UNKNOWN", "ZERO"] as const;
    const volArb = fc.oneof(fc.integer({ min: 0, max: 100 }), fc.integer({ min: 0, max: 0xffff }));
    let seq = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...kinds), volArb, volArb, reasonArb, signeeArb.map((s) => (bytes(s) <= MAX_SIGNEE_LEN ? s : "Sam")),
        async (kind, poured, returned, reasonCode, signee) => {
          const repo = new InMemoryRepo();
          const ticketId = kind === "ZERO" ? 0 : kind === "UNKNOWN" ? 77 : 5;
          if (kind === "LINKED") await repo.insertTicket(mk(5, "SENT"));
          if (kind === "CANCELLED") await repo.insertTicket(mk(5, "CANCELLED"));
          const svc = new IngestService({ repo, config, publish: () => {} });
          const raw = encodeFrame(
            { callSign: CS, source: 1, destination: DestinationCode.CONCRETE_PLANT_1, lat: 10.5, lon: -61.5, timestamp: T0 + 10, seq: (++seq % 0xffff) + 1, status: StatusCode.POUR_COMPLETE },
            encodePourPayload({ ticketId, revision: 1, pouredTenths: poured, returnedTenths: returned, reasonCode, signee }),
          );
          const r = await svc.ingest(raw, "RADIO", RECV);
          expect(r.ok).toBe(true);
          if (!r.ok) return;
          expect(r.status).toBe(200);

          const expected: string[] = [];
          if (kind === "LINKED" || kind === "CANCELLED") {
            if (poured + returned > TICKET_TENTHS + toleranceTenths) expected.push("OVER_TOLERANCE");
          }
          if (kind === "ZERO" || kind === "UNKNOWN") {
            // unknown ticket has ordered volume 0, so any positive total exceeds tolerance only when above it
            if (poured + returned > toleranceTenths) expected.push("OVER_TOLERANCE");
            expected.push("UNLINKED");
          }
          if (kind === "CANCELLED") expected.push("TICKET_CANCELLED");
          if (returned > 0 && (reasonCode === 0 || !reasonCodes.has(reasonCode))) expected.push("REASON_INVALID");

          const alerts = await repo.findAlerts({ type: "VOLUME_REVIEW" });
          expect(alerts).toHaveLength(expected.length > 0 ? 1 : 0);
          if (alerts.length === 1) {
            expect([...(alerts[0].detail as { conditions: string[] }).conditions].sort()).toEqual([...expected].sort());
          }
          if (kind !== "ZERO") {
            const pour = await repo.getPour(ticketId);
            expect(pour?.pouredTenths).toBe(poured);
            expect(pour?.returnedTenths).toBe(returned);
            expect(pour?.reasonCode).toBe(reasonCode);
          }
        },
      ),
      { numRuns: 200 },
    );
  }, 60_000);
});
