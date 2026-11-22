import {
  mysqlTable, bigint, int, smallint, tinyint, varchar, char, double, datetime, mysqlEnum,
  uniqueIndex, index, json, customType, boolean, primaryKey,
} from "drizzle-orm/mysql-core";

// All tables: InnoDB, utf8mb4 (database default / pool charset). All timestamps are UTC DATETIME(3).
// Tonnage and inventory are integer tenths, charges are integer cents.
const varbinary = (name: string, length: number) =>
  customType<{ data: Buffer }>({ dataType: () => `varbinary(${length})` })(name);
const dt = (name: string) => datetime(name, { mode: "date", fsp: 3 });
const id = () => bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey();
const u = (name: string) => bigint(name, { mode: "number", unsigned: true });

export const CHANNELS = ["RADIO", "INTERNET"] as const;
export const PLANT_CODES = [
  "CONCRETE_PLANT_1", "CONCRETE_PLANT_2", "CONCRETE_PLANT_3", "CONCRETE_PLANT_4", "CONCRETE_PLANT_5",
] as const;
export const ALERT_TYPES = [
  "LOW_STOCK", "HYDRATION_WARNING", "HYDRATION_EXPIRY", "TONNAGE_REVIEW", "VOLUME_REVIEW",
] as const;
export const DISPOSITIONS = ["PENDING", "REUSED", "WASTED", "CREDITED"] as const;
export const DEMURRAGE_KINDS = ["LOADING", "SITE"] as const;

export const frames = mysqlTable("frames", {
  id: id(),
  frameId: varchar("frame_id", { length: 32 }).notNull(),
  callSign: varchar("call_sign", { length: 8 }).notNull(),
  status: tinyint("status", { unsigned: true }).notNull(), // 0xA0-0xA3, 0xC1, 0xD0-0xD3
  sourceCode: smallint("source_code", { unsigned: true }).notNull(),
  destCode: smallint("dest_code", { unsigned: true }).notNull(),
  lat: double("lat").notNull(),
  lon: double("lon").notNull(),
  seq: smallint("seq", { unsigned: true }).notNull(),
  frameTs: dt("frame_ts").notNull(),
  channel: mysqlEnum("channel", CHANNELS).notNull(), // channel of first receipt, never updated
  receivedAt: dt("received_at").notNull(),
  netTonnageTenths: int("net_tonnage_tenths", { unsigned: true }),
  scaleTicket: varchar("scale_ticket", { length: 16 }),
  tonnageInBounds: boolean("tonnage_in_bounds"),
  payload: varbinary("payload", 255),
  raw: varbinary("raw", 286).notNull(),
  dupCount: int("dup_count", { unsigned: true }).notNull().default(0),
}, (t) => [
  uniqueIndex("uq_frames_frame_id").on(t.frameId),
  index("ix_frames_call_ts").on(t.callSign, t.frameTs),
  index("ix_frames_ts").on(t.frameTs),
]);

export const trucks = mysqlTable("trucks", {
  callSign: varchar("call_sign", { length: 8 }).primaryKey(),
  vehicleClass: varchar("vehicle_class", { length: 32 }).notNull(),
  lastStatus: tinyint("last_status", { unsigned: true }),
  lastStatusTs: dt("last_status_ts"),
  lastFrameTs: dt("last_frame_ts"),
  lastSeenAt: dt("last_seen_at"),
  lastLat: double("last_lat"),
  lastLon: double("last_lon"),
  lastPositionTs: dt("last_position_ts"),
  openLoadedFrameId: varchar("open_loaded_frame_id", { length: 32 }),
  loadedAt: dt("loaded_at"),
  loadingSite: varchar("loading_site", { length: 32 }),
});

export const positions = mysqlTable("positions", {
  id: id(),
  frameId: varchar("frame_id", { length: 32 }).notNull(),
  callSign: varchar("call_sign", { length: 8 }).notNull(),
  lat: double("lat").notNull(),
  lon: double("lon").notNull(),
  speedKmh: smallint("speed_kmh", { unsigned: true }).notNull(),
  headingDeg: smallint("heading_deg", { unsigned: true }).notNull(),
  lastStatus: tinyint("last_status", { unsigned: true }).notNull(),
  sourceCode: smallint("source_code", { unsigned: true }).notNull(),
  destCode: smallint("dest_code", { unsigned: true }).notNull(),
  frameTs: dt("frame_ts").notNull(),
  channel: mysqlEnum("channel", CHANNELS).notNull(),
  receivedAt: dt("received_at").notNull(),
  dupCount: int("dup_count", { unsigned: true }).notNull().default(0),
}, (t) => [
  uniqueIndex("uq_positions_frame_id").on(t.frameId),
  index("ix_positions_call_ts").on(t.callSign, t.frameTs),
  index("ix_positions_ts").on(t.frameTs),
]);

