import { describe, it, expect, beforeAll, afterAll } from "vitest";
import mysql from "mysql2/promise";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { runMigrations } from "../../src/server/db/migrate";
import { DrizzleRepo } from "../../src/server/db/drizzle-repo";
import {
  APPEND_ONLY_TABLES, NO_DELETE_TABLES, FULL_ACCESS_TABLES, buildPrivilegeStatements,
} from "../../src/server/db/privileges";

/**
 * MySQL integration checks (Req 14.2, 14.3, 14.5, 14.6, 14.7, 14.9, 30.11, 36.15, 37.7, 38.8).
 * Skipped unless `MYSQL_TEST_URL` is set. The URL's user needs CREATE/DROP DATABASE, and CREATE USER plus
 * GRANT OPTION for the privilege check. Every check works in its own scratch database, named from the URL's
 * database plus a random suffix, and drops it afterwards. Never point this at a real database.
 */

const url = process.env.MYSQL_TEST_URL;
const T = "2025-01-01 00:00:00.000";
const DRIZZLE_DIR = path.resolve(process.cwd(), "drizzle");
const ALL_TABLES = [...FULL_ACCESS_TABLES, ...NO_DELETE_TABLES, ...APPEND_ONLY_TABLES];

const suffix = () => crypto.randomBytes(4).toString("hex");

function scratchUrl(base: string, db: string): string {
  const u = new URL(base);
  u.pathname = `/${db}`;
  return u.toString();
}

