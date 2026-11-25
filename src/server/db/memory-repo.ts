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
 * In-memory `AgentRepo` for property tests (task 7.3). Mirrors the MySQL unique keys, rolls back every
 * write when a transaction throws, and accepts an injectable failure hook.
 */

const FORWARD_FROM: Record<TicketStatus, readonly TicketStatus[]> = {
  CREATED: [],
  SENT: ["CREATED"],
  ACKNOWLEDGED: ["CREATED", "SENT"],
  ARRIVED_POURING: ["CREATED", "SENT", "ACKNOWLEDGED"],
  COMPLETED: ["CREATED", "SENT", "ACKNOWLEDGED", "ARRIVED_POURING"],
  CANCELLED: ["CREATED", "SENT", "ACKNOWLEDGED", "ARRIVED_POURING"],
};

interface State {
  nextId: number;
  frames: FrameRow[];
  trucks: Truck[];
  positions: PositionRow[];
  inventory: InventoryRow[];
  demurrage: DemurrageRow[];
  tonnageLog: TonnageLogRow[];
  tonnageCorrections: TonnageCorrectionRow[];
  hydration: HydrationTimer[];
  alerts: AlertRow[];
  tickets: TicketRow[];
  attempts: DeliveryAttempt[];
  downlink: { callSign: string; nextSeq: number }[];
  pours: PourRecord[];
  returned: ReturnedConcrete[];
  volumeAudit: VolumeAudit[];
  correctionIds: CorrectionIdRow[];
  eventLog: EventLogRow[];
}

const TABLES = [
  "frames", "trucks", "positions", "inventory", "demurrage", "tonnageLog", "tonnageCorrections", "hydration",
  "alerts", "tickets", "attempts", "downlink", "pours", "returned", "volumeAudit", "correctionIds", "eventLog",
] as const;

function emptyState(): State {
  return {
    nextId: 1, frames: [], trucks: [], positions: [], inventory: [], demurrage: [], tonnageLog: [],
    tonnageCorrections: [], hydration: [], alerts: [], tickets: [], attempts: [], downlink: [], pours: [],
    returned: [], volumeAudit: [], correctionIds: [], eventLog: [],
  };
}

function snapshot(s: State): State {
  const copy = { nextId: s.nextId } as Record<string, unknown>;
  for (const t of TABLES) copy[t] = (s[t] as object[]).map((r) => ({ ...r }));
  return copy as unknown as State;
}

/** Called before every write with the operation name. Throw to simulate a write failure. */
export type FailureHook = (op: string) => void;

export interface InMemoryRepoOptions {
  now?: () => Date;
}

export class InMemoryRepo implements AgentRepo, AgentRepoTransactions {
  private state: State = emptyState();
  private depth = 0;
  private failureHook: FailureHook | undefined;
  private readonly now: () => Date;

  constructor(opts: InMemoryRepoOptions = {}) {
    this.now = opts.now ?? (() => new Date());
  }

  /** Install (or clear with `undefined`) the failure hook. */
  setFailureHook(hook: FailureHook | undefined): void {
    this.failureHook = hook;
  }

  /** Runs `fn`. A throw restores all state to the start of the outermost transaction. Nested calls join it. */
  async transaction<T>(fn: (repo: AgentRepo) => Promise<T>): Promise<T> {
    if (this.depth > 0) return fn(this);
    const saved = snapshot(this.state);
    this.depth++;
    try {
      return await fn(this);
    } catch (err) {
      this.state = saved;
      throw err;
    } finally {
      this.depth--;
    }
  }

  private write(op: string): void {
    this.failureHook?.(op);
  }

  private newId(): number {
    return this.state.nextId++;
  }

  // frames and positions

  async insertFrame(f: NewFrame): Promise<InsertResult> {
    this.write("insertFrame");
    const existing = this.state.frames.find((r) => r.frameId === f.frameId);
    if (existing) {
      existing.dupCount += 1; // the first Channel is kept
      return { inserted: false, id: existing.id };
    }
    const id = this.newId();
    this.state.frames.push({
      netTonnageTenths: null, scaleTicket: null, tonnageInBounds: null, payload: null,
      ...f, id, dupCount: 0,
    } as FrameRow);
    return { inserted: true, id };
  }

