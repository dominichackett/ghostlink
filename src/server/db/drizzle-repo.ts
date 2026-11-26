import type { Pool } from "mysql2/promise";
import { drizzle, type MySql2Database } from "drizzle-orm/mysql2";
import { and, asc, desc, eq, gte, inArray, lt, lte, ne, sql } from "drizzle-orm";
import {
  frames, trucks, positions, inventory, demurrageEvents, tonnageLog, tonnageCorrections, hydrationTimers,
  alerts, tickets, ticketDeliveries, ticketDownlinkCounters, pourRecords, returnedConcrete, volumeAudit, correctionIds, eventLog,
} from "./schema";
import {
  UniqueViolationError,
  type AgentRepo, type AgentRepoTransactions, type AlertPatch, type AlertQuery, type AlertRow, type DeliveryAttempt,
  type DemurrageEvent, type DemurrageRow, type FrameRow, type HydrationPatch, type HydrationTimer, type InsertResult,
  type InventoryRow, type NewAlert, type NewDeliveryAttempt, type DeliveryAttemptPatch, type NewFrame, type NewPosition, type NewTicket,
  type NewCorrectionId, type CorrectionIdRow, type NewTonnageCorrection, type NewTonnageEntry, type NewVolumeAudit, type PositionRow, type PositionQuery, type PourRecord,
  type PourRecordPatch, type ReturnedConcrete, type ReturnedConcretePatch, type SiteDemurrage, type TicketPatch,
  type TicketRow, type TicketStatus, type TonnageCorrectionRow, type TonnageLogRow, type Truck, type TruckPatch,
  type VolumeAudit, type EventLogRow, type NewEventLog, type Aggregate, type PlantCode, type PourQuery, type ReturnedQuery,
} from "./agent-repo";

/**
 * MySQL `AgentRepo` (task 7.4). One transaction covers a frame and every state change it causes (Req 14.8, 14.9).
 *
 * - Frames and positions use `INSERT ... ON DUPLICATE KEY UPDATE dup_count = dup_count + 1`. MySQL reports 1
 *   affected row for an insert and 2 for an update, so 1 is new and anything else is a duplicate (Req 14.6, 14.7).
 *   The update never touches `channel`, so the Channel of first receipt is kept.
 * - A caller that sees `inserted: false` throws `DuplicateFrameSignal` inside `transaction()`. That rolls back
 *   everything and `runFrameTransaction()` reports `"duplicate"`.
 * - Any thrown error rolls the transaction back. `ER_LOCK_DEADLOCK` re-runs the whole transaction up to 3 more
 *   times, so the callback must be safe to run again (collect broadcast events inside it and reset them on entry).
 *   Constraint errors are never retried.
 * - Transactions use READ COMMITTED so a locking read or a read after a lock wait sees the latest committed rows.
 * - `volume_audit` and `tonnage_corrections` are only inserted and read. Reads of `volume_audit` that need a
 *   lock use `FOR SHARE`, because the application user has no UPDATE privilege there (see `privileges.ts`).
 */

type Db = MySql2Database;

export interface DrizzleRepoOptions {
  /** Whole-transaction retries after a deadlock. Default 3 (Req 14.8). */
  maxDeadlockRetries?: number;
  /** Delay before a deadlock retry, multiplied by the attempt number. Default 10 ms. */
  deadlockDelayMs?: number;
}

/** Thrown inside a transaction to roll everything back for a repeated Frame ID (Req 14.7). */
export class DuplicateFrameSignal extends Error {
  constructor() {
    super("Duplicate frame");
    this.name = "DuplicateFrameSignal";
  }
}

const FORWARD_FROM: Record<TicketStatus, readonly TicketStatus[]> = {
  CREATED: [],
  SENT: ["CREATED"],
  ACKNOWLEDGED: ["CREATED", "SENT"],
  ARRIVED_POURING: ["CREATED", "SENT", "ACKNOWLEDGED"],
  COMPLETED: ["CREATED", "SENT", "ACKNOWLEDGED", "ARRIVED_POURING"],
  CANCELLED: ["CREATED", "SENT", "ACKNOWLEDGED", "ARRIVED_POURING"],
};

