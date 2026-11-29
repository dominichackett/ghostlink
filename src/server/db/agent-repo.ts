import type {
  frames, trucks, positions, inventory, demurrageEvents, tonnageLog, tonnageCorrections,
  hydrationTimers, alerts, tickets, ticketDeliveries, pourRecords, returnedConcrete, volumeAudit, correctionIds, eventLog,
} from "./schema";

/**
 * Transaction-scoped repository used by the Kiro Crew Agent and ingest (Req 14.8, 14.9, 14.13).
 * `DrizzleRepo` (task 7.4) is the production implementation and `InMemoryRepo` serves property tests.
 * All timestamps are UTC `Date`, haul volume (yd³) and stockpile are integer tenths, charges are integer cents.
 */

export type FrameRow = typeof frames.$inferSelect;
export type NewFrame = Omit<typeof frames.$inferInsert, "id" | "dupCount">;
export type Truck = typeof trucks.$inferSelect;
/** `callSign` identifies the row. `undefined` leaves a column unchanged, `null` clears it. `vehicleClass` is required to create a row. */
export type TruckPatch = Partial<Omit<Truck, "callSign">> & { callSign: string };
export type PositionRow = typeof positions.$inferSelect;
export type NewPosition = Omit<typeof positions.$inferInsert, "id" | "dupCount">;
export type InventoryRow = typeof inventory.$inferSelect;
export type DemurrageRow = typeof demurrageEvents.$inferSelect;
export type DemurrageEvent = Omit<typeof demurrageEvents.$inferInsert, "id" | "kind" | "ticketId" | "updatedAt">;
/** Site Demurrage keyed on `ticketId` (Req 36.15). */
export type SiteDemurrage = Omit<typeof demurrageEvents.$inferInsert, "id" | "kind" | "frameId" | "ticketId" | "createdAt" | "updatedAt"> & {
  ticketId: number;
  at: Date;
};
export type TonnageLogRow = typeof tonnageLog.$inferSelect;
export type NewTonnageEntry = Omit<typeof tonnageLog.$inferInsert, "id" | "corrected">;
export type TonnageCorrectionRow = typeof tonnageCorrections.$inferSelect;
export type CorrectionIdRow = typeof correctionIds.$inferSelect;
export type NewCorrectionId = Omit<typeof correctionIds.$inferInsert, "id">;
export type NewTonnageCorrection = Omit<typeof tonnageCorrections.$inferInsert, "id">;
export type HydrationTimer = typeof hydrationTimers.$inferSelect;
export type HydrationPatch = Partial<Omit<HydrationTimer, "callSign">>;
export type AlertRow = typeof alerts.$inferSelect;
export type NewAlert = Omit<typeof alerts.$inferInsert, "id" | "status" | "acknowledgedAt" | "acknowledgedBy"> & {
  status?: AlertRow["status"];
};
export type AlertPatch = Partial<Pick<AlertRow, "status" | "tonnageLogId" | "levelTenths" | "remainingSeconds" | "detail" | "acknowledgedAt" | "acknowledgedBy">>;
export type TicketRow = typeof tickets.$inferSelect;
export type NewTicket = Omit<typeof tickets.$inferInsert, "id" | "attemptCount" | "nextRetryAt" | "ackedAt" | "ackChannel"> & Partial<Pick<TicketRow, "attemptCount" | "nextRetryAt" | "ackedAt" | "ackChannel">>;
export type TicketPatch = Partial<Pick<TicketRow, "deliveryState" | "attemptCount" | "nextRetryAt" | "ackedAt" | "ackChannel" | "ticketStatus">>;
export type TicketStatus = TicketRow["ticketStatus"];
export type DeliveryAttempt = typeof ticketDeliveries.$inferSelect;
export type DeliveryAttemptPatch = Partial<Pick<DeliveryAttempt, "result" | "endedAt">>;
export type NewDeliveryAttempt = Omit<typeof ticketDeliveries.$inferInsert, "id">;
export type PourRecord = typeof pourRecords.$inferSelect;
/** `ticketId` identifies the row. On create, `ticketRevision`, `callSign`, `orderedTenths` and `at` are used. `undefined` leaves a column unchanged, `null` clears it. */
export type PourRecordPatch = Partial<Omit<PourRecord, "id" | "ticketId" | "createdAt" | "updatedAt">> & {
  ticketId: number;
  at: Date;
};
export type ReturnedConcrete = typeof returnedConcrete.$inferSelect;
/** `ticketId` identifies the row. On create `plantCode`, `volumeTenths`, `reasonCode` and `returnedAt` are required. */
export type ReturnedConcretePatch = Partial<Omit<ReturnedConcrete, "id" | "ticketId">> & { ticketId: number };
export type EventLogRow = typeof eventLog.$inferSelect;
export type NewEventLog = Omit<typeof eventLog.$inferInsert, "id">;
export type VolumeAudit = typeof volumeAudit.$inferSelect;
export type NewVolumeAudit = Omit<typeof volumeAudit.$inferInsert, "id">;

