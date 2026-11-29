import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeFrame, parseFrame } from "../../src/protocol/frame";
import { DestinationCode, SourceCode, StatusCode } from "../../src/protocol/types";
import {
  applyCorrection, listTonnageAudit, MAX_DISPATCHER_LENGTH, MAX_TENTHS, tonnageBoundsTenths,
  type CorrectionInput,
} from "../../src/server/agent/corrections";
import { applyFrame } from "../../src/server/agent/crew-agent";
import { InMemoryRepo } from "../../src/server/db/memory-repo";

const PLANT = "CONCRETE_PLANT_1";
const T0 = 1_700_000_000;
const NOW = new Date((T0 + 3600) * 1000);
const base = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!base.valid) throw new Error("default config invalid");
const cfg = base.config;
const bounds = tonnageBoundsTenths(cfg, "TD-01");
const uuid = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;

async function seed() {
  const repo = new InMemoryRepo();
  const config = { get: () => cfg };
  const raw = encodeFrame({
    callSign: "TD-01", source: SourceCode.TAPANA_QTZ, destination: DestinationCode.CONCRETE_PLANT_1,
    status: StatusCode.DUMPED_AT_HOPPER, lat: 10.6, lon: -61.5, timestamp: T0, seq: 1,
  }, new Uint8Array(0));
  const parsed = parseFrame(raw, { mode: "ingest" });
  if (!parsed.ok) throw new Error(parsed.reason);
  await repo.transaction((r) => applyFrame(parsed, {
    repo: r, config, raw, channel: "RADIO", receivedAt: new Date(T0 * 1000), events: [], tonnageInBounds: true,
  }));
  const ids = (await repo.listTonnageLog(new Date(0), new Date(T0 * 2000))).map((e) => e.id);
  return { repo, config, id: ids[0]! };
}

async function state(repo: InMemoryRepo, id: number) {
  return structuredClone({
    log: await repo.listTonnageLog(new Date(0), new Date(T0 * 2000)),
    inv: await repo.getInventory(PLANT, "QUARTZITE"),
    audit: await listTonnageAudit(repo, id),
    alerts: await repo.findAlerts({}),
  });
}

const goodDispatcher = fc.string({ minLength: 1, maxLength: MAX_DISPATCHER_LENGTH });
const goodTenths = fc.oneof(
  fc.integer({ min: bounds.min, max: bounds.max }),
  fc.constantFrom(bounds.min, bounds.max),
);
const exactDispatcher = fc.constant("x".repeat(MAX_DISPATCHER_LENGTH));

const badDispatcher = fc.oneof(
  fc.constant(""),
  fc.constant(undefined as unknown as string),
  fc.integer({ min: MAX_DISPATCHER_LENGTH + 1, max: MAX_DISPATCHER_LENGTH + 40 }).map((n) => "y".repeat(n)),
);
const badTenths = fc.oneof(
  fc.integer({ min: -MAX_TENTHS, max: -1 }),
  fc.integer({ min: 0, max: bounds.min - 1 }),
  fc.integer({ min: bounds.max + 1, max: MAX_TENTHS }),
  fc.integer({ min: MAX_TENTHS + 1, max: MAX_TENTHS * 4 }),
  fc.constantFrom(bounds.min - 1, bounds.max + 1, MAX_TENTHS + 1),
  fc.double({ min: bounds.min, max: bounds.max, noNaN: true }).filter((d) => !Number.isInteger(d)),
  fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
);
const badCorrectionId = fc.oneof(
  fc.constant(""),
  fc.constant(undefined as unknown as string),
  fc.integer({ min: 37, max: 80 }).map((n) => "a".repeat(n)),
);

type Mode = "good" | "badDispatcher" | "badTenths" | "badId" | "unknownEntry";
const scenario = fc.record({
  mode: fc.constantFrom<Mode>("good", "badDispatcher", "badTenths", "badId", "unknownEntry"),
  dispatcher: fc.oneof(goodDispatcher, exactDispatcher),
  tenths: goodTenths,
  badDispatcher, badTenths, badCorrectionId,
});