interface MysqlErrorLike {
  code?: string;
  errno?: number;
  message?: string;
  cause?: unknown;
}

function* errorChain(err: unknown): Generator<MysqlErrorLike> {
  let cur = err as MysqlErrorLike | undefined;
  for (let i = 0; cur && typeof cur === "object" && i < 5; i++) {
    yield cur;
    cur = cur.cause as MysqlErrorLike | undefined;
  }
}

export function isDeadlockError(err: unknown): boolean {
  for (const e of errorChain(err)) if (e.code === "ER_LOCK_DEADLOCK" || e.errno === 1213) return true;
  return false;
}

/** The unique key name of an `ER_DUP_ENTRY` error, or undefined for any other error. */
export function duplicateKeyName(err: unknown): string | undefined {
  for (const e of errorChain(err)) {
    if (e.code === "ER_DUP_ENTRY" || e.errno === 1062) {
      const m = /for key '([^']+)'/.exec(e.message ?? "");
      const full = m?.[1] ?? "unknown";
      return full.slice(full.lastIndexOf(".") + 1);
    }
  }
  return undefined;
}

/** Runs `fn`, re-running it after a deadlock up to `retries` more times. Other errors propagate at once. */
export async function withDeadlockRetry<T>(
  fn: () => Promise<T>,
  retries = 3,
  delayMs = 10,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (!isDeadlockError(err) || attempt >= retries) throw err;
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs * (attempt + 1)));
    }
  }
}

async function guard<T>(p: PromiseLike<T>): Promise<T> {
  try {
    return await p;
  } catch (err) {
    const key = duplicateKeyName(err);
    if (key !== undefined) throw new UniqueViolationError(key);
    throw err;
  }
}

function defined<T extends object>(o: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out as Partial<T>;
}

function hasKeys(o: object): boolean {
  return Object.keys(o).length > 0;
}

/** State loaded at startup so the agent resumes where it stopped (Req 14.13). */
export interface RestoredState {
  trucks: Truck[];
  inventory: InventoryRow[];
  /** Hydration timers still `ACTIVE`. The scheduler re-arms them. */
  hydrationTimers: HydrationTimer[];
  /** Alerts that are not `RESOLVED`. */
  alerts: AlertRow[];
  /** Latest revision of each ticket whose delivery is `PENDING` (retry schedule). */
  pendingTickets: TicketRow[];
  downlinkCounters: { callSign: string; nextSeq: number }[];
  /** Pour Records with no completion time. */
  openPours: PourRecord[];
  /** Returned Concrete Records still `PENDING`. */
  pendingReturnedConcrete: ReturnedConcrete[];
}

export class DrizzleRepo implements AgentRepo, AgentRepoTransactions {
  private constructor(
    private readonly db: Db,
    private readonly opts: DrizzleRepoOptions,
    private readonly inTx: boolean,
  ) {}

  static fromPool(pool: Pool, opts: DrizzleRepoOptions = {}): DrizzleRepo {
    return new DrizzleRepo(drizzle(pool), opts, false);
  }

  /** Runs `fn` in one transaction, rolling back on any throw. Nested calls join the open transaction. */
  async transaction<T>(fn: (repo: AgentRepo) => Promise<T>): Promise<T> {
    if (this.inTx) return fn(this);
    return withDeadlockRetry(
      () =>
        this.db.transaction(
          (tx) => fn(new DrizzleRepo(tx as unknown as Db, this.opts, true)),
          { isolationLevel: "read committed" },
        ),
      this.opts.maxDeadlockRetries ?? 3,
      this.opts.deadlockDelayMs ?? 10,
    );
  }

  /**
   * Runs a frame transaction. `fn` throws `DuplicateFrameSignal` (or calls `repo.insertFrame` and throws it
   * when `inserted` is false) to roll back and report `"duplicate"` (Req 14.7).
   */
  async runFrameTransaction<T>(fn: (repo: AgentRepo) => Promise<T>): Promise<{ duplicate: false; value: T } | { duplicate: true }> {
    try {
      return { duplicate: false, value: await this.transaction(fn) };
    } catch (err) {
      if (err instanceof DuplicateFrameSignal) return { duplicate: true };
      throw err;
    }
  }

