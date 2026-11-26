import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import mysql from "mysql2/promise";
import path from "node:path";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { DrizzleRepo, DuplicateFrameSignal } from "../../src/server/db/drizzle-repo";
import { UniqueViolationError } from "../../src/server/db/agent-repo";
import type { AgentRepo, AgentRepoTransactions } from "../../src/server/db/agent-repo";
import { runMigrations } from "../../src/server/db/migrate";
import { createScratchDb } from "./mysql-scratch";

/**
 * One contract suite for every `AgentRepo` implementation: `InMemoryRepo` always, `DrizzleRepo`
 * when `MYSQL_TEST_URL` is set (Req 14.6, 14.7, 14.9, 30.11, 36.15, 37.7, 38.8).
 */

type Repo = AgentRepo & AgentRepoTransactions;
const T = new Date("2025-01-01T00:00:00.000Z");

const frame = (frameId: string, channel: "RADIO" | "INTERNET") => ({
  frameId, callSign: "DT1", status: 0xa0, sourceCode: 1, destCode: 2, lat: 10.5, lon: -61.4, seq: 1,
  frameTs: T, channel, receivedAt: T, raw: Buffer.from([1, 2, 3]),
});
const position = (frameId: string, channel: "RADIO" | "INTERNET") => ({
  frameId, callSign: "DT1", lat: 10.5, lon: -61.4, speedKmh: 0, headingDeg: 0, lastStatus: 0xc1,
  sourceCode: 1, destCode: 2, frameTs: T, channel, receivedAt: T,
});
const ticket = (ticketId: number, revision = 1) => ({
  ticketId, revision, action: "ISSUE" as const, callSign: "RM1", customer: "c", jobSite: "j", siteLat: 10, siteLon: -61,
  mixDesign: "M25", volumeTenths: 60, batchTime: T, ticketStatus: "SENT" as const, deliveryState: "PENDING" as const, createdAt: T,
});
const audit = (correctionId: string) => ({
  correctionId, ticketId: 1, actorKind: "DISPATCHER" as const, actor: "d", at: T,
  newPouredTenths: 1, newReturnedTenths: 0, newReasonCode: 0,
});