/** Read-side filter for Pour Records. `from` and `to` are inclusive bounds on the pour complete time (Req 40.1). */
export interface PourQuery {
  callSign?: string;
  ticketId?: number;
  from?: Date;
  to?: Date;
  limit?: number;
  offset?: number;
}
/** Read-side filter for Returned Concrete Records. `from` and `to` are inclusive bounds on the return time (Req 40.5). */
export interface ReturnedQuery {
  disposition?: ReturnedConcrete["disposition"];
  plant?: string;
  from?: Date;
  to?: Date;
  limit?: number;
  offset?: number;
}

/** Read-side filter for position history. `from` and `to` are inclusive bounds on the frame time (Req 28.10). */
export interface PositionQuery {
  callSign: string;
  from?: Date;
  to?: Date;
  limit: number;
  offset: number;
}

export type PlantCode = string;
export type Aggregate = InventoryRow["aggregate"];

export type AlertType = AlertRow["type"];
export interface AlertQuery {
  type?: AlertType;
  status?: AlertRow["status"];
  plantCode?: string;
  aggregate?: Aggregate;
  ticketId?: number;
  frameId?: string;
  /** Alerts linked to a Haul Log entry (Req 30.17, 30.18). */
  tonnageLogId?: number;
}

/** Thrown when a write would break a unique key (the MySQL error 1062 equivalent). */
export class UniqueViolationError extends Error {
  constructor(readonly key: string) {
    super(`Duplicate entry for unique key ${key}`);
    this.name = "UniqueViolationError";
  }
}

export type InsertResult = { inserted: true; id: number } | { inserted: false; id: number };

export interface AgentRepo {
  // frames and positions: a repeated Frame ID increments `dupCount` and keeps the first Channel (Req 14.6, 14.7)
  insertFrame(f: NewFrame): Promise<InsertResult>;
  getFrameByFrameId(frameId: string): Promise<FrameRow | undefined>;
  /** Frames by frame time descending (then id descending), paged, for `GET /api/frames` (Req 21.2, 21.3). */
  listFrames(limit: number, offset: number): Promise<FrameRow[]>;
  insertPosition(p: NewPosition): Promise<InsertResult>;
  getLatestPosition(callSign: string): Promise<PositionRow | undefined>;
  /** Positions of one call sign by frame time descending (then id descending), paged, for `GET /api/positions` (Req 28.10). */
  listPositions(q: PositionQuery): Promise<PositionRow[]>;
  /** Deletes Positions Table rows with `frameTs < cutoff` and returns the count (daily retention job, Req 28.6). */
  deletePositionsBefore(cutoff: Date): Promise<number>;

  // trucks
  getTruck(callSign: string): Promise<Truck | undefined>;
  /** Every truck row, for the no-contact sweep (Req 28.8). */
  listTrucks(): Promise<Truck[]>;
  upsertTruck(t: TruckPatch): Promise<void>;

  // inventory (integer tenths, signed)
  addInventory(plant: PlantCode, agg: Aggregate, deltaTenths: number, at?: Date): Promise<number>;
  getInventory(plant: PlantCode, agg: Aggregate): Promise<number | undefined>;
  /** Every stored inventory row, ascending by plant then aggregate, for `GET /api/inventory` (Req 21.5). */
  listInventory(): Promise<InventoryRow[]>;

