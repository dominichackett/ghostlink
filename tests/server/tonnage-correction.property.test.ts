import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateConfig, type ResolvedConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeFrame, parseFrame } from "../../src/protocol/frame";
import { DestinationCode, SourceCode, StatusCode } from "../../src/protocol/types";
import { applyCorrection, listTonnageAudit, tonnageBoundsTenths } from "../../src/server/agent/corrections";
import { applyFrame } from "../../src/server/agent/crew-agent";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { allLog, harness, haulFrame, receivedAfter } from "./haul-ingest-helpers";

const PLANT = "CONCRETE_PLANT_1";
const T0 = 1_700_000_000;
const NOW = new Date((T0 + 3600) * 1000);
const base = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!base.valid) throw new Error("default config invalid");
const bounds = tonnageBoundsTenths(base.config, "TD-01");
const uuid = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;

async function seed(cfg: ResolvedConfig, entries: number) {
  const repo = new InMemoryRepo();
  const config = { get: () => cfg };
  for (let i = 0; i < entries; i++) {
    const raw = encodeFrame({
      callSign: "TD-01", source: SourceCode.TAPANA_QTZ, destination: DestinationCode.CONCRETE_PLANT_1,
      status: StatusCode.DUMPED_AT_HOPPER, lat: 10.6, lon: -61.5, timestamp: T0 + i, seq: i + 1,
    }, new Uint8Array(0));
    const parsed = parseFrame(raw, { mode: "ingest" });
    if (!parsed.ok) throw new Error(parsed.reason);
    await repo.transaction((r) => applyFrame(parsed, {
      repo: r, config, raw, channel: "RADIO", receivedAt: new Date((T0 + i) * 1000), events: [], tonnageInBounds: true,
    }));
  }
  const ids = (await repo.listTonnageLog(new Date(0), new Date(T0 * 2000))).map((e) => e.id).sort((a, b) => a - b);
  return { repo, config, ids };
}

async function snapshot(repo: InMemoryRepo, ids: number[]) {
  const entries = [];
  for (const id of ids) {
    const e = (await repo.getTonnageLog(id))!;
    const audit = await listTonnageAudit(repo, id);
    entries.push({ t: e.volumeTenths, s: e.volumeSource, c: e.corrected, audit: audit.map((a) => [a.oldTenths, a.newTenths]) });
  }
  return { entries, inv: (await repo.getInventory(PLANT, "QUARTZITE")) ?? 0 };
}

const scenario = fc.record({
  entries: fc.integer({ min: 1, max: 3 }),
  thresholdTons: fc.integer({ min: 0, max: 100 }),
  corrections: fc.array(
    fc.record({ entry: fc.nat(2), tenths: fc.integer({ min: bounds.min, max: bounds.max }) }),
    { minLength: 1, maxLength: 4 },
  ),
  sequence: fc.array(fc.nat(3), { minLength: 1, maxLength: 12 }),
});

describe("Property 20: Tonnage correction applies its delta exactly once", () => {
  it("Feature: radio-kiro, Property 20: Tonnage correction applies its delta exactly once", async () => {
    // **Validates: Requirements 12.21, 30.5, 30.6, 30.7, 30.8, 30.10**
    await fc.assert(
      fc.asyncProperty(scenario, async (s) => {
        const cfg = structuredClone(base.config);
        (cfg.lowStockTons as Record<string, Record<string, number>>)[PLANT] = { QUARTZITE: s.thresholdTons, LIMESTONE: 0 };
        const subject = await seed(cfg, s.entries);
        const reference = await seed(cfg, s.entries);
        const corr = s.corrections.map((c, i) => ({
          correctionId: uuid(i + 1), tonnageLogId: subject.ids[c.entry % s.entries]!, newTenths: c.tenths, dispatcher: "Dispatcher A",
        }));
        const refCorr = s.corrections.map((c, i) => ({
          correctionId: uuid(i + 1), tonnageLogId: reference.ids[c.entry % s.entries]!, newTenths: c.tenths, dispatcher: "Dispatcher A",
        }));
        const seen = new Map<number, unknown>();
        const order: number[] = [];
        for (const raw of s.sequence) {
          const k = raw % corr.length;
          const r = await applyCorrection({ repo: subject.repo, config: subject.config, now: () => NOW }, corr[k]!);
          expect(r.ok).toBe(true);
          if (!r.ok) continue;
          if (seen.has(k)) {
            expect(r.outcome).toBe("replayed");
            expect(r.events).toEqual([]);
            expect(r.snapshot).toEqual(seen.get(k));
          } else {
            seen.set(k, r.snapshot);
            order.push(k);
          }
          // Low stock is re-evaluated after every correction, up or down (Req 30.10).
          const level = (await subject.repo.getInventory(PLANT, "QUARTZITE")) ?? 0;
          const active = await subject.repo.findAlerts({ type: "LOW_STOCK", status: "ACTIVE", plantCode: PLANT, aggregate: "QUARTZITE" });
          if (level < s.thresholdTons * 10) expect(active).toHaveLength(1);
        }
        // The reference applies only the distinct IDs once, in first-seen order.
        for (const k of order) {
          await applyCorrection({ repo: reference.repo, config: reference.config, now: () => NOW }, refCorr[k]!);
        }
        expect(await snapshot(subject.repo, subject.ids)).toEqual(await snapshot(reference.repo, reference.ids));
        const rows = (await snapshot(subject.repo, subject.ids)).entries.reduce((n, e) => n + e.audit.length, 0);
        expect(rows).toBeLessThanOrEqual(order.length);
        const lowAlerts = (repo: InMemoryRepo) => repo.findAlerts({ type: "LOW_STOCK", plantCode: PLANT, aggregate: "QUARTZITE" });
        expect((await lowAlerts(subject.repo)).length).toBe((await lowAlerts(reference.repo)).length);
      }),
      { numRuns: 100 },
    );
  }, 30_000); // property run takes 2-4 s alone; parallel workers can exceed the 5 s default
});

