import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeFrame, parseFrame } from "../../src/protocol/frame";
import { encodePourPayload } from "../../src/protocol/pour-payload";
import { encodeTicketRefPayload } from "../../src/protocol/ticket-ref-payload";
import { DestinationCode, StatusCode, type StatusCodeValue } from "../../src/protocol/types";
import { applyFrame, type AgentContext, type AgentEvent } from "../../src/server/agent/crew-agent";
import type { NewTicket } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { applyVolumeCorrection } from "../../src/server/agent/volume-corrections";

const cfg = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!cfg.valid) throw new Error("default config invalid");
const config = { get: () => cfg.config };

const T0 = 1_700_000_000;
const CS = "MIX-01";
const ticket = (o: Partial<NewTicket> = {}): NewTicket => ({
  ticketId: 5, revision: 1, action: "ISSUE", callSign: CS, customer: "K", jobSite: "ARIMA", siteLat: 10.6, siteLon: -61.3,
  mixDesign: "C25", volumeTenths: 60, batchTime: new Date(T0 * 1000), notes: "", ticketStatus: "SENT",
  deliveryState: "DELIVERED", createdAt: new Date(T0 * 1000), nextRetryAt: new Date(T0 * 1000), ...o,
});

let seq = 0;
async function send(
  repo: InMemoryRepo, status: StatusCodeValue, ts: number, payload: Uint8Array, dest: number = DestinationCode.CONCRETE_PLANT_1,
): Promise<AgentEvent[]> {
  const raw = encodeFrame({
    callSign: CS, source: 1, destination: dest, status, lat: 10.5, lon: -61.5, timestamp: ts, seq: ++seq,
  }, payload);
  const parsed = parseFrame(raw, { mode: "ingest" });
  if (!parsed.ok) throw new Error(parsed.reason);
  const events: AgentEvent[] = [];
  const ctx: AgentContext = { repo, config, raw, channel: "RADIO", receivedAt: new Date((ts + 1) * 1000), events };
  await repo.transaction((r) => applyFrame(parsed, { ...ctx, repo: r }));
  return events;
}
const ref = (ticketId = 5) => encodeTicketRefPayload({ ticketId, revision: 1 });
const done = (poured: number, returned: number, reason = 0, ticketId = 5) =>
  encodePourPayload({ ticketId, revision: 1, pouredTenths: poured, returnedTenths: returned, reasonCode: reason, signee: "Sam" });