  async getFrameByFrameId(frameId: string): Promise<FrameRow | undefined> {
    const r = this.state.frames.find((x) => x.frameId === frameId);
    return r && { ...r };
  }

  async listFrames(limit: number, offset: number): Promise<FrameRow[]> {
    return [...this.state.frames]
      .sort((a, b) => b.frameTs.getTime() - a.frameTs.getTime() || b.id - a.id)
      .slice(offset, offset + limit)
      .map((r) => ({ ...r }));
  }

  async insertPosition(p: NewPosition): Promise<InsertResult> {
    this.write("insertPosition");
    const existing = this.state.positions.find((r) => r.frameId === p.frameId);
    if (existing) {
      existing.dupCount += 1;
      return { inserted: false, id: existing.id };
    }
    const id = this.newId();
    this.state.positions.push({ ...p, id, dupCount: 0 });
    return { inserted: true, id };
  }

  async getLatestPosition(callSign: string): Promise<PositionRow | undefined> {
    let best: PositionRow | undefined;
    for (const r of this.state.positions) {
      if (r.callSign !== callSign) continue;
      if (!best || r.frameTs.getTime() >= best.frameTs.getTime()) best = r;
    }
    return best && { ...best };
  }

  async listPositions(q: PositionQuery): Promise<PositionRow[]> {
    return this.state.positions
      .filter((r) =>
        r.callSign === q.callSign &&
        (q.from === undefined || r.frameTs.getTime() >= q.from.getTime()) &&
        (q.to === undefined || r.frameTs.getTime() <= q.to.getTime()))
      .sort((a, b) => b.frameTs.getTime() - a.frameTs.getTime() || b.id - a.id)
      .slice(q.offset, q.offset + q.limit)
      .map((r) => ({ ...r }));
  }

  async deletePositionsBefore(cutoff: Date): Promise<number> {
    this.write("deletePositionsBefore");
    const before = this.state.positions.length;
    this.state.positions = this.state.positions.filter((r) => r.frameTs.getTime() >= cutoff.getTime());
    return before - this.state.positions.length;
  }

  // trucks

  async listTrucks(): Promise<Truck[]> {
    return this.state.trucks.map((r) => ({ ...r }));
  }

  async getTruck(callSign: string): Promise<Truck | undefined> {
    const r = this.state.trucks.find((x) => x.callSign === callSign);
    return r && { ...r };
  }

  async upsertTruck(t: TruckPatch): Promise<void> {
    this.write("upsertTruck");
    const existing = this.state.trucks.find((x) => x.callSign === t.callSign);
    if (existing) {
      for (const [k, v] of Object.entries(t)) if (v !== undefined) (existing as unknown as Record<string, unknown>)[k] = v;
      return;
    }
    if (t.vehicleClass === undefined) throw new Error(`vehicleClass is required to create truck ${t.callSign}`);
    const row: Truck = {
      lastStatus: null, lastStatusTs: null, lastFrameTs: null, lastSeenAt: null, lastLat: null, lastLon: null,
      lastPositionTs: null, openLoadedFrameId: null, loadedAt: null, loadingSite: null,
      ...stripUndefined(t),
      vehicleClass: t.vehicleClass,
    };
    this.state.trucks.push(row);
  }

  // inventory

  async addInventory(plant: PlantCode, agg: Aggregate, deltaTenths: number, at?: Date): Promise<number> {
    this.write("addInventory");
    const when = at ?? this.now();
    const row = this.state.inventory.find((r) => r.plantCode === plant && r.aggregate === agg);
    if (row) {
      row.levelTenths += deltaTenths;
      row.updatedAt = when;
      return row.levelTenths;
    }
    this.state.inventory.push({ plantCode: plant, aggregate: agg, levelTenths: deltaTenths, updatedAt: when });
    return deltaTenths;
  }

  async getInventory(plant: PlantCode, agg: Aggregate): Promise<number | undefined> {
    return this.state.inventory.find((r) => r.plantCode === plant && r.aggregate === agg)?.levelTenths;
  }