  /** Loads everything the agent needs after a restart (Req 14.13). Run once at startup. */
  async restoreState(): Promise<RestoredState> {
    const db = this.db;
    const [trucksRows, inv, timers, openAlerts, counters, openPours, pendingReturned] = await Promise.all([
      db.select().from(trucks),
      db.select().from(inventory),
      db.select().from(hydrationTimers).where(eq(hydrationTimers.state, "ACTIVE")),
      db.select().from(alerts).where(ne(alerts.status, "RESOLVED")),
      db.select().from(ticketDownlinkCounters),
      db.select().from(pourRecords).where(sql`${pourRecords.pourCompleteAt} is null`),
      db.select().from(returnedConcrete).where(eq(returnedConcrete.disposition, "PENDING")),
    ]);
    const pending = await db
      .select()
      .from(tickets)
      .where(and(
        eq(tickets.deliveryState, "PENDING"),
        sql`${tickets.revision} = (select max(t2.revision) from tickets t2 where t2.ticket_id = ${tickets.ticketId})`,
      ))
      .orderBy(asc(tickets.ticketId));
    return {
      trucks: trucksRows,
      inventory: inv,
      hydrationTimers: timers,
      alerts: openAlerts,
      pendingTickets: pending,
      downlinkCounters: counters,
      openPours,
      pendingReturnedConcrete: pendingReturned,
    };
  }

  // frames and positions

  async insertFrame(f: NewFrame): Promise<InsertResult> {
    const [h] = await this.db.insert(frames).values(f).onDuplicateKeyUpdate({
      // `channel` is deliberately absent so the first receipt's Channel stays.
      set: {
        dupCount: sql`${frames.dupCount} + 1`,
        id: sql`LAST_INSERT_ID(${frames.id})`,
      },
    });
    return { inserted: h.affectedRows === 1, id: Number(h.insertId) };
  }

  async getFrameByFrameId(frameId: string): Promise<FrameRow | undefined> {
    const [r] = await this.db.select().from(frames).where(eq(frames.frameId, frameId)).limit(1);
    return r;
  }

  async listFrames(limit: number, offset: number): Promise<FrameRow[]> {
    return this.db.select().from(frames).orderBy(desc(frames.frameTs), desc(frames.id)).limit(limit).offset(offset);
  }

  async insertPosition(p: NewPosition): Promise<InsertResult> {
    const [h] = await this.db.insert(positions).values(p).onDuplicateKeyUpdate({
      set: {
        dupCount: sql`${positions.dupCount} + 1`,
        id: sql`LAST_INSERT_ID(${positions.id})`,
      },
    });
    return { inserted: h.affectedRows === 1, id: Number(h.insertId) };
  }

  async getLatestPosition(callSign: string): Promise<PositionRow | undefined> {
    const [r] = await this.db.select().from(positions).where(eq(positions.callSign, callSign))
      .orderBy(desc(positions.frameTs), desc(positions.id)).limit(1);
    return r;
  }

  async listPositions(q: PositionQuery): Promise<PositionRow[]> {
    const where = and(
      eq(positions.callSign, q.callSign),
      q.from ? gte(positions.frameTs, q.from) : undefined,
      q.to ? lte(positions.frameTs, q.to) : undefined,
    );
    return this.db.select().from(positions).where(where)
      .orderBy(desc(positions.frameTs), desc(positions.id)).limit(q.limit).offset(q.offset);
  }

  async deletePositionsBefore(cutoff: Date): Promise<number> {
    const [h] = await this.db.delete(positions).where(lt(positions.frameTs, cutoff));
    return Number((h as unknown as { affectedRows?: number }).affectedRows ?? 0);
  }

  // trucks

  async listTrucks(): Promise<Truck[]> {
    return this.db.select().from(trucks);
  }

  async getTruck(callSign: string): Promise<Truck | undefined> {
    const [r] = await this.db.select().from(trucks).where(eq(trucks.callSign, callSign)).limit(1);
    return r;
  }