export const inventory = mysqlTable("inventory", {
  plantCode: varchar("plant_code", { length: 32 }).notNull(),
  aggregate: mysqlEnum("aggregate", ["QUARTZITE", "LIMESTONE"]).notNull(),
  levelTenths: int("level_tenths").notNull(), // signed
  updatedAt: dt("updated_at").notNull(),
}, (t) => [
  primaryKey({ columns: [t.plantCode, t.aggregate] }),
]);

export const demurrageEvents = mysqlTable("demurrage_events", {
  id: id(),
  kind: mysqlEnum("kind", DEMURRAGE_KINDS).notNull().default("LOADING"),
  frameId: varchar("frame_id", { length: 32 }), // the EN_ROUTE frame, LOADING only
  ticketId: u("ticket_id"), // SITE only
  callSign: varchar("call_sign", { length: 8 }).notNull(),
  loadingSite: varchar("loading_site", { length: 64 }).notNull(),
  freeMinutes: int("free_minutes", { unsigned: true }).notNull(),
  waitSeconds: int("wait_seconds", { unsigned: true }).notNull(),
  excessMinutes: int("excess_minutes", { unsigned: true }).notNull(),
  chargeCents: bigint("charge_cents", { mode: "number", unsigned: true }).notNull(),
  createdAt: dt("created_at").notNull(),
  updatedAt: dt("updated_at"), // nullable so the additive migration needs no backfill
}, (t) => [
  uniqueIndex("uq_demurrage_frame_id").on(t.frameId),
  uniqueIndex("uq_demurrage_ticket_id").on(t.ticketId),
]);

export const tonnageLog = mysqlTable("tonnage_log", {
  id: id(),
  dumpFrameId: varchar("dump_frame_id", { length: 32 }).notNull(),
  loadedFrameId: varchar("loaded_frame_id", { length: 32 }),
  callSign: varchar("call_sign", { length: 8 }).notNull(),
  sourceCode: smallint("source_code", { unsigned: true }).notNull(),
  destCode: smallint("dest_code", { unsigned: true }).notNull(),
  aggregate: mysqlEnum("aggregate", ["QUARTZITE", "LIMESTONE"]).notNull(),
  tonnageTenths: int("tonnage_tenths", { unsigned: true }).notNull(),
  tonnageSource: mysqlEnum("tonnage_source", ["ENTERED", "ESTIMATED"]).notNull(),
  scaleTicket: varchar("scale_ticket", { length: 16 }),
  lat: double("lat").notNull(),
  lon: double("lon").notNull(),
  ts: dt("ts").notNull(),
  corrected: boolean("corrected").notNull().default(false),
}, (t) => [
  uniqueIndex("uq_tonnage_dump_frame").on(t.dumpFrameId),
  index("ix_tonnage_ts").on(t.ts),
]);

export const tonnageCorrections = mysqlTable("tonnage_corrections", {
  id: id(),
  correctionId: char("correction_id", { length: 36 }).notNull(),
  tonnageLogId: u("tonnage_log_id").notNull(),
  dispatcher: varchar("dispatcher", { length: 64 }).notNull(),
  correctedAt: dt("corrected_at").notNull(),
  oldTenths: int("old_tenths", { unsigned: true }).notNull(),
  newTenths: int("new_tenths", { unsigned: true }).notNull(),
  resultSnapshot: json("result_snapshot").notNull(),
}, (t) => [
  uniqueIndex("uq_corr_id").on(t.correctionId),
  index("ix_corr_entry").on(t.tonnageLogId, t.correctedAt),
]);

export const hydrationTimers = mysqlTable("hydration_timers", {
  callSign: varchar("call_sign", { length: 8 }).primaryKey(),
  startedAt: dt("started_at").notNull(),
  expiresAt: dt("expires_at").notNull(),
  warnAt: dt("warn_at").notNull(),
  ticketId: u("ticket_id"),
  warningEmitted: boolean("warning_emitted").notNull().default(false),
  state: mysqlEnum("state", ["ACTIVE", "CANCELLED", "EXPIRED"]).notNull(),
}, (t) => [
  index("ix_hydration_state_exp").on(t.state, t.expiresAt),
]);