  async listInventory(): Promise<InventoryRow[]> {
    return this.state.inventory
      .map((r) => ({ ...r }))
      .sort((a, b) => (a.plantCode === b.plantCode ? cmp(a.aggregate, b.aggregate) : cmp(a.plantCode, b.plantCode)));
  }

  // demurrage

  async insertDemurrage(e: DemurrageEvent): Promise<void> {
    this.write("insertDemurrage");
    if (e.frameId != null && this.state.demurrage.some((r) => r.frameId === e.frameId)) {
      throw new UniqueViolationError("uq_demurrage_frame_id");
    }
    this.state.demurrage.push({
      frameId: null, ...e, id: this.newId(), kind: "LOADING", ticketId: null, updatedAt: null,
    });
  }

  async upsertSiteDemurrage(e: SiteDemurrage): Promise<void> {
    this.write("upsertSiteDemurrage");
    const existing = this.state.demurrage.find((r) => r.ticketId === e.ticketId);
    if (existing) {
      existing.callSign = e.callSign;
      existing.loadingSite = e.loadingSite;
      existing.freeMinutes = e.freeMinutes;
      existing.waitSeconds = e.waitSeconds;
      existing.excessMinutes = e.excessMinutes;
      existing.chargeCents = e.chargeCents;
      existing.updatedAt = e.at;
      return;
    }
    this.state.demurrage.push({
      id: this.newId(), kind: "SITE", frameId: null, ticketId: e.ticketId, callSign: e.callSign,
      loadingSite: e.loadingSite, freeMinutes: e.freeMinutes, waitSeconds: e.waitSeconds,
      excessMinutes: e.excessMinutes, chargeCents: e.chargeCents, createdAt: e.at, updatedAt: e.at,
    });
  }

  async listDemurrage(): Promise<DemurrageRow[]> {
    return this.state.demurrage.map((r) => ({ ...r }));
  }

  // tonnage log, corrections

  async insertTonnageLog(e: NewTonnageEntry): Promise<number> {
    this.write("insertTonnageLog");
    if (this.state.tonnageLog.some((r) => r.dumpFrameId === e.dumpFrameId)) {
      throw new UniqueViolationError("uq_tonnage_dump_frame");
    }
    const id = this.newId();
    this.state.tonnageLog.push({ loadedFrameId: null, scaleTicket: null, ...e, id, corrected: false });
    return id;
  }

  async getTonnageLog(id: number): Promise<TonnageLogRow | undefined> {
    const r = this.state.tonnageLog.find((x) => x.id === id);
    return r && { ...r };
  }

  async updateTonnageLog(id: number, patch: Partial<Pick<TonnageLogRow, "tonnageTenths" | "tonnageSource" | "corrected">>): Promise<void> {
    this.write("updateTonnageLog");
    const r = this.state.tonnageLog.find((x) => x.id === id);
    if (!r) return;
    Object.assign(r, stripUndefined(patch));
  }

  async listTonnageLog(from: Date, to: Date): Promise<TonnageLogRow[]> {
    return this.state.tonnageLog
      .filter((r) => r.ts.getTime() >= from.getTime() && r.ts.getTime() < to.getTime())
      .sort((a, b) => a.ts.getTime() - b.ts.getTime() || a.id - b.id)
      .map((r) => ({ ...r }));
  }

  async lockTonnageLog(id: number): Promise<TonnageLogRow | undefined> {
    // One transaction runs at a time in memory, so the lock is implicit.
    return this.getTonnageLog(id);
  }

  async listTonnageCorrections(tonnageLogId: number): Promise<TonnageCorrectionRow[]> {
    return this.state.tonnageCorrections
      .filter((r) => r.tonnageLogId === tonnageLogId)
      .sort((a, b) => a.correctedAt.getTime() - b.correctedAt.getTime() || a.id - b.id)
      .map((r) => ({ ...r }));
  }

  async insertTonnageCorrection(c: NewTonnageCorrection): Promise<number> {
    this.write("insertTonnageCorrection");
    if (this.state.tonnageCorrections.some((r) => r.correctionId === c.correctionId)) {
      throw new UniqueViolationError("uq_corr_id");
    }
    const id = this.newId();
    this.state.tonnageCorrections.push({ ...c, id });
    return id;
  }