  async upsertTruck(t: TruckPatch): Promise<void> {
    const { callSign, ...rest } = t;
    const patch = defined(rest);
    const [existing] = await this.db.select({ callSign: trucks.callSign }).from(trucks)
      .where(eq(trucks.callSign, callSign)).for("update").limit(1);
    if (existing) {
      if (hasKeys(patch)) await this.db.update(trucks).set(patch).where(eq(trucks.callSign, callSign));
      return;
    }
    if (t.vehicleClass === undefined) throw new Error(`vehicleClass is required to create truck ${callSign}`);
    await this.db.insert(trucks).values({ ...patch, callSign, vehicleClass: t.vehicleClass })
      .onDuplicateKeyUpdate({ set: hasKeys(patch) ? patch : { callSign } });
  }

  // inventory

  async addInventory(plant: PlantCode, agg: Aggregate, deltaTenths: number, at: Date = new Date()): Promise<number> {
    await this.db.insert(inventory)
      .values({ plantCode: plant, aggregate: agg, levelTenths: deltaTenths, updatedAt: at })
      .onDuplicateKeyUpdate({ set: { levelTenths: sql`${inventory.levelTenths} + ${deltaTenths}`, updatedAt: at } });
    return (await this.getInventory(plant, agg))!;
  }

  async getInventory(plant: PlantCode, agg: Aggregate): Promise<number | undefined> {
    const [r] = await this.db.select({ level: inventory.levelTenths }).from(inventory)
      .where(and(eq(inventory.plantCode, plant), eq(inventory.aggregate, agg))).limit(1);
    return r?.level;
  }

  async listInventory(): Promise<InventoryRow[]> {
    // MySQL orders an ENUM by its definition index, so cast to text to sort by name like InMemoryRepo (Req 21.5).
    return this.db.select().from(inventory).orderBy(asc(inventory.plantCode), sql`CAST(${inventory.aggregate} AS CHAR)`);
  }

  // demurrage

  async insertDemurrage(e: DemurrageEvent): Promise<void> {
    await guard(this.db.insert(demurrageEvents).values({ ...e, kind: "LOADING" }));
  }

  async upsertSiteDemurrage(e: SiteDemurrage): Promise<void> {
    const { at, ...fields } = e;
    await this.db.insert(demurrageEvents)
      .values({ ...fields, kind: "SITE", frameId: null, createdAt: at, updatedAt: at })
      .onDuplicateKeyUpdate({
        set: {
          callSign: e.callSign,
          loadingSite: e.loadingSite,
          freeMinutes: e.freeMinutes,
          waitSeconds: e.waitSeconds,
          excessMinutes: e.excessMinutes,
          chargeCents: e.chargeCents,
          updatedAt: at,
        },
      });
  }

  async listDemurrage(): Promise<DemurrageRow[]> {
    return this.db.select().from(demurrageEvents).orderBy(asc(demurrageEvents.id));
  }

  // tonnage log and corrections

  async insertTonnageLog(e: NewTonnageEntry): Promise<number> {
    const [h] = await guard(this.db.insert(tonnageLog).values(e));
    return Number(h.insertId);
  }

  async getTonnageLog(id: number): Promise<TonnageLogRow | undefined> {
    const [r] = await this.db.select().from(tonnageLog).where(eq(tonnageLog.id, id)).limit(1);
    return r;
  }

  async updateTonnageLog(id: number, patch: Partial<Pick<TonnageLogRow, "tonnageTenths" | "tonnageSource" | "corrected">>): Promise<void> {
    const p = defined(patch);
    if (hasKeys(p)) await this.db.update(tonnageLog).set(p).where(eq(tonnageLog.id, id));
  }

  async listTonnageLog(from: Date, to: Date): Promise<TonnageLogRow[]> {
    return this.db.select().from(tonnageLog)
      .where(and(gte(tonnageLog.ts, from), lt(tonnageLog.ts, to)))
      .orderBy(asc(tonnageLog.ts), asc(tonnageLog.id));
  }

  async lockTonnageLog(id: number): Promise<TonnageLogRow | undefined> {
    const [r] = await this.db.select().from(tonnageLog).where(eq(tonnageLog.id, id)).for("update").limit(1);
    return r;
  }