export const alerts = mysqlTable("alerts", {
  id: id(),
  type: mysqlEnum("type", ALERT_TYPES).notNull(),
  status: mysqlEnum("status", ["ACTIVE", "ACKNOWLEDGED", "RESOLVED"]).notNull(),
  callSign: varchar("call_sign", { length: 8 }),
  plantCode: varchar("plant_code", { length: 32 }),
  aggregate: mysqlEnum("aggregate", ["QUARTZITE", "LIMESTONE"]),
  levelTenths: int("level_tenths"),
  thresholdTenths: int("threshold_tenths"),
  remainingSeconds: int("remaining_seconds"),
  frameId: varchar("frame_id", { length: 32 }),
  tonnageLogId: u("tonnage_log_id"),
  ticketId: u("ticket_id"),
  detail: json("detail"),
  createdAt: dt("created_at").notNull(),
  acknowledgedAt: dt("acknowledged_at"),
  acknowledgedBy: varchar("acknowledged_by", { length: 64 }),
}, (t) => [
  index("ix_alerts_type_status").on(t.type, t.status),
  uniqueIndex("uq_alerts_type_frame").on(t.type, t.frameId),
  index("ix_alerts_ticket").on(t.ticketId),
]);

export const tickets = mysqlTable("tickets", {
  id: id(),
  ticketId: u("ticket_id").notNull(),
  revision: tinyint("revision", { unsigned: true }).notNull(),
  action: mysqlEnum("action", ["ISSUE", "CANCEL"]).notNull(),
  callSign: varchar("call_sign", { length: 8 }).notNull(),
  customer: varchar("customer", { length: 64 }).notNull(),
  jobSite: varchar("job_site", { length: 64 }).notNull(),
  siteLat: double("site_lat").notNull(),
  siteLon: double("site_lon").notNull(),
  mixDesign: varchar("mix_design", { length: 16 }).notNull(),
  volumeTenths: smallint("volume_tenths", { unsigned: true }).notNull(),
  batchTime: dt("batch_time").notNull(),
  batchingPlant: mysqlEnum("batching_plant", PLANT_CODES), // optional, not in the Ticket Body
  notes: varchar("notes", { length: 255 }).notNull().default(""),
  ticketStatus: mysqlEnum("ticket_status", ["CREATED", "SENT", "ACKNOWLEDGED", "ARRIVED_POURING", "COMPLETED", "CANCELLED"]).notNull(),
  deliveryState: mysqlEnum("delivery_state", ["PENDING", "DELIVERED", "UNDELIVERED"]).notNull(),
  attemptCount: tinyint("attempt_count", { unsigned: true }).notNull().default(0),
  nextRetryAt: dt("next_retry_at"),
  ackedAt: dt("acked_at"),
  ackChannel: mysqlEnum("ack_channel", CHANNELS),
  createdAt: dt("created_at").notNull(),
}, (t) => [
  uniqueIndex("uq_ticket_rev").on(t.ticketId, t.revision),
  index("ix_tickets_call").on(t.callSign, t.deliveryState),
  index("ix_tickets_retry").on(t.nextRetryAt),
]);

export const ticketDeliveries = mysqlTable("ticket_deliveries", {
  id: id(),
  ticketId: u("ticket_id").notNull(),
  revision: tinyint("revision", { unsigned: true }).notNull(),
  attemptNo: tinyint("attempt_no", { unsigned: true }).notNull(),
  transport: mysqlEnum("transport", ["INTERNET", "VHF"]).notNull(),
  startedAt: dt("started_at").notNull(),
  endedAt: dt("ended_at"),
  result: mysqlEnum("result", ["PUSHED", "TX_PENDING", "SENT", "FAILED_NO_STATION", "FAILED_TX", "TIMEOUT"]).notNull(),
}, (t) => [
  index("ix_deliv_ticket").on(t.ticketId, t.revision, t.attemptNo),
]);

export const ticketDownlinkCounters = mysqlTable("ticket_downlink_counters", {
  callSign: varchar("call_sign", { length: 8 }).primaryKey(),
  nextSeq: smallint("next_seq", { unsigned: true }).notNull(),
});

export const eventLog = mysqlTable("event_log", {
  id: id(),
  kind: varchar("kind", { length: 32 }).notNull(),
  detail: json("detail"),
  at: dt("at").notNull(),
}, (t) => [
  index("ix_event_log_at").on(t.at),
]);