  async findTonnageCorrectionByCorrectionId(correctionId: string): Promise<TonnageCorrectionRow | undefined> {
    const r = this.state.tonnageCorrections.find((x) => x.correctionId === correctionId);
    return r && { ...r };
  }

  // hydration

  async startHydration(t: HydrationTimer): Promise<void> {
    this.write("startHydration");
    const i = this.state.hydration.findIndex((r) => r.callSign === t.callSign);
    if (i >= 0) this.state.hydration[i] = { ...t };
    else this.state.hydration.push({ ...t });
  }

  async getHydration(callSign: string): Promise<HydrationTimer | undefined> {
    const r = this.state.hydration.find((x) => x.callSign === callSign);
    return r && { ...r };
  }

  async listActiveHydration(): Promise<HydrationTimer[]> {
    return this.state.hydration.filter((r) => r.state === "ACTIVE")
      .sort((a, b) => (a.callSign < b.callSign ? -1 : a.callSign > b.callSign ? 1 : 0)).map((r) => ({ ...r }));
  }

  async updateHydration(callSign: string, patch: HydrationPatch): Promise<void> {
    this.write("updateHydration");
    const r = this.state.hydration.find((x) => x.callSign === callSign);
    if (r) Object.assign(r, stripUndefined(patch));
  }

  async cancelHydration(callSign: string): Promise<void> {
    this.write("cancelHydration");
    const r = this.state.hydration.find((x) => x.callSign === callSign);
    if (r && r.state === "ACTIVE") r.state = "CANCELLED";
  }

  // alerts

  async insertAlert(a: NewAlert): Promise<number> {
    this.write("insertAlert");
    if (a.frameId != null && this.state.alerts.some((r) => r.type === a.type && r.frameId === a.frameId)) {
      throw new UniqueViolationError("uq_alerts_type_frame");
    }
    const id = this.newId();
    this.state.alerts.push({
      callSign: null, plantCode: null, aggregate: null, levelTenths: null, thresholdTenths: null,
      remainingSeconds: null, frameId: null, tonnageLogId: null, ticketId: null, detail: null,
      ...stripUndefined(a),
      id, status: a.status ?? "ACTIVE", acknowledgedAt: null, acknowledgedBy: null,
    });
    return id;
  }

  async getAlert(id: number): Promise<AlertRow | undefined> {
    const r = this.state.alerts.find((x) => x.id === id);
    return r && { ...r };
  }

  async findAlerts(q: AlertQuery): Promise<AlertRow[]> {
    return this.state.alerts
      .filter((r) =>
        (q.type === undefined || r.type === q.type) &&
        (q.status === undefined || r.status === q.status) &&
        (q.plantCode === undefined || r.plantCode === q.plantCode) &&
        (q.aggregate === undefined || r.aggregate === q.aggregate) &&
        (q.ticketId === undefined || r.ticketId === q.ticketId) &&
        (q.frameId === undefined || r.frameId === q.frameId) &&
        (q.tonnageLogId === undefined || r.tonnageLogId === q.tonnageLogId))
      .map((r) => ({ ...r }));
  }

  async updateAlert(id: number, patch: AlertPatch): Promise<void> {
    this.write("updateAlert");
    const r = this.state.alerts.find((x) => x.id === id);
    if (r) Object.assign(r, stripUndefined(patch));
  }

  async resolveVolumeAlerts(ticketId: number): Promise<void> {
    this.write("resolveVolumeAlerts");
    for (const r of this.state.alerts) {
      if (r.type === "VOLUME_REVIEW" && r.ticketId === ticketId && r.status !== "RESOLVED") r.status = "RESOLVED";
    }
  }

  // tickets

  async insertTicket(t: NewTicket): Promise<number> {
    this.write("insertTicket");
    if (this.state.tickets.some((r) => r.ticketId === t.ticketId && r.revision === t.revision)) {
      throw new UniqueViolationError("uq_ticket_rev");
    }
    const id = this.newId();
    this.state.tickets.push({
      batchingPlant: null, notes: "", attemptCount: 0, nextRetryAt: null, ackedAt: null, ackChannel: null,
      ...stripUndefined(t),
      id,
    } as TicketRow);
    return id;
  }

