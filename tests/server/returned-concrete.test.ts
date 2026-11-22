import { describe, expect, it } from "vitest";
import type { AgentEvent } from "../../src/server/agent/crew-agent";
import {
  returnPlantForDestination, setDisposition, syncReturnedConcrete, validateDisposition,
} from "../../src/server/agent/returned-concrete";
import { DestinationCode } from "../../src/protocol/types";
import type { NewTicket } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";

const T = new Date(1_700_000_000_000);
const pour = (o: Partial<Parameters<typeof syncReturnedConcrete>[1]> = {}) => ({
  ticketId: 1, returnedTenths: 20, reasonCode: 2, returnedAt: T, returnPlantCode: null, ...o,
});
const ticket = (batchingPlant: NewTicket["batchingPlant"]): NewTicket => ({
  ticketId: 1, revision: 1, action: "ISSUE", callSign: "MIX-01", customer: "K", jobSite: "ARIMA", siteLat: 10.6,
  siteLon: -61.3, mixDesign: "C25", volumeTenths: 60, batchTime: T, batchingPlant, notes: "",
  ticketStatus: "SENT", deliveryState: "DELIVERED", createdAt: T,
});

describe("syncReturnedConcrete (Req 36.16, 37.1-37.3)", () => {
  it("creates nothing without a return time or with zero volume", async () => {
    const repo = new InMemoryRepo();
    const ev: AgentEvent[] = [];
    expect(await syncReturnedConcrete(repo, pour({ returnedAt: null }), ev)).toBeUndefined();
    expect(await syncReturnedConcrete(repo, pour({ returnedTenths: 0 }), ev)).toBeUndefined();
    expect(await repo.getReturnedConcrete(1)).toBeUndefined();
    expect(ev).toHaveLength(0);
  });

  it("creates one PENDING record and no second one on repeat", async () => {
    const repo = new InMemoryRepo();
    const ev: AgentEvent[] = [];
    const r = await syncReturnedConcrete(repo, pour({ returnPlantCode: "CONCRETE_PLANT_3" }), ev);
    expect(r).toMatchObject({ plantCode: "CONCRETE_PLANT_3", volumeTenths: 20, reasonCode: 2, disposition: "PENDING" });
    expect(await syncReturnedConcrete(repo, pour({ returnPlantCode: "CONCRETE_PLANT_3" }), ev)).toBeUndefined();
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ type: "returned", ticketId: 1 });
  });

  it("falls back to the ticket Batching Plant, then UNASSIGNED (Req 37.2)", async () => {
    const a = new InMemoryRepo();
    await a.insertTicket(ticket("CONCRETE_PLANT_2"));
    expect((await syncReturnedConcrete(a, pour(), []))?.plantCode).toBe("CONCRETE_PLANT_2");
    const b = new InMemoryRepo();
    expect((await syncReturnedConcrete(b, pour({ returnPlantCode: "BLOCK_PLANT" }), []))?.plantCode).toBe("UNASSIGNED");
  });

  it("updates only volume and reason of an existing record and keeps Disposition and plant (Req 37.3)", async () => {
    const repo = new InMemoryRepo();
    const rec = (await syncReturnedConcrete(repo, pour({ returnPlantCode: "CONCRETE_PLANT_1" }), []))!;
    await setDisposition({ repo }, { id: rec.id, disposition: "WASTED", dispatcher: "Ann" });
    const ev: AgentEvent[] = [];
    const up = await syncReturnedConcrete(repo, pour({ returnedTenths: 0, reasonCode: 4, returnedAt: new Date(T.getTime() + 1) }), ev);
    expect(up).toMatchObject({ volumeTenths: 0, reasonCode: 4, disposition: "WASTED", plantCode: "CONCRETE_PLANT_1", returnedAt: T });
    expect(ev).toHaveLength(1);
  });

  it("maps destination codes to plants", () => {
    expect(returnPlantForDestination(DestinationCode.CONCRETE_PLANT_5)).toBe("CONCRETE_PLANT_5");
    expect(returnPlantForDestination(DestinationCode.BLOCK_PLANT)).toBeUndefined();
  });
});

describe("setDisposition (Req 37.5, 37.6, 37.8)", () => {
  const setup = async () => {
    const repo = new InMemoryRepo();
    const rec = (await syncReturnedConcrete(repo, pour(), []))!;
    return { repo, rec };
  };

  it("stores disposition, dispatcher and time and returns a returned event", async () => {
    const { repo, rec } = await setup();
    const at = new Date(T.getTime() + 5000);
    const r = await setDisposition({ repo, now: () => at }, { id: rec.id, disposition: "REUSED", dispatcher: "Ann" });
    expect(r.ok && r.record).toMatchObject({ disposition: "REUSED", dispositionBy: "Ann", dispositionAt: at });
    expect(r.ok && r.events).toEqual([expect.objectContaining({ type: "returned", id: rec.id, disposition: "REUSED" })]);
  });

  it("allows the same disposition again and updates actor and time", async () => {
    const { repo, rec } = await setup();
    await setDisposition({ repo }, { id: rec.id, disposition: "CREDITED", dispatcher: "Ann" });
    const r = await setDisposition({ repo }, { id: rec.id, disposition: "CREDITED", dispatcher: "Bob" });
    expect(r.ok && r.record.dispositionBy).toBe("Bob");
  });

  it("returns 404 for a missing record", async () => {
    const { repo } = await setup();
    expect(await setDisposition({ repo }, { id: 999, disposition: "REUSED", dispatcher: "Ann" })).toMatchObject({ ok: false, status: 404 });
  });

  it("returns 400 and changes nothing for invalid input", async () => {
    const { repo, rec } = await setup();
    for (const bad of [
      { disposition: "PENDING", dispatcher: "Ann" }, { disposition: "bogus", dispatcher: "Ann" },
      { disposition: "REUSED", dispatcher: "" }, { disposition: "REUSED", dispatcher: "x".repeat(65) },
    ]) {
      expect(await setDisposition({ repo }, { id: rec.id, ...bad })).toMatchObject({ ok: false, status: 400 });
    }
    expect(await repo.getReturnedConcrete(1)).toMatchObject({ disposition: "PENDING", dispositionBy: null, dispositionAt: null });
  });

  it("validateDisposition accepts 64 characters and rejects 65", () => {
    expect(validateDisposition({ disposition: "WASTED", dispatcher: "x".repeat(64) })).toBeUndefined();
    expect(validateDisposition({ disposition: "WASTED", dispatcher: "x".repeat(65) })).toBeDefined();
  });
});