  async listTonnageCorrections(tonnageLogId: number): Promise<TonnageCorrectionRow[]> {
    return this.db.select().from(tonnageCorrections)
      .where(eq(tonnageCorrections.tonnageLogId, tonnageLogId))
      .orderBy(asc(tonnageCorrections.correctedAt), asc(tonnageCorrections.id));
  }

  async insertTonnageCorrection(c: NewTonnageCorrection): Promise<number> {
    const [h] = await guard(this.db.insert(tonnageCorrections).values(c));
    return Number(h.insertId);
  }

  async findTonnageCorrectionByCorrectionId(correctionId: string): Promise<TonnageCorrectionRow | undefined> {
    const [r] = await this.db.select().from(tonnageCorrections)
      .where(eq(tonnageCorrections.correctionId, correctionId)).limit(1);
    return r;
  }

  // hydration timers

  async startHydration(t: HydrationTimer): Promise<void> {
    const { callSign, ...rest } = t;
    await this.db.insert(hydrationTimers).values(t).onDuplicateKeyUpdate({ set: rest });
  }

  async getHydration(callSign: string): Promise<HydrationTimer | undefined> {
    const [r] = await this.db.select().from(hydrationTimers).where(eq(hydrationTimers.callSign, callSign)).limit(1);
    return r;
  }

  async listActiveHydration(): Promise<HydrationTimer[]> {
    return this.db.select().from(hydrationTimers).where(eq(hydrationTimers.state, "ACTIVE")).orderBy(asc(hydrationTimers.callSign));
  }

  async updateHydration(callSign: string, patch: HydrationPatch): Promise<void> {
    const p = defined(patch);
    if (hasKeys(p)) await this.db.update(hydrationTimers).set(p).where(eq(hydrationTimers.callSign, callSign));
  }

  async cancelHydration(callSign: string): Promise<void> {
    await this.db.update(hydrationTimers).set({ state: "CANCELLED" })
      .where(and(eq(hydrationTimers.callSign, callSign), eq(hydrationTimers.state, "ACTIVE")));
  }

  // alerts

  async insertAlert(a: NewAlert): Promise<number> {
    const [h] = await guard(this.db.insert(alerts).values({ ...a, status: a.status ?? "ACTIVE" }));
    return Number(h.insertId);
  }

  async getAlert(id: number): Promise<AlertRow | undefined> {
    const [r] = await this.db.select().from(alerts).where(eq(alerts.id, id)).limit(1);
    return r;
  }

  async findAlerts(q: AlertQuery): Promise<AlertRow[]> {
    const conds = [
      q.type !== undefined ? eq(alerts.type, q.type) : undefined,
      q.status !== undefined ? eq(alerts.status, q.status) : undefined,
      q.plantCode !== undefined ? eq(alerts.plantCode, q.plantCode) : undefined,
      q.aggregate !== undefined ? eq(alerts.aggregate, q.aggregate) : undefined,
      q.ticketId !== undefined ? eq(alerts.ticketId, q.ticketId) : undefined,
      q.frameId !== undefined ? eq(alerts.frameId, q.frameId) : undefined,
      q.tonnageLogId !== undefined ? eq(alerts.tonnageLogId, q.tonnageLogId) : undefined,
    ];
    return this.db.select().from(alerts).where(and(...conds)).orderBy(asc(alerts.id));
  }

  async updateAlert(id: number, patch: AlertPatch): Promise<void> {
    const p = defined(patch);
    if (hasKeys(p)) await this.db.update(alerts).set(p).where(eq(alerts.id, id));
  }

  async resolveVolumeAlerts(ticketId: number): Promise<void> {
    await this.db.update(alerts).set({ status: "RESOLVED" }).where(and(
      eq(alerts.type, "VOLUME_REVIEW"),
      eq(alerts.ticketId, ticketId),
      inArray(alerts.status, ["ACTIVE", "ACKNOWLEDGED"]),
    ));
  }

  // tickets

  async insertTicket(t: NewTicket): Promise<number> {
    const [h] = await guard(this.db.insert(tickets).values(t));
    return Number(h.insertId);
  }

  async getTicketLatest(ticketId: number): Promise<TicketRow | undefined> {
    const [r] = await this.db.select().from(tickets).where(eq(tickets.ticketId, ticketId))
      .orderBy(desc(tickets.revision)).limit(1);
    return r;
  }

