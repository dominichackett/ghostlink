import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import mysql from "mysql2/promise";
import path from "node:path";
import { drizzle } from "drizzle-orm/mysql2";
import type { SystemConfig } from "../../config/config-schema";
import { systemConfig } from "../../config/system-config";
import { toRows, type ConfigRows } from "../../src/server/config/config-rows";
import {
  CALL_SIGN_OPEN_KEYS, CALL_SIGN_REFERENCE_TABLES, RETURN_REASON_REFERENCE_TABLES, VEHICLE_CLASS_REFERENCE_TABLES,
  applyDiff, diffRows, isEmptyDiff,
  type ConfigAuditEntry, type ConfigRepo,
} from "../../src/server/config/config-repo";
import { MemoryConfigRepo, type MemoryReference } from "../../src/server/config/memory-config-repo";
import { DrizzleConfigRepo } from "../../src/server/config/drizzle-config-repo";
import { hydrationTimers, pourRecords, returnedConcrete, tickets, trucks, volumeAudit } from "../../src/server/db/schema";
import { runMigrations } from "../../src/server/db/migrate";
import { createScratchDb } from "./mysql-scratch";

/**
 * One contract suite for every `ConfigRepo` implementation: `MemoryConfigRepo` always, `DrizzleConfigRepo` when
 * `MYSQL_TEST_URL` is set (Req 1.3, 1.5, 4.4, 4.6, 5.7, 5.11, 7.5, 11.1, 11.2).
 */

const base = systemConfig as SystemConfig;
const at = (min: number) => new Date(Date.UTC(2025, 0, 1, 0, min, 0, 0));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Same rows, with `retiredAt` dropped. `toRows` writes null and the repo stamps the real value. */
const plain = (r: ConfigRows | undefined) =>
  r && {
    ...r,
    callSigns: r.callSigns.map(({ retiredAt: _a, ...c }) => c),
    returnReasons: r.returnReasons.map(({ retiredAt: _b, ...c }) => c),
  };

interface Harness {
  repo: ConfigRepo;
  /** The time the repo stamps. Set `clock.now` before a write. */
  clock: { now: Date };
  /** Adds a row of an operational table that refers to configuration. */
  addReference(ref: MemoryReference): Promise<void>;
}

const audit = (version: number, over: Partial<ConfigAuditEntry> = {}): ConfigAuditEntry => ({
  version, part: "ALL", entityKey: "*", action: "SEED", actorKind: "SYSTEM", actorName: "system", at: at(0), ...over,
});

/** The seeding transaction of Req 1.5: rows, one audit entry, the seeded marker and version 1. */
async function seed(repo: ConfigRepo, config: SystemConfig = base): Promise<ConfigRows> {
  const rows = toRows(config);
  await repo.transaction(async (tx) => {
    await tx.lockMeta();
    await tx.writeRows(diffRows(await tx.readRows(), rows));
    await tx.appendAudit([audit(1)]);
    await tx.setVersion(1);
    await tx.markSeeded();
  });
  return rows;
}

/** One change transaction: lock, diff against the stored rows, write, bump the version. */
async function change(repo: ConfigRepo, next: SystemConfig, entries: ConfigAuditEntry[] = []): Promise<number> {
  return repo.transaction(async (tx) => {
    const meta = await tx.lockMeta();
    const diff = diffRows(await tx.readRows(), toRows(next));
    await tx.writeRows(diff);
    await tx.appendAudit(entries.map((e) => ({ ...e, version: meta.version + 1 })));
    await tx.setVersion(meta.version + 1);
    return meta.version + 1;
  });
}

const edited = (fn: (c: SystemConfig) => void): SystemConfig => {
  const c = structuredClone(base);
  fn(c);
  return c;
};

