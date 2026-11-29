import {
  mysqlTable, bigint, int, smallint, tinyint, varchar, char, double, datetime, mysqlEnum,
  uniqueIndex, index, json, customType, boolean, primaryKey, check,
} from "drizzle-orm/mysql-core";
import { sql } from "drizzle-orm";
import { PLANT_CODES } from "../../protocol/plant-codes";

// All tables: InnoDB, utf8mb4 (database default / pool charset). All timestamps are UTC DATETIME(3).
// Haul volume (yd³) and inventory are integer tenths, charges are integer cents.
const varbinary = (name: string, length: number) =>
  customType<{ data: Buffer }>({ dataType: () => `varbinary(${length})` })(name);
const dt = (name: string) => datetime(name, { mode: "date", fsp: 3 });
const id = () => bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey();
const u = (name: string) => bigint(name, { mode: "number", unsigned: true });

export const CHANNELS = ["RADIO", "INTERNET"] as const;
export { PLANT_CODES };
export const ALERT_TYPES = [
  "LOW_STOCK", "HYDRATION_WARNING", "HYDRATION_EXPIRY", "TONNAGE_REVIEW", "VOLUME_REVIEW",
  "DUMP_UNROUTED", // haul-cubic-yards Req 12.7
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
  netVolumeTenths: int("net_tonnage_tenths", { unsigned: true }),
  loadTicket: varchar("scale_ticket", { length: 16 }),
  volumeInBounds: boolean("tonnage_in_bounds"),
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
  volumeTenths: int("tonnage_tenths", { unsigned: true }).notNull(),
  volumeSource: mysqlEnum("tonnage_source", ["ENTERED", "ESTIMATED"]).notNull(),
  loadTicket: varchar("scale_ticket", { length: 16 }),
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
  targetId: u("target_id").notNull(), // Haul Log entry id or ticket id
  resultSnapshot: json("result_snapshot").notNull(),
  recordedAt: dt("recorded_at").notNull(),
}, (t) => [
  uniqueIndex("uq_correction_ids_id").on(t.correctionId),
]);

// ---------------------------------------------------------------------------------------------------------------------
// Database-backed System Configuration, audit and admin accounts (ghostlink-admin-maps, Data Models; Req 1.1, 1.3, 1.4).
// Haul volume and ready-mix volume are integer tenths, money is integer cents. Singleton tables hold one row with id = 1.
// ---------------------------------------------------------------------------------------------------------------------
const singletonId = () => tinyint("id", { unsigned: true }).primaryKey();
const singletonCheck = (table: string) => check(`ck_${table}_singleton`, sql`${sql.identifier("id")} = 1`);
const flag = (name: string) => boolean(name).notNull();

export const CONFIG_SITE_KINDS = ["QUARRY", "PLANT", "POUR_SITE"] as const;
export const CONFIG_STATUS_KEYS = [
  "LOADED", "EN_ROUTE", "DUMPED_AT_HOPPER", "RETURNING",
  "ARRIVED_ON_SITE", "POUR_STARTED", "POUR_COMPLETE", "RETURNED_TO_PLANT",
] as const;
export const CONFIG_AUDIT_ACTIONS = ["CREATE", "UPDATE", "DELETE", "RETIRE", "RESTORE", "SEED", "AUTH"] as const;
export const CONFIG_ACTOR_KINDS = ["ACCOUNT", "SYSTEM", "HOST_CLI"] as const;

// Rows `version` and `seeded`.
export const cfgMeta = mysqlTable("cfg_meta", {
  key: varchar("key", { length: 32 }).primaryKey(),
  intValue: bigint("int_value", { mode: "number" }).notNull(),
  updatedAt: dt("updated_at").notNull(),
});

export const cfgVehicleClasses = mysqlTable("cfg_vehicle_classes", {
  name: varchar("name", { length: 32 }).primaryKey(),
  kind: mysqlEnum("kind", ["DUMP", "READY_MIX"]).notNull(),
  nominalTenths: int("nominal_tenths").notNull(),
  minTenths: int("min_tenths"),
  maxTenths: int("max_tenths"),
});

export const cfgCallSigns = mysqlTable("cfg_call_signs", {
  callSign: varchar("call_sign", { length: 8 }).primaryKey(),
  vehicleClass: varchar("vehicle_class", { length: 32 }).notNull(),
  nominalTenths: int("nominal_tenths"),
  retired: flag("retired"),
  retiredAt: dt("retired_at"),
}, (t) => [
  index("ix_cfg_call_signs_class").on(t.vehicleClass),
]);

