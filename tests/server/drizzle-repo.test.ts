import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import fc from "fast-check";
import mysql from "mysql2/promise";
import path from "node:path";
import {
  DrizzleRepo, DuplicateFrameSignal, duplicateKeyName, isDeadlockError, withDeadlockRetry,
} from "../../src/server/db/drizzle-repo";
import { buildPrivilegeStatements } from "../../src/server/db/privileges";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { UniqueViolationError } from "../../src/server/db/agent-repo";
import { runMigrations } from "../../src/server/db/migrate";
import { createScratchDb } from "./mysql-scratch";

const T = new Date("2025-01-01T00:00:00.000Z");

describe("deadlock retry", () => {
  const deadlock = Object.assign(new Error("deadlock"), { code: "ER_LOCK_DEADLOCK", errno: 1213 });

  it("recognises a deadlock wrapped as a cause", () => {
    expect(isDeadlockError(deadlock)).toBe(true);
    expect(isDeadlockError(new Error("Failed query", { cause: deadlock }))).toBe(true);
    expect(isDeadlockError(new Error("other"))).toBe(false);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("retries up to 3 times after the first attempt, then throws", async () => {
    let calls = 0;
    await expect(withDeadlockRetry(async () => { calls++; throw deadlock; }, 3, 0)).rejects.toBe(deadlock);
    expect(calls).toBe(4);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("returns the value once an attempt succeeds", async () => {
    let calls = 0;
    const v = await withDeadlockRetry(async () => { if (++calls < 3) throw deadlock; return "ok"; }, 3, 0);
    expect(v).toBe("ok");
    expect(calls).toBe(3);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("never retries a constraint error", async () => {
    let calls = 0;
    const dup = Object.assign(new Error("Duplicate entry '1' for key 'frames.uq_frames_frame_id'"), { code: "ER_DUP_ENTRY", errno: 1062 });
    await expect(withDeadlockRetry(async () => { calls++; throw dup; }, 3, 0)).rejects.toBe(dup);
    expect(calls).toBe(1);
    expect(duplicateKeyName(dup)).toBe("uq_frames_frame_id");
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("Feature: radio-kiro, deadlock retries never exceed 3 for any failure count", async () => {
    await fc.assert(fc.asyncProperty(fc.integer({ min: 0, max: 8 }), async (failures) => {
      let calls = 0;
      const run = withDeadlockRetry(async () => { if (++calls <= failures) throw deadlock; return calls; }, 3, 0);
      if (failures <= 3) await expect(run).resolves.toBe(failures + 1);
      else await expect(run).rejects.toBe(deadlock);
      expect(calls).toBe(Math.min(failures, 3) + 1);
    }), { numRuns: 100 });
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

describe("privilege statements (Req 14.6, 37.7, 38.4, 38.8)", () => {
  const stmts = buildPrivilegeStatements({ database: "ghostlink", user: "app", host: "localhost" });
  const forTable = (t: string) => stmts.filter((s) => s.includes(`\`${t}\``));

  it("grants only INSERT and SELECT on the audit tables", () => {
    for (const t of ["tonnage_corrections", "volume_audit"]) {
      expect(forTable(t)).toEqual([`GRANT SELECT, INSERT ON \`ghostlink\`.\`${t}\` TO 'app'@'localhost'`]);
    }
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("grants SELECT, INSERT, UPDATE without DELETE on pour and returned concrete tables", () => {
    for (const t of ["pour_records", "returned_concrete"]) {
      expect(forTable(t)).toEqual([`GRANT SELECT, INSERT, UPDATE ON \`ghostlink\`.\`${t}\` TO 'app'@'localhost'`]);
    }
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("never grants DELETE or a wildcard on a restricted table, and rejects unsafe names", () => {
    const restricted = ["tonnage_corrections", "volume_audit", "pour_records", "returned_concrete"];
    for (const s of stmts) {
      if (restricted.some((t) => s.includes(`\`${t}\``))) expect(s).not.toContain("DELETE");
      expect(s).not.toContain("*");
    }
    expect(() => buildPrivilegeStatements({ database: "x`; DROP", user: "app" })).toThrow();
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

describe("InMemoryRepo additions used by the DrizzleRepo contract", () => {
  it("insertVolumeAuditOnce returns the stored snapshot for a repeated Correction ID", async () => {
    const repo = new InMemoryRepo();
    const base = { ticketId: 1, actorKind: "DISPATCHER" as const, actor: "d", at: T, newPouredTenths: 1, newReturnedTenths: 0, newReasonCode: 0 };
    const first = await repo.insertVolumeAuditOnce({ ...base, correctionId: "c1", resultSnapshot: { a: 1 } });
    const again = await repo.insertVolumeAuditOnce({ ...base, correctionId: "c1", resultSnapshot: { a: 2 } });
    expect(first.inserted).toBe(true);
    expect(again.inserted).toBe(false);
    expect(again.entry.resultSnapshot).toEqual({ a: 1 });
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

// MySQL integration tests: run only when MYSQL_TEST_URL points at a dedicated, disposable database.
const url = process.env.MYSQL_TEST_URL;

describe.skipIf(!url)("DrizzleRepo against MySQL", () => {
  let pool: mysql.Pool;
  let repo: DrizzleRepo;
  let dropScratch: () => Promise<void>;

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
    await pool.query("SET FOREIGN_KEY_CHECKS = 0");
    for (const r of rows as { t: string }[]) await pool.query(`TRUNCATE TABLE \`${r.t}\``);
    await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  }, 20_000); // truncating every table can exceed the 10 s hook default while other workers run

  afterAll(async () => { await pool?.end(); await dropScratch?.(); });

  it("treats a repeated Frame ID as a duplicate and keeps the first Channel", async () => {
    const a = await repo.insertFrame(frame("F1", "RADIO"));
    const b = await repo.insertFrame(frame("F1", "INTERNET"));
    expect(a.inserted).toBe(true);
    expect(b).toEqual({ inserted: false, id: a.id });
    const row = await repo.getFrameByFrameId("F1");
    expect(row?.channel).toBe("RADIO");
    expect(row?.dupCount).toBe(1);
    const p1 = await repo.insertPosition(position("F1", "RADIO"));
    expect((await repo.insertPosition(position("F1", "INTERNET"))).inserted).toBe(false);
    expect(p1.inserted).toBe(true);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("rolls back a duplicate frame transaction and every write in it", async () => {
    await repo.insertFrame(frame("F2", "RADIO"));
    const res = await repo.runFrameTransaction(async (r) => {
      await r.addInventory("CONCRETE_PLANT_1", "QUARTZITE", 50, T);
      const f = await r.insertFrame(frame("F2", "INTERNET"));
      if (!f.inserted) throw new DuplicateFrameSignal();
    });
    expect(res).toEqual({ duplicate: true });
    expect(await repo.getInventory("CONCRETE_PLANT_1", "QUARTZITE")).toBeUndefined();
    expect((await repo.getFrameByFrameId("F2"))?.dupCount).toBe(0);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("rolls back all writes when the transaction throws", async () => {
    await expect(repo.transaction(async (r) => {
      await r.insertFrame(frame("F3", "RADIO"));
      await r.upsertPour({ ticketId: 7, at: T, callSign: "RM1", orderedTenths: 60 });
      throw new Error("boom");
    })).rejects.toThrow("boom");
    expect(await repo.getFrameByFrameId("F3")).toBeUndefined();
    expect(await repo.getPour(7)).toBeUndefined();
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("upserts pour records, returned concrete and site demurrage once per Ticket ID", async () => {
    await repo.upsertPour({ ticketId: 9, at: T, ticketRevision: 1, callSign: "RM1", orderedTenths: 60 });
    const later = new Date(T.getTime() + 60_000);
    const pour = await repo.upsertPour({ ticketId: 9, at: later, pouredTenths: 55, corrected: true });
    expect(pour.pouredTenths).toBe(55);
    expect(pour.orderedTenths).toBe(60);
    expect(pour.createdAt).toEqual(T);
    expect(pour.updatedAt).toEqual(later);

    await repo.upsertReturnedConcrete({ ticketId: 9, plantCode: "UNASSIGNED", volumeTenths: 5, reasonCode: 1, returnedAt: T });
    const rc = await repo.upsertReturnedConcrete({ ticketId: 9, volumeTenths: 8 });
    expect(rc.volumeTenths).toBe(8);
    expect(rc.disposition).toBe("PENDING");

    const site = { ticketId: 9, at: T, callSign: "RM1", loadingSite: "J", freeMinutes: 30, waitSeconds: 2400, excessMinutes: 10, chargeCents: 500 };
    await repo.upsertSiteDemurrage(site);
    await repo.upsertSiteDemurrage({ ...site, at: later, chargeCents: 900 });
    const rows = (await repo.listDemurrage()).filter((r) => r.kind === "SITE");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.chargeCents).toBe(900);
    expect(rows[0]!.createdAt).toEqual(T);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("returns the stored result snapshot for a repeated Correction ID", async () => {
    const base = { ticketId: 1, actorKind: "DISPATCHER" as const, actor: "d", at: T, newPouredTenths: 1, newReturnedTenths: 0, newReasonCode: 0 };
    const first = await repo.insertVolumeAuditOnce({ ...base, correctionId: "11111111-1111-1111-1111-111111111111", resultSnapshot: { v: 1 } });
    const again = await repo.insertVolumeAuditOnce({ ...base, correctionId: "11111111-1111-1111-1111-111111111111", resultSnapshot: { v: 2 } });
    expect(first.inserted).toBe(true);
    expect(again.inserted).toBe(false);
    expect(again.entry.resultSnapshot).toEqual({ v: 1 });
    await expect(repo.insertVolumeAudit({ ...base, correctionId: "11111111-1111-1111-1111-111111111111" })).rejects.toBeInstanceOf(UniqueViolationError);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("locks the latest ticket revision and the Pour Record, and moves ticket status forward only", async () => {
    await repo.insertTicket(ticket(5, 1));
    await repo.insertTicket(ticket(5, 2));
    await repo.upsertPour({ ticketId: 5, at: T, ticketRevision: 2, callSign: "RM1", orderedTenths: 60 });
    await repo.transaction(async (r) => {
      expect((await (r as DrizzleRepo).lockTicketLatest(5))?.revision).toBe(2);
      expect((await r.lockPour(5))?.ticketId).toBe(5);
      expect(await r.setTicketStatusForward(5, "COMPLETED")).toBe(true);
      expect(await r.setTicketStatusForward(5, "ACKNOWLEDGED")).toBe(false);
    });
    expect((await repo.getTicketLatest(5))?.ticketStatus).toBe("COMPLETED");
    expect((await repo.getTicketRevision(5, 1))?.ticketStatus).toBe("SENT");
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("restores state on startup", async () => {
    await repo.upsertTruck({ callSign: "DT1", vehicleClass: "DUMP" });
    await repo.addInventory("CONCRETE_PLANT_1", "LIMESTONE", 70, T);
    await repo.insertTicket(ticket(6));
    await repo.upsertPour({ ticketId: 6, at: T, ticketRevision: 1, callSign: "RM1", orderedTenths: 60 });
    expect(await repo.nextDownlinkSeq("RM1")).toBe(0);
    expect(await repo.nextDownlinkSeq("RM1")).toBe(1);
    const s = await repo.restoreState();
    expect(s.trucks.map((t) => t.callSign)).toEqual(["DT1"]);
    expect(s.inventory[0]?.levelTenths).toBe(70);
    expect(s.pendingTickets.map((t) => t.ticketId)).toEqual([6]);
    expect(s.openPours.map((p) => p.ticketId)).toEqual([6]);
    expect(s.downlinkCounters).toEqual([{ callSign: "RM1", nextSeq: 2 }]);
  }, 30_000); // property run; parallel load can exceed the 5 s default
});