function contract(getHarness: () => Harness) {
  it("reads an empty database as version 0, not seeded, with no rows and no audit", async () => {
    const { repo } = getHarness();
    const meta = await repo.readMeta();
    expect(meta).toEqual({ version: 0, seeded: false, updatedAt: null });
    expect(await repo.readRows()).toBeUndefined();
    expect(await repo.readAudit()).toEqual([]);
  });

  it("seeds every part, the audit entry, the marker and version 1 in one transaction (Req 1.5, 1.9)", async () => {
    const { repo, clock } = getHarness();
    clock.now = at(5);
    const rows = await seed(repo);
    expect(await repo.readMeta()).toEqual({ version: 1, seeded: true, updatedAt: at(5) });
    const read = await repo.readRows();
    expect(plain(read)).toEqual(plain(rows));
    expect(read!.callSigns.every((c) => c.retiredAt === null)).toBe(true);
    const log = await repo.readAudit();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ version: 1, action: "SEED", actorKind: "SYSTEM", actorName: "system", actorAccountId: null, oldValue: null, newValue: null });
  });

  it("rolls back a failed seeding and leaves the database unseeded so it can retry (Req 1.7)", async () => {
    const { repo } = getHarness();
    await expect(repo.transaction(async (tx) => {
      await tx.lockMeta();
      await tx.writeRows(diffRows(undefined, toRows(base)));
      await tx.appendAudit([audit(1)]);
      await tx.setVersion(1);
      await tx.markSeeded();
      throw new Error("seed failed");
    })).rejects.toThrow("seed failed");
    expect(await repo.readMeta()).toEqual({ version: 0, seeded: false, updatedAt: null });
    expect(await repo.readRows()).toBeUndefined();
    expect(await repo.readAudit()).toEqual([]);
    await seed(repo);
    expect((await repo.readMeta()).seeded).toBe(true);
  });

  it("rolls back rows, audit entries and the version when the transaction throws (Req 4.4, 4.5)", async () => {
    const { repo } = getHarness();
    const rows = await seed(repo);
    const next = edited((c) => {
      c.sites.TAPANA_QTZ = { ...c.sites.TAPANA_QTZ, name: "Renamed quarry" };
      c.hydration.maxConcreteAgeMin += 5;
      delete c.callSigns["DUMP-02"];
    });
    await expect(repo.transaction(async (tx) => {
      const meta = await tx.lockMeta();
      await tx.writeRows(diffRows(await tx.readRows(), toRows(next)));
      await tx.appendAudit([audit(meta.version + 1, { action: "UPDATE", part: "sites", entityKey: "TAPANA_QTZ" })]);
      await tx.setVersion(meta.version + 1);
      throw new Error("forced failure");
    })).rejects.toThrow("forced failure");
    expect((await repo.readMeta()).version).toBe(1);
    expect(plain(await repo.readRows())).toEqual(plain(rows));
    expect(await repo.readAudit()).toHaveLength(1);
  });

  it("commits changed rows, audit entries and the new version together (Req 4.4, 11.1)", async () => {
    const { repo } = getHarness();
    await seed(repo);
    const next = edited((c) => {
      c.sites.TAPANA_QTZ = { ...c.sites.TAPANA_QTZ, name: "Renamed quarry" };
      c.hydration.maxConcreteAgeMin += 5;
      delete c.callSigns["DUMP-02"];
    });
    const version = await change(repo, next, [
      audit(0, {
        part: "sites", entityKey: "TAPANA_QTZ", action: "UPDATE", actorKind: "ACCOUNT", actorAccountId: 7, actorName: "alice",
        at: at(10), oldValue: { name: base.sites.TAPANA_QTZ.name }, newValue: { name: "Renamed quarry" }, remoteAddr: "10.0.0.5",
      }),
      audit(0, { part: "call_signs", entityKey: "DUMP-02", action: "DELETE", actorKind: "ACCOUNT", actorAccountId: 7, actorName: "alice", at: at(10), oldValue: base.callSigns["DUMP-02"] }),
    ]);
    expect(version).toBe(2);
    expect((await repo.readMeta()).version).toBe(2);
    expect(plain(await repo.readRows())).toEqual(plain(toRows(next)));
    const log = await repo.readAudit();
    expect(log.map((e) => e.version)).toEqual([1, 2, 2]);
    expect(log[1]).toMatchObject({
      part: "sites", entityKey: "TAPANA_QTZ", action: "UPDATE", actorKind: "ACCOUNT", actorAccountId: 7, actorName: "alice",
      at: at(10), oldValue: { name: base.sites.TAPANA_QTZ.name }, newValue: { name: "Renamed quarry" }, remoteAddr: "10.0.0.5",
    });
    expect(log[2]).toMatchObject({ action: "DELETE", oldValue: base.callSigns["DUMP-02"], newValue: null, remoteAddr: null });
    expect(log[2]!.id).toBeGreaterThan(log[1]!.id);
  });

  it("stamps retiredAt on retire, keeps it on later writes, clears it on restore (Req 5.7, 5.9)", async () => {
    const { repo, clock } = getHarness();
    await seed(repo);
    const sign = "DUMP-01";
    const retiredAt = async () => (await repo.readRows())!.callSigns.find((c) => c.callSign === sign)!;

    clock.now = at(1);
    await change(repo, edited((c) => { c.callSigns[sign] = { ...c.callSigns[sign]!, retired: true }; }));
    expect(await retiredAt()).toMatchObject({ retired: true, retiredAt: at(1) });

    clock.now = at(2);
    await change(repo, edited((c) => { c.callSigns[sign] = { ...c.callSigns[sign]!, retired: true, nominalTons: 12.3 }; }));
    expect(await retiredAt()).toMatchObject({ retired: true, nominalTenths: 123, retiredAt: at(1) });

    clock.now = at(3);
    await change(repo, edited((c) => { c.callSigns[sign] = { ...c.callSigns[sign]!, nominalTons: 12.3 }; }));
    expect(await retiredAt()).toMatchObject({ retired: false, retiredAt: null });

    clock.now = at(4);
    await change(repo, edited((c) => { c.callSigns[sign] = { ...c.callSigns[sign]!, nominalTons: 12.3, retired: true }; }));
    expect(await retiredAt()).toMatchObject({ retired: true, retiredAt: at(4) });
  });

  it("stamps retiredAt for return reasons the same way (Req 7.3)", async () => {
    const { repo, clock } = getHarness();
    await seed(repo);
    const reason = (await repo.readRows())!.returnReasons[0]!;
    const withReason = (patch: { retired?: true; label?: string }) =>
      edited((c) => {
        c.pour.returnReasons = c.pour.returnReasons.map((r) => (r.code === reason.code ? { ...r, ...patch } : r));
      });
    const stored = async () => (await repo.readRows())!.returnReasons.find((r) => r.code === reason.code)!;

    clock.now = at(1);
    await change(repo, withReason({ retired: true }));
    expect(await stored()).toMatchObject({ retired: true, retiredAt: at(1) });
    clock.now = at(2);
    await change(repo, withReason({ retired: true, label: "New label" }));
    expect(await stored()).toMatchObject({ retired: true, label: "New label", retiredAt: at(1) });
    clock.now = at(3);
    await change(repo, withReason({ label: "New label" }));
    expect(await stored()).toMatchObject({ retired: false, retiredAt: null });
  });

  it("an empty diff writes nothing", async () => {
    const { repo } = getHarness();
    const rows = await seed(repo);
    const diff = await repo.transaction(async (tx) => {
      await tx.lockMeta();
      const d = diffRows(await tx.readRows(), rows);
      await tx.writeRows(d);
      return d;
    });
    expect(isEmptyDiff(diff)).toBe(true);
    expect(plain(await repo.readRows())).toEqual(plain(rows));
  });

  it("counts references to a call sign per table, zeros included (Req 5.11, 5.12)", async () => {
    const { repo, addReference } = getHarness();
    await seed(repo);
    await addReference({ table: "trucks", callSign: "DUMP-01", vehicleClass: "DUMP_TRUCK", open: true });
    await addReference({ table: "tickets", callSign: "DUMP-01", open: true });
    await addReference({ table: "tickets", callSign: "DUMP-01", open: false });
    await addReference({ table: "hydration_timers", callSign: "DUMP-01", open: true });
    await addReference({ table: "pour_records", callSign: "DUMP-01" });
    await addReference({ table: "pour_records", callSign: "DUMP-02" });

    const { used, unused, open, none } = await repo.transaction(async (tx) => ({
      used: await tx.countReferences("CALL_SIGN", "DUMP-01"),
      unused: await tx.countReferences("CALL_SIGN", "TEF-5690"),
      open: await tx.countReferences("CALL_SIGN_OPEN", "DUMP-01"),
      none: await tx.countReferences("CALL_SIGN_OPEN", "TEF-5690"),
    }));
    expect(Object.keys(used).sort()).toEqual([...CALL_SIGN_REFERENCE_TABLES].sort());
    expect(used).toEqual({
      frames: 0, trucks: 1, positions: 0, tonnage_log: 0, tickets: 2, pour_records: 1, hydration_timers: 1, alerts: 0,
    });
    expect(Object.values(unused).every((n) => n === 0)).toBe(true);
    expect(Object.keys(open).sort()).toEqual([...CALL_SIGN_OPEN_KEYS].sort());
    expect(open).toEqual({ open_tickets: 1, active_hydration_timers: 1, open_loads: 1 });
    expect(Object.values(none).every((n) => n === 0)).toBe(true);
  });

  it("counts references to a return reason code, old or new (Req 7.5)", async () => {
    const { repo, addReference } = getHarness();
    await seed(repo);
    await addReference({ table: "pour_records", callSign: "DUMP-02", reasonCode: 2 });
    await addReference({ table: "returned_concrete", reasonCode: 2 });
    await addReference({ table: "returned_concrete", reasonCode: 5 });
    await addReference({ table: "volume_audit", reasonCode: 2 });

    const { two, three } = await repo.transaction(async (tx) => ({
      two: await tx.countReferences("RETURN_REASON", "2"),
      three: await tx.countReferences("RETURN_REASON", "3"),
    }));
    expect(Object.keys(two).sort()).toEqual([...RETURN_REASON_REFERENCE_TABLES].sort());
    expect(two).toEqual({ pour_records: 1, returned_concrete: 1, volume_audit: 1 });
    expect(Object.values(three).every((n) => n === 0)).toBe(true);
    await expect(repo.transaction((tx) => tx.countReferences("RETURN_REASON", "abc"))).rejects.toThrow(RangeError);
  });

  it("counts call signs and trucks that use a vehicle class (Req 7.2)", async () => {
    const { repo, addReference } = getHarness();
    await seed(repo);
    await addReference({ table: "trucks", callSign: "DUMP-01", vehicleClass: "DUMP_TRUCK" });
    const dumpSigns = Object.values(base.callSigns).filter((c) => c.vehicleClass === "DUMP_TRUCK").length;
    const counts = await repo.transaction((tx) => tx.countReferences("VEHICLE_CLASS", "DUMP_TRUCK"));
    expect(Object.keys(counts).sort()).toEqual([...VEHICLE_CLASS_REFERENCE_TABLES].sort());
    expect(counts).toEqual({ cfg_call_signs: dumpSigns, trucks: 1 });
    const none = await repo.transaction((tx) => tx.countReferences("VEHICLE_CLASS", "NO_SUCH_CLASS"));
    expect(none).toEqual({ cfg_call_signs: 0, trucks: 0 });
  });

  it("makes a second transaction wait at lockMeta until the first one commits (Req 4.6)", async () => {
    const { repo } = getHarness();
    await seed(repo);
    const events: string[] = [];
    let holding!: () => void;
    const aHasLock = new Promise<void>((r) => { holding = r; });

    const a = repo.transaction(async (tx) => {
      await tx.lockMeta();
      events.push("A locked");
      holding();
      await sleep(150);
      events.push("A done");
      await tx.setVersion(2);
    });
    const b = aHasLock.then(() => repo.transaction(async (tx) => {
      const meta = await tx.lockMeta();
      events.push("B locked");
      await tx.setVersion(meta.version + 1);
      return meta.version;
    }));
    const [, bSaw] = await Promise.all([a, b]);
    expect(events).toEqual(["A locked", "A done", "B locked"]);
    expect(bSaw).toBe(2); // B reads the version A committed
    expect((await repo.readMeta()).version).toBe(3);
  }, 20_000);

  it.each([
    ["from a seeded database", true],
    ["from an empty database", false],
  ])("serialises concurrent transactions at the same version, %s (Req 4.6, 4.7)", async (_label, seeded) => {
    const { repo } = getHarness();
    if (seeded) await seed(repo);
    const start = (await repo.readMeta()).version;
    const bump = () => repo.transaction(async (tx) => {
      const meta = await tx.lockMeta();
      await sleep(60); // a lost update shows up here when the lock does not hold
      await tx.setVersion(meta.version + 1);
      return meta.version;
    });
    const seen = await Promise.all([bump(), bump(), bump()]);
    expect([...seen].sort()).toEqual([start, start + 1, start + 2]);
    expect((await repo.readMeta()).version).toBe(start + 3);
  }, 30_000);
}