  // demurrage: unique on `frameId` (loading) and on `ticketId` (site)
  insertDemurrage(e: DemurrageEvent): Promise<void>;
  upsertSiteDemurrage(e: SiteDemurrage): Promise<void>;
  listDemurrage(): Promise<DemurrageRow[]>;

  // Haul Log, corrections and audit: unique on `dumpFrameId` and `correctionId`
  insertTonnageLog(e: NewTonnageEntry): Promise<number>;
  getTonnageLog(id: number): Promise<TonnageLogRow | undefined>;
  updateTonnageLog(id: number, patch: Partial<Pick<TonnageLogRow, "volumeTenths" | "volumeSource" | "corrected">>): Promise<void>;
  /** Entries with `from <= ts < to`, ascending by `ts` then `id` (Req 10.3, 10.6). */
  listTonnageLog(from: Date, to: Date): Promise<TonnageLogRow[]>;
  /** `SELECT ... FOR UPDATE` by id. Serialises concurrent corrections of one entry (Req 30.5, 30.7). */
  lockTonnageLog(id: number): Promise<TonnageLogRow | undefined>;
  /** Throws `UniqueViolationError` when `correctionId` is already stored. Rows are never updated or deleted (Req 30.11). */
  insertTonnageCorrection(c: NewTonnageCorrection): Promise<number>;
  findTonnageCorrectionByCorrectionId(correctionId: string): Promise<TonnageCorrectionRow | undefined>;
  /** Haul Volume Audit Entries of one log entry, ascending by `correctedAt` then `id` (Req 30.12). */
  listTonnageCorrections(tonnageLogId: number): Promise<TonnageCorrectionRow[]>;

  // hydration timers: one row per call sign
  startHydration(t: HydrationTimer): Promise<void>;
  getHydration(callSign: string): Promise<HydrationTimer | undefined>;
  /** Timers whose `state` is `ACTIVE`, ascending by call sign. The Scheduler reloads these on startup (Req 11.7). */
  listActiveHydration(): Promise<HydrationTimer[]>;
  updateHydration(callSign: string, patch: HydrationPatch): Promise<void>;
  /** `UPDATE ... SET state = 'CANCELLED' WHERE call_sign = ? AND state = 'ACTIVE'`. A repeated call has no effect. */
  cancelHydration(callSign: string): Promise<void>;

  // alerts: unique on (`type`, `frameId`) when `frameId` is set
  insertAlert(a: NewAlert): Promise<number>;
  getAlert(id: number): Promise<AlertRow | undefined>;
  findAlerts(q: AlertQuery): Promise<AlertRow[]>;
  updateAlert(id: number, patch: AlertPatch): Promise<void>;
  /** Resolves the `ACTIVE` and `ACKNOWLEDGED` `VOLUME_REVIEW` alerts of the ticket (Req 38.6). */
  resolveVolumeAlerts(ticketId: number): Promise<void>;

  // tickets: unique on (`ticketId`, `revision`)
  insertTicket(t: NewTicket): Promise<number>;
  getTicketLatest(ticketId: number): Promise<TicketRow | undefined>;
  getTicketRevision(ticketId: number, revision: number): Promise<TicketRow | undefined>;
  /** Every revision of the ticket, ascending by revision (Req 31.12). */
  listTicketRevisions(ticketId: number): Promise<TicketRow[]>;
  /** Latest revision of every ticket, ascending by Ticket ID (ticket list and sync snapshot, Req 31.12). */
  listTicketsLatest(): Promise<TicketRow[]>;
  /** `SELECT COALESCE(MAX(ticket_id),0)+1 FROM tickets FOR UPDATE`: the next free Ticket ID (Req 31.1). */
  nextTicketId(): Promise<number>;
  updateTicket(ticketId: number, revision: number, patch: TicketPatch): Promise<void>;
  findQualifyingTicket(callSign: string, loadedAt: Date): Promise<TicketRow | undefined>;
  /** Applies to the latest revision and never regresses the status (Req 36.2-36.5). Returns true when the status changed. */
  setTicketStatusForward(ticketId: number, to: TicketStatus): Promise<boolean>;