  async lockTicketLatest(ticketId: number): Promise<TicketRow | undefined> {
    const [r] = await this.db.select().from(tickets).where(eq(tickets.ticketId, ticketId))
      .orderBy(desc(tickets.revision)).limit(1).for("update");
    return r;
  }

  async getTicketRevision(ticketId: number, revision: number): Promise<TicketRow | undefined> {
    const [r] = await this.db.select().from(tickets)
      .where(and(eq(tickets.ticketId, ticketId), eq(tickets.revision, revision))).limit(1);
    return r;
  }

  async listTicketRevisions(ticketId: number): Promise<TicketRow[]> {
    return this.db.select().from(tickets).where(eq(tickets.ticketId, ticketId)).orderBy(asc(tickets.revision));
  }

  async listTicketsLatest(): Promise<TicketRow[]> {
    return this.db.select().from(tickets)
      .where(sql`${tickets.revision} = (select max(t2.revision) from tickets t2 where t2.ticket_id = ${tickets.ticketId})`)
      .orderBy(asc(tickets.ticketId));
  }

  async nextTicketId(): Promise<number> {
    const [rows] = await this.db.execute(sql`SELECT COALESCE(MAX(ticket_id), 0) + 1 AS next FROM tickets FOR UPDATE`);
    return Number((rows as unknown as { next: number | string }[])[0].next);
  }

  async updateTicket(ticketId: number, revision: number, patch: TicketPatch): Promise<void> {
    const p = defined(patch);
    if (hasKeys(p)) {
      await this.db.update(tickets).set(p).where(and(eq(tickets.ticketId, ticketId), eq(tickets.revision, revision)));
    }
  }

  async findQualifyingTicket(callSign: string, loadedAt: Date): Promise<TicketRow | undefined> {
    const [r] = await this.db.select().from(tickets).where(and(
      eq(tickets.callSign, callSign),
      inArray(tickets.ticketStatus, ["SENT", "ACKNOWLEDGED"]),
      lte(tickets.batchTime, loadedAt),
      sql`${tickets.revision} = (select max(t2.revision) from tickets t2 where t2.ticket_id = ${tickets.ticketId})`,
    )).orderBy(desc(tickets.batchTime), desc(tickets.ticketId)).limit(1);
    return r;
  }

  async setTicketStatusForward(ticketId: number, to: TicketStatus): Promise<boolean> {
    // MySQL cannot update a table through a subquery on itself, so lock the latest revision first.
    const latest = await this.lockTicketLatest(ticketId);
    if (!latest || !FORWARD_FROM[to].includes(latest.ticketStatus)) return false;
    await this.db.update(tickets).set({ ticketStatus: to })
      .where(and(eq(tickets.ticketId, ticketId), eq(tickets.revision, latest.revision)));
    return true;
  }

  // delivery attempts

  async insertDeliveryAttempt(a: NewDeliveryAttempt): Promise<number> {
    const [h] = await this.db.insert(ticketDeliveries).values(a);
    return Number(h.insertId);
  }

  async listDeliveryAttempts(ticketId: number, revision?: number): Promise<DeliveryAttempt[]> {
    const conds = [eq(ticketDeliveries.ticketId, ticketId), revision !== undefined ? eq(ticketDeliveries.revision, revision) : undefined];
    return this.db.select().from(ticketDeliveries).where(and(...conds)).orderBy(asc(ticketDeliveries.id));
  }

  async listLatestDeliveryAttempts(): Promise<DeliveryAttempt[]> {
    return this.db.select().from(ticketDeliveries)
      .where(sql`${ticketDeliveries.id} in (select max(d2.id) from ticket_deliveries d2 group by d2.ticket_id)`)
      .orderBy(asc(ticketDeliveries.ticketId));
  }

  async updateDeliveryAttempt(id: number, patch: DeliveryAttemptPatch): Promise<void> {
    const p = defined(patch);
    if (hasKeys(p)) await this.db.update(ticketDeliveries).set(p).where(eq(ticketDeliveries.id, id));
  }