describe("diffRows and applyDiff", () => {
  const rows = toRows(base);

  it("finds no difference between equal rows, whatever retiredAt holds", () => {
    expect(isEmptyDiff(diffRows(rows, rows))).toBe(true);
    const stamped = { ...rows, callSigns: rows.callSigns.map((c) => ({ ...c, retiredAt: at(1) })) };
    expect(isEmptyDiff(diffRows(stamped, rows))).toBe(true);
  });

  it("lists only the rows and singletons that changed", () => {
    const next = toRows(edited((c) => {
      c.callSigns["DUMP-01"] = { ...c.callSigns["DUMP-01"]!, retired: true };
      delete c.callSigns["DUMP-02"];
      c.beacon.movingIntervalSec += 1;
    }));
    const diff = diffRows(rows, next);
    expect(diff.callSigns.upsert.map((c) => c.callSign)).toEqual(["DUMP-01"]);
    expect(diff.callSigns.remove).toEqual(["DUMP-02"]);
    expect(diff.beacon).toEqual(next.beacon);
    expect(diff.hydration).toBeUndefined();
    expect(diff.sites).toEqual({ upsert: [], remove: [] });
  });

  it("applies a diff to give the target rows, and a seed diff to give every row", () => {
    const next = toRows(edited((c) => {
      c.hydration.maxConcreteAgeMin += 1;
      c.callSigns["DUMP-01"] = { ...c.callSigns["DUMP-01"]!, retired: true };
    }));
    expect(plain(applyDiff(rows, diffRows(rows, next), at(1)))).toEqual(plain(next));
    expect(plain(applyDiff(undefined, diffRows(undefined, rows), at(1)))).toEqual(plain(rows));
    expect(() => applyDiff(undefined, { ...diffRows(undefined, rows), map: undefined }, at(1))).toThrow(/map/);
  });
});

