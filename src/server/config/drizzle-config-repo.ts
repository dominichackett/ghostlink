// MySQL ConfigRepo over the cfg_* tables (ghostlink-admin-maps tasks 3.1 and 3.6; Req 1.3, 4.4, 4.6, 4.7, 5.11, 7.5, 11.1).
//
// - A transaction uses READ COMMITTED, like `DrizzleRepo`, so a read after the cfg_meta lock sees every change that
//   committed before the lock was granted. A deadlock re-runs the whole callback (up to 3 more times), so the callback
//   must be safe to run again. Constraint errors are never retried.
// - `lockMeta()` runs `SELECT ... FOR UPDATE` on the `version` row of `cfg_meta`. When the row does not exist yet (an
//   empty database) it inserts the row first. That insert waits for another transaction that inserted the row and has not
//   committed, so two first-time seeders still serialise, and a rollback removes the row again.
// - `retiredAt` is stamped here: set when a call sign or return reason becomes retired, kept on later writes, cleared on restore.
import type { Pool } from "mysql2/promise";
import { drizzle, type MySql2Database } from "drizzle-orm/mysql2";
import { and, asc, count, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import type { MySqlColumn, MySqlTable } from "drizzle-orm/mysql-core";
import {
  alerts, cfgAudit, cfgBeacon, cfgCallSigns, cfgHydration, cfgLoadingSites, cfgLowStock, cfgMap, cfgMeta, cfgPour,
  cfgReturnReasons, cfgServer, cfgSites, cfgStatusLabels, cfgTheme, cfgTickets, cfgTransport, cfgVehicleClasses,
  frames, hydrationTimers, positions, pourRecords, returnedConcrete, tickets, tonnageLog, trucks, volumeAudit,
} from "../db/schema";
import { withDeadlockRetry } from "../db/drizzle-repo";
import { ConfigRowsError, type ConfigRows } from "./config-rows";
import {
  OPEN_TICKET_STATUSES,
  SINGLETON_PARTS,
  parseLowStockKey,
  parseReasonCode,
  referenceKeysFor,
  sortRows,
  stampRetiredAt,
  type ConfigAuditEntry,
  type ConfigAuditRow,
  type ConfigMeta,
  type ConfigRepo,
  type ConfigRepoOptions,
  type ConfigRepoTransaction,
  type ConfigRowsDiff,
  type ReferenceCounts,
  type ReferenceKind,
  type SingletonPart,
} from "./config-repo";

type Db = MySql2Database;

export interface DrizzleConfigRepoOptions extends ConfigRepoOptions {
  /** Whole-transaction retries after a deadlock. Default 3. */
  maxDeadlockRetries?: number;
  /** Delay before a deadlock retry, multiplied by the attempt number. Default 10 ms. */
  deadlockDelayMs?: number;
}

const SINGLETON_TABLES: Record<SingletonPart, MySqlTable> = {
  hydration: cfgHydration,
  transport: cfgTransport,
  beacon: cfgBeacon,
  tickets: cfgTickets,
  pour: cfgPour,
  theme: cfgTheme,
  server: cfgServer,
  map: cfgMap,
};

/** Insert, or replace every column except the key columns. */
async function upsert(db: Db, table: MySqlTable, row: object, keyFields: readonly string[]): Promise<void> {
  const set = Object.fromEntries(Object.entries(row).filter(([k]) => !keyFields.includes(k)));
  await db.insert(table).values(row as never).onDuplicateKeyUpdate({ set: set as never });
}

/**
 * Update the row with this key, or insert it. Unlike `ON DUPLICATE KEY UPDATE`, this matches on the key columns only,
 * so a clash on another unique index (a site name, a return reason name) fails the insert instead of overwriting the
 * row that owns that value (Req 6). The caller holds the cfg_meta lock, so the check and the write cannot interleave.
 */
async function upsertByKey(db: Db, table: MySqlTable, row: object, keyFields: readonly string[]): Promise<void> {
  const cols = table as unknown as Record<string, MySqlColumn>;
  const values = row as Record<string, unknown>;
  const where = and(...keyFields.map((k) => eq(cols[k]!, values[k] as never)));
  const [found] = await db.select({ n: count() }).from(table).where(where);
  if (Number(found?.n ?? 0) === 0) {
    await db.insert(table).values(row as never);
    return;
  }
  const set = Object.fromEntries(Object.entries(row).filter(([k]) => !keyFields.includes(k)));
  if (Object.keys(set).length > 0) await db.update(table).set(set as never).where(where);
}
const withoutId = <T extends { id: number }>(row: T): Omit<T, "id"> => {
  const { id: _id, ...rest } = row;
  return rest;
};

export class DrizzleConfigRepo implements ConfigRepo {
  private constructor(
    private readonly db: Db,
    private readonly opts: DrizzleConfigRepoOptions,
  ) {}

  static fromPool(pool: Pool, opts: DrizzleConfigRepoOptions = {}): DrizzleConfigRepo {
    return new DrizzleConfigRepo(drizzle(pool), opts);
  }

  private now(): Date {
    return (this.opts.now ?? (() => new Date()))();
  }

  readMeta(): Promise<ConfigMeta> {
    return readMeta(this.db);
  }

  async readHaulUnitCutoverAt(): Promise<number | undefined> {
    const [row] = await this.db.select().from(cfgMeta).where(eq(cfgMeta.key, "haul_unit_cutover_at")).limit(1);
    return row?.intValue;
  }

  readRows(): Promise<ConfigRows | undefined> {
    return readRows(this.db);
  }

  async readAudit(): Promise<ConfigAuditRow[]> {
    const rows = await this.db.select().from(cfgAudit).orderBy(asc(cfgAudit.id));
    return rows.map((r) => ({ ...r, actorAccountId: r.actorAccountId ?? null, remoteAddr: r.remoteAddr ?? null }));
  }

  transaction<T>(fn: (tx: ConfigRepoTransaction) => Promise<T>): Promise<T> {
    return withDeadlockRetry(
      () =>
        this.db.transaction(
          (tx) => fn(new DrizzleConfigTransaction(tx as unknown as Db, () => this.now())),
          { isolationLevel: "read committed" },
        ),
      this.opts.maxDeadlockRetries ?? 3,
      this.opts.deadlockDelayMs ?? 10,
    );
  }
}

async function readMeta(db: Db): Promise<ConfigMeta> {
  const rows = await db.select().from(cfgMeta);
  const version = rows.find((r) => r.key === "version");
  const seeded = rows.find((r) => r.key === "seeded");
  return { version: version?.intValue ?? 0, seeded: seeded?.intValue === 1, updatedAt: version?.updatedAt ?? null };
}

async function readRows(db: Db): Promise<ConfigRows | undefined> {
  const [vehicleClasses, callSigns, sites, loadingSites, lowStock, returnReasons, statusLabels] = await Promise.all([
    db.select().from(cfgVehicleClasses),
    db.select().from(cfgCallSigns),
    db.select().from(cfgSites),
    db.select().from(cfgLoadingSites),
    db.select().from(cfgLowStock),
    db.select().from(cfgReturnReasons),
    db.select().from(cfgStatusLabels),
  ]);
  const [hydration, transport, beacon, tick, pour, theme, server, map] = await Promise.all([
    db.select().from(cfgHydration).limit(1),
    db.select().from(cfgTransport).limit(1),
    db.select().from(cfgBeacon).limit(1),
    db.select().from(cfgTickets).limit(1),
    db.select().from(cfgPour).limit(1),
    db.select().from(cfgTheme).limit(1),
    db.select().from(cfgServer).limit(1),
    db.select().from(cfgMap).limit(1),
  ]);
  const singles = { hydration, transport, beacon, tickets: tick, pour, theme, server, map };
  const missing = SINGLETON_PARTS.filter((p) => singles[p].length === 0);
  if (missing.length === SINGLETON_PARTS.length) return undefined; // not seeded
  if (missing.length > 0) throw new ConfigRowsError(`cfg_${missing.join(", cfg_")} has no row`);

  return sortRows({
    vehicleClasses,
    callSigns,
    sites,
    loadingSites,
    lowStock,
    returnReasons,
    statusLabels,
    hydration: withoutId(hydration[0]!),
    transport: withoutId(transport[0]!),
    beacon: withoutId(beacon[0]!),
    tickets: withoutId(tick[0]!),
    pour: withoutId(pour[0]!),
    theme: withoutId(theme[0]!),
    server: withoutId(server[0]!),
    map: withoutId(map[0]!),
  });
}

/** Tables and columns that carry a call sign (Req 5.11). */
const CALL_SIGN_TABLES: Array<[string, MySqlTable, MySqlColumn]> = [
  ["frames", frames, frames.callSign],
  ["trucks", trucks, trucks.callSign],
  ["positions", positions, positions.callSign],
  ["tonnage_log", tonnageLog, tonnageLog.callSign],
  ["tickets", tickets, tickets.callSign],
  ["pour_records", pourRecords, pourRecords.callSign],
  ["hydration_timers", hydrationTimers, hydrationTimers.callSign],
  ["alerts", alerts, alerts.callSign],
];

class DrizzleConfigTransaction implements ConfigRepoTransaction {
  constructor(
    private readonly db: Db,
    private readonly now: () => Date,
  ) {}

  async lockMeta(): Promise<ConfigMeta> {
    const lockVersion = () =>
      this.db.select().from(cfgMeta).where(eq(cfgMeta.key, "version")).for("update").limit(1);
    const [row] = await lockVersion();
    if (!row) {
      const at = this.now();
      await this.db.insert(cfgMeta).ignore().values([
        { key: "version", intValue: 0, updatedAt: at },
        { key: "seeded", intValue: 0, updatedAt: at },
      ]);
      await lockVersion();
    }
    return readMeta(this.db);
  }

  readRows(): Promise<ConfigRows | undefined> {
    return readRows(this.db);
  }

  async writeRows(diff: ConfigRowsDiff): Promise<void> {
    const db = this.db;
    const now = this.now();

    // Deletes first, so a name or key freed by this change can be reused by an upsert.
    const remove = async (table: MySqlTable, column: MySqlColumn, keys: Array<string | number>): Promise<void> => {
      if (keys.length > 0) await db.delete(table).where(inArray(column, keys));
    };
    await remove(cfgVehicleClasses, cfgVehicleClasses.name, diff.vehicleClasses.remove);
    await remove(cfgCallSigns, cfgCallSigns.callSign, diff.callSigns.remove);
    await remove(cfgSites, cfgSites.code, diff.sites.remove);
    await remove(cfgLoadingSites, cfgLoadingSites.siteCode, diff.loadingSites.remove);
    await remove(cfgReturnReasons, cfgReturnReasons.code, diff.returnReasons.remove.map(Number));
    await remove(cfgStatusLabels, cfgStatusLabels.statusKey, diff.statusLabels.remove);
    for (const key of diff.lowStock.remove) {
      const { plantCode, aggregate } = parseLowStockKey(key);
      await db.delete(cfgLowStock).where(and(eq(cfgLowStock.plantCode, plantCode), eq(cfgLowStock.aggregate, aggregate)));
    }

    for (const r of diff.vehicleClasses.upsert) await upsertByKey(db, cfgVehicleClasses, r, ["name"]);

    if (diff.callSigns.upsert.length > 0) {
      const existing = await db.select().from(cfgCallSigns)
        .where(inArray(cfgCallSigns.callSign, diff.callSigns.upsert.map((r) => r.callSign)));
      for (const r of diff.callSigns.upsert) {
        const prev = existing.find((e) => e.callSign === r.callSign);
        await upsertByKey(db, cfgCallSigns, { ...r, retiredAt: stampRetiredAt(prev, r, now) }, ["callSign"]);
      }
    }

    for (const r of diff.sites.upsert) await upsertByKey(db, cfgSites, r, ["code"]);
    for (const r of diff.loadingSites.upsert) await upsertByKey(db, cfgLoadingSites, r, ["siteCode"]);
    for (const r of diff.lowStock.upsert) await upsertByKey(db, cfgLowStock, r, ["plantCode", "aggregate"]);

    if (diff.returnReasons.upsert.length > 0) {
      const existing = await db.select().from(cfgReturnReasons)
        .where(inArray(cfgReturnReasons.code, diff.returnReasons.upsert.map((r) => r.code)));
      for (const r of diff.returnReasons.upsert) {
        const prev = existing.find((e) => e.code === r.code);
        await upsertByKey(db, cfgReturnReasons, { ...r, retiredAt: stampRetiredAt(prev, r, now) }, ["code"]);
      }
    }

    for (const r of diff.statusLabels.upsert) await upsertByKey(db, cfgStatusLabels, r, ["statusKey"]);

    for (const part of SINGLETON_PARTS) {
      const row = diff[part];
      if (row !== undefined) await upsert(db, SINGLETON_TABLES[part], { id: 1, ...row }, ["id"]);
    }
  }

  async appendAudit(entries: readonly ConfigAuditEntry[]): Promise<void> {
    if (entries.length === 0) return;
    await this.db.insert(cfgAudit).values(entries.map((e) => ({
      version: e.version,
      part: e.part,
      entityKey: e.entityKey,
      action: e.action,
      actorKind: e.actorKind,
      actorAccountId: e.actorAccountId ?? null,
      actorName: e.actorName,
      at: e.at,
      oldValue: e.oldValue ?? null,
      newValue: e.newValue ?? null,
      remoteAddr: e.remoteAddr ?? null,
    })));
  }

  async setVersion(version: number): Promise<void> {
    if (!Number.isInteger(version) || version < 0) throw new RangeError(`Configuration Version ${version} is not a whole number from 0`);
    await upsert(this.db, cfgMeta, { key: "version", intValue: version, updatedAt: this.now() }, ["key"]);
  }

  async markSeeded(): Promise<void> {
    await upsert(this.db, cfgMeta, { key: "seeded", intValue: 1, updatedAt: this.now() }, ["key"]);
  }

  async countReferences(kind: ReferenceKind, key: string): Promise<ReferenceCounts> {
    const db = this.db;
    const counts: Record<string, number> = Object.fromEntries(referenceKeysFor(kind).map((k) => [k, 0]));
    const n = async (query: PromiseLike<Array<{ n: number }>>): Promise<number> => Number((await query)[0]?.n ?? 0);

    if (kind === "CALL_SIGN") {
      for (const [name, table, column] of CALL_SIGN_TABLES) {
        counts[name] = await n(db.select({ n: count() }).from(table).where(eq(column, key)));
      }
    } else if (kind === "RETURN_REASON") {
      const code = parseReasonCode(key);
      counts["pour_records"] = await n(db.select({ n: count() }).from(pourRecords).where(eq(pourRecords.reasonCode, code)));
      counts["returned_concrete"] = await n(db.select({ n: count() }).from(returnedConcrete).where(eq(returnedConcrete.reasonCode, code)));
      counts["volume_audit"] = await n(db.select({ n: count() }).from(volumeAudit)
        .where(or(eq(volumeAudit.oldReasonCode, code), eq(volumeAudit.newReasonCode, code))));
    } else if (kind === "VEHICLE_CLASS") {
      counts["cfg_call_signs"] = await n(db.select({ n: count() }).from(cfgCallSigns).where(eq(cfgCallSigns.vehicleClass, key)));
      counts["trucks"] = await n(db.select({ n: count() }).from(trucks).where(eq(trucks.vehicleClass, key)));
    } else {
      // Only the latest revision of a ticket decides whether it is open.
      counts["open_tickets"] = await n(db.select({ n: count() }).from(tickets).where(and(
        eq(tickets.callSign, key),
        inArray(tickets.ticketStatus, [...OPEN_TICKET_STATUSES]),
        sql`${tickets.revision} = (select max(t2.revision) from tickets t2 where t2.ticket_id = ${tickets.ticketId})`,
      )));
      counts["active_hydration_timers"] = await n(db.select({ n: count() }).from(hydrationTimers)
        .where(and(eq(hydrationTimers.callSign, key), eq(hydrationTimers.state, "ACTIVE"))));
      counts["open_loads"] = await n(db.select({ n: count() }).from(trucks)
        .where(and(eq(trucks.callSign, key), isNotNull(trucks.openLoadedFrameId))));
    }
    return counts;
  }
}