  private latestTicket(ticketId: number): TicketRow | undefined {
    let best: TicketRow | undefined;
    for (const r of this.state.tickets) {
      if (r.ticketId === ticketId && (!best || r.revision > best.revision)) best = r;
    }
    return best;
  }

  async getTicketLatest(ticketId: number): Promise<TicketRow | undefined> {
    const r = this.latestTicket(ticketId);
    return r && { ...r };
  }

  async getTicketRevision(ticketId: number, revision: number): Promise<TicketRow | undefined> {
    const r = this.state.tickets.find((x) => x.ticketId === ticketId && x.revision === revision);
    return r && { ...r };
  }

  async listTicketRevisions(ticketId: number): Promise<TicketRow[]> {
    return this.state.tickets.filter((r) => r.ticketId === ticketId).sort((a, b) => a.revision - b.revision).map((r) => ({ ...r }));
  }

  async listTicketsLatest(): Promise<TicketRow[]> {
    const latest = new Map<number, TicketRow>();
    for (const r of this.state.tickets) {
      const cur = latest.get(r.ticketId);
      if (!cur || r.revision > cur.revision) latest.set(r.ticketId, r);
    }
    return [...latest.values()].sort((a, b) => a.ticketId - b.ticketId).map((r) => ({ ...r }));
  }

  async nextTicketId(): Promise<number> {
    let max = 0;
    for (const r of this.state.tickets) if (r.ticketId > max) max = r.ticketId;
    return max + 1;
  }

  async updateTicket(ticketId: number, revision: number, patch: TicketPatch): Promise<void> {
    this.write("updateTicket");
    const r = this.state.tickets.find((x) => x.ticketId === ticketId && x.revision === revision);
    if (r) Object.assign(r, stripUndefined(patch));
  }

  async findQualifyingTicket(callSign: string, loadedAt: Date): Promise<TicketRow | undefined> {
    const latest = new Map<number, TicketRow>();
    for (const r of this.state.tickets) {
      const cur = latest.get(r.ticketId);
      if (!cur || r.revision > cur.revision) latest.set(r.ticketId, r);
    }
    let best: TicketRow | undefined;
    for (const r of latest.values()) {
      if (r.callSign !== callSign) continue;
      if (r.ticketStatus !== "SENT" && r.ticketStatus !== "ACKNOWLEDGED") continue;
      if (r.batchTime.getTime() > loadedAt.getTime()) continue;
      if (!best || r.batchTime.getTime() > best.batchTime.getTime()) best = r;
    }
    return best && { ...best };
  }

  async setTicketStatusForward(ticketId: number, to: TicketStatus): Promise<boolean> {
    this.write("setTicketStatusForward");
    const r = this.latestTicket(ticketId);
    if (!r || !FORWARD_FROM[to].includes(r.ticketStatus)) return false;
    r.ticketStatus = to;
    return true;
  }

  // delivery attempts

  async insertDeliveryAttempt(a: NewDeliveryAttempt): Promise<number> {
    this.write("insertDeliveryAttempt");
    const id = this.newId();
    this.state.attempts.push({ endedAt: null, ...a, id });
    return id;
  }

  async listDeliveryAttempts(ticketId: number, revision?: number): Promise<DeliveryAttempt[]> {
    return this.state.attempts
      .filter((r) => r.ticketId === ticketId && (revision === undefined || r.revision === revision))
      .map((r) => ({ ...r }));
  }

  async listLatestDeliveryAttempts(): Promise<DeliveryAttempt[]> {
    const latest = new Map<number, DeliveryAttempt>();
    for (const r of this.state.attempts) {
      const cur = latest.get(r.ticketId);
      if (!cur || r.id > cur.id) latest.set(r.ticketId, r);
    }
    return [...latest.values()].sort((a, b) => a.ticketId - b.ticketId).map((r) => ({ ...r }));
  }

  async updateDeliveryAttempt(id: number, patch: DeliveryAttemptPatch): Promise<void> {
    this.write("updateDeliveryAttempt");
    const r = this.state.attempts.find((x) => x.id === id);
    if (r) Object.assign(r, stripUndefined(patch));
  }