  async listPendingRetries(): Promise<TicketRow[]> {
    return this.db.select().from(tickets).where(and(
      eq(tickets.deliveryState, "PENDING"),
      sql`${tickets.nextRetryAt} is not null`,
      sql`${tickets.revision} = (select max(t2.revision) from tickets t2 where t2.ticket_id = ${tickets.ticketId})`,
    )).orderBy(asc(tickets.ticketId));
  }

  async clearTicketRetries(ticketId: number): Promise<void> {
    await this.db.update(tickets).set({ nextRetryAt: null }).where(eq(tickets.ticketId, ticketId));
  }

  // event log

  async insertEventLog(e: NewEventLog): Promise<number> {
    const [h] = await this.db.insert(eventLog).values(e);
    return Number(h.insertId);
  }

  async listEventLog(kind?: string): Promise<EventLogRow[]> {
    const q = this.db.select().from(eventLog);
    return (kind === undefined ? q : q.where(eq(eventLog.kind, kind))).orderBy(asc(eventLog.id));
  }

  // downlink counters

  async nextDownlinkSeq(callSign: string): Promise<number> {
    await this.db.insert(ticketDownlinkCounters).ignore().values({ callSign, nextSeq: 0 });
    const [row] = await this.db.select().from(ticketDownlinkCounters)
      .where(eq(ticketDownlinkCounters.callSign, callSign)).for("update").limit(1);
    const seq = row!.nextSeq;
    await this.db.update(ticketDownlinkCounters).set({ nextSeq: (seq + 1) % 65536 })
      .where(eq(ticketDownlinkCounters.callSign, callSign));
    return seq;
  }

  // pour records

  async getPour(ticketId: number): Promise<PourRecord | undefined> {
    const [r] = await this.db.select().from(pourRecords).where(eq(pourRecords.ticketId, ticketId)).limit(1);
    return r;
  }

  async lockPour(ticketId: number): Promise<PourRecord | undefined> {
    const [r] = await this.db.select().from(pourRecords).where(eq(pourRecords.ticketId, ticketId)).for("update").limit(1);
    return r;
  }

  async upsertPour(p: PourRecordPatch): Promise<PourRecord> {
    const { at, ticketId, ...rest } = p;
    const fields = defined(rest);
    await this.db.insert(pourRecords)
      .values({ ticketRevision: 0, callSign: "", orderedTenths: 0, ...fields, ticketId, createdAt: at, updatedAt: at })
      .onDuplicateKeyUpdate({ set: { ...fields, updatedAt: at } });
    return (await this.getPour(ticketId))!;
  }

  async listPours(q: PourQuery = {}): Promise<PourRecord[]> {
    const conds = [
      q.callSign !== undefined ? eq(pourRecords.callSign, q.callSign) : undefined,
      q.ticketId !== undefined ? eq(pourRecords.ticketId, q.ticketId) : undefined,
      q.from !== undefined ? gte(pourRecords.pourCompleteAt, q.from) : undefined,
      q.to !== undefined ? lte(pourRecords.pourCompleteAt, q.to) : undefined,
    ].filter((c) => c !== undefined);
    let query = this.db.select().from(pourRecords)
      .where(conds.length ? and(...conds) : undefined)
      // MySQL treats NULL as the lowest value, so a missing pour complete time sorts last in descending order
      .orderBy(desc(pourRecords.pourCompleteAt), desc(pourRecords.id))
      .$dynamic();
    if (q.limit !== undefined) query = query.limit(q.limit).offset(q.offset ?? 0);
    else if (q.offset) query = query.limit(Number.MAX_SAFE_INTEGER).offset(q.offset);
    return query;
  }