describe("Property 21: Correction validation", () => {
  it("Feature: radio-kiro, Property 21: Correction validation", async () => {
    // **Validates: Requirements 30.4, 30.9**
    await fc.assert(
      fc.asyncProperty(scenario, async (s) => {
        const { repo, config, id } = await seed();
        const input: CorrectionInput = { correctionId: uuid(1), tonnageLogId: id, newTenths: s.tenths, dispatcher: s.dispatcher };
        if (s.mode === "badDispatcher") input.dispatcher = s.badDispatcher;
        if (s.mode === "badTenths") input.newTenths = s.badTenths;
        if (s.mode === "badId") input.correctionId = s.badCorrectionId;
        if (s.mode === "unknownEntry") input.tonnageLogId = id + 1000;

        const before = await state(repo, id);
        const r = await applyCorrection({ repo, config, now: () => NOW }, input);
        if (s.mode === "good") {
          expect(r.ok).toBe(true);
          return;
        }
        expect(r.ok).toBe(false);
        if (r.ok) return;
        expect(r.kind).toBe(s.mode === "unknownEntry" ? "not_found" : "invalid");
        if (r.kind === "invalid") {
          expect(r.field).toBe({ badDispatcher: "dispatcher", badTenths: "newTenths", badId: "correctionId" }[s.mode as "badDispatcher"]);
          expect(r.message.length).toBeGreaterThan(0);
        }
        expect(await state(repo, id)).toEqual(before);
      }),
      { numRuns: 200 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("accepts the exact bounds and a dispatcher of exactly MAX_DISPATCHER_LENGTH characters", async () => {
    for (const tenths of [bounds.min, bounds.max]) {
      const { repo, config, id } = await seed();
      const r = await applyCorrection({ repo, config, now: () => NOW }, {
        correctionId: uuid(2), tonnageLogId: id, newTenths: tenths, dispatcher: "d".repeat(MAX_DISPATCHER_LENGTH),
      });
      expect(r.ok).toBe(true);
    }
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("rejects an input outside the bounds or with a 65-character dispatcher without events", async () => {
    const { repo, config, id } = await seed();
    const deps = { repo, config, now: () => NOW };
    for (const newTenths of [bounds.min - 1, bounds.max + 1]) {
      const r = await applyCorrection(deps, { correctionId: uuid(3), tonnageLogId: id, newTenths, dispatcher: "d" });
      expect(r).toMatchObject({ ok: false, kind: "invalid", field: "newTenths" });
    }
    const r = await applyCorrection(deps, {
      correctionId: uuid(4), tonnageLogId: id, newTenths: bounds.min, dispatcher: "d".repeat(MAX_DISPATCHER_LENGTH + 1),
    });
    expect(r).toMatchObject({ ok: false, kind: "invalid", field: "dispatcher" });
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

// ---- haul-cubic-yards Property 13 (Req 7.5) ----

describe("Property 13: Invalid or out-of-bounds Haul Volume Correction changes nothing", () => {
  it("Feature: haul-cubic-yards, Property 13: Invalid or out-of-bounds Haul Volume Correction changes nothing", async () => {
    // **Validates: Requirements 7.5**
    // A rejected correction is an `invalid` result, which the route maps to HTTP 400 (tests/server/tonnage-routes.test.ts).
    const outOfBounds = fc.oneof(
      fc.integer({ min: 0, max: bounds.min - 1 }),
      fc.integer({ min: bounds.max + 1, max: MAX_TENTHS }),
    );
    const arb = fc.oneof(
      fc.record({ kind: fc.constant("tenths" as const), tenths: outOfBounds, dispatcher: goodDispatcher }),
      fc.record({ kind: fc.constant("dispatcher" as const), tenths: goodTenths, dispatcher: badDispatcher }),
    );
    await fc.assert(
      fc.asyncProperty(arb, async (s) => {
        const { repo, config, id } = await seed();
        const before = await state(repo, id);
        const r = await applyCorrection({ repo, config, now: () => NOW }, {
          correctionId: uuid(7), tonnageLogId: id, newTenths: s.tenths, dispatcher: s.dispatcher,
        });
        expect(r).toMatchObject({ ok: false, kind: "invalid", field: s.kind === "tenths" ? "newTenths" : "dispatcher" });
        if (!r.ok && s.kind === "tenths") {
          // The error text states the permitted range in yd³ (Req 7.5).
          expect(r.message).toContain("yd³");
          expect(r.message).not.toMatch(/\btonnage\b|\btonnes?\b/i);
        }
        expect(await state(repo, id)).toEqual(before); // Haul Log entry, Stockpile, audit table and alerts unchanged
      }),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});