  async listPendingRetries(): Promise<TicketRow[]> {
    const latest = new Map<number, TicketRow>();
    for (const r of this.state.tickets) {
      const cur = latest.get(r.ticketId);
      if (!cur || r.revision > cur.revision) latest.set(r.ticketId, r);
    }
    return [...latest.values()]
      .filter((r) => r.deliveryState === "PENDING" && r.nextRetryAt !== null)
      .sort((a, b) => a.ticketId - b.ticketId).map((r) => ({ ...r }));
  }

  async insertEventLog(e: NewEventLog): Promise<number> {
    this.write("insertEventLog");
    const id = this.newId();
    this.state.eventLog.push({ ...e, detail: e.detail ?? null, id });
    return id;
  }

  async listEventLog(kind?: string): Promise<EventLogRow[]> {
    return this.state.eventLog.filter((r) => kind === undefined || r.kind === kind).sort((a, b) => a.id - b.id).map((r) => ({ ...r }));
  }

  async clearTicketRetries(ticketId: number): Promise<void> {
    this.write("clearTicketRetries");
    for (const r of this.state.tickets) if (r.ticketId === ticketId) r.nextRetryAt = null;
  }

  // downlink counters

  async nextDownlinkSeq(callSign: string): Promise<number> {
    this.write("nextDownlinkSeq");
    let row = this.state.downlink.find((r) => r.callSign === callSign);
    if (!row) {
      row = { callSign, nextSeq: 0 };
      this.state.downlink.push(row);
    }
    const seq = row.nextSeq;
    row.nextSeq = (seq + 1) % 65536;
    return seq;
  }

  // pour records

  async getPour(ticketId: number): Promise<PourRecord | undefined> {
    const r = this.state.pours.find((x) => x.ticketId === ticketId);
    return r && { ...r };
  }

  async lockPour(ticketId: number): Promise<PourRecord | undefined> {
    // One transaction runs at a time in memory, so the lock is implicit.
    return this.getPour(ticketId);
  }

  async upsertPour(p: PourRecordPatch): Promise<PourRecord> {
    this.write("upsertPour");
    const { at, ...fields } = p;
    const existing = this.state.pours.find((r) => r.ticketId === p.ticketId);
    if (existing) {
      Object.assign(existing, stripUndefined(fields));
      existing.updatedAt = at;
      return { ...existing };
    }
    const row: PourRecord = {
      pouredTenths: null, returnedTenths: null, reasonCode: null, signeeName: null, arrivedAt: null,
      pourStartedAt: null, pourCompleteAt: null, returnedAt: null, returnPlantCode: null, onSiteWaitSec: null,
      pourDurationSec: null, channel: null, corrected: false, ticketRevision: 0, callSign: "", orderedTenths: 0,
      ...stripUndefined(fields),
      id: this.newId(), createdAt: at, updatedAt: at,
    };
    this.state.pours.push(row);
    return { ...row };
  }

  async listPours(q: PourQuery = {}): Promise<PourRecord[]> {
    const ranged = q.from !== undefined || q.to !== undefined;
    const rows = this.state.pours.filter((r) => {
      if (q.callSign !== undefined && r.callSign !== q.callSign) return false;
      if (q.ticketId !== undefined && r.ticketId !== q.ticketId) return false;
      if (ranged) {
        if (!r.pourCompleteAt) return false;
        const t = r.pourCompleteAt.getTime();
        if (q.from !== undefined && t < q.from.getTime()) return false;
        if (q.to !== undefined && t > q.to.getTime()) return false;
      }
      return true;
    });
    rows.sort((a, b) =>
      (b.pourCompleteAt?.getTime() ?? -Infinity) - (a.pourCompleteAt?.getTime() ?? -Infinity) || b.id - a.id);
    const off = q.offset ?? 0;
    return rows.slice(off, q.limit === undefined ? undefined : off + q.limit).map((r) => ({ ...r }));
  }

  async listReturnedConcrete(q: ReturnedQuery = {}): Promise<ReturnedConcrete[]> {
    const rows = this.state.returned.filter((r) =>
      (q.disposition === undefined || r.disposition === q.disposition) &&
      (q.plant === undefined || r.plantCode === q.plant) &&
      (q.from === undefined || r.returnedAt.getTime() >= q.from.getTime()) &&
      (q.to === undefined || r.returnedAt.getTime() <= q.to.getTime()));
    rows.sort((a, b) => b.returnedAt.getTime() - a.returnedAt.getTime() || b.id - a.id);
    const off = q.offset ?? 0;
    return rows.slice(off, q.limit === undefined ? undefined : off + q.limit).map((r) => ({ ...r }));
  }