  async listReturnedConcrete(q: ReturnedQuery = {}): Promise<ReturnedConcrete[]> {
    const conds = [
      q.disposition !== undefined ? eq(returnedConcrete.disposition, q.disposition) : undefined,
      q.plant !== undefined ? eq(returnedConcrete.plantCode, q.plant) : undefined,
      q.from !== undefined ? gte(returnedConcrete.returnedAt, q.from) : undefined,
      q.to !== undefined ? lte(returnedConcrete.returnedAt, q.to) : undefined,
    ].filter((c) => c !== undefined);
    let query = this.db.select().from(returnedConcrete)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(returnedConcrete.returnedAt), desc(returnedConcrete.id))
      .$dynamic();
    if (q.limit !== undefined) query = query.limit(q.limit).offset(q.offset ?? 0);
    else if (q.offset) query = query.limit(Number.MAX_SAFE_INTEGER).offset(q.offset);
    return query;
  }

  // returned concrete

  async getReturnedConcrete(ticketId: number): Promise<ReturnedConcrete | undefined> {
    const [r] = await this.db.select().from(returnedConcrete).where(eq(returnedConcrete.ticketId, ticketId)).limit(1);
    return r;
  }

  async lockReturnedConcrete(id: number): Promise<ReturnedConcrete | undefined> {
    const [r] = await this.db.select().from(returnedConcrete).where(eq(returnedConcrete.id, id)).for("update").limit(1);
    return r;
  }

  async upsertReturnedConcrete(p: ReturnedConcretePatch): Promise<ReturnedConcrete> {
    const { ticketId, ...rest } = p;
    const fields = defined(rest);
    const [existing] = await this.db.select({ id: returnedConcrete.id }).from(returnedConcrete)
      .where(eq(returnedConcrete.ticketId, ticketId)).for("update").limit(1);
    if (existing) {
      if (hasKeys(fields)) await this.db.update(returnedConcrete).set(fields).where(eq(returnedConcrete.ticketId, ticketId));
    } else {
      if (p.plantCode === undefined || p.volumeTenths === undefined || p.reasonCode === undefined || p.returnedAt === undefined) {
        throw new Error(`plantCode, volumeTenths, reasonCode and returnedAt are required to create returned concrete for ticket ${ticketId}`);
      }
      await this.db.insert(returnedConcrete)
        .values({ ...fields, ticketId, plantCode: p.plantCode, volumeTenths: p.volumeTenths, reasonCode: p.reasonCode, returnedAt: p.returnedAt })
        .onDuplicateKeyUpdate({ set: fields });
    }
    return (await this.getReturnedConcrete(ticketId))!;
  }

  // volume audit

  async insertVolumeAudit(a: NewVolumeAudit): Promise<void> {
    await guard(this.db.insert(volumeAudit).values(a));
  }

  async insertVolumeAuditOnce(a: NewVolumeAudit): Promise<{ inserted: boolean; entry: VolumeAudit }> {
    if (a.correctionId != null) {
      try {
        const [h] = await guard(this.db.insert(volumeAudit).values(a));
        const [row] = await this.db.select().from(volumeAudit).where(eq(volumeAudit.id, Number(h.insertId))).limit(1);
        return { inserted: true, entry: row! };
      } catch (err) {
        if (!(err instanceof UniqueViolationError)) throw err;
        // A failed statement leaves the transaction usable. FOR SHARE reads the committed row and needs only SELECT.
        const [stored] = await this.db.select().from(volumeAudit)
          .where(eq(volumeAudit.correctionId, a.correctionId)).for("share").limit(1);
        if (!stored) throw err;
        return { inserted: false, entry: stored };
      }
    }
    const [h] = await this.db.insert(volumeAudit).values(a);
    const [row] = await this.db.select().from(volumeAudit).where(eq(volumeAudit.id, Number(h.insertId))).limit(1);
    return { inserted: true, entry: row! };
  }

  async findVolumeAuditByCorrectionId(id: string): Promise<VolumeAudit | undefined> {
    const [r] = await this.db.select().from(volumeAudit).where(eq(volumeAudit.correctionId, id)).limit(1);
    return r;
  }

  async listVolumeAudit(ticketId: number): Promise<VolumeAudit[]> {
    return this.db.select().from(volumeAudit)
      .where(eq(volumeAudit.ticketId, ticketId))
      .orderBy(asc(volumeAudit.at), asc(volumeAudit.id));
  }

  // unchanged corrections

  async insertCorrectionId(c: NewCorrectionId): Promise<void> {
    await guard(this.db.insert(correctionIds).values(c));
  }

  async findCorrectionId(correctionId: string): Promise<CorrectionIdRow | undefined> {
    const [r] = await this.db.select().from(correctionIds).where(eq(correctionIds.correctionId, correctionId)).limit(1);
    return r;
  }
}