function baseDbName(base: string): string {
  return decodeURIComponent(new URL(base).pathname.replace(/^\//, "")) || "ghostlink_test";
}

async function openPool(uri: string): Promise<mysql.Pool> {
  const pool = mysql.createPool({ uri, timezone: "Z", charset: "utf8mb4", multipleStatements: false });
  pool.pool.on("connection", (c) => { c.query("SET time_zone = '+00:00'"); });
  return pool;
}

/** Reads a drizzle-kit migration file as individual statements. */
function migrationStatements(file: string): string[] {
  return fs.readFileSync(path.join(DRIZZLE_DIR, file), "utf8")
    .split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean);
}

async function applyFile(pool: mysql.Pool, file: string): Promise<void> {
  for (const s of migrationStatements(file)) await pool.query(s);
}

async function errorOf(p: Promise<unknown>): Promise<{ code?: string; errno?: number } | undefined> {
  try { await p; return undefined; } catch (e) { return e as { code?: string; errno?: number }; }
}

describe.skipIf(!url)("MySQL schema and migrations", () => {
  let admin: mysql.Pool;
  let dbName: string;
  let pool: mysql.Pool;
  const scratchDbs: string[] = [];

  async function newScratchDb(): Promise<string> {
    const name = `${baseDbName(url!)}_${suffix()}`.slice(0, 60);
    await admin.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    scratchDbs.push(name);
    return name;
  }

  beforeAll(async () => {
    admin = await openPool(url!);
    dbName = await newScratchDb();
    pool = await openPool(scratchUrl(url!, dbName));
    // Req 14.5: migrations apply to an empty database
    await runMigrations(pool, DRIZZLE_DIR);
  });

  afterAll(async () => {
    await pool?.end();
    for (const n of scratchDbs) await admin.query(`DROP DATABASE IF EXISTS \`${n}\``);
    await admin?.end();
  });

  describe("schema (Req 14.2, 14.3, 14.5)", () => {
    it("creates every application table", async () => {
      const [rows] = await pool.query("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ?", [dbName]);
      const names = (rows as { t: string }[]).map((r) => r.t);
      for (const t of ALL_TABLES) expect(names).toContain(t);
    });

    it("uses InnoDB and utf8mb4 on every table", async () => {
      const [rows] = await pool.query(
        "SELECT table_name AS t, engine AS e, table_collation AS c FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE'",
        [dbName],
      );
      expect((rows as unknown[]).length).toBeGreaterThanOrEqual(ALL_TABLES.length);
      for (const r of rows as { t: string; e: string; c: string }[]) {
        expect(r.e, r.t).toBe("InnoDB");
        expect(r.c, r.t).toMatch(/^utf8mb4_/);
      }
    });

    it("stores every timestamp as DATETIME(3) and uses no other temporal type", async () => {
      const [rows] = await pool.query(
        `SELECT table_name AS t, column_name AS c, data_type AS d, datetime_precision AS p
           FROM information_schema.columns
          WHERE table_schema = ? AND data_type IN ('datetime','timestamp','date','time','year')`,
        [dbName],
      );
      const cols = rows as { t: string; c: string; d: string; p: number }[];
      expect(cols.length).toBeGreaterThan(0);
      for (const c of cols) {
        expect(c.d, `${c.t}.${c.c}`).toBe("datetime");
        expect(Number(c.p), `${c.t}.${c.c}`).toBe(3);
      }
      const tablesWithTime = new Set(cols.map((c) => c.t));
      for (const t of ALL_TABLES.filter((x) => x !== "ticket_downlink_counters")) expect(tablesWithTime.has(t), t).toBe(true);
    });

    it("re-applying migrations to a migrated database changes nothing", async () => {
      await expect(runMigrations(pool, DRIZZLE_DIR)).resolves.toBeUndefined();
    });
  });

  describe("unique frame_id and ON DUPLICATE KEY row counts (Req 14.6, 14.7)", () => {
    const upsert = `INSERT INTO frames (frame_id, call_sign, status, source_code, dest_code, lat, lon, seq, frame_ts, channel, received_at, raw)
                    VALUES (?, 'DT1', 160, 1, 2, 10.5, -61.4, 1, ?, ?, ?, ?)
                    ON DUPLICATE KEY UPDATE dup_count = dup_count + 1`;

    it("reports affectedRows 1 for a new frame and 2 for a duplicate, leaving one row", async () => {
      const [a] = await pool.query(upsert, ["U1", T, "RADIO", T, Buffer.from([1])]);
      const [b] = await pool.query(upsert, ["U1", T, "INTERNET", T, Buffer.from([1])]);
      expect((a as mysql.ResultSetHeader).affectedRows).toBe(1);
      expect((b as mysql.ResultSetHeader).affectedRows).toBe(2);
      const [rows] = await pool.query("SELECT channel, dup_count FROM frames WHERE frame_id = 'U1'");
      expect(rows).toEqual([{ channel: "RADIO", dup_count: 1 }]);
    });

    it("rejects a plain second INSERT with the same frame_id and the same position frame_id", async () => {
      const ins = "INSERT INTO frames (frame_id, call_sign, status, source_code, dest_code, lat, lon, seq, frame_ts, channel, received_at, raw) VALUES ('U2','DT1',160,1,2,0,0,1,?,'RADIO',?,?)";
      await pool.query(ins, [T, T, Buffer.from([1])]);
      expect((await errorOf(pool.query(ins, [T, T, Buffer.from([1])])))?.code).toBe("ER_DUP_ENTRY");
      const pos = "INSERT INTO positions (frame_id, call_sign, lat, lon, speed_kmh, heading_deg, last_status, source_code, dest_code, frame_ts, channel, received_at) VALUES ('U2','DT1',0,0,0,0,193,1,2,?,'RADIO',?)";
      await pool.query(pos, [T, T]);
      expect((await errorOf(pool.query(pos, [T, T])))?.code).toBe("ER_DUP_ENTRY");
      const [rows] = await pool.query("SELECT COUNT(*) AS n FROM frames WHERE frame_id = 'U2'");
      expect((rows as { n: number }[])[0]!.n).toBe(1);
    });
  });

  describe("rollback with a forced failure (Req 14.9)", () => {
    it("leaves no frame, inventory or pour row after a failing transaction", async () => {
      const repo = DrizzleRepo.fromPool(pool);
      const frame = {
        frameId: "R1", callSign: "DT1", status: 0xa0, sourceCode: 1, destCode: 2, lat: 0, lon: 0, seq: 1,
        frameTs: new Date("2025-01-01T00:00:00.000Z"), channel: "RADIO" as const, receivedAt: new Date("2025-01-01T00:00:00.000Z"),
        raw: Buffer.from([1]),
      };
      await expect(repo.transaction(async (r) => {
        await r.insertFrame(frame);
        await r.addInventory("CONCRETE_PLANT_1", "QUARTZITE", 10, frame.receivedAt);
        await r.upsertPour({ ticketId: 4001, at: frame.receivedAt, callSign: "RM1", orderedTenths: 60 });
        throw new Error("forced failure");
      })).rejects.toThrow("forced failure");
      for (const [sql, args] of [
        ["SELECT COUNT(*) AS n FROM frames WHERE frame_id = ?", ["R1"]],
        ["SELECT COUNT(*) AS n FROM inventory", []],
        ["SELECT COUNT(*) AS n FROM pour_records WHERE ticket_id = ?", [4001]],
      ] as [string, unknown[]][]) {
        const [rows] = await pool.query(sql, args);
        expect((rows as { n: number }[])[0]!.n, sql).toBe(0);
      }
    });

    it("rolls back an earlier write when a later statement hits a unique key", async () => {
      const repo = DrizzleRepo.fromPool(pool);
      const at = new Date("2025-01-01T00:00:00.000Z");
      const audit = { ticketId: 1, actorKind: "DISPATCHER" as const, actor: "d", at, newPouredTenths: 1, newReturnedTenths: 0, newReasonCode: 0 };
      await repo.insertVolumeAudit({ ...audit, correctionId: "33333333-3333-3333-3333-333333333333" });
      await expect(repo.transaction(async (r) => {
        await r.upsertPour({ ticketId: 4002, at, callSign: "RM1", orderedTenths: 60 });
        await r.insertVolumeAudit({ ...audit, correctionId: "33333333-3333-3333-3333-333333333333" });
      })).rejects.toBeDefined();
      const [rows] = await pool.query("SELECT COUNT(*) AS n FROM pour_records WHERE ticket_id = 4002");
      expect((rows as { n: number }[])[0]!.n).toBe(0);
    });
  });

  describe("unique keys added by the pour and returned concrete migration (Req 30.11, 36.15, 37.7, 38.8)", () => {
    it("rejects a second pour_records or returned_concrete row for one ticket and a repeated correction_id", async () => {
      const pour = "INSERT INTO pour_records (ticket_id, ticket_revision, call_sign, ordered_tenths, created_at, updated_at) VALUES (5001, 1, 'RM1', 60, ?, ?)";
      await pool.query(pour, [T, T]);
      expect((await errorOf(pool.query(pour, [T, T])))?.code).toBe("ER_DUP_ENTRY");

      const ret = "INSERT INTO returned_concrete (ticket_id, plant_code, volume_tenths, reason_code, returned_at) VALUES (5001, 'UNASSIGNED', 5, 1, ?)";
      await pool.query(ret, [T]);
      expect((await errorOf(pool.query(ret, [T])))?.code).toBe("ER_DUP_ENTRY");

      const aud = "INSERT INTO volume_audit (correction_id, ticket_id, actor_kind, actor, at, new_poured_tenths, new_returned_tenths, new_reason_code) VALUES ('44444444-4444-4444-4444-444444444444', 5001, 'DISPATCHER', 'd', ?, 1, 0, 0)";
      await pool.query(aud, [T]);
      expect((await errorOf(pool.query(aud, [T])))?.code).toBe("ER_DUP_ENTRY");
    });

    it("allows many volume_audit rows without a correction_id", async () => {
      const aud = "INSERT INTO volume_audit (correction_id, ticket_id, actor_kind, actor, at, new_poured_tenths, new_returned_tenths, new_reason_code) VALUES (NULL, 5002, 'DRIVER', 'RM1', ?, 1, 0, 0)";
      await pool.query(aud, [T]);
      await pool.query(aud, [T]);
      const [rows] = await pool.query("SELECT COUNT(*) AS n FROM volume_audit WHERE ticket_id = 5002");
      expect((rows as { n: number }[])[0]!.n).toBe(2);
    });
  });

  describe("migration 0001 on a database that already holds data (Req 14.5, 30.11)", () => {
    let mig: mysql.Pool;

    beforeAll(async () => {
      const name = await newScratchDb();
      mig = await openPool(scratchUrl(url!, name));
      await applyFile(mig, "0000_base.sql");
      await mig.query(
        `INSERT INTO frames (frame_id, call_sign, status, source_code, dest_code, lat, lon, seq, frame_ts, channel, received_at, raw)
         VALUES ('M1','DT1',160,1,2,0,0,1,?, 'RADIO', ?, ?)`, [T, T, Buffer.from([1])],
      );
      await mig.query(
        `INSERT INTO tickets (ticket_id, revision, action, call_sign, customer, job_site, site_lat, site_lon, mix_design, volume_tenths, batch_time, ticket_status, delivery_state, created_at)
         VALUES (900, 1, 'ISSUE', 'RM1', 'c', 'j', 10, -61, 'M25', 60, ?, 'SENT', 'PENDING', ?)`, [T, T],
      );
      await mig.query(
        `INSERT INTO demurrage_events (frame_id, call_sign, loading_site, free_minutes, wait_seconds, excess_minutes, charge_cents, created_at)
         VALUES ('M1','DT1','QUARRY_1',30,2400,10,500,?), ('M2','DT2','QUARRY_1',30,2400,10,700,?)`, [T, T],
      );
      await mig.query(
        `INSERT INTO alerts (type, status, call_sign, frame_id, created_at) VALUES ('LOW_STOCK','ACTIVE','DT1','M1',?)`, [T],
      );
      await applyFile(mig, "0001_pour_returned_concrete.sql");
    });

    afterAll(async () => { await mig?.end(); });

    it("keeps the existing frames, tickets, demurrage events and alerts", async () => {
      for (const [table, n] of [["frames", 1], ["tickets", 1], ["demurrage_events", 2], ["alerts", 1]] as const) {
        const [rows] = await mig.query(`SELECT COUNT(*) AS n FROM \`${table}\``);
        expect((rows as { n: number }[])[0]!.n, table).toBe(n);
      }
    });

    it("sets kind = 'LOADING' on every existing demurrage row", async () => {
      const [rows] = await mig.query("SELECT kind, ticket_id FROM demurrage_events");
      expect((rows as { kind: string; ticket_id: number | null }[]).map((r) => [r.kind, r.ticket_id])).toEqual([["LOADING", null], ["LOADING", null]]);
    });

    it("accepts the new VOLUME_REVIEW alert type and a NULL frame_id on demurrage", async () => {
      await mig.query("INSERT INTO alerts (type, status, ticket_id, created_at) VALUES ('VOLUME_REVIEW','ACTIVE',900,?)", [T]);
      await mig.query(
        `INSERT INTO demurrage_events (kind, frame_id, ticket_id, call_sign, loading_site, free_minutes, wait_seconds, excess_minutes, charge_cents, created_at)
         VALUES ('SITE', NULL, 900, 'RM1', 'J', 30, 2400, 10, 500, ?)`, [T],
      );
      const [rows] = await mig.query("SELECT COUNT(*) AS n FROM demurrage_events WHERE kind = 'SITE'");
      expect((rows as { n: number }[])[0]!.n).toBe(1);
    });

    it("enforces uq_pour_ticket, uq_returned_ticket and uq_volume_correction_id", async () => {
      const [idx] = await mig.query(
        "SELECT DISTINCT index_name AS i FROM information_schema.statistics WHERE table_schema = DATABASE() AND non_unique = 0",
      );
      const names = (idx as { i: string }[]).map((r) => r.i);
      for (const n of ["uq_pour_ticket", "uq_returned_ticket", "uq_volume_correction_id"]) expect(names).toContain(n);

      const pour = "INSERT INTO pour_records (ticket_id, ticket_revision, call_sign, ordered_tenths, created_at, updated_at) VALUES (900, 1, 'RM1', 60, ?, ?)";
      await mig.query(pour, [T, T]);
      expect((await errorOf(mig.query(pour, [T, T])))?.code).toBe("ER_DUP_ENTRY");
      const ret = "INSERT INTO returned_concrete (ticket_id, plant_code, volume_tenths, reason_code, returned_at) VALUES (900, 'UNASSIGNED', 5, 1, ?)";
      await mig.query(ret, [T]);
      expect((await errorOf(mig.query(ret, [T])))?.code).toBe("ER_DUP_ENTRY");
      const aud = "INSERT INTO volume_audit (correction_id, ticket_id, actor_kind, actor, at, new_poured_tenths, new_returned_tenths, new_reason_code) VALUES ('55555555-5555-5555-5555-555555555555', 900, 'DISPATCHER', 'd', ?, 1, 0, 0)";
      await mig.query(aud, [T]);
      expect((await errorOf(mig.query(aud, [T])))?.code).toBe("ER_DUP_ENTRY");
    });

    it("leaves tickets.batching_plant NULL for existing rows and accepts NULL and the five plant codes", async () => {
      const [before] = await mig.query("SELECT batching_plant AS b FROM tickets WHERE ticket_id = 900");
      expect((before as { b: string | null }[])[0]!.b).toBeNull();
      const plants = ["CONCRETE_PLANT_1", "CONCRETE_PLANT_2", "CONCRETE_PLANT_3", "CONCRETE_PLANT_4", "CONCRETE_PLANT_5"];
      const ins = `INSERT INTO tickets (ticket_id, revision, action, call_sign, customer, job_site, site_lat, site_lon, mix_design, volume_tenths, batch_time, ticket_status, delivery_state, created_at, batching_plant)
                   VALUES (?, 1, 'ISSUE', 'RM1', 'c', 'j', 10, -61, 'M25', 60, ?, 'SENT', 'PENDING', ?, ?)`;
      await mig.query(ins, [901, T, T, null]);
      for (const [i, p] of plants.entries()) await mig.query(ins, [910 + i, T, T, p]);
      const [rows] = await mig.query("SELECT batching_plant AS b FROM tickets WHERE ticket_id >= 910 ORDER BY ticket_id");
      expect((rows as { b: string }[]).map((r) => r.b)).toEqual(plants);
      expect((await errorOf(mig.query(ins, [920, T, T, "CONCRETE_PLANT_6"])))).toBeDefined();
    });
  });

  describe("privileges of the application user (Req 14.6, 37.7, 38.4, 38.8)", () => {
    let appPool: mysql.Pool | undefined;
    let appUser: string | undefined;
    let skipReason: string | undefined;

    beforeAll(async () => {
      const name = await newScratchDb();
      const scratch = await openPool(scratchUrl(url!, name));
      try {
        await runMigrations(scratch, DRIZZLE_DIR);
      } finally { await scratch.end(); }

      appUser = `gl_${suffix()}`;
      const password = crypto.randomBytes(12).toString("hex");
      try {
        await admin.query("CREATE USER ?@'%' IDENTIFIED BY ?", [appUser, password]);
        for (const s of buildPrivilegeStatements({ database: name, user: appUser, host: "%" })) await admin.query(s);
      } catch (e) {
        skipReason = `the test user cannot create users or grant privileges: ${(e as Error).message}`;
        return;
      }
      const u = new URL(url!);
      u.username = appUser;
      u.password = password;
      u.pathname = `/${name}`;
      appPool = await openPool(u.toString());
      const seed = [
        ["INSERT INTO tonnage_log (dump_frame_id, call_sign, source_code, dest_code, `aggregate`, tonnage_tenths, tonnage_source, lat, lon, ts) VALUES ('D1','DT1',1,2,'QUARTZITE',100,'ENTERED',0,0,?)", [T]],
        ["INSERT INTO tonnage_corrections (correction_id, tonnage_log_id, dispatcher, corrected_at, old_tenths, new_tenths, result_snapshot) VALUES ('66666666-6666-6666-6666-666666666666', 1, 'd', ?, 100, 90, '{}')", [T]],
        ["INSERT INTO volume_audit (correction_id, ticket_id, actor_kind, actor, at, new_poured_tenths, new_returned_tenths, new_reason_code) VALUES ('77777777-7777-7777-7777-777777777777', 1, 'DISPATCHER', 'd', ?, 1, 0, 0)", [T]],
        ["INSERT INTO pour_records (ticket_id, ticket_revision, call_sign, ordered_tenths, created_at, updated_at) VALUES (1, 1, 'RM1', 60, ?, ?)", [T, T]],
        ["INSERT INTO returned_concrete (ticket_id, plant_code, volume_tenths, reason_code, returned_at) VALUES (1, 'UNASSIGNED', 5, 1, ?)", [T]],
      ] as [string, unknown[]][];
      for (const [sql, args] of seed) await appPool.query(sql, args);
    });

    afterAll(async () => {
      await appPool?.end();
      if (appUser) await admin.query("DROP USER IF EXISTS ?@'%'", [appUser]).catch(() => undefined);
    });

    const DENIED = "ER_TABLEACCESS_DENIED_ERROR";

    it.each([
      ["tonnage_corrections", "UPDATE tonnage_corrections SET new_tenths = 1"],
      ["tonnage_corrections", "DELETE FROM tonnage_corrections"],
      ["volume_audit", "UPDATE volume_audit SET actor = 'x'"],
      ["volume_audit", "DELETE FROM volume_audit"],
      ["pour_records", "DELETE FROM pour_records"],
      ["returned_concrete", "DELETE FROM returned_concrete"],
    ])("rejects %s: %s", async (_table, sql) => {
      if (skipReason || !appPool) return void console.warn(`Skipped privilege check: ${skipReason}`);
      expect((await errorOf(appPool.query(sql)))?.code).toBe(DENIED);
    });

    it("still allows the operations the grants include", async () => {
      if (skipReason || !appPool) return void console.warn(`Skipped privilege check: ${skipReason}`);
      await appPool.query("UPDATE pour_records SET poured_tenths = 55 WHERE ticket_id = 1");
      await appPool.query("UPDATE returned_concrete SET volume_tenths = 4 WHERE ticket_id = 1");
      await appPool.query("DELETE FROM event_log");
      const [rows] = await appPool.query("SELECT COUNT(*) AS n FROM volume_audit");
      expect((rows as { n: number }[])[0]!.n).toBe(1);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// haul-cubic-yards migrations 0004 and 0005 (Req 9.1, 9.2, 9.3, 12.7)
// ---------------------------------------------------------------------------------------------------------------------

const MIGRATION_0004 = "0004_haul_dump_unrouted.sql";
const MIGRATION_0005 = "0005_haul_unit_cutover.sql";
const APPLIED_MIGRATIONS = ["0000_base", "0001_pour_returned_concrete", "0002_correction_ids", "0003_config_tables"];

function git(args: string[]): string | undefined {
  try {
    return execFileSync("git", args, { cwd: process.cwd(), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return undefined; // not a git checkout, or git is missing
  }
}

describe("haul-cubic-yards migrations, static checks (Req 9.1, 12.7)", () => {
  it("0004 is one ALTER of alerts.type that keeps every existing value and adds DUMP_UNROUTED, with no cfg_meta statement", () => {
    const sql = fs.readFileSync(path.join(DRIZZLE_DIR, MIGRATION_0004), "utf8");
    expect(sql).not.toMatch(/cfg_meta/i);
    const statements = migrationStatements(MIGRATION_0004);
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatch(/^ALTER TABLE `alerts` MODIFY COLUMN `type` enum\(/);
    const values = [...statements[0]!.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
    expect(values).toEqual([
      "LOW_STOCK", "HYDRATION_WARNING", "HYDRATION_EXPIRY", "TONNAGE_REVIEW", "VOLUME_REVIEW", "DUMP_UNROUTED",
    ]);
  });

  it("0005 only inserts: INSERT IGNORE for the cutover row, then one event_log entry", () => {
    const statements = migrationStatements(MIGRATION_0005);
    expect(statements).toHaveLength(2);
    expect(statements[0]).toMatch(/^INSERT IGNORE INTO `cfg_meta`/);
    expect(statements[0]).toContain("'haul_unit_cutover_at'");
    expect(statements[0]).toContain("UNIX_TIMESTAMP()");
    expect(statements[1]).toMatch(/^INSERT INTO `event_log`/);
    for (const s of statements) expect(s).not.toMatch(/\b(UPDATE|DELETE|REPLACE|DROP|ALTER|TRUNCATE)\b|ON DUPLICATE/i);
  });

  it("0000-0003 and their snapshots are unchanged from HEAD, and the journal only appends", () => {
    const files = APPLIED_MIGRATIONS.flatMap((n, i) => [
      `drizzle/${n}.sql`, `drizzle/meta/${String(i).padStart(4, "0")}_snapshot.json`,
    ]);
    const status = git(["status", "--porcelain", "--", ...files]);
    if (status === undefined) return void console.warn("Skipped HEAD comparison: git is not available");
    expect(status.trim(), "an applied migration file was edited").toBe("");
    // A committed HEAD has the files; a repository without them (shallow or fresh) cannot be compared.
    if (git(["cat-file", "-e", `HEAD:${files[0]}`]) === undefined) return void console.warn("Skipped HEAD comparison: HEAD has no migrations");

    const head = JSON.parse(git(["show", "HEAD:drizzle/meta/_journal.json"])!) as { entries: unknown[] };
    const now = JSON.parse(fs.readFileSync(path.join(DRIZZLE_DIR, "meta", "_journal.json"), "utf8")) as { entries: unknown[] };
    expect(now.entries.slice(0, head.entries.length)).toEqual(head.entries);
  });
});

describe.skipIf(!url)("haul-cubic-yards migrations 0004 and 0005 on MySQL (Req 9.1, 9.2, 9.3, 12.7)", () => {
  let admin: mysql.Pool;
  let pool: mysql.Pool;
  let dbName: string;

  const one = async <T>(sql: string, args: unknown[] = []): Promise<T> => {
    const [rows] = await pool.query(sql, args);
    return (rows as T[])[0]!;
  };

  beforeAll(async () => {
    admin = await openPool(url!);
    dbName = `${baseDbName(url!)}_haul_${suffix()}`.slice(0, 60);
    await admin.query(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    pool = await openPool(scratchUrl(url!, dbName));
    // The state of the user's real database before this change: 0000-0003 applied, with data in it.
    for (const n of APPLIED_MIGRATIONS) await applyFile(pool, `${n}.sql`);
    await pool.query(
      "INSERT INTO inventory (plant_code, aggregate, level_tenths, updated_at) VALUES (?, 'QUARTZITE', 1850, ?), (?, 'LIMESTONE', 0, ?), (?, 'QUARTZITE', -40, ?)",
      ["BLOCK_PLANT", T, "BLOCK_PLANT", T, "CONCRETE_PLANT_1", T],
    );
    for (const i of [1, 2, 3]) {
      await pool.query(
        `INSERT INTO tonnage_log (dump_frame_id, call_sign, source_code, dest_code, aggregate, tonnage_tenths, tonnage_source, lat, lon, ts)
         VALUES (?, 'TD-01', 1, 32, 'QUARTZITE', 185, 'ESTIMATED', 10.6, -61.5, ?)`,
        [`d${i}`, T],
      );
    }
    await pool.query(
      "INSERT INTO alerts (type, status, created_at) VALUES ('VOLUME_REVIEW', 'ACTIVE', ?)", [T],
    ); // an existing alert row must survive the enum ALTER
  });

  afterAll(async () => {
    await pool?.end();
    if (dbName) await admin.query(`DROP DATABASE IF EXISTS \`${dbName}\``);
    await admin?.end();
  });

  it("0004 widens alerts.type, keeps every old value and every row, and accepts DUMP_UNROUTED", async () => {
    await applyFile(pool, MIGRATION_0004);
    const col = await one<{ t: string }>(
      "SELECT column_type AS t FROM information_schema.columns WHERE table_schema = ? AND table_name = 'alerts' AND column_name = 'type'",
      [dbName],
    );
    for (const v of ["LOW_STOCK", "HYDRATION_WARNING", "HYDRATION_EXPIRY", "TONNAGE_REVIEW", "VOLUME_REVIEW", "DUMP_UNROUTED"]) {
      expect(col.t).toContain(`'${v}'`);
    }
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM alerts WHERE type = 'VOLUME_REVIEW'")).n).toBe(1);
    await pool.query(
      "INSERT INTO alerts (type, status, call_sign, frame_id, detail, created_at) VALUES ('DUMP_UNROUTED', 'ACTIVE', 'TD-01', 'f1', JSON_OBJECT('sourceCode', 1, 'destCode', 0), ?)",
      [T],
    );
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM alerts WHERE type = 'DUMP_UNROUTED'")).n).toBe(1);
    // the unique index on (type, frame_id) still holds for the new type
    expect(
      (await errorOf(pool.query(
        "INSERT INTO alerts (type, status, frame_id, created_at) VALUES ('DUMP_UNROUTED', 'ACTIVE', 'f1', ?)", [T],
      )))?.code,
    ).toBe("ER_DUP_ENTRY");
  });

  it("0005 records one cutover row with a plausible Unix-seconds value and leaves migrated numbers unchanged", async () => {
    await applyFile(pool, MIGRATION_0005);
    const rows = (await pool.query("SELECT `key`, int_value AS v FROM cfg_meta WHERE `key` = 'haul_unit_cutover_at'"))[0] as { key: string; v: string | number }[];
    expect(rows).toHaveLength(1);
    const dbNow = Number((await one<{ n: string | number }>("SELECT UNIX_TIMESTAMP() AS n")).n);
    expect(Math.abs(Number(rows[0]!.v) - dbNow)).toBeLessThanOrEqual(30);
    expect(Number((await one<{ s: string | number }>("SELECT SUM(level_tenths) AS s FROM inventory")).s)).toBe(1810);
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM tonnage_log WHERE tonnage_tenths = 185")).n).toBe(3);
  });

  it("0005 writes one event_log entry with the non-zero inventory count and the tonnage_log count (Req 9.3)", async () => {
    const rows = (await pool.query("SELECT kind, detail, at FROM event_log"))[0] as { kind: string; detail: unknown; at: Date }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.kind).toBe("HAUL_UNIT_CUTOVER");
    const detail = typeof rows[0]!.detail === "string" ? JSON.parse(rows[0]!.detail) : rows[0]!.detail;
    expect(detail).toMatchObject({ inventoryNonZeroRows: 2, tonnageLogRows: 3 });
    expect(typeof detail.cutoverAt).toBe("number");
  });

  it("running 0005 again keeps the original cutover time and adds no second event_log entry (Req 9.2)", async () => {
    const before = await one<{ v: string | number; u: Date }>("SELECT int_value AS v, updated_at AS u FROM cfg_meta WHERE `key` = 'haul_unit_cutover_at'");
    await new Promise((r) => setTimeout(r, 1100)); // UNIX_TIMESTAMP() would differ by now
    await applyFile(pool, MIGRATION_0005);
    const rows = (await pool.query("SELECT int_value AS v, updated_at AS u FROM cfg_meta WHERE `key` = 'haul_unit_cutover_at'"))[0] as { v: string | number; u: Date }[];
    expect(rows).toHaveLength(1);
    expect(Number(rows[0]!.v)).toBe(Number(before.v));
    expect(rows[0]!.u.getTime()).toBe(before.u.getTime());
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM event_log")).n).toBe(1);
  });

  it("the drizzle migrator applies the whole folder, 0004 and 0005 included, to an empty database", async () => {
    // Same call the dev server makes on first connect (src/server/db/migrate.ts).
    const upgrade = `${baseDbName(url!)}_up_${suffix()}`.slice(0, 60);
    await admin.query(`CREATE DATABASE \`${upgrade}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    const p = await openPool(scratchUrl(url!, upgrade));
    try {
      await runMigrations(p, DRIZZLE_DIR);
      const [meta] = await p.query("SELECT COUNT(*) AS n FROM cfg_meta WHERE `key` = 'haul_unit_cutover_at'");
      expect((meta as { n: number }[])[0]!.n).toBe(1);
      const [log] = await p.query("SELECT COUNT(*) AS n FROM event_log WHERE kind = 'HAUL_UNIT_CUTOVER'");
      expect((log as { n: number }[])[0]!.n).toBe(1);
    } finally {
      await p.end();
      await admin.query(`DROP DATABASE IF EXISTS \`${upgrade}\``);
    }
  });
});