describe("pour tracking (Req 36)", () => {
  it("merges arrival and pour start in any order and computes timings (Req 36.2, 36.3, 36.8)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket());
    await send(repo, StatusCode.POUR_STARTED, T0 + 2400, ref());
    await send(repo, StatusCode.ARRIVED_ON_SITE, T0 + 100, ref());
    await send(repo, StatusCode.ARRIVED_ON_SITE, T0 + 500, ref()); // later arrival does not move the min
    const p = (await repo.getPour(5))!;
    expect(p.arrivedAt).toEqual(new Date((T0 + 100) * 1000));
    expect(p.onSiteWaitSec).toBe(2300);
    expect(p.orderedTenths).toBe(60);
    expect((await repo.getTicketLatest(5))?.ticketStatus).toBe("ARRIVED_POURING");
    const d = (await repo.listDemurrage()).find((r) => r.kind === "SITE");
    expect(d?.ticketId).toBe(5); // 2300 s is above the 30 min free time
  });

  it("creates no Pour Record for Ticket ID 0 but still cancels hydration and raises UNLINKED (Req 36.1, 36.4)", async () => {
    const repo = new InMemoryRepo();
    await send(repo, StatusCode.LOADED, T0 - 10, new Uint8Array(0)).catch(() => undefined);
    await repo.startHydration({ callSign: CS, startedAt: new Date(T0 * 1000), expiresAt: new Date((T0 + 5400) * 1000), warnAt: new Date((T0 + 4000) * 1000), ticketId: null, warningEmitted: false, state: "ACTIVE" });
    const ev = await send(repo, StatusCode.POUR_COMPLETE, T0 + 10, done(40, 0, 0, 0));
    expect(await repo.getPour(0)).toBeUndefined();
    expect((await repo.getHydration(CS))?.state).toBe("CANCELLED");
    const alerts = await repo.findAlerts({ type: "VOLUME_REVIEW" });
    expect(alerts).toHaveLength(1);
    expect(alerts[0].ticketId).toBeNull();
    expect((alerts[0].detail as { conditions: string[] }).conditions).toContain("UNLINKED");
    expect(ev.some((e) => e.type === "alert")).toBe(true);
  });

  it("creates a Pour Record for an unknown ticket, ordered volume 0 (Req 36.1)", async () => {
    const repo = new InMemoryRepo();
    await send(repo, StatusCode.ARRIVED_ON_SITE, T0, ref(77));
    expect(await repo.getPour(77)).toMatchObject({ orderedTenths: 0, callSign: CS });
  });

  it("completes once, then handles re-entry and stale frames (Req 36.4, 36.11, 36.12)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket());
    await send(repo, StatusCode.POUR_COMPLETE, T0 + 100, done(60, 0));
    expect((await repo.getTicketLatest(5))?.ticketStatus).toBe("COMPLETED");
    expect((await repo.getTicketLatest(5))?.nextRetryAt).toBeNull();
    expect((await repo.getPour(5))?.pouredTenths).toBe(60);
    expect(await repo.findAlerts({ type: "VOLUME_REVIEW" })).toHaveLength(0);

    await send(repo, StatusCode.POUR_COMPLETE, T0 + 50, done(10, 0)); // earlier: ignored
    expect((await repo.getPour(5))?.pouredTenths).toBe(60);

    const ev = await send(repo, StatusCode.POUR_COMPLETE, T0 + 200, done(55, 0));
    expect((await repo.getPour(5))?.pouredTenths).toBe(55);
    expect(ev.some((e) => e.type === "ticket")).toBe(false); // no repeat of the status change
    const audit = await repo.findVolumeAuditByCorrectionId("x");
    expect(audit).toBeUndefined();
  });

  it("never moves a COMPLETED ticket back (Req 36.5)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket());
    await send(repo, StatusCode.POUR_COMPLETE, T0 + 100, done(60, 0));
    await send(repo, StatusCode.ARRIVED_ON_SITE, T0 + 10, ref());
    expect((await repo.getTicketLatest(5))?.ticketStatus).toBe("COMPLETED");
  });

  it("flags OVER_TOLERANCE and REASON_INVALID but still records the volumes (Req 36.6)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket());
    await send(repo, StatusCode.POUR_COMPLETE, T0 + 100, done(60, 20, 0));
    expect((await repo.getPour(5))?.returnedTenths).toBe(20);
    const [a] = await repo.findAlerts({ type: "VOLUME_REVIEW" });
    expect(a.ticketId).toBe(5);
    expect((a.detail as { conditions: string[] }).conditions).toEqual(["OVER_TOLERANCE", "REASON_INVALID"]);
  });

  it("creates one Returned Concrete Record in either order of 0xD2 and 0xD3 (Req 36.16, 37.1, 37.2)", async () => {
    const a = new InMemoryRepo();
    await a.insertTicket(ticket());
    await send(a, StatusCode.RETURNED_TO_PLANT, T0 + 300, ref(), DestinationCode.CONCRETE_PLANT_2);
    expect(await a.getReturnedConcrete(5)).toBeUndefined();
    await send(a, StatusCode.POUR_COMPLETE, T0 + 100, done(40, 20, 1));

    const b = new InMemoryRepo();
    await b.insertTicket(ticket());
    await send(b, StatusCode.POUR_COMPLETE, T0 + 100, done(40, 20, 1));
    await send(b, StatusCode.RETURNED_TO_PLANT, T0 + 300, ref(), DestinationCode.CONCRETE_PLANT_2);

    for (const r of [a, b]) {
      expect(await r.getReturnedConcrete(5)).toMatchObject({
        plantCode: "CONCRETE_PLANT_2", volumeTenths: 20, reasonCode: 1, disposition: "PENDING",
      });
    }
  });

  it("leaves inventory and tonnage untouched (Req 36.13)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket());
    await repo.addInventory("CONCRETE_PLANT_1", "QUARTZITE", 100, new Date(T0 * 1000));
    await send(repo, StatusCode.POUR_COMPLETE, T0 + 100, done(60, 0));
    expect(await repo.getInventory("CONCRETE_PLANT_1", "QUARTZITE")).toBe(100);
  });
});

type Tables = { volumeAudit: { ticketId: number; actorKind: string; oldPouredTenths: number | null; newPouredTenths: number }[] };
const audits = (repo: InMemoryRepo, kind: string) =>
  (repo as unknown as { state: Tables }).state.volumeAudit.filter((a) => a.actorKind === kind);
