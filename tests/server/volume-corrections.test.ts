import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { applyVolumeCorrection, validateVolumeCorrectionValues } from "../../src/server/agent/volume-corrections";
import type { NewTicket } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";

const cfg = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!cfg.valid) throw new Error("default config invalid");
const config = { get: () => cfg.config };
const T = new Date(1_700_000_000_000);
const NOW = new Date(1_700_000_100_000);
const ID1 = "11111111-1111-1111-1111-111111111111";
const ID2 = "22222222-2222-2222-2222-222222222222";

const ticket = (o: Partial<NewTicket> = {}): NewTicket => ({
  ticketId: 5, revision: 1, action: "ISSUE", callSign: "MIX-01", customer: "K", jobSite: "ARIMA", siteLat: 10.6, siteLon: -61.3,
  mixDesign: "C25", volumeTenths: 60, batchTime: T, notes: "", ticketStatus: "SENT", deliveryState: "DELIVERED",
  createdAt: T, nextRetryAt: T, ...o,
});
const input = (o: Record<string, unknown> = {}) =>
  ({ correctionId: ID1, ticketId: 5, newPouredTenths: 55, newReturnedTenths: 5, newReasonCode: 1, dispatcher: "Dee", ...o }) as
    Parameters<typeof applyVolumeCorrection>[1];
const run = (repo: InMemoryRepo, i = input()) => applyVolumeCorrection({ repo, config, now: () => NOW }, i);

