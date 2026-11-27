import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import type { AgentEvent } from "../../src/server/agent/crew-agent";
import type { TicketStatus } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { TicketService, transitionTicket, type TicketAction } from "../../src/server/tickets/ticket-service";
import { validateTicketInput, type TicketInput } from "../../src/server/tickets/ticket-validation";

const cfg = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!cfg.valid) throw new Error("default config invalid");
const config = { get: () => cfg.config };
const NOW = new Date("2025-01-01T10:00:00.000Z");

const input = (o: Partial<TicketInput> = {}): TicketInput => ({
  callSign: "TM-01", customer: "Acme Builders", jobSite: "Chaguanas Site", siteLat: 10.5, siteLon: -61.4,
  mixDesign: "M25", volumeM3: 6, batchTime: "2025-01-01T08:30:00Z", notes: "Gate B", ...o,
});

function setup() {
  const repo = new InMemoryRepo();
  const events: AgentEvent[] = [];
  const stored: number[] = [];
  const svc = new TicketService({ repo, config, publish: (e) => void events.push(...e), now: () => NOW });
  svc.onRevisionStored = (t) => void stored.push(t.revision);
  return { repo, svc, events, stored };
}

const ok = <T>(r: { ok: boolean }): T => {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r)}`);
  return (r as unknown as { value: T }).value;
};

describe("validateTicketInput (Req 31.2)", () => {
  const field = (o: Partial<TicketInput>) => {
    const r = validateTicketInput(input(o), cfg.config);
    return r.ok ? "ok" : r.field;
  };

  it("accepts a valid ticket and converts volume to tenths", () => {
    const r = validateTicketInput(input({ batchingPlant: "CONCRETE_PLANT_5" }), cfg.config);
    expect(r.ok && r.fields.volumeTenths).toBe(60);
    expect(r.ok && r.fields.batchingPlant).toBe("CONCRETE_PLANT_5");
  });

  it.each([
    [{ ticketId: 0 }, "ticketId"], [{ ticketId: 4294967296 }, "ticketId"], [{ ticketId: 1.5 }, "ticketId"],
    [{ callSign: "TD-01" }, "callSign"], [{ callSign: "NOPE" }, "callSign"],
    [{ customer: "" }, "customer"], [{ customer: "é".repeat(33) }, "customer"],
    [{ jobSite: "  " }, "jobSite"], [{ jobSite: "x".repeat(65) }, "jobSite"],
    [{ siteLat: 90.1 }, "siteLat"], [{ siteLon: -180.1 }, "siteLon"], [{ siteLat: Number.NaN }, "siteLat"],
    [{ mixDesign: "" }, "mixDesign"], [{ mixDesign: "x".repeat(17) }, "mixDesign"], [{ mixDesign: "M2é" }, "mixDesign"],
    [{ volumeM3: 0 }, "volumeM3"], [{ volumeM3: 6.05 }, "volumeM3"], [{ volumeM3: 12.1 }, "volumeM3"],
    [{ batchTime: "not a time" }, "batchTime"], [{ batchTime: "2025-01-01T08:30:00" }, "batchTime"],
    [{ notes: "n".repeat(121) }, "notes"],
    [{ batchingPlant: "BLOCK_PLANT" }, "batchingPlant"], [{ batchingPlant: "CONCRETE_PLANT_6" }, "batchingPlant"],
  ] as [Partial<TicketInput>, string][])("rejects %j naming %s", (o, f) => {
    expect(field(o)).toBe(f);
  });

  it("accepts the boundary values", () => {
    expect(field({ ticketId: 1 })).toBe("ok");
    expect(field({ ticketId: 4294967295 })).toBe("ok");
    expect(field({ volumeM3: 12 })).toBe("ok");
    expect(field({ volumeM3: 0.1 })).toBe("ok");
    expect(field({ customer: "x".repeat(64), mixDesign: "x".repeat(16), notes: "n".repeat(cfg.config.tickets.notesMaxBytes) })).toBe("ok");
  });

  it("states object, condition and action in the message", () => {
    const r = validateTicketInput(input({ volumeM3: 13 }), cfg.config);
    expect(!r.ok && r.message).toBe("Volume is above the maximum of 12.0 m³. Enter a smaller volume or split the ticket.");
  });
});

describe("transitionTicket (Req 31.7-31.11)", () => {
  const ALL: TicketStatus[] = ["CREATED", "SENT", "ACKNOWLEDGED", "ARRIVED_POURING", "COMPLETED", "CANCELLED"];
  const allowed: Record<TicketAction, TicketStatus[]> = {
    update: ["CREATED", "SENT", "ACKNOWLEDGED"],
    cancel: ["CREATED", "SENT", "ACKNOWLEDGED", "ARRIVED_POURING"],
    arrived: ["SENT", "ACKNOWLEDGED"],
    complete: ["SENT", "ACKNOWLEDGED", "ARRIVED_POURING", "COMPLETED"],
  };

  it.each(Object.keys(allowed) as TicketAction[])("%s is legal only from its listed statuses", (action) => {
    for (const s of ALL) {
      const r = transitionTicket({ ticketId: 1, ticketStatus: s, revision: 1 }, action);
      expect(r.ok, `${action} from ${s}`).toBe(allowed[action].includes(s));
    }
  });

  it("returns the target status and effect", () => {
    const t = (a: TicketAction, s: TicketStatus) => transitionTicket({ ticketId: 1, ticketStatus: s, revision: 1 }, a);
    expect(t("update", "SENT")).toEqual({ ok: true, effect: "revision", to: "CREATED" });
    expect(t("cancel", "ARRIVED_POURING")).toEqual({ ok: true, effect: "revision", to: "CANCELLED" });
    expect(t("arrived", "SENT")).toEqual({ ok: true, effect: "status", to: "ARRIVED_POURING" });
    expect(t("complete", "COMPLETED")).toEqual({ ok: true, effect: "noop", to: "COMPLETED" });
  });

  it("rejects every change at revision 255 with 409", () => {
    for (const a of ["update", "cancel", "arrived", "complete"] as TicketAction[]) {
      const r = transitionTicket({ ticketId: 1, ticketStatus: "SENT", revision: 255 }, a);
      expect(r.ok).toBe(false);
      expect(!r.ok && r.status).toBe(409);
    }
  });
});

describe("TicketService", () => {
  it("creates revision 1 as CREATED and PENDING, assigns IDs from MAX+1, publishes and notifies (Req 31.1, 31.4, 31.15)", async () => {
    const { svc, events, stored } = setup();
    const a = ok<{ ticketId: number; revision: number; ticketStatus: string; deliveryState: string; action: string }>(await svc.create(input()));
    expect(a).toMatchObject({ ticketId: 1, revision: 1, ticketStatus: "CREATED", deliveryState: "PENDING", action: "ISSUE" });
    expect(ok<{ ticketId: number }>(await svc.create(input({ ticketId: 50 }))).ticketId).toBe(50);
    expect(ok<{ ticketId: number }>(await svc.create(input())).ticketId).toBe(51);
    expect(events[0]).toEqual({ type: "ticket", ticketId: 1, ticketStatus: "CREATED" });
    expect(stored).toEqual([1, 1, 1]);
  });

  it("returns 409 for a Ticket ID in use and 400 naming the field, writing nothing (Req 31.2, 31.11)", async () => {
    const { svc, repo, events } = setup();
    await svc.create(input({ ticketId: 7 }));
    const dup = await svc.create(input({ ticketId: 7 }));
    expect(!dup.ok && dup.status).toBe(409);
    const badIn = await svc.create(input({ volumeM3: 0 }));
    expect(!badIn.ok && badIn.status).toBe(400);
    expect(!badIn.ok && "field" in badIn && badIn.field).toBe("volumeM3");
    expect(await repo.listTicketsLatest()).toHaveLength(1);
    expect(events).toHaveLength(1);
  });

  it("retries once when the assigned Ticket ID hits a duplicate key (Req 31.1)", async () => {
    const { svc, repo } = setup();
    let first = true;
    const orig = repo.nextTicketId.bind(repo);
    repo.nextTicketId = async () => {
      if (first) { first = false; return 1; } // stale read: ID 1 is taken below
      return orig();
    };
    await repo.insertTicket({
      ticketId: 1, revision: 1, action: "ISSUE", callSign: "TM-01", customer: "c", jobSite: "j", siteLat: 1, siteLon: 1,
      mixDesign: "M", volumeTenths: 10, batchTime: NOW, ticketStatus: "CREATED", deliveryState: "PENDING", createdAt: NOW,
    });
    expect(ok<{ ticketId: number }>(await svc.create(input())).ticketId).toBe(2);
  });

  it("updates to revision + 1, CREATED and PENDING, and clears old retries (Req 31.9, 32.18)", async () => {
    const { svc, repo, events, stored } = setup();
    await svc.create(input({ ticketId: 3 }));
    await repo.updateTicket(3, 1, { ticketStatus: "ACKNOWLEDGED", deliveryState: "DELIVERED", nextRetryAt: NOW });
    const r = ok<{ revision: number; ticketStatus: string; deliveryState: string; volumeTenths: number; attemptCount: number }>(
      await svc.update(3, input({ volumeM3: 7.5 })),
    );
    expect(r).toMatchObject({ revision: 2, ticketStatus: "CREATED", deliveryState: "PENDING", volumeTenths: 75, attemptCount: 0 });
    expect((await repo.getTicketRevision(3, 1))?.nextRetryAt).toBeNull();
    expect(events.at(-1)).toEqual({ type: "ticket", ticketId: 3, ticketStatus: "CREATED" });
    expect(stored.at(-1)).toBe(2);
  });

  it("cancels with action CANCEL, CANCELLED and PENDING, keeping the other fields (Req 31.10)", async () => {
    const { svc } = setup();
    await svc.create(input({ ticketId: 4, batchingPlant: "CONCRETE_PLANT_2" }));
    const r = ok<Record<string, unknown>>(await svc.cancel(4));
    expect(r).toMatchObject({
      revision: 2, action: "CANCEL", ticketStatus: "CANCELLED", deliveryState: "PENDING", customer: "Acme Builders",
      batchingPlant: "CONCRETE_PLANT_2",
    });
    const again = await svc.cancel(4);
    expect(!again.ok && again.status).toBe(409);
    const upd = await svc.update(4, input());
    expect(!upd.ok && upd.status).toBe(409);
  });

  it("applies ARRIVED/POURING and COMPLETED per the lifecycle, COMPLETED twice is a no-op (Req 31.7, 31.8, 31.11)", async () => {
    const { svc, repo, events } = setup();
    await svc.create(input({ ticketId: 5 }));
    const early = await svc.markArrived(5); // still CREATED
    expect(!early.ok && early.status).toBe(409);
    await repo.updateTicket(5, 1, { ticketStatus: "SENT" });
    expect(ok<{ ticketStatus: string }>(await svc.markArrived(5)).ticketStatus).toBe("ARRIVED_POURING");
    expect(ok<{ ticketStatus: string }>(await svc.markCompleted(5)).ticketStatus).toBe("COMPLETED");
    const n = events.length;
    const rev = (await repo.getTicketLatest(5))!.revision;
    expect(ok<{ ticketStatus: string }>(await svc.markCompleted(5)).ticketStatus).toBe("COMPLETED");
    expect(events).toHaveLength(n);
    expect((await repo.getTicketLatest(5))!.revision).toBe(rev);
    const c = await svc.cancel(5);
    expect(!c.ok && c.status).toBe(409);
  });

  it("returns 409 at revision 255 and leaves the ticket unchanged (Req 31.11)", async () => {
    const { svc, repo } = setup();
    await svc.create(input({ ticketId: 6 }));
    for (let rev = 2; rev <= 255; rev++) ok(await svc.update(6, input()));
    expect((await repo.getTicketLatest(6))!.revision).toBe(255);
    for (const r of [await svc.update(6, input()), await svc.cancel(6)]) {
      expect(!r.ok && r.status).toBe(409);
    }
    expect((await repo.getTicketLatest(6))!.revision).toBe(255);
  });

  it("returns 404 for an unknown ticket and gets history with attempts (Req 31.12)", async () => {
    const { svc, repo } = setup();
    const miss = await svc.cancel(99);
    expect(!miss.ok && miss.status).toBe(404);
    const missGet = await svc.get(99);
    expect(!missGet.ok && missGet.status).toBe(404);
    await svc.create(input({ ticketId: 8 }));
    await svc.update(8, input());
    await repo.insertDeliveryAttempt({ ticketId: 8, revision: 2, attemptNo: 1, transport: "VHF", startedAt: NOW, result: "SENT" });
    const d = ok<{ ticket: { revision: number }; revisions: unknown[]; attempts: unknown[] }>(await svc.get(8));
    expect(d.ticket.revision).toBe(2);
    expect(d.revisions).toHaveLength(2);
    expect(d.attempts).toHaveLength(1);
    expect((await svc.list()).map((t) => t.ticketId)).toEqual([8]);
  });

  it("does not publish when the transaction rolls back", async () => {
    const { svc, repo, events } = setup();
    repo.setFailureHook((op) => { if (op === "insertTicket") throw new Error("boom"); });
    await expect(svc.create(input())).rejects.toThrow("boom");
    expect(events).toHaveLength(0);
    expect(await repo.listTicketsLatest()).toHaveLength(0);
  });
});