// ---- haul-cubic-yards Property 12 (Req 7.2, 7.4, 14.2) ----

describe("Property 12: Haul Volume Correction changes the Stockpile by exactly the difference", () => {
  it("Feature: haul-cubic-yards, Property 12: Haul Volume Correction changes the Stockpile by exactly the difference", async () => {
    // **Validates: Requirements 7.2, 7.4, 14.2**
    // An equal value is the `unchanged` outcome of Req 7.4 (no audit entry), so the new value differs from the old one.
    const arb = fc
      .record({
        entered: fc.option(fc.integer({ min: bounds.min, max: bounds.max }), { nil: undefined }),
        next: fc.integer({ min: bounds.min, max: bounds.max }),
        replays: fc.integer({ min: 1, max: 3 }),
      })
      .filter((s) => s.next !== (s.entered ?? 160));
    await fc.assert(
      fc.asyncProperty(arb, async (s) => {
        const h = harness();
        if (s.entered !== undefined) {
          await h.svc.ingest(haulFrame({ status: StatusCode.LOADED, ts: T0, seq: 1, volumeTenths: s.entered }), "RADIO", receivedAfter(T0));
        }
        await h.svc.ingest(haulFrame({ status: StatusCode.DUMPED_AT_HOPPER, ts: T0 + 1, seq: 2 }), "RADIO", receivedAfter(T0 + 1));
        const [entry] = await allLog(h.repo);
        const old = entry!.volumeTenths;
        const before = (await h.repo.getInventory(PLANT, "QUARTZITE"))!;
        const deps = { repo: h.repo, config: { get: () => base.config }, now: () => NOW };
        const input = { correctionId: uuid(1), tonnageLogId: entry!.id, newTenths: s.next, dispatcher: "Dispatcher A" };

        const first = await applyCorrection(deps, input);
        expect(first).toMatchObject({ ok: true, outcome: "applied" });
        const after = await h.repo.getInventory(PLANT, "QUARTZITE");
        expect(after).toBe(before + (s.next - old)); // exactly new - old
        expect(await h.repo.getTonnageLog(entry!.id)).toMatchObject({ volumeTenths: s.next, volumeSource: "ENTERED", corrected: true });
        const audit = await listTonnageAudit(h.repo, entry!.id);
        expect(audit).toHaveLength(1);
        expect(audit[0]).toMatchObject({ oldTenths: old, newTenths: s.next, dispatcher: "Dispatcher A", correctedAt: NOW });

        // The same Correction ID again returns the first result and changes nothing.
        for (let i = 0; i < s.replays; i++) {
          const again = await applyCorrection(deps, input);
          expect(again).toMatchObject({ ok: true, outcome: "replayed", events: [] });
          if (first.ok && again.ok) expect(again.snapshot).toEqual(first.snapshot);
        }
        expect(await h.repo.getInventory(PLANT, "QUARTZITE")).toBe(after);
        expect(await listTonnageAudit(h.repo, entry!.id)).toHaveLength(1);
      }),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});