// No foreign key to the class or site tables: fromRows checks references and validateConfig reports them.
export const cfgSites = mysqlTable("cfg_sites", {
  code: varchar("code", { length: 32 }).primaryKey(),
  kind: mysqlEnum("kind", CONFIG_SITE_KINDS).notNull(),
  // The default utf8mb4_0900_ai_ci collation makes this unique index case-insensitive.
  name: varchar("name", { length: 64 }).notNull(),
  lat: double("lat").notNull(),
  lon: double("lon").notNull(),
}, (t) => [
  uniqueIndex("uq_cfg_sites_name").on(t.name),
]);

export const cfgLoadingSites = mysqlTable("cfg_loading_sites", {
  siteCode: varchar("site_code", { length: 32 }).primaryKey(),
  freeMinutes: int("free_minutes").notNull(),
  rateCents: int("rate_cents").notNull(),
});

export const cfgLowStock = mysqlTable("cfg_low_stock", {
  plantCode: varchar("plant_code", { length: 32 }).notNull(),
  aggregate: mysqlEnum("aggregate", ["QUARTZITE", "LIMESTONE"]).notNull(),
  tenths: int("tenths").notNull(),
}, (t) => [
  primaryKey({ columns: [t.plantCode, t.aggregate] }),
]);

export const cfgHydration = mysqlTable("cfg_hydration", {
  id: singletonId(),
  maxAgeMin: int("max_age_min").notNull(),
  warningThresholdMin: int("warning_threshold_min").notNull(),
}, () => [singletonCheck("cfg_hydration")]);

export const cfgTransport = mysqlTable("cfg_transport", {
  id: singletonId(),
  reachabilityTimeoutMs: int("reachability_timeout_ms").notNull(),
  internetSendTimeoutMs: int("internet_send_timeout_ms").notNull(),
  backendBaseUrl: varchar("backend_base_url", { length: 255 }).notNull(),
  autoResendOutbox: flag("auto_resend_outbox"),
}, () => [singletonCheck("cfg_transport")]);

// The ten values of SystemConfig.beacon, in the same order.
export const cfgBeacon = mysqlTable("cfg_beacon", {
  id: singletonId(),
  movingIntervalSec: int("moving_interval_sec").notNull(),
  stationaryIntervalSec: int("stationary_interval_sec").notNull(),
  stationarySpeedKmh: int("stationary_speed_kmh").notNull(),
  vhfFloorSec: int("vhf_floor_sec").notNull(),
  maxJitterSec: int("max_jitter_sec").notNull(),
  cadQuietPeriodMs: int("cad_quiet_period_ms").notNull(),
  staleAgeSec: int("stale_age_sec").notNull(),
  maxGpsFixAgeSec: int("max_gps_fix_age_sec").notNull(),
  noContactTimeoutSec: int("no_contact_timeout_sec").notNull(),
  positionRetentionDays: int("position_retention_days").notNull(),
}, () => [singletonCheck("cfg_beacon")]);

export const cfgTickets = mysqlTable("cfg_tickets", {
  id: singletonId(),
  retryIntervalSec: int("retry_interval_sec").notNull(),
  maxAttempts: int("max_attempts").notNull(),
  notesMaxBytes: int("notes_max_bytes").notNull(),
  fragmentSizeBytes: int("fragment_size_bytes").notNull(),
  maxDownlinkBackoffMs: int("max_downlink_backoff_ms").notNull(),
  reassemblyTimeoutSec: int("reassembly_timeout_sec").notNull(),
  pollIntervalSec: int("poll_interval_sec").notNull(),
  maxVolumeTenths: int("max_volume_tenths").notNull(),
}, () => [singletonCheck("cfg_tickets")]);

export const cfgPour = mysqlTable("cfg_pour", {
  id: singletonId(),
  volumeToleranceTenths: int("volume_tolerance_tenths").notNull(),
  siteFreeMinutes: int("site_free_minutes").notNull(),
  siteRateCents: int("site_rate_cents").notNull(),
}, () => [singletonCheck("cfg_pour")]);