function contract(getRepo: () => Repo) {
  it("stores one frame per Frame ID, counts duplicates and keeps the first Channel (Req 14.6, 14.7)", async () => {
    const repo = getRepo();
    const a = await repo.insertFrame(frame("C1", "RADIO"));
    const b = await repo.insertFrame(frame("C1", "INTERNET"));
    expect(a.inserted).toBe(true);
    expect(b.inserted).toBe(false);
    expect(b.id).toBe(a.id);
    await repo.insertFrame(frame("C1", "INTERNET"));
    const row = await repo.getFrameByFrameId("C1");
    expect(row?.channel).toBe("RADIO");
    expect(row?.dupCount).toBe(2);
    expect((await repo.insertPosition(position("C1", "RADIO"))).inserted).toBe(true);
    expect((await repo.insertPosition(position("C1", "INTERNET"))).inserted).toBe(false);
  });

  it("rolls back every write when the transaction fails (Req 14.9)", async () => {
    const repo = getRepo();
    await expect(repo.transaction(async (r) => {
      await r.insertFrame(frame("C2", "RADIO"));
      await r.addInventory("CONCRETE_PLANT_1", "QUARTZITE", 100, T);
      await r.upsertPour({ ticketId: 7, at: T, callSign: "RM1", orderedTenths: 60 });
      await r.upsertReturnedConcrete({ ticketId: 7, plantCode: "UNASSIGNED", volumeTenths: 5, reasonCode: 1, returnedAt: T });
      throw new Error("forced failure");
    })).rejects.toThrow("forced failure");
    expect(await repo.getFrameByFrameId("C2")).toBeUndefined();
    expect(await repo.getInventory("CONCRETE_PLANT_1", "QUARTZITE")).toBeUndefined();
    expect(await repo.getPour(7)).toBeUndefined();
    expect(await repo.getReturnedConcrete(7)).toBeUndefined();
  });

  it("commits every write of a successful transaction together", async () => {
    const repo = getRepo();
    await repo.transaction(async (r) => {
      await r.insertFrame(frame("C3", "RADIO"));
      await r.addInventory("CONCRETE_PLANT_1", "LIMESTONE", 70, T);
    });
    expect((await repo.getFrameByFrameId("C3"))?.dupCount).toBe(0);
    expect(await repo.getInventory("CONCRETE_PLANT_1", "LIMESTONE")).toBe(70);
  });

  it("upserts one Pour Record, Returned Concrete Record and Site Demurrage row per Ticket ID (Req 36.15, 37.7)", async () => {
    const repo = getRepo();
    await repo.upsertPour({ ticketId: 9, at: T, ticketRevision: 1, callSign: "RM1", orderedTenths: 60 });
    const pour = await repo.upsertPour({ ticketId: 9, at: new Date(T.getTime() + 60_000), pouredTenths: 55 });
    expect(pour.pouredTenths).toBe(55);
    expect(pour.orderedTenths).toBe(60);

    await repo.upsertReturnedConcrete({ ticketId: 9, plantCode: "UNASSIGNED", volumeTenths: 5, reasonCode: 1, returnedAt: T });
    const rc = await repo.upsertReturnedConcrete({ ticketId: 9, volumeTenths: 8 });
    expect(rc.volumeTenths).toBe(8);
    expect(rc.disposition).toBe("PENDING");
    expect((await repo.lockReturnedConcrete(rc.id))?.ticketId).toBe(9);
    expect(await repo.lockReturnedConcrete(rc.id + 100000)).toBeUndefined();

    const site = { ticketId: 9, at: T, callSign: "RM1", loadingSite: "J", freeMinutes: 30, waitSeconds: 2400, excessMinutes: 10, chargeCents: 500 };
    await repo.upsertSiteDemurrage(site);
    await repo.upsertSiteDemurrage({ ...site, chargeCents: 900 });
    const rows = (await repo.listDemurrage()).filter((r) => r.kind === "SITE");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.chargeCents).toBe(900);
  });

  it("lists Pour Records and Returned Concrete newest first with inclusive ranges and paging (Req 40.1, 40.5)", async () => {
    const repo = getRepo();
    const at = (min: number) => new Date(T.getTime() + min * 60_000);
    await repo.upsertPour({ ticketId: 101, at: T, callSign: "RM1", orderedTenths: 60, pourCompleteAt: at(10) });
    await repo.upsertPour({ ticketId: 102, at: T, callSign: "RM2", orderedTenths: 60, pourCompleteAt: at(20) });
    await repo.upsertPour({ ticketId: 103, at: T, callSign: "RM1", orderedTenths: 60 });
    const ids = async (q: Parameters<AgentRepo["listPours"]>[0]) => (await repo.listPours(q)).map((p) => p.ticketId);
    expect((await ids({})).filter((t) => t >= 101)).toEqual([102, 101, 103]);
    expect(await ids({ callSign: "RM1", from: at(10), to: at(10) })).toEqual([101]);
    expect(await ids({ from: at(0), to: at(30) })).toEqual([102, 101]);
    expect(await ids({ from: at(0), to: at(30), limit: 1, offset: 1 })).toEqual([101]);
    expect(await ids({ ticketId: 103, from: at(0) })).toEqual([]);

    await repo.upsertReturnedConcrete({ ticketId: 101, plantCode: "CONCRETE_PLANT_1", volumeTenths: 5, reasonCode: 1, returnedAt: at(10) });
    await repo.upsertReturnedConcrete({ ticketId: 102, plantCode: "UNASSIGNED", volumeTenths: 5, reasonCode: 1, returnedAt: at(20) });
    const rids = async (q: Parameters<AgentRepo["listReturnedConcrete"]>[0]) => (await repo.listReturnedConcrete(q)).map((r) => r.ticketId);
    expect(await rids({ from: at(0), to: at(30) })).toEqual([102, 101]);
    expect(await rids({ plant: "CONCRETE_PLANT_1" })).toEqual([101]);
    expect(await rids({ disposition: "PENDING", from: at(20), to: at(20) })).toEqual([102]);
    expect(await rids({ disposition: "WASTED" })).toEqual([]);
    expect(await rids({ limit: 1, offset: 1 })).toEqual([101]);
  });

  it("rejects a repeated Correction ID and returns the first snapshot from insertVolumeAuditOnce (Req 38.8)", async () => {
    const repo = getRepo();
    const id = "22222222-2222-2222-2222-222222222222";
    const first = await repo.insertVolumeAuditOnce({ ...audit(id), resultSnapshot: { v: 1 } });
    const again = await repo.insertVolumeAuditOnce({ ...audit(id), resultSnapshot: { v: 2 } });
    expect(first.inserted).toBe(true);
    expect(again.inserted).toBe(false);
    expect(again.entry.resultSnapshot).toEqual({ v: 1 });
    await expect(repo.insertVolumeAudit(audit(id))).rejects.toBeInstanceOf(UniqueViolationError);
    expect((await repo.findVolumeAuditByCorrectionId(id))?.ticketId).toBe(1);
  });

  it("lists the Volume Audit Entries of one ticket in ascending time order (Req 40.3)", async () => {
    const repo = getRepo();
    const at = (min: number) => new Date(T.getTime() + min * 60_000);
    await repo.insertVolumeAudit({ ...audit("aaaaaaaa-0000-4000-8000-000000000002"), ticketId: 771, at: at(5) });
    await repo.insertVolumeAudit({ ...audit("aaaaaaaa-0000-4000-8000-000000000001"), ticketId: 771, at: at(1) });
    await repo.insertVolumeAudit({ ...audit("aaaaaaaa-0000-4000-8000-000000000003"), ticketId: 772, at: at(2) });
    expect((await repo.listVolumeAudit(771)).map((a) => a.correctionId)).toEqual([
      "aaaaaaaa-0000-4000-8000-000000000001", "aaaaaaaa-0000-4000-8000-000000000002",
    ]);
    expect(await repo.listVolumeAudit(773)).toEqual([]);
  });

  it("stores append-only tonnage corrections, unique by Correction ID, and updates the log entry (Req 30.7, 30.11, 30.12)", async () => {
    const repo = getRepo();
    const id = await repo.insertTonnageLog({
      dumpFrameId: "contract-dump-1", callSign: "DUMP-01", sourceCode: 1, destCode: 2, aggregate: "QUARTZITE", tonnageTenths: 200,
      tonnageSource: "ESTIMATED", scaleTicket: null, ts: T, lat: 10, lon: -61, loadedFrameId: null,
    } as Parameters<Repo["insertTonnageLog"]>[0]);
    expect((await repo.lockTonnageLog(id))?.id).toBe(id);
    expect(await repo.lockTonnageLog(id + 100)).toBeUndefined();
    await repo.updateTonnageLog(id, { tonnageTenths: 250, tonnageSource: "ENTERED", corrected: true });
    expect(await repo.getTonnageLog(id)).toMatchObject({ tonnageTenths: 250, tonnageSource: "ENTERED", corrected: true });

    const c = (correctionId: string, at: Date, n: number) => ({
      correctionId, tonnageLogId: id, dispatcher: "d", correctedAt: at, oldTenths: 200, newTenths: n, resultSnapshot: { v: n },
    });
    const later = new Date(T.getTime() + 1000);
    await repo.insertTonnageCorrection(c("c-2", later, 260));
    await repo.insertTonnageCorrection(c("c-1", T, 250));
    await expect(repo.insertTonnageCorrection(c("c-1", T, 1))).rejects.toBeInstanceOf(UniqueViolationError);
    expect((await repo.findTonnageCorrectionByCorrectionId("c-1"))?.newTenths).toBe(250);
    expect(await repo.findTonnageCorrectionByCorrectionId("nope")).toBeUndefined();
    expect((await repo.listTonnageCorrections(id)).map((r) => r.correctionId)).toEqual(["c-1", "c-2"]);
  });

  it("records unchanged Correction IDs once, with kind, target and snapshot (Req 30.7, 30.8, 38.4, 38.5)", async () => {
    const repo = getRepo();
    const rec = (correctionId: string, kind: "TONNAGE" | "VOLUME", targetId: number, v: number) =>
      ({ correctionId, kind, targetId, resultSnapshot: { v }, recordedAt: T });
    expect(await repo.findCorrectionId("u-1")).toBeUndefined();
    await repo.insertCorrectionId(rec("u-1", "TONNAGE", 7, 1));
    await repo.insertCorrectionId(rec("u-2", "VOLUME", 9, 2));
    await expect(repo.insertCorrectionId(rec("u-1", "VOLUME", 9, 3))).rejects.toBeInstanceOf(UniqueViolationError);
    expect(await repo.findCorrectionId("u-1")).toMatchObject({ kind: "TONNAGE", targetId: 7, resultSnapshot: { v: 1 } });
    expect(await repo.findCorrectionId("u-2")).toMatchObject({ kind: "VOLUME", targetId: 9, recordedAt: T });
  });

  it("keeps (ticket ID, revision) unique and never regresses ticket status (Req 14.5, 36.2)", async () => {
    const repo = getRepo();
    await repo.insertTicket(ticket(5, 1));
    await repo.insertTicket(ticket(5, 2));
    await expect(repo.insertTicket(ticket(5, 2))).rejects.toBeDefined();
    expect((await repo.getTicketLatest(5))?.revision).toBe(2);
    expect(await repo.setTicketStatusForward(5, "COMPLETED")).toBe(true);
    expect(await repo.setTicketStatusForward(5, "ACKNOWLEDGED")).toBe(false);
    expect((await repo.getTicketLatest(5))?.ticketStatus).toBe("COMPLETED");
  });

  it("lists ticket revisions and latest revisions and assigns the next Ticket ID (Req 31.1, 31.12)", async () => {
    const repo = getRepo();
    const before = await repo.nextTicketId();
    const id = before + 1000;
    await repo.insertTicket(ticket(id, 1));
    await repo.insertTicket(ticket(id, 2));
    await repo.insertTicket(ticket(id + 1, 1));
    expect((await repo.listTicketRevisions(id)).map((t) => t.revision)).toEqual([1, 2]);
    const latest = (await repo.listTicketsLatest()).filter((t) => t.ticketId >= id);
    expect(latest.map((t) => [t.ticketId, t.revision])).toEqual([[id, 2], [id + 1, 1]]);
    expect(await repo.nextTicketId()).toBe(id + 2);
  });

  it("cancels only ACTIVE hydration timers and advances downlink counters", async () => {
    const repo = getRepo();
    await repo.startHydration({ callSign: "RM1", startedAt: T, expiresAt: T, warnAt: T, ticketId: null, warningEmitted: false, state: "ACTIVE" });
    await repo.cancelHydration("RM1");
    expect((await repo.getHydration("RM1"))?.state).toBe("CANCELLED");
    await repo.updateHydration("RM1", { state: "EXPIRED" });
    await repo.cancelHydration("RM1");
    expect((await repo.getHydration("RM1"))?.state).toBe("EXPIRED");
    expect(await repo.nextDownlinkSeq("RM1")).toBe(0);
    expect(await repo.nextDownlinkSeq("RM1")).toBe(1);
  });

  it("updates delivery attempts and lists pending retries of latest revisions (Req 31.16)", async () => {
    const repo = getRepo();
    const id = (await repo.nextTicketId()) + 2000;
    await repo.insertTicket({ ...ticket(id, 1), nextRetryAt: T });
    await repo.insertTicket({ ...ticket(id, 2), nextRetryAt: T });
    await repo.insertTicket({ ...ticket(id + 1, 1), nextRetryAt: T, deliveryState: "DELIVERED" });
    await repo.insertTicket(ticket(id + 2, 1));
    const attemptId = await repo.insertDeliveryAttempt({ ticketId: id, revision: 2, attemptNo: 1, transport: "VHF", startedAt: T, result: "TX_PENDING" });
    const end = new Date(T.getTime() + 5000);
    await repo.updateDeliveryAttempt(attemptId, { result: "SENT", endedAt: end });
    await repo.updateDeliveryAttempt(attemptId + 9999, { result: "SENT" }); // unknown id is ignored
    const [a] = await repo.listDeliveryAttempts(id, 2);
    expect([a.result, a.endedAt]).toEqual(["SENT", end]);
    const pending = (await repo.listPendingRetries()).filter((t) => t.ticketId >= id);
    expect(pending.map((t) => [t.ticketId, t.revision])).toEqual([[id, 2]]);
    await repo.clearTicketRetries(id);
    expect((await repo.listPendingRetries()).filter((t) => t.ticketId >= id)).toEqual([]);
  });

  it("appends event log rows and lists them by id, optionally by kind (Req 32.14)", async () => {
    // Sibling of the repo-contract rows: the Drizzle run shares a database, so compare only rows added here.
    const repo = getRepo();
    const a = await repo.insertEventLog({ kind: "ACK_REJECTED", detail: { reason: "UNKNOWN_TICKET", ticketId: 7 }, at: T });
    const b = await repo.insertEventLog({ kind: "CORRUPT_FRAME", detail: null, at: T });
    const c = await repo.insertEventLog({ kind: "ACK_REJECTED", detail: { reason: "WRONG_CALL_SIGN" }, at: T });
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
    const rejected = (await repo.listEventLog("ACK_REJECTED")).filter((r) => r.id >= a);
    expect(rejected.map((r) => r.id)).toEqual([a, c]);
    expect(rejected[0].detail).toEqual({ reason: "UNKNOWN_TICKET", ticketId: 7 });
    expect((await repo.listEventLog()).filter((r) => r.id >= a).map((r) => r.kind)).toEqual(["ACK_REJECTED", "CORRUPT_FRAME", "ACK_REJECTED"]);
  });

  it("lists only ACTIVE hydration timers by call sign (Req 11.7)", async () => {
    const repo = getRepo();
    const base = { startedAt: T, expiresAt: T, warnAt: T, ticketId: null, warningEmitted: false };
    await repo.startHydration({ ...base, callSign: "RM3", state: "ACTIVE" });
    await repo.startHydration({ ...base, callSign: "RM1", state: "ACTIVE" });
    await repo.startHydration({ ...base, callSign: "RM2", state: "ACTIVE" });
    await repo.cancelHydration("RM2");
    expect((await repo.listActiveHydration()).map((t) => t.callSign)).toEqual(["RM1", "RM3"]);
  });

  it("deletes only positions older than the cutoff and lists trucks (Req 28.6, 28.8)", async () => {
    const repo = getRepo();
    const at = (d: number) => new Date(T.getTime() + d * 86_400_000);
    await repo.insertPosition({ ...position("P-old", "RADIO"), frameTs: at(0) });
    await repo.insertPosition({ ...position("P-edge", "RADIO"), frameTs: at(5) });
    await repo.insertPosition({ ...position("P-new", "RADIO"), frameTs: at(9) });
    expect(await repo.deletePositionsBefore(at(5))).toBe(1);
    expect(await repo.getLatestPosition("DT1")).toMatchObject({ frameId: "P-new" });
    expect((await repo.insertPosition({ ...position("P-old", "RADIO"), frameTs: at(0) })).inserted).toBe(true);
    await repo.upsertTruck({ callSign: "DT1", vehicleClass: "DUMP" });
    expect((await repo.listTrucks()).map((t) => t.callSign)).toEqual(["DT1"]);
  });

  it("lists positions of one call sign newest first within an inclusive range, paged (Req 28.10)", async () => {
    const repo = getRepo();
    const at = (m: number) => new Date(T.getTime() + m * 60_000);
    for (const m of [0, 1, 2, 3]) await repo.insertPosition({ ...position(`L${m}`, "RADIO"), frameTs: at(m) });
    await repo.insertPosition({ ...position("OTHER", "RADIO"), callSign: "DT2", frameTs: at(1) });
    const all = await repo.listPositions({ callSign: "DT1", limit: 10, offset: 0 });
    expect(all.map((p) => p.frameId)).toEqual(["L3", "L2", "L1", "L0"]);
    const ranged = await repo.listPositions({ callSign: "DT1", from: at(1), to: at(2), limit: 10, offset: 0 });
    expect(ranged.map((p) => p.frameId)).toEqual(["L2", "L1"]);
    expect((await repo.listPositions({ callSign: "DT1", limit: 2, offset: 1 })).map((p) => p.frameId)).toEqual(["L2", "L1"]);
  });

  it("lists every inventory row by plant then aggregate (Req 21.5)", async () => {
    const repo = getRepo();
    await repo.addInventory("CONCRETE_PLANT_2", "QUARTZITE", 30, T);
    await repo.addInventory("CONCRETE_PLANT_1", "LIMESTONE", 20, T);
    await repo.addInventory("CONCRETE_PLANT_1", "QUARTZITE", 10, T);
    expect((await repo.listInventory()).map((r) => [r.plantCode, r.aggregate, r.levelTenths])).toEqual([
      ["CONCRETE_PLANT_1", "LIMESTONE", 20], ["CONCRETE_PLANT_1", "QUARTZITE", 10], ["CONCRETE_PLANT_2", "QUARTZITE", 30],
    ]);
  });

  it("reports a duplicate frame transaction and leaves no side effects (Req 14.7)", async () => {
    const repo = getRepo();
    await repo.insertFrame(frame("C4", "RADIO"));
    await expect(repo.transaction(async (r) => {
      await r.addInventory("CONCRETE_PLANT_2", "QUARTZITE", 50, T);
      const f = await r.insertFrame(frame("C4", "INTERNET"));
      if (!f.inserted) throw new DuplicateFrameSignal();
    })).rejects.toBeInstanceOf(DuplicateFrameSignal);
    expect(await repo.getInventory("CONCRETE_PLANT_2", "QUARTZITE")).toBeUndefined();
    expect((await repo.getFrameByFrameId("C4"))?.dupCount).toBe(0);
  });
}