// One row per Ticket ID (Req 36.15). No foreign key: a frame may name an unknown ticket.
export const pourRecords = mysqlTable("pour_records", {
  id: id(),
  ticketId: u("ticket_id").notNull(),
  ticketRevision: tinyint("ticket_revision", { unsigned: true }).notNull(),
  callSign: varchar("call_sign", { length: 8 }).notNull(),
  orderedTenths: int("ordered_tenths", { unsigned: true }).notNull(),
  pouredTenths: int("poured_tenths", { unsigned: true }),
  returnedTenths: int("returned_tenths", { unsigned: true }),
  reasonCode: tinyint("reason_code", { unsigned: true }),
  signeeName: varchar("signee_name", { length: 32 }),
  arrivedAt: dt("arrived_at"),
  pourStartedAt: dt("pour_started_at"),
  pourCompleteAt: dt("pour_complete_at"),
  returnedAt: dt("returned_at"),
  returnPlantCode: varchar("return_plant_code", { length: 16 }),
  onSiteWaitSec: int("on_site_wait_sec", { unsigned: true }),
  pourDurationSec: int("pour_duration_sec", { unsigned: true }),
  channel: mysqlEnum("channel", CHANNELS),
  corrected: boolean("corrected").notNull().default(false),
  createdAt: dt("created_at").notNull(),
  updatedAt: dt("updated_at").notNull(),
}, (t) => [
  uniqueIndex("uq_pour_ticket").on(t.ticketId),
  index("ix_pour_complete").on(t.pourCompleteAt),
  index("ix_pour_call").on(t.callSign, t.pourCompleteAt),
]);

// One row per Ticket ID (Req 37.7).
export const returnedConcrete = mysqlTable("returned_concrete", {
  id: id(),
  ticketId: u("ticket_id").notNull(),
  plantCode: varchar("plant_code", { length: 16 }).notNull(), // CONCRETE_PLANT_1..5 or UNASSIGNED
  volumeTenths: int("volume_tenths", { unsigned: true }).notNull(),
  reasonCode: tinyint("reason_code", { unsigned: true }).notNull(),
  returnedAt: dt("returned_at").notNull(),
  disposition: mysqlEnum("disposition", DISPOSITIONS).notNull().default("PENDING"),
  dispositionBy: varchar("disposition_by", { length: 64 }),
  dispositionAt: dt("disposition_at"),
}, (t) => [
  uniqueIndex("uq_returned_ticket").on(t.ticketId),
  index("ix_returned_disp").on(t.disposition, t.returnedAt),
  index("ix_returned_plant").on(t.plantCode, t.returnedAt),
]);

// Volume Audit Entries and applied Volume Corrections (Req 38.4, 38.8).
export const volumeAudit = mysqlTable("volume_audit", {
  id: id(),
  correctionId: char("correction_id", { length: 36 }), // null for a driver re-entry; unique when present
  ticketId: u("ticket_id").notNull(),
  actorKind: mysqlEnum("actor_kind", ["DISPATCHER", "DRIVER"]).notNull(),
  actor: varchar("actor", { length: 64 }).notNull(),
  at: dt("at").notNull(),
  oldPouredTenths: int("old_poured_tenths", { unsigned: true }),
  oldReturnedTenths: int("old_returned_tenths", { unsigned: true }),
  oldReasonCode: tinyint("old_reason_code", { unsigned: true }),
  newPouredTenths: int("new_poured_tenths", { unsigned: true }).notNull(),
  newReturnedTenths: int("new_returned_tenths", { unsigned: true }).notNull(),
  newReasonCode: tinyint("new_reason_code", { unsigned: true }).notNull(),
  resultSnapshot: json("result_snapshot"),
}, (t) => [
  uniqueIndex("uq_volume_correction_id").on(t.correctionId),
  index("ix_volume_audit_ticket").on(t.ticketId, t.at),
]);

// Correction IDs that wrote no audit row because the new values equalled the current ones. Lets a repeat return the
// first result (Req 30.7, 30.8, 38.4, 38.5). Applied corrections are found through their audit rows.
export const correctionIds = mysqlTable("correction_ids", {
  id: id(),
  correctionId: char("correction_id", { length: 36 }).notNull(),
  kind: mysqlEnum("kind", ["TONNAGE", "VOLUME"]).notNull(),
  targetId: u("target_id").notNull(), // tonnage log entry id or ticket id
  resultSnapshot: json("result_snapshot").notNull(),
  recordedAt: dt("recorded_at").notNull(),
}, (t) => [
  uniqueIndex("uq_correction_ids_id").on(t.correctionId),
]);
