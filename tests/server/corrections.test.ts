import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeFrame, parseFrame } from "../../src/protocol/frame";
import { DestinationCode, SourceCode, StatusCode } from "../../src/protocol/types";
import { raiseTonnageReview } from "../../src/server/agent/alerts";
import {
  applyCorrection, listTonnageAudit, tonnageBoundsTenths, type CorrectionInput,
} from "../../src/server/agent/corrections";
import { applyFrame, type AgentEvent } from "../../src/server/agent/crew-agent";
import { InMemoryRepo } from "../../src/server/db/memory-repo";

const base = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!base.valid) throw new Error("default config invalid");
const cfg = base.config;
const config = { get: () => cfg };

const T0 = 1_700_000_000;
const NOW = new Date((T0 + 3600) * 1000);
const PLANT = "CONCRETE_PLANT_1";
const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";

/** One ESTIMATED 16.0 yd³ quartzite entry at plant 1 (inventory 160 tenths, bounds 80 to 240 tenths). */
async function seed(): Promise<{ repo: InMemoryRepo; logId: number }> {
  const repo = new InMemoryRepo();
  const raw = encodeFrame({
    callSign: "TD-01", source: SourceCode.TAPANA_QTZ, destination: DestinationCode.CONCRETE_PLANT_1,
    status: StatusCode.DUMPED_AT_HOPPER, lat: 10.6, lon: -61.5, timestamp: T0, seq: 1,
  }, new Uint8Array(0));
  const parsed = parseFrame(raw, { mode: "ingest" });
  if (!parsed.ok) throw new Error(parsed.reason);
  const events: AgentEvent[] = [];
  await repo.transaction((r) => applyFrame(parsed, { repo: r, config, raw, channel: "RADIO", receivedAt: new Date(T0 * 1000), events }));
  const [e] = await repo.listTonnageLog(new Date(0), new Date(T0 * 2000));
  return { repo, logId: e!.id };
}

const input = (logId: number, o: Partial<CorrectionInput> = {}): CorrectionInput =>
  ({ correctionId: ID1, tonnageLogId: logId, newTenths: 235, dispatcher: "Dispatcher A", ...o });
const run = (repo: InMemoryRepo, i: CorrectionInput) => applyCorrection({ repo, config, now: () => NOW }, i);