  // delivery attempts
  insertDeliveryAttempt(a: NewDeliveryAttempt): Promise<number>;
  listDeliveryAttempts(ticketId: number, revision?: number): Promise<DeliveryAttempt[]>;
  /** The latest attempt of every ticket that has one, ascending by Ticket ID (ticket list, Req 31.12). */
  listLatestDeliveryAttempts(): Promise<DeliveryAttempt[]>;
  /** Sets the result and end time of an attempt (`tx.done`, `tx.failed`, timeout). Unknown ids are ignored. */
  updateDeliveryAttempt(id: number, patch: DeliveryAttemptPatch): Promise<void>;
  /**
   * `ticket_pending_retries`: latest revisions with `deliveryState` `PENDING` and a `nextRetryAt`, ascending by
   * Ticket ID. The sender re-arms each after a restart (Req 31.16).
   */
  listPendingRetries(): Promise<TicketRow[]>;
  /** Clears `nextRetryAt` on every revision of the ticket. */
  clearTicketRetries(ticketId: number): Promise<void>;

  // event log (insert-only diagnostics, for example `ACK_REJECTED`, Req 32.14)
  insertEventLog(e: NewEventLog): Promise<number>;
  /** Rows by id ascending, optionally of one `kind`. */
  listEventLog(kind?: string): Promise<EventLogRow[]>;

  // downlink sequence counters: returns the sequence to use and advances the counter (wraps at 65536)
  nextDownlinkSeq(callSign: string): Promise<number>;

  // pour records: unique on `ticketId` (Req 36.15)
  getPour(ticketId: number): Promise<PourRecord | undefined>;
  /** `SELECT ... FOR UPDATE` by Ticket ID. */
  lockPour(ticketId: number): Promise<PourRecord | undefined>;
  upsertPour(p: PourRecordPatch): Promise<PourRecord>;
  /**
   * Pour Records matching the filter, sorted by pour complete time descending then `id` descending (Req 40.1).
   * A range filter excludes records with no pour complete time. Without a range they sort last.
   */
  listPours(q?: PourQuery): Promise<PourRecord[]>;

  // returned concrete: unique on `ticketId` (Req 37.7)
  getReturnedConcrete(ticketId: number): Promise<ReturnedConcrete | undefined>;
  upsertReturnedConcrete(r: ReturnedConcretePatch): Promise<ReturnedConcrete>;
  /** Records matching the filter, sorted by return time descending then `id` descending (Req 40.5). */
  listReturnedConcrete(q?: ReturnedQuery): Promise<ReturnedConcrete[]>;
  /** `SELECT ... FOR UPDATE` by record `id`, for the disposition update (Req 37.5). */
  lockReturnedConcrete(id: number): Promise<ReturnedConcrete | undefined>;

  /** `SELECT ... FOR UPDATE` on the highest revision of the ticket (Req 38.4). */
  lockTicketLatest(ticketId: number): Promise<TicketRow | undefined>;

  // volume audit: unique on `correctionId` when not null (Req 38.4, 38.8)
  /** Throws `UniqueViolationError` when `correctionId` is already stored. */
  insertVolumeAudit(a: NewVolumeAudit): Promise<void>;
  /**
   * Inserts once per Correction ID. A repeated ID writes nothing and returns the stored entry
   * (with its `resultSnapshot`) and `inserted: false` (Req 38.4, 38.8).
   */
  insertVolumeAuditOnce(a: NewVolumeAudit): Promise<{ inserted: boolean; entry: VolumeAudit }>;
  findVolumeAuditByCorrectionId(id: string): Promise<VolumeAudit | undefined>;
  /** Volume Audit Entries of one ticket, ascending by `at` then `id` (Req 40.3). */
  listVolumeAudit(ticketId: number): Promise<VolumeAudit[]>;

  // unchanged corrections: unique on `correctionId` (Req 30.7, 30.8, 38.4, 38.5)
  /** Records a Correction ID that wrote no audit row. Throws `UniqueViolationError` when already recorded. Rows are insert-only. */
  insertCorrectionId(c: NewCorrectionId): Promise<void>;
  findCorrectionId(correctionId: string): Promise<CorrectionIdRow | undefined>;
}

/** Runs `fn` in one transaction. Any thrown error rolls back every write made through the repo. */
export interface AgentRepoTransactions {
  transaction<T>(fn: (repo: AgentRepo) => Promise<T>): Promise<T>;
}