const sitePlus = async (repo: InMemoryRepo) => (await repo.listDemurrage()).filter((r) => r.kind === "SITE");
const CORR = "11111111-1111-4111-8111-111111111111";

describe("pour tracking, remaining cases (task 9.32)", () => {
  it("cancels hydration and raises UNLINKED for POUR_COMPLETE on an unknown ticket, and records the volumes (Req 36.4, 36.6)", async () => {
    const repo = new InMemoryRepo();
    await repo.startHydration({ callSign: CS, startedAt: new Date(T0 * 1000), expiresAt: new Date((T0 + 5400) * 1000), warnAt: new Date((T0 + 4000) * 1000), ticketId: null, warningEmitted: false, state: "ACTIVE" });
    await send(repo, StatusCode.POUR_COMPLETE, T0 + 10, done(40, 0, 0, 77));
    expect((await repo.getHydration(CS))?.state).toBe("CANCELLED");
    expect(await repo.getPour(77)).toMatchObject({ pouredTenths: 40, orderedTenths: 0 });
    const [a] = await repo.findAlerts({ type: "VOLUME_REVIEW" });
    expect(a.ticketId).toBe(77);
    expect((a.detail as { conditions: string[] }).conditions).toContain("UNLINKED");
  });

  it("records volumes for a cancelled ticket, keeps its status and raises TICKET_CANCELLED (Req 36.5, 36.6)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket({ ticketStatus: "CANCELLED" }));
    await send(repo, StatusCode.POUR_COMPLETE, T0 + 100, done(60, 0));
    expect((await repo.getTicketLatest(5))?.ticketStatus).toBe("CANCELLED");
    expect(await repo.getPour(5)).toMatchObject({ pouredTenths: 60, returnedTenths: 0 });
    const [a] = await repo.findAlerts({ type: "VOLUME_REVIEW" });
    expect((a.detail as { conditions: string[] }).conditions).toEqual(["TICKET_CANCELLED"]);
  });

  it("raises REASON_INVALID alone for a returned volume with reason NONE or an unlisted reason (Req 36.6)", async () => {
    for (const reason of [0, 99]) {
      const repo = new InMemoryRepo();
      await repo.insertTicket(ticket());
      await send(repo, StatusCode.POUR_COMPLETE, T0 + 100, done(50, 10, reason));
      const [a] = await repo.findAlerts({ type: "VOLUME_REVIEW" });
      expect((a.detail as { conditions: string[] }).conditions).toEqual(["REASON_INVALID"]);
    }
  });

  it("computes the Site Demurrage example: 40 min wait, 30 min free, TTD 5.00 per minute is 10 min and TTD 50.00 (Req 9.7, 9.8, 36.9)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket());
    await send(repo, StatusCode.ARRIVED_ON_SITE, T0, ref());
    await send(repo, StatusCode.POUR_STARTED, T0 + 2400, ref());
    expect(await sitePlus(repo)).toMatchObject([{ ticketId: 5, loadingSite: "ARIMA", freeMinutes: 30, waitSeconds: 2400, excessMinutes: 10, chargeCents: 5000 }]);
  });

  it("writes no Site Demurrage row at exactly the free time and rounds one second over up to a full minute (Req 9.7, 9.8)", async () => {
    const a = new InMemoryRepo();
    await a.insertTicket(ticket());
    await send(a, StatusCode.ARRIVED_ON_SITE, T0, ref());
    await send(a, StatusCode.POUR_STARTED, T0 + 1800, ref());
    expect(await sitePlus(a)).toHaveLength(0);

    const b = new InMemoryRepo();
    await b.insertTicket(ticket());
    await send(b, StatusCode.ARRIVED_ON_SITE, T0, ref());
    await send(b, StatusCode.POUR_STARTED, T0 + 1801, ref());
    expect(await sitePlus(b)).toMatchObject([{ excessMinutes: 1, chargeCents: 500 }]);
  });

  it("keeps a Site Demurrage row with a zero charge when a later frame brings the wait within free time (Req 9.8, design Site Demurrage)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket());
    await send(repo, StatusCode.ARRIVED_ON_SITE, T0, ref());
    await send(repo, StatusCode.POUR_STARTED, T0 + 2400, ref());
    await send(repo, StatusCode.POUR_STARTED, T0 + 900, ref()); // earlier start lowers the wait to 900 s
    expect(await sitePlus(repo)).toMatchObject([{ ticketId: 5, waitSeconds: 900, excessMinutes: 0, chargeCents: 0 }]);
  });

  it("resolves an acknowledged Volume Review Alert when a correction is applied (Req 36.7, 38.2)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket());
    await send(repo, StatusCode.POUR_COMPLETE, T0 + 100, done(80, 0)); // 8.0 m� against 6.0 m� + 0.5 m�
    const [a] = await repo.findAlerts({ type: "VOLUME_REVIEW" });
    expect(a.status).toBe("ACTIVE");
    await repo.updateAlert(a.id, { status: "ACKNOWLEDGED", acknowledgedAt: new Date((T0 + 200) * 1000), acknowledgedBy: "Dee" });
    expect((await repo.getAlert(a.id))?.status).toBe("ACKNOWLEDGED");

    const r = await applyVolumeCorrection(
      { repo, config, now: () => new Date((T0 + 300) * 1000) },
      { correctionId: CORR, ticketId: 5, newPouredTenths: 60, newReturnedTenths: 0, dispatcher: "Dee" },
    );
    expect(r).toMatchObject({ ok: true, outcome: "applied" });
    expect((await repo.getAlert(a.id))?.status).toBe("RESOLVED");
    expect(await repo.getPour(5)).toMatchObject({ pouredTenths: 60, corrected: true });
  });

  it("writes a DRIVER audit entry for a first POUR_COMPLETE over corrected volumes only when they differ (Req 36.11, 38.7)", async () => {
    const differ = new InMemoryRepo();
    await differ.insertTicket(ticket());
    await applyVolumeCorrection({ repo: differ, config }, { correctionId: CORR, ticketId: 5, newPouredTenths: 55, newReturnedTenths: 0, dispatcher: "Dee" });
    await send(differ, StatusCode.POUR_COMPLETE, T0 + 100, done(50, 0));
    expect(audits(differ, "DRIVER")).toMatchObject([{ ticketId: 5, oldPouredTenths: 55, newPouredTenths: 50 }]);
    expect(audits(differ, "DISPATCHER")).toHaveLength(1);

    const same = new InMemoryRepo();
    await same.insertTicket(ticket());
    await applyVolumeCorrection({ repo: same, config }, { correctionId: CORR, ticketId: 5, newPouredTenths: 55, newReturnedTenths: 0, dispatcher: "Dee" });
    await send(same, StatusCode.POUR_COMPLETE, T0 + 100, done(55, 0));
    expect(audits(same, "DRIVER")).toHaveLength(0);
    expect((await same.getPour(5))?.pourCompleteAt).toEqual(new Date((T0 + 100) * 1000));
  });

  it("leaves the record unchanged for two POUR_COMPLETE frames with the same timestamp (tie is not newer; design.md does not define ties)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket());
    await send(repo, StatusCode.POUR_COMPLETE, T0 + 100, done(60, 0));
    const before = { ...(await repo.getPour(5))! };
    await send(repo, StatusCode.POUR_COMPLETE, T0 + 100, done(45, 0));
    expect(await repo.getPour(5)).toEqual(before);
    expect(audits(repo, "DRIVER")).toHaveLength(0);
  });

  it("keeps the earliest of several RETURNED_TO_PLANT frames on the Pour Record and fixes the plant when the Returned Concrete Record is created (Req 37.2; design.md does not define repeats)", async () => {
    const repo = new InMemoryRepo();
    await repo.insertTicket(ticket());
    await send(repo, StatusCode.RETURNED_TO_PLANT, T0 + 300, ref(), DestinationCode.CONCRETE_PLANT_2);
    await send(repo, StatusCode.POUR_COMPLETE, T0 + 100, done(40, 20, 1));
    const created = (await repo.getReturnedConcrete(5))!;
    expect(created).toMatchObject({ plantCode: "CONCRETE_PLANT_2", returnedAt: new Date((T0 + 300) * 1000) });

    await send(repo, StatusCode.RETURNED_TO_PLANT, T0 + 200, ref(), DestinationCode.CONCRETE_PLANT_3); // earlier
    await send(repo, StatusCode.RETURNED_TO_PLANT, T0 + 400, ref(), DestinationCode.CONCRETE_PLANT_4); // later
    expect(await repo.getPour(5)).toMatchObject({ returnedAt: new Date((T0 + 200) * 1000), returnPlantCode: "CONCRETE_PLANT_3" });
    expect(await repo.getReturnedConcrete(5)).toMatchObject({
      id: created.id, plantCode: "CONCRETE_PLANT_2", returnedAt: new Date((T0 + 300) * 1000), disposition: "PENDING",
    });
  });
});