describe("applyVolumeCorrection (Req 38)", () => {
  it("creates a Pour Record with empty old values and leaves the Ticket Status (Req 38.7)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket());
    await repo.insertTicket(ticket({ revision: 2, volumeTenths: 70 }));
    const r = await run(repo);
    expect(r.ok && r.outcome).toBe("applied");
    const p = (await repo.getPour(5))!;
    expect(p).toMatchObject({ pouredTenths: 55, returnedTenths: 5, reasonCode: 1, corrected: true, ticketRevision: 2, orderedTenths: 70, callSign: "MIX-01" });
    expect(p.pourCompleteAt).toBeNull();
    expect((await repo.getTicketLatest(5))?.ticketStatus).toBe("SENT");
    const a = (await repo.findVolumeAuditByCorrectionId(ID1))!;
    expect(a).toMatchObject({ actorKind: "DISPATCHER", actor: "Dee", oldPouredTenths: null, newPouredTenths: 55 });
  });

  it("updates an existing record, syncs returned concrete, resolves the alert and emits events (Req 38.2, 38.9)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket());
    await repo.upsertPour({
      ticketId: 5, at: T, ticketRevision: 1, callSign: "MIX-01", orderedTenths: 60, pouredTenths: 40, returnedTenths: 10,
      reasonCode: 1, returnedAt: T, returnPlantCode: "CONCRETE_PLANT_1", pourCompleteAt: T,
    });
    await repo.upsertReturnedConcrete({
      ticketId: 5, plantCode: "CONCRETE_PLANT_1", volumeTenths: 10, reasonCode: 1, returnedAt: T, disposition: "PENDING",
    });
    const alertId = await repo.insertAlert({ type: "VOLUME_REVIEW", callSign: "MIX-01", ticketId: 5, createdAt: T, detail: {} });
    const r = await run(repo);
    expect(r.ok && r.events.map((e) => e.type).sort()).toEqual(["alertResolved", "pour", "returned"]);
    expect((await repo.getReturnedConcrete(5))?.volumeTenths).toBe(5);
    expect((await repo.getAlert(alertId))?.status).toBe("RESOLVED");
    const a = (await repo.findVolumeAuditByCorrectionId(ID1))!;
    expect(a).toMatchObject({ oldPouredTenths: 40, oldReturnedTenths: 10, oldReasonCode: 1 });
    expect((await repo.getPour(5))?.pourCompleteAt).toEqual(T);
  });

  it("returns the stored result for a repeated Correction ID and 409 for another ticket (Req 38.4)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket());
    await repo.insertTicket(ticket({ ticketId: 6 }));
    const first = await run(repo);
    const again = await run(repo, input({ newPouredTenths: 10, newReturnedTenths: 0 }));
    expect(again).toMatchObject({ ok: true, outcome: "replayed", events: [] });
    expect(again.ok && again.snapshot).toEqual(first.ok && first.snapshot);
    expect((await repo.getPour(5))?.pouredTenths).toBe(55);
    expect(await run(repo, input({ ticketId: 6 }))).toMatchObject({ ok: false, status: 409 });
    expect(await repo.getPour(6)).toBeUndefined();
  });

  it("returns unchanged with no audit entry for equal values (Req 38.5)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket());
    await run(repo);
    const r = await run(repo, input({ correctionId: ID2 }));
    expect(r).toMatchObject({ ok: true, outcome: "unchanged", events: [] });
    expect(await repo.findVolumeAuditByCorrectionId(ID2)).toBeUndefined();
    expect(await repo.findCorrectionId(ID2)).toMatchObject({ kind: "VOLUME", targetId: 5 });
  });

  it("replays an unchanged correction after another correction changed the values (Req 38.4, 38.5)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket());
    await run(repo);
    const x = await run(repo, input({ correctionId: ID2 }));
    expect(x).toMatchObject({ outcome: "unchanged" });
    const y = await run(repo, input({ correctionId: "c-y", newPouredTenths: 40, newReturnedTenths: 10 }));
    expect(y).toMatchObject({ outcome: "applied" });
    const retry = await run(repo, input({ correctionId: ID2 }));
    expect(retry).toMatchObject({ ok: true, outcome: "replayed", events: [] });
    if (x.ok && retry.ok) expect(retry.snapshot).toEqual(x.snapshot);
    expect(await repo.getPour(5)).toMatchObject({ pouredTenths: 40, returnedTenths: 10 });
    expect(await repo.findVolumeAuditByCorrectionId(ID2)).toBeUndefined();
  });

  it("returns 409 when an unchanged Correction ID is reused on another ticket or by a tonnage correction (Req 38.4)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket());
    await repo.insertTicket(ticket({ ticketId: 6 }));
    await run(repo);
    await run(repo, input({ correctionId: ID2 }));
    expect(await run(repo, input({ correctionId: ID2, ticketId: 6 }))).toMatchObject({ ok: false, kind: "conflict", status: 409 });
    expect(await repo.getPour(6)).toBeUndefined();
    await repo.insertCorrectionId({ correctionId: "t-1", kind: "TONNAGE", targetId: 5, resultSnapshot: {}, recordedAt: T });
    expect(await run(repo, input({ correctionId: "t-1" }))).toMatchObject({ ok: false, kind: "conflict", status: 409 });
  });

  it("zero returned forces reason NONE, and an omitted reason keeps the current valid one (Req 38.6)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket());
    await run(repo);
    await run(repo, input({ correctionId: ID2, newPouredTenths: 40, newReturnedTenths: 10, newReasonCode: undefined }));
    expect((await repo.getPour(5))?.reasonCode).toBe(1);
    await run(repo, input({ correctionId: "c3", newPouredTenths: 60, newReturnedTenths: 0, newReasonCode: undefined }));
    expect((await repo.getPour(5))?.reasonCode).toBe(0);
  });

  it("rejects invalid input naming the field and writes nothing (Req 38.6)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket());
    const cases: [Record<string, unknown>, string][] = [
      [{ newPouredTenths: -1 }, "newPouredTenths"],
      [{ newReturnedTenths: 1.5 }, "newReturnedTenths"],
      [{ newPouredTenths: 60, newReturnedTenths: 6 }, "newPouredTenths"], // 66 > 60 + 5
      [{ newReasonCode: 0 }, "newReasonCode"],
      [{ newReasonCode: 99 }, "newReasonCode"],
      [{ newReturnedTenths: 0, newReasonCode: 1 }, "newReasonCode"],
      [{ dispatcher: "" }, "dispatcher"],
      [{ dispatcher: "x".repeat(65) }, "dispatcher"],
    ];
    for (const [o, field] of cases) expect(await run(repo, input(o))).toMatchObject({ ok: false, status: 400, field });
    expect(await repo.getPour(5)).toBeUndefined();
    expect(await repo.findVolumeAuditByCorrectionId(ID1)).toBeUndefined();
  });

  it("accepts a sum exactly at the ticket volume plus tolerance", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket());
    expect(await run(repo, input({ newPouredTenths: 60, newReturnedTenths: 5 }))).toMatchObject({ ok: true, outcome: "applied" });
  });

  it("returns 404 for an unknown ticket", async () => {
    expect(await run(new InMemoryRepo(), input({ ticketId: 99 }))).toMatchObject({ ok: false, kind: "not_found", status: 404 });
  });

  it("exposes the value validator (Req 38.6)", () => {
    const ctx = { ticketVolumeTenths: 60, toleranceTenths: 5, reasonCodes: [1, 2], currentReasonCode: null };
    expect(validateVolumeCorrectionValues({ newPouredTenths: 60, newReturnedTenths: 0 }, ctx)).toEqual({ ok: true, reasonCode: 0 });
    expect(validateVolumeCorrectionValues({ newPouredTenths: 10, newReturnedTenths: 1 }, ctx)).toMatchObject({ ok: false, field: "newReasonCode" });
  });
});