describe("AgentRepo contract: InMemoryRepo", () => {
  let repo: InMemoryRepo;
  beforeEach(() => { repo = new InMemoryRepo(); });
  contract(() => repo);
});

const url = process.env.MYSQL_TEST_URL;

describe.skipIf(!url)("AgentRepo contract: DrizzleRepo (MySQL)", () => {
  let pool: mysql.Pool;
  let repo: DrizzleRepo;
  let dropScratch: () => Promise<void>;

  beforeAll(async () => {
    const scratch = await createScratchDb(url!);
    dropScratch = scratch.drop;
    pool = mysql.createPool({ uri: scratch.url, timezone: "Z", charset: "utf8mb4" });
    pool.pool.on("connection", (c) => { c.query("SET time_zone = '+00:00'"); });
    await runMigrations(pool, path.resolve(process.cwd(), "drizzle"));
    repo = DrizzleRepo.fromPool(pool);
  });

  beforeEach(async () => {
    const [rows] = await pool.query("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name NOT LIKE '\\_\\_%'");
    const conn = await pool.getConnection();
    try {
      await conn.query("SET FOREIGN_KEY_CHECKS = 0");
      for (const r of rows as { t: string }[]) await conn.query(`TRUNCATE TABLE \`${r.t}\``);
      await conn.query("SET FOREIGN_KEY_CHECKS = 1");
    } finally { conn.release(); }
  }, 20_000); // truncating every table can exceed the 10 s hook default while other workers run

  afterAll(async () => { await pool?.end(); await dropScratch?.(); });

  contract(() => repo);
});
