import { describe, it, expect } from "vitest";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { UniqueViolationError } from "../../src/server/db/agent-repo";

const T = new Date("2025-01-01T00:00:00.000Z");

const ticket = (ticketId: number, revision = 1) => ({
  ticketId, revision, action: "ISSUE" as const, callSign: "RM1", customer: "c", jobSite: "j", siteLat: 10, siteLon: -61,
  mixDesign: "M25", volumeTenths: 60, batchTime: T, ticketStatus: "SENT" as const, deliveryState: "PENDING" as const,
  createdAt: T,
});

describe("InMemoryRepo", () => {
  it("rolls back every write when the transaction throws", async () => {
    const repo = new InMemoryRepo();
    await expect(repo.transaction(async (r) => {
      await r.addInventory("CONCRETE_PLANT_1", "QUARTZITE", 100, T);
      await r.upsertPour({ ticketId: 7, at: T, callSign: "RM1", orderedTenths: 60 });
      throw new Error("boom");
    })).rejects.toThrow("boom");
    expect(await repo.getInventory("CONCRETE_PLANT_1", "QUARTZITE")).toBeUndefined();
    expect(await repo.getPour(7)).toBeUndefined();
  });

  it("injected failure hook aborts and rolls back the transaction", async () => {
    const repo = new InMemoryRepo();
    repo.setFailureHook((op) => { if (op === "upsertReturnedConcrete") throw new Error("injected"); });
    await expect(repo.transaction(async (r) => {
      await r.upsertPour({ ticketId: 1, at: T, callSign: "RM1", orderedTenths: 60 });
      await r.upsertReturnedConcrete({ ticketId: 1, plantCode: "UNASSIGNED", volumeTenths: 5, reasonCode: 1, returnedAt: T });
    })).rejects.toThrow("injected");
    expect(await repo.getPour(1)).toBeUndefined();
  });

  it("enforces one row per Ticket ID on pours and returned concrete", async () => {
    const repo = new InMemoryRepo();
    await repo.upsertPour({ ticketId: 3, at: T, callSign: "RM1", orderedTenths: 60 });
    const p = await repo.upsertPour({ ticketId: 3, at: T, pouredTenths: 55 });
    expect(p.pouredTenths).toBe(55);
    await repo.upsertReturnedConcrete({ ticketId: 3, plantCode: "UNASSIGNED", volumeTenths: 5, reasonCode: 1, returnedAt: T });
    const r = await repo.upsertReturnedConcrete({ ticketId: 3, volumeTenths: 4 });
    expect(r.volumeTenths).toBe(4);
    expect(r.disposition).toBe("PENDING");
  });

  it("rejects a repeated Correction ID and a repeated site demurrage ticket as unique", async () => {
    const repo = new InMemoryRepo();
    const audit = { correctionId: "c1", ticketId: 1, actorKind: "DISPATCHER" as const, actor: "d", at: T, newPouredTenths: 1, newReturnedTenths: 0, newReasonCode: 0 };
    await repo.insertVolumeAudit(audit);
    await expect(repo.insertVolumeAudit(audit)).rejects.toBeInstanceOf(UniqueViolationError);
    const site = { ticketId: 9, at: T, callSign: "RM1", loadingSite: "J", freeMinutes: 30, waitSeconds: 2400, excessMinutes: 10, chargeCents: 500 };
    await repo.upsertSiteDemurrage(site);
    await repo.upsertSiteDemurrage({ ...site, chargeCents: 700 });
    const rows = await repo.listDemurrage();
    expect(rows).toHaveLength(1);
    expect(rows[0].chargeCents).toBe(700);
  });

  it("counts duplicate frames and keeps the first Channel", async () => {
    const repo = new InMemoryRepo();
    const f = { frameId: "a", callSign: "RM1", status: 0xa0, sourceCode: 1, destCode: 0x20, lat: 0, lon: 0, seq: 1, frameTs: T, channel: "RADIO" as const, receivedAt: T, raw: Buffer.from([1]) };
    expect((await repo.insertFrame(f)).inserted).toBe(true);
    expect((await repo.insertFrame({ ...f, channel: "INTERNET" })).inserted).toBe(false);
    const row = await repo.getFrameByFrameId("a");
    expect(row?.dupCount).toBe(1);
    expect(row?.channel).toBe("RADIO");
  });

  it("never regresses ticket status and cancelHydration only affects ACTIVE timers", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket(5));
    expect(await repo.setTicketStatusForward(5, "COMPLETED")).toBe(true);
    expect(await repo.setTicketStatusForward(5, "ARRIVED_POURING")).toBe(false);
    expect((await repo.getTicketLatest(5))?.ticketStatus).toBe("COMPLETED");
    await repo.startHydration({ callSign: "RM1", startedAt: T, expiresAt: T, warnAt: T, ticketId: null, warningEmitted: false, state: "ACTIVE" });
    await repo.cancelHydration("RM1");
    await repo.updateHydration("RM1", { state: "EXPIRED" });
    await repo.cancelHydration("RM1");
    expect((await repo.getHydration("RM1"))?.state).toBe("EXPIRED");
  });
});