describe("applyCorrection", () => {
  it("updates the entry, writes one audit entry and adjusts inventory by the delta (Req 30.4, 30.5, 30.11)", async () => {
    const { repo, logId } = await seed();
    const r = await run(repo, input(logId));
    expect(r).toMatchObject({ ok: true, outcome: "applied" });
    expect(await repo.getTonnageLog(logId)).toMatchObject({ tonnageTenths: 235, tonnageSource: "ENTERED", corrected: true });
    expect(await repo.getInventory(PLANT, "QUARTZITE")).toBe(235);
    const audit = await listTonnageAudit(repo, logId);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ dispatcher: "Dispatcher A", oldTenths: 160, newTenths: 235, correctedAt: NOW });
    if (r.ok) {
      expect(r.events).toContainEqual({ type: "inventory", plantCode: PLANT, aggregate: "QUARTZITE", levelTenths: 235 });
    }
  });

  it("returns the first result for a repeated Correction ID without a second delta (Req 30.7)", async () => {
    const { repo, logId } = await seed();
    const first = await run(repo, input(logId));
    const again = await run(repo, input(logId, { newTenths: 100 }));
    expect(again).toMatchObject({ ok: true, outcome: "replayed", events: [] });
    if (first.ok && again.ok) expect(again.snapshot).toEqual(first.snapshot);
    expect(await repo.getInventory(PLANT, "QUARTZITE")).toBe(235);
    expect(await listTonnageAudit(repo, logId)).toHaveLength(1);
  });

  it("changes nothing when the new tonnage equals the current one (Req 30.8)", async () => {
    const { repo, logId } = await seed();
    const r = await run(repo, input(logId, { newTenths: 160 }));
    expect(r).toMatchObject({ ok: true, outcome: "unchanged", events: [] });
    expect(await listTonnageAudit(repo, logId)).toHaveLength(0);
    expect(await repo.getInventory(PLANT, "QUARTZITE")).toBe(160);
    expect((await repo.getTonnageLog(logId))!.corrected).toBe(false);
  });

  it("replays an unchanged correction after another correction changed the value (Req 30.7, 30.8)", async () => {
    const { repo, logId } = await seed();
    const x = await run(repo, input(logId, { correctionId: ID1, newTenths: 160 }));
    expect(x).toMatchObject({ ok: true, outcome: "unchanged" });
    expect(await run(repo, input(logId, { correctionId: ID2, newTenths: 235 }))).toMatchObject({ outcome: "applied" });
    const retry = await run(repo, input(logId, { correctionId: ID1, newTenths: 160 }));
    expect(retry).toMatchObject({ ok: true, outcome: "replayed", events: [] });
    if (x.ok && retry.ok) expect(retry.snapshot).toEqual(x.snapshot);
    expect(await repo.getInventory(PLANT, "QUARTZITE")).toBe(235);
    expect((await repo.getTonnageLog(logId))!.tonnageTenths).toBe(235);
    expect(await listTonnageAudit(repo, logId)).toHaveLength(1);
    // A retry with a different value still returns the first result.
    expect(await run(repo, input(logId, { correctionId: ID1, newTenths: 100 }))).toMatchObject({ outcome: "replayed" });
    expect(await repo.getInventory(PLANT, "QUARTZITE")).toBe(235);
  });

  it("returns 409 and changes nothing for an ID first used on another entry, applied or unchanged (Req 30.19)", async () => {
    for (const firstTenths of [235, 160]) {
      const { repo, logId } = await seed();
      const other = await repo.insertTonnageLog({
        dumpFrameId: "d2", callSign: "TD-01", sourceCode: 0x0001, destCode: 0x0020, aggregate: "QUARTZITE",
        tonnageTenths: 150, tonnageSource: "ESTIMATED", scaleTicket: null, lat: 10.6, lon: -61.5, ts: NOW,
      });
      expect(await run(repo, input(logId, { newTenths: firstTenths }))).toMatchObject({ ok: true });
      const inv = await repo.getInventory(PLANT, "QUARTZITE");
      const r = await run(repo, input(other, { newTenths: 180 }));
      expect(r).toMatchObject({ ok: false, kind: "conflict", status: 409 });
      expect(await repo.getTonnageLog(other)).toMatchObject({ tonnageTenths: 150, corrected: false });
      expect(await listTonnageAudit(repo, other)).toHaveLength(0);
      expect(await repo.getInventory(PLANT, "QUARTZITE")).toBe(inv);
    }
  });

  it("does not record the Correction ID of an invalid or rolled-back correction (Req 30.6)", async () => {
    const { repo, logId } = await seed();
    expect(await run(repo, input(logId, { newTenths: 241 }))).toMatchObject({ ok: false });
    repo.setFailureHook((op) => { if (op === "insertCorrectionId") throw new Error("disk full"); });
    await expect(run(repo, input(logId, { newTenths: 160 }))).rejects.toThrow("disk full");
    repo.setFailureHook(undefined);
    expect(await repo.findCorrectionId(ID1)).toBeUndefined();
    expect(await run(repo, input(logId, { newTenths: 235 }))).toMatchObject({ outcome: "applied" });
  });

  it.each([
    ["below the minimum", { newTenths: 79 }, "newTenths"],
    ["above the maximum", { newTenths: 241 }, "newTenths"],
    ["fractional tenths", { newTenths: 100.5 }, "newTenths"],
    ["an empty dispatcher", { dispatcher: "" }, "dispatcher"],
    ["a 65-character dispatcher", { dispatcher: "x".repeat(65) }, "dispatcher"],
  ])("rejects %s and writes nothing (Req 30.4, 30.9)", async (_n, o, field) => {
    const { repo, logId } = await seed();
    const r = await run(repo, input(logId, o));
    expect(r).toMatchObject({ ok: false, kind: "invalid", field });
    expect(await listTonnageAudit(repo, logId)).toHaveLength(0);
    expect(await repo.getInventory(PLANT, "QUARTZITE")).toBe(160);
  });

  it("accepts the bounds and a 64-character dispatcher (Req 30.4, 30.9)", async () => {
    const { repo, logId } = await seed();
    expect(tonnageBoundsTenths(cfg, "TD-01")).toEqual({ min: 80, max: 240 });
    expect(await run(repo, input(logId, { newTenths: 240, dispatcher: "x".repeat(64) }))).toMatchObject({ ok: true });
    expect(await run(repo, input(logId, { correctionId: ID2, newTenths: 80 }))).toMatchObject({ ok: true, outcome: "applied" });
    expect(await repo.getInventory(PLANT, "QUARTZITE")).toBe(80);
    expect(await listTonnageAudit(repo, logId)).toHaveLength(2);
  });

  it("reports an unknown entry as not found", async () => {
    const { repo } = await seed();
    expect(await run(repo, input(999))).toMatchObject({ ok: false, kind: "not_found" });
  });

  it("re-evaluates low stock and resolves the linked Tonnage Review Alert (Req 30.10, 30.18)", async () => {
    const { repo, logId } = await seed();
    await repo.transaction((r) => raiseTonnageReview(r, {
      callSign: "TD-01", frameId: "TD-01:00001:x", reportedTenths: 9000, minTenths: 80, maxTenths: 240, createdAt: NOW,
    }, []));
    const [alert] = await repo.findAlerts({ type: "TONNAGE_REVIEW" });
    await repo.updateAlert(alert!.id, { tonnageLogId: logId });
    const r = await run(repo, input(logId));
    expect((await repo.getAlert(alert!.id))!.status).toBe("RESOLVED");
    expect(r.ok && r.events).toContainEqual({ type: "alertResolved", alertType: "TONNAGE_REVIEW", alertId: alert!.id });
    // 235 tenths is below the 1000 tenths threshold, so a low-stock alert exists.
    expect(await repo.findAlerts({ type: "LOW_STOCK", plantCode: PLANT, aggregate: "QUARTZITE" })).toHaveLength(1);
  });

  it("rolls back every write when a write fails (Req 30.6)", async () => {
    const { repo, logId } = await seed();
    repo.setFailureHook((op) => { if (op === "insertTonnageCorrection") throw new Error("disk full"); });
    await expect(run(repo, input(logId))).rejects.toThrow("disk full");
    repo.setFailureHook(undefined);
    expect(await repo.getTonnageLog(logId)).toMatchObject({ tonnageTenths: 160, tonnageSource: "ESTIMATED", corrected: false });
    expect(await repo.getInventory(PLANT, "QUARTZITE")).toBe(160);
    expect(await listTonnageAudit(repo, logId)).toHaveLength(0);
  });
});