describe("ConfigRepo contract: MemoryConfigRepo", () => {
  let harness: Harness;
  beforeEach(() => {
    const clock = { now: at(0) };
    const repo = new MemoryConfigRepo({ now: () => clock.now });
    harness = { repo, clock, addReference: async (ref) => repo.addReference(ref) };
  });
  contract(() => harness);
});

const url = process.env.MYSQL_TEST_URL;

describe.skipIf(!url)("ConfigRepo contract: DrizzleConfigRepo (MySQL)", () => {
  let pool: mysql.Pool;
  let dropScratch: () => Promise<void>;
  let harness: Harness;
  let nextTicket = 1;

  beforeAll(async () => {
    const scratch = await createScratchDb(url!);
    dropScratch = scratch.drop;
    pool = mysql.createPool({ uri: scratch.url, timezone: "Z", charset: "utf8mb4" });
    pool.pool.on("connection", (c) => { c.query("SET time_zone = '+00:00'"); });
    await runMigrations(pool, path.resolve(process.cwd(), "drizzle"));
  });

  beforeEach(async () => {
    const [rows] = await pool.query("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name NOT LIKE '\\_\\_%'");
    const conn = await pool.getConnection();
    try {
      await conn.query("SET FOREIGN_KEY_CHECKS = 0");
      for (const r of rows as { t: string }[]) await conn.query(`TRUNCATE TABLE \`${r.t}\``);
      await conn.query("SET FOREIGN_KEY_CHECKS = 1");
    } finally { conn.release(); }

    const clock = { now: at(0) };
    const db = drizzle(pool);
    harness = {
      clock,
      repo: DrizzleConfigRepo.fromPool(pool, { now: () => clock.now }),
      addReference: async (ref) => {
        const callSign = ref.callSign ?? "ZZ-1";
        switch (ref.table) {
          case "trucks":
            await db.insert(trucks).values({ callSign, vehicleClass: ref.vehicleClass ?? "DUMP_TRUCK", openLoadedFrameId: ref.open ? "F1" : null });
            break;
          case "tickets":
            await db.insert(tickets).values({
              ticketId: nextTicket++, revision: 1, action: "ISSUE", callSign, customer: "c", jobSite: "j", siteLat: 10, siteLon: -61,
              mixDesign: "M25", volumeTenths: 60, batchTime: at(0), ticketStatus: ref.open ? "SENT" : "COMPLETED",
              deliveryState: "PENDING", createdAt: at(0),
            });
            break;
          case "hydration_timers":
            await db.insert(hydrationTimers).values({
              callSign, startedAt: at(0), expiresAt: at(90), warnAt: at(80), state: ref.open ? "ACTIVE" : "EXPIRED",
            });
            break;
          case "pour_records":
            await db.insert(pourRecords).values({
              ticketId: nextTicket++, ticketRevision: 1, callSign, orderedTenths: 60, reasonCode: ref.reasonCode ?? null,
              createdAt: at(0), updatedAt: at(0),
            });
            break;
          case "returned_concrete":
            await db.insert(returnedConcrete).values({
              ticketId: nextTicket++, plantCode: "UNASSIGNED", volumeTenths: 5, reasonCode: ref.reasonCode ?? 1, returnedAt: at(0),
            });
            break;
          case "volume_audit":
            // The old reason carries the code, so the count has to look at both columns.
            await db.insert(volumeAudit).values({
              ticketId: nextTicket++, actorKind: "DISPATCHER", actor: "d", at: at(0), oldReasonCode: ref.reasonCode ?? null,
              newPouredTenths: 1, newReturnedTenths: 0, newReasonCode: 9,
            });
            break;
          default:
            throw new Error(`The MySQL harness cannot add a ${ref.table} row`);
        }
      },
    };
  }, 20_000); // truncating every table can exceed the 10 s hook default while other workers run

  afterAll(async () => { await pool?.end(); await dropScratch?.(); });

  contract(() => harness);

  it("rolls back rows and version when a write violates a constraint (Req 4.5)", async () => {
    const { repo } = harness;
    const rows = await seed(repo);
    // cfg_sites holds protocol and pour sites, and uq_cfg_sites_name is unique and case-insensitive. The second row is
    // inserted by its own code, so it must fail on that index instead of overwriting P_ONE (an ON DUPLICATE KEY UPDATE
    // keyed on the name would turn the clash into an update).
    const clash = {
      ...diffRows(rows, rows),
      sites: {
        upsert: [
          { code: "P_ONE", kind: "POUR_SITE" as const, name: "Clash", lat: 10.5, lon: -61.4 },
          { code: "P_TWO", kind: "POUR_SITE" as const, name: "CLASH", lat: 10.6, lon: -61.3 },
        ],
        remove: [],
      },
    };
    await expect(repo.transaction(async (tx) => {
      const meta = await tx.lockMeta();
      await tx.writeRows(clash);
      await tx.setVersion(meta.version + 1);
    })).rejects.toThrow();
    expect((await repo.readMeta()).version).toBe(1);
    expect(plain(await repo.readRows())).toEqual(plain(rows));
  });

  it("rolls back the change when an audit entry cannot be written (Req 11.2)", async () => {
    const { repo } = harness;
    const rows = await seed(repo);
    const next = edited((c) => { c.hydration.maxConcreteAgeMin += 5; });
    await expect(repo.transaction(async (tx) => {
      const meta = await tx.lockMeta();
      await tx.writeRows(diffRows(await tx.readRows(), toRows(next)));
      await tx.setVersion(meta.version + 1);
      await tx.appendAudit([audit(meta.version + 1, { part: "p".repeat(40) })]); // part is varchar(32)
    })).rejects.toThrow();
    expect((await repo.readMeta()).version).toBe(1);
    expect(plain(await repo.readRows())).toEqual(plain(rows));
    expect(await repo.readAudit()).toHaveLength(1);
  });
});