export const cfgReturnReasons = mysqlTable("cfg_return_reasons", {
  code: tinyint("code", { unsigned: true }).primaryKey(),
  name: varchar("name", { length: 32 }).notNull(),
  label: varchar("label", { length: 32 }).notNull(),
  retired: flag("retired"),
  retiredAt: dt("retired_at"),
}, (t) => [
  uniqueIndex("uq_cfg_return_reasons_name").on(t.name),
]);

export const cfgStatusLabels = mysqlTable("cfg_status_labels", {
  statusKey: mysqlEnum("status_key", CONFIG_STATUS_KEYS).primaryKey(),
  label: varchar("label", { length: 32 }).notNull(),
});

export const cfgTheme = mysqlTable("cfg_theme", {
  id: singletonId(),
  sunriseLocal: char("sunrise_local", { length: 5 }).notNull(),
  sunsetLocal: char("sunset_local", { length: 5 }).notNull(),
  toNightBelowLux: int("to_night_below_lux").notNull(),
  toDayAboveLux: int("to_day_above_lux").notNull(),
  themeHoldSec: int("theme_hold_sec").notNull(),
  driverVibrationDefault: flag("driver_vibration_default"),
}, () => [singletonCheck("cfg_theme")]);

export const cfgServer = mysqlTable("cfg_server", {
  id: singletonId(),
  radioBufferMaxFrames: int("radio_buffer_max_frames").notNull(),
  operationalDayOffsetMinutes: int("operational_day_offset_minutes").notNull(),
}, () => [singletonCheck("cfg_server")]);

export const cfgMap = mysqlTable("cfg_map", {
  id: singletonId(),
  west: double("west").notNull(),
  south: double("south").notNull(),
  east: double("east").notNull(),
  north: double("north").notNull(),
}, () => [singletonCheck("cfg_map")]);

// No foreign key on actor_account_id, so entries outlive the account.
export const cfgAudit = mysqlTable("cfg_audit", {
  id: id(),
  version: bigint("version", { mode: "number", unsigned: true }).notNull(),
  part: varchar("part", { length: 32 }).notNull(), // a Configuration Part, ACCOUNT or AUTH
  entityKey: varchar("entity_key", { length: 64 }).notNull(),
  action: mysqlEnum("action", CONFIG_AUDIT_ACTIONS).notNull(),
  actorKind: mysqlEnum("actor_kind", CONFIG_ACTOR_KINDS).notNull(),
  actorAccountId: u("actor_account_id"),
  actorName: varchar("actor_name", { length: 64 }).notNull(),
  at: dt("at").notNull(),
  oldValue: json("old_value"),
  newValue: json("new_value"),
  remoteAddr: varchar("remote_addr", { length: 45 }),
}, (t) => [
  index("ix_cfg_audit_version").on(t.version),
  index("ix_cfg_audit_part_key").on(t.part, t.entityKey),
  index("ix_cfg_audit_at").on(t.at),
  index("ix_cfg_audit_actor").on(t.actorName),
]);

export const adminAccounts = mysqlTable("admin_accounts", {
  id: id(),
  username: varchar("username", { length: 32 }).notNull(), // stored lowercase
  passwordHash: varchar("password_hash", { length: 255 }).notNull(),
  enabled: flag("enabled"),
  mustChangePassword: flag("must_change_password"),
  failedCount: int("failed_count").notNull().default(0),
  lockedUntil: dt("locked_until"),
  lastSignInAt: dt("last_sign_in_at"),
  passwordChangedAt: dt("password_changed_at").notNull(),
  createdAt: dt("created_at").notNull(),
  createdBy: varchar("created_by", { length: 64 }).notNull(),
}, (t) => [
  uniqueIndex("uq_admin_accounts_username").on(t.username),
]);

export const adminSessions = mysqlTable("admin_sessions", {
  id: id(),
  accountId: u("account_id").notNull().references(() => adminAccounts.id, { onDelete: "cascade" }),
  tokenHash: char("token_hash", { length: 64 }).notNull(), // SHA-256 hex
  createdAt: dt("created_at").notNull(),
  lastSeenAt: dt("last_seen_at").notNull(),
  absoluteExpiresAt: dt("absolute_expires_at").notNull(),
}, (t) => [
  uniqueIndex("uq_admin_sessions_token").on(t.tokenHash),
  index("ix_admin_sessions_account").on(t.accountId),
  index("ix_admin_sessions_last_seen").on(t.lastSeenAt),
  index("ix_admin_sessions_abs_expiry").on(t.absoluteExpiresAt),
]);