  // returned concrete

  async getReturnedConcrete(ticketId: number): Promise<ReturnedConcrete | undefined> {
    const r = this.state.returned.find((x) => x.ticketId === ticketId);
    return r && { ...r };
  }

  async lockReturnedConcrete(id: number): Promise<ReturnedConcrete | undefined> {
    const r = this.state.returned.find((x) => x.id === id);
    return r && { ...r };
  }

  async upsertReturnedConcrete(p: ReturnedConcretePatch): Promise<ReturnedConcrete> {
    this.write("upsertReturnedConcrete");
    const existing = this.state.returned.find((r) => r.ticketId === p.ticketId);
    if (existing) {
      Object.assign(existing, stripUndefined(p));
      return { ...existing };
    }
    if (p.plantCode === undefined || p.volumeTenths === undefined || p.reasonCode === undefined || p.returnedAt === undefined) {
      throw new Error(`plantCode, volumeTenths, reasonCode and returnedAt are required to create returned concrete for ticket ${p.ticketId}`);
    }
    const row: ReturnedConcrete = {
      disposition: "PENDING", dispositionBy: null, dispositionAt: null,
      ...stripUndefined(p),
      id: this.newId(),
      plantCode: p.plantCode, volumeTenths: p.volumeTenths, reasonCode: p.reasonCode, returnedAt: p.returnedAt,
    };
    this.state.returned.push(row);
    return { ...row };
  }

  // volume audit

  async insertVolumeAudit(a: NewVolumeAudit): Promise<void> {
    this.write("insertVolumeAudit");
    if (a.correctionId != null && this.state.volumeAudit.some((r) => r.correctionId === a.correctionId)) {
      throw new UniqueViolationError("uq_volume_correction_id");
    }
    this.state.volumeAudit.push({
      correctionId: null, oldPouredTenths: null, oldReturnedTenths: null, oldReasonCode: null, resultSnapshot: null,
      ...stripUndefined(a),
      id: this.newId(),
    });
  }

  async insertVolumeAuditOnce(a: NewVolumeAudit): Promise<{ inserted: boolean; entry: VolumeAudit }> {
    if (a.correctionId != null) {
      const stored = this.state.volumeAudit.find((r) => r.correctionId === a.correctionId);
      if (stored) return { inserted: false, entry: { ...stored } };
    }
    await this.insertVolumeAudit(a);
    const entry = this.state.volumeAudit[this.state.volumeAudit.length - 1]!;
    return { inserted: true, entry: { ...entry } };
  }

  async lockTicketLatest(ticketId: number): Promise<TicketRow | undefined> {
    return this.getTicketLatest(ticketId); // one transaction runs at a time in memory
  }

  async findVolumeAuditByCorrectionId(id: string): Promise<VolumeAudit | undefined> {
    const r = this.state.volumeAudit.find((x) => x.correctionId === id);
    return r && { ...r };
  }

  async listVolumeAudit(ticketId: number): Promise<VolumeAudit[]> {
    return this.state.volumeAudit
      .filter((r) => r.ticketId === ticketId)
      .sort((a, b) => a.at.getTime() - b.at.getTime() || a.id - b.id)
      .map((r) => ({ ...r }));
  }

  // unchanged corrections

  async insertCorrectionId(c: NewCorrectionId): Promise<void> {
    this.write("insertCorrectionId");
    if (this.state.correctionIds.some((r) => r.correctionId === c.correctionId)) {
      throw new UniqueViolationError("uq_correction_ids_id");
    }
    this.state.correctionIds.push({ ...c, id: this.newId() });
  }

  async findCorrectionId(correctionId: string): Promise<CorrectionIdRow | undefined> {
    const r = this.state.correctionIds.find((x) => x.correctionId === correctionId);
    return r && { ...r };
  }
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function stripUndefined<T extends object>(o: T): T {
  const out = {} as Record<string, unknown>;
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out as T;
}
