// Dashboard client state built from the sync snapshot and events (Req 6.2, 6.7, 6.8, 7.3, 7.6, 7.8, 19.5, 27.1, 27.2,
// 36.14, 37.8, 38.9, 39.5, 46.6, 46.7, 46.9, 46.10, 46.11). Plain TypeScript with no browser dependency, so Node
// tests drive it directly. The snapshot always replaces the lists, events then change them in order. A frame, beacon
// or ACK whose Frame ID was already applied changes nothing, so a duplicate never counts twice (Req 6.8, 19.5).
import { dumpUnroutedDetail, haulReviewDetail, lowStockDetail, volumeReviewDetail } from "../copy/alert-text";
import { formatLocalTime } from "../copy/format";
import type { PanelId } from "../copy/panel-states";
import type {
  BroadcastMessage, Channel, SessionCounts, SnapshotMessage, Wire,
} from "../server/sync/messages";
import { ALERT_TYPE_NAMES, AlertStore, type AlertStorage, type AlertTypeName } from "../ui/alerts/severity";

export type { Channel, SessionCounts, Wire };

function browserStorage(): AlertStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}
export type ConnectionState = "online" | "offline";
/** Data load state of one panel (Req 46.9, 46.10). */
export type LoadState = "loading" | "ready" | "error";
/** What a panel renders: one of the four designed states, or its data. */
export type PanelView = "loading" | "error" | "offline" | "empty" | "ready";

export const PANEL_IDS: readonly PanelId[] = ["map", "fleet", "alerts", "tickets", "inventory", "volumes", "logs"];

/** Frame list cap. The list is sorted by frame time, newest first (Req 6.1). */
export const MAX_FRAMES = 500;
const MAX_DEMURRAGE = 200;

export interface TruckView {
  callSign: string;
  vehicleClass: string | null;
  lastStatus: number | null;
  lastStatusMs: number | null;
  lastSeenMs: number | null;
  lastLat: number | null;
  lastLon: number | null;
  lastPositionMs: number | null;
  /** `NO CONTACT` flag from the server sweep (Req 28.8, 28.9). */
  noContact: boolean;
  loadingSite: string | null;
}

export interface FrameEntry {
  frameId: string;
  /** Channel of first receipt (Req 6.1, 7.8). */
  channel: Channel;
  frameMs: number;
  frame: Wire;
}

export interface FleetSnapshot {
  connection: ConnectionState;
  load: Readonly<Record<PanelId, LoadState>>;
  /** UTC milliseconds of the last update each panel received, null before the first one (Req 46.11). */
  lastUpdateMs: Readonly<Record<PanelId, number | null>>;
  /** Latest of all panel update times. */
  lastUpdateAnyMs: number | null;
  trucks: readonly TruckView[];
  frames: readonly FrameEntry[];
  inventory: readonly Wire[];
  tickets: readonly Wire[];
  tonnageToday: readonly Wire[];
  hydration: readonly Wire[];
  pours: readonly Wire[];
  returnedConcrete: readonly Wire[];
  demurrage: readonly Wire[];
  /** `DailyVolumeSummary` of the current operational day from the snapshot (Req 39.5). */
  volumeSummary: Wire | null;
  /**
   * `server.operationalDayOffsetMinutes` from the snapshot, or null when the snapshot carries none (an older server) or
   * none has arrived. With `pours` and `tickets` it lets the volumes panel compute the daily summary with the server's own
   * aggregation, so it follows `pour` and `returned` messages (task 20.10, Req 39.5). Read it through
   * `operationalDayOffset`, which falls back to the Config Client's value.
   */
  operationalDayOffsetMinutes: number | null;
  counts: SessionCounts;
}

/**
 * Operational day offset for the volumes panel: the snapshot's value, else the configured one from the Config Client.
 * An older server sends no offset in its snapshot, and the client then uses the configuration (Req 39.5;
 * ghostlink-admin-maps Req 13.13, 13.15). There is no built-in default.
 */
export function operationalDayOffset(
  snapshot: Pick<FleetSnapshot, "operationalDayOffsetMinutes">,
  config: { operationalDayOffsetMinutes: number },
): number {
  return snapshot.operationalDayOffsetMinutes ?? config.operationalDayOffsetMinutes;
}

export interface FleetStateOptions {
  now?: () => number;
  alerts?: AlertStore;
}

const emptyCounts = (): SessionCounts => ({
  statusFrames: { RADIO: 0, INTERNET: 0 },
  beacons: { RADIO: 0, INTERNET: 0 },
  acks: { RADIO: 0, INTERNET: 0 },
  validStatusFrames: 0,
  discards: 0,
});

const isObj = (v: unknown): v is Wire => v !== null && typeof v === "object" && !Array.isArray(v);
const str = (w: Wire, k: string): string | null => (typeof w[k] === "string" ? (w[k] as string) : null);
const num = (w: Wire, k: string): number | null => (typeof w[k] === "number" && Number.isFinite(w[k]) ? (w[k] as number) : null);
const ms = (w: Wire, k: string): number | null => {
  const s = str(w, k);
  if (s === null) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
};
const isChannel = (v: unknown): v is Channel => v === "RADIO" || v === "INTERNET";

function isCounts(v: unknown): v is SessionCounts {
  if (!isObj(v)) return false;
  const pair = (p: unknown) => isObj(p) && typeof p.RADIO === "number" && typeof p.INTERNET === "number";
  return pair(v.statusFrames) && pair(v.beacons) && pair(v.acks)
    && typeof v.validStatusFrames === "number" && typeof v.discards === "number";
}

const LIST_KEYS = ["fleet", "inventory", "alerts", "tickets", "hydration", "tonnageToday", "pours", "returnedConcrete"] as const;

/** Maps panel ids to the data each message kind touches. */
const TOUCH = {
  frame: ["fleet", "map", "logs"],
  beacon: ["fleet", "map", "logs"],
  ack: ["tickets", "logs"],
  ticket: ["tickets", "alerts"],
  tonnage: ["inventory", "logs"],
  inventory: ["inventory"],
  pour: ["tickets", "volumes", "fleet"],
  returned: ["volumes", "logs"],
  demurrage: ["volumes", "logs"],
  alert: ["alerts"],
  noContact: ["fleet", "map", "alerts"],
  counts: ["logs"],
  notice: ["alerts"],
} as const satisfies Record<string, readonly PanelId[]>;

export class FleetState {
  private readonly now: () => number;
  /** The alert store of task 25.5. Panels read it with `getSnapshot` and `subscribe`. */
  readonly alerts: AlertStore;

  private connection: ConnectionState = "offline";
  private load = Object.fromEntries(PANEL_IDS.map((p) => [p, "loading"])) as Record<PanelId, LoadState>;
  private lastUpdate = Object.fromEntries(PANEL_IDS.map((p) => [p, null])) as Record<PanelId, number | null>;
  private trucks = new Map<string, TruckView>();
  private noContactFlags = new Map<string, boolean>();
  /** Call signs whose flag changed by a `noContact` message since the last snapshot. */
  private flagTouched = new Set<string>();
  private frames: FrameEntry[] = [];
  private seenFrames = new Set<string>();
  private seenBeacons = new Set<string>();
  private seenAcks = new Set<string>();
  private inventory = new Map<string, Wire>();
  private tickets = new Map<number, Wire>();
  private tonnage: Wire[] = [];
  private hydration: Wire[] = [];
  private pours = new Map<number, Wire>();
  private returned = new Map<number, Wire>();
  private demurrage: Wire[] = [];
  private volumeSummary: Wire | null = null;
  /** From the snapshot message only. Null until a snapshot carries one (ghostlink-admin-maps Req 13.13, 13.15). */
  private dayOffsetMinutes: number | null = null;
  private counts: SessionCounts = emptyCounts();

  private view: FleetSnapshot;
  private readonly listeners = new Set<() => void>();

  constructor(options: FleetStateOptions = {}) {
    this.now = options.now ?? Date.now;
    this.alerts = options.alerts ?? new AlertStore({ storage: browserStorage() });
    this.view = this.build();
  }

  getSnapshot = (): FleetSnapshot => this.view;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  get connectionState(): ConnectionState {
    return this.connection;
  }

  /** What `panel` renders now. `hasData` says whether the panel has anything to list (Req 46.9, 46.10, 46.11). */
  panelView(panel: PanelId, hasData: boolean): PanelView {
    if (this.load[panel] === "error") return "error";
    if (this.load[panel] === "loading") return this.connection === "offline" ? "offline" : "loading";
    if (this.connection === "offline") return "offline";
    return hasData ? "ready" : "empty";
  }

  // ------------------------------------------------------------ connection

  setConnection(state: ConnectionState): void {
    if (this.connection === state) return;
    this.connection = state;
    this.emit();
  }

  /** The snapshot could not be read. Panels that have not loaded show their error state (Req 46.9). */
  markError(): void {
    for (const p of PANEL_IDS) if (this.load[p] !== "ready") this.load[p] = "error";
    this.emit();
  }

  // -------------------------------------------------------------- snapshot

  /** Replaces the server-owned state. Returns false and marks an error when the message is malformed (Req 7.3). */
  applySnapshot(message: unknown): boolean {
    const m = message as Partial<SnapshotMessage> | null;
    if (!isObj(m) || m.type !== "snapshot" || !LIST_KEYS.every((k) => Array.isArray(m[k])) || !isCounts(m.counts)
      || !isObj(m.volumeSummaryToday)) {
      this.markError();
      return false;
    }
    const at = this.now();
    this.trucks = new Map();
    for (const w of m.fleet!) if (isObj(w) && str(w, "callSign")) this.trucks.set(str(w, "callSign")!, this.truckFromWire(w));
    this.flagTouched.clear();
    this.inventory = new Map();
    for (const w of m.inventory!) if (isObj(w)) this.inventory.set(this.inventoryKey(w), w);
    this.tickets = new Map();
    for (const w of m.tickets!) if (isObj(w) && num(w, "ticketId") !== null) this.tickets.set(num(w, "ticketId")!, w);
    this.hydration = m.hydration!.filter(isObj);
    this.tonnage = m.tonnageToday!.filter(isObj);
    this.pours = new Map();
    for (const w of m.pours!) if (isObj(w) && num(w, "ticketId") !== null) this.pours.set(num(w, "ticketId")!, w);
    this.returned = new Map();
    for (const w of m.returnedConcrete!) if (isObj(w) && num(w, "ticketId") !== null) this.returned.set(num(w, "ticketId")!, w);
    // The billing log survives a reload, because the server lists its events (Req 9.6). An older server sends none.
    this.demurrage = Array.isArray(m.demurrage) ? m.demurrage.filter(isObj).slice(-MAX_DEMURRAGE) : [];
    this.volumeSummary = m.volumeSummaryToday!;
    this.dayOffsetMinutes = typeof m.operationalDayOffsetMinutes === "number" && Number.isFinite(m.operationalDayOffsetMinutes)
      ? m.operationalDayOffsetMinutes : null;
    this.counts = structuredClone(m.counts);
    this.syncAlertsFromSnapshot(m.alerts!.filter(isObj), at);
    for (const p of PANEL_IDS) {
      this.load[p] = "ready";
      this.lastUpdate[p] = at;
    }
    this.emit();
    return true;
  }

  /**
   * Seeds `NO CONTACT` flags from `GET /api/fleet`, because the snapshot carries none. A flag that a `noContact`
   * message set since the snapshot is kept (Req 28.8).
   */
  seedNoContact(rows: readonly unknown[]): void {
    let changed = false;
    for (const r of rows) {
      if (!isObj(r)) continue;
      const callSign = str(r, "callSign");
      if (callSign === null || typeof r.noContact !== "boolean" || this.flagTouched.has(callSign)) continue;
      if (this.setFlag(callSign, r.noContact)) changed = true;
      // The alert follows the flag, so a `NO CONTACT` truck is listed after a reload too (Req 46.6, 46.7).
      if (r.noContact !== (this.alerts.get(`no-contact-${callSign}`) !== undefined)) this.syncNoContactAlert(callSign, r.noContact, this.now());
    }
    if (changed) this.emit();
  }

  // ---------------------------------------------------------------- events

  /** Applies one broadcast message. Unknown or malformed messages are ignored. */
  applyMessage(message: BroadcastMessage | { type: string }): void {
    const m = message as BroadcastMessage;
    const at = this.now();
    let touched: readonly PanelId[] | undefined;
    switch (m.type) {
      case "frame": touched = this.onFrame(m.frame, m.channel) ? TOUCH.frame : undefined; break;
      case "beacon": touched = this.onBeacon(m.position, m.channel, m.positionUpdated) ? TOUCH.beacon : undefined; break;
      case "ack": touched = this.onAck(m) ? TOUCH.ack : undefined; break;
      case "ticket":
        if (isObj(m.ticket) && num(m.ticket, "ticketId") !== null) {
          this.putTicket(m.ticket);
          this.syncUndelivered(this.tickets.get(num(m.ticket, "ticketId")!)!, at); // the latest revision decides
          touched = TOUCH.ticket;
        }
        break;
      case "tonnage":
        if (isObj(m.entry)) {
          const id = num(m.entry, "id");
          const i = id === null ? -1 : this.tonnage.findIndex((e) => num(e, "id") === id);
          this.tonnage = i < 0 ? [...this.tonnage, m.entry] : this.tonnage.map((e, j) => (j === i ? m.entry : e));
          touched = TOUCH.tonnage;
        }
        break;
      case "inventory":
        if (typeof m.plant === "string" && typeof m.level === "number") {
          const row = { plantCode: m.plant, aggregate: m.aggregate, levelTenths: m.level, updatedAt: new Date(at).toISOString() };
          this.inventory.set(this.inventoryKey(row), row);
          touched = TOUCH.inventory;
        }
        break;
      case "pour":
        if (isObj(m.pour) && num(m.pour, "ticketId") !== null) {
          this.pours.set(num(m.pour, "ticketId")!, m.pour);
          if (isObj(m.ticket) && num(m.ticket, "ticketId") !== null) this.putTicket(m.ticket);
          touched = TOUCH.pour;
        }
        break;
      case "returned":
        if (isObj(m.record) && num(m.record, "ticketId") !== null) {
          this.returned.set(num(m.record, "ticketId")!, m.record);
          touched = TOUCH.returned;
        }
        break;
      case "demurrage":
        if (isObj(m.event)) {
          // The event carries no time, so the time it was received stands in for the billing log (Req 9.5).
          this.putDemurrage(typeof m.event.createdAt === "string" ? m.event : { ...m.event, createdAt: new Date(at).toISOString() });
          touched = TOUCH.demurrage;
        }
        break;
      case "alert":
        if (isObj(m.alert) && this.applyServerAlert(m.alert, at)) touched = TOUCH.alert;
        break;
      case "noContact":
        if (typeof m.callSign === "string" && typeof m.flag === "boolean") {
          this.flagTouched.add(m.callSign);
          this.setFlag(m.callSign, m.flag);
          this.syncNoContactAlert(m.callSign, m.flag, at);
          touched = TOUCH.noContact;
        }
        break;
      case "counts":
        if (isCounts(m.counts)) {
          this.counts = structuredClone(m.counts);
          touched = TOUCH.counts;
        }
        break;
      case "notice":
        if (this.onNotice(m.code, m.message, at)) touched = TOUCH.notice;
        break;
      default:
        return;
    }
    if (!touched) return;
    for (const p of touched) this.lastUpdate[p] = at;
    this.emit();
  }

  // --------------------------------------------------------------- handlers

  /** Frame list, truck status and position. A duplicate Frame ID changes nothing (Req 6.8, 19.5, 7.6). */
  private onFrame(frame: Wire, channel: Channel): boolean {
    const frameId = isObj(frame) ? str(frame, "frameId") : null;
    const callSign = isObj(frame) ? str(frame, "callSign") : null;
    if (!frameId || !callSign || !isChannel(channel) || this.seenFrames.has(frameId)) return false;
    this.seenFrames.add(frameId);
    const frameMs = ms(frame, "frameTs") ?? this.now();
    this.frames.push({ frameId, channel, frameMs, frame });
    this.frames.sort((a, b) => b.frameMs - a.frameMs || (a.frameId < b.frameId ? -1 : a.frameId > b.frameId ? 1 : 0));
    if (this.frames.length > MAX_FRAMES) this.frames.length = MAX_FRAMES; // seenFrames keeps the id, so a late repeat stays ignored
    this.counts = {
      ...this.counts,
      statusFrames: { ...this.counts.statusFrames, [channel]: this.counts.statusFrames[channel] + 1 },
      validStatusFrames: this.counts.validStatusFrames + 1,
    };
    const t = this.truck(callSign);
    const status = num(frame, "status");
    // Out-of-order radio frames never move the status back in time (Req 6.2).
    if (status !== null && (t.lastStatusMs === null || frameMs >= t.lastStatusMs)) {
      t.lastStatus = status;
      t.lastStatusMs = frameMs;
    }
    t.lastSeenMs = Math.max(t.lastSeenMs ?? 0, ms(frame, "receivedAt") ?? frameMs);
    this.movePosition(t, num(frame, "lat"), num(frame, "lon"), frameMs);
    return true;
  }

  /** A beacon moves the marker and refreshes last-seen, never the status (Req 27.1, 27.2). */
  private onBeacon(position: Wire, channel: Channel, positionUpdated: boolean): boolean {
    const frameId = isObj(position) ? str(position, "frameId") : null;
    const callSign = isObj(position) ? str(position, "callSign") : null;
    if (!frameId || !callSign || !isChannel(channel) || this.seenBeacons.has(frameId)) return false;
    this.seenBeacons.add(frameId);
    this.counts = {
      ...this.counts,
      beacons: { ...this.counts.beacons, [channel]: this.counts.beacons[channel] + 1 },
    };
    const t = this.truck(callSign);
    const frameMs = ms(position, "frameTs") ?? this.now();
    t.lastSeenMs = Math.max(t.lastSeenMs ?? 0, ms(position, "receivedAt") ?? frameMs);
    if (positionUpdated) this.movePosition(t, num(position, "lat"), num(position, "lon"), frameMs);
    return true;
  }

  private onAck(m: Extract<BroadcastMessage, { type: "ack" }>): boolean {
    if (typeof m.frameId !== "string" || !isChannel(m.channel) || this.seenAcks.has(m.frameId)) return false;
    this.seenAcks.add(m.frameId);
    this.counts = { ...this.counts, acks: { ...this.counts.acks, [m.channel]: this.counts.acks[m.channel] + 1 } };
    return true;
  }

  private onNotice(code: unknown, message: unknown, at: number): boolean {
    if ((code !== "NO_TRANSMIT_STATION" && code !== "NO_AUDIO_PERMISSION") || typeof message !== "string") return false;
    const id = `notice-${code}`;
    this.alerts.upsert({
      id, type: "NO_TX_STATION", createdMs: this.alerts.get(id)?.createdMs ?? at,
      subject: code === "NO_AUDIO_PERMISSION" ? "AUDIO" : "STATION", detail: message,
    });
    return true;
  }

  // ------------------------------------------------------------------ alerts

  private applyServerAlert(w: Wire, at: number): boolean {
    const serverId = num(w, "id");
    const type = str(w, "type");
    if (serverId === null || !type || !(ALERT_TYPE_NAMES as readonly string[]).includes(type)) return false;
    const id = `alert-${serverId}`;
    const status = str(w, "status");
    if (status === "RESOLVED") {
      this.alerts.resolve(id);
      return true;
    }
    const ticketId = num(w, "ticketId");
    this.alerts.upsert({
      id,
      type: type as AlertTypeName,
      createdMs: ms(w, "createdAt") ?? this.alerts.get(id)?.createdMs ?? at,
      subject: str(w, "callSign") ?? (ticketId !== null ? String(ticketId) : str(w, "plantCode") ?? ""),
      detail: this.alertDetail(w, type),
      ref: { serverId, callSign: str(w, "callSign"), tonnageLogId: num(w, "tonnageLogId"), ticketId },
    });
    if (status === "ACKNOWLEDGED") this.alerts.acknowledge(id, ms(w, "acknowledgedAt") ?? at);
    return true;
  }

  private alertDetail(w: Wire, type: string): string {
    const plant = str(w, "plantCode") ?? "plant";
    switch (type) {
      case "LOW_STOCK":
        return lowStockDetail(plant, str(w, "aggregate") ?? "aggregate", num(w, "levelTenths"), num(w, "thresholdTenths"));
      case "HYDRATION_WARNING":
      case "HYDRATION_EXPIRY": {
        const s = num(w, "remainingSeconds");
        return type === "HYDRATION_EXPIRY"
          ? `Truck ${str(w, "callSign") ?? ""} passed its hydration limit. Call the driver.`
          : `Truck ${str(w, "callSign") ?? ""} has ${s === null ? "?" : Math.max(0, Math.round(s / 60))} min of hydration time left. Pour or call the driver.`;
      }
      case "TONNAGE_REVIEW": {
        const d = isObj(w.detail) ? w.detail : {};
        if (d.preCutover === true) {
          // The frame number is the sequence part of the Frame ID `callSign:seq:timestamp` (haul-cubic-yards Req 4.8).
          const seq = Number(str(w, "frameId")?.split(":")[1]);
          return haulReviewDetail(null, null, null, { frameId: Number.isFinite(seq) ? seq : null, callSign: str(w, "callSign") });
        }
        return haulReviewDetail(num(d, "reportedTenths"), num(d, "minTenths"), num(d, "maxTenths"));
      }
      case "DUMP_UNROUTED": {
        // `createdAt` is the frame timestamp of the dump (haul-cubic-yards Req 12.2, 12.6).
        const d = isObj(w.detail) ? w.detail : {};
        const seq = Number(str(w, "frameId")?.split(":")[1]);
        return dumpUnroutedDetail(
          str(w, "callSign"), Number.isFinite(seq) ? seq : null, num(d, "sourceCode"), num(d, "destCode"), ms(w, "createdAt"),
        );
      }
      case "VOLUME_REVIEW": {
        const d = isObj(w.detail) ? w.detail : {};
        return volumeReviewDetail({
          ticketId: num(w, "ticketId"),
          ticketVolumeTenths: num(d, "ticketVolumeTenths"),
          pouredTenths: num(d, "pouredTenths"),
          returnedTenths: num(d, "returnedTenths"),
          toleranceTenths: num(d, "toleranceTenths"),
          conditions: Array.isArray(d.conditions) ? d.conditions.filter((c): c is string => typeof c === "string") : [],
        });
      }
      default:
        return type;
    }
  }

  /** Keeps `alerts` the server lists and resolves server alerts that are gone (Req 46.7). */
  private syncAlertsFromSnapshot(list: Wire[], at: number): void {
    const want = new Set<string>();
    for (const w of list) {
      if (this.applyServerAlert(w, at) && num(w, "id") !== null) want.add(`alert-${num(w, "id")}`);
    }
    for (const w of this.tickets.values()) this.syncUndelivered(w, at);
    const keep = (id: string) => !id.startsWith("alert-") || want.has(id);
    const s = this.alerts.getSnapshot();
    for (const a of [...s.active, ...s.acknowledged]) if (!keep(a.id)) this.alerts.resolve(a.id);
    // `NO CONTACT` alerts follow the flags, which the snapshot does not carry. They are re-derived by `seedNoContact`.
  }

  /** An `UNDELIVERED` ticket stays an alert until the state changes (Req 31.13, 46.6). */
  private syncUndelivered(ticket: Wire, at: number): void {
    const ticketId = num(ticket, "ticketId");
    if (ticketId === null) return;
    const id = `undelivered-${ticketId}`;
    if (str(ticket, "deliveryState") === "UNDELIVERED" && str(ticket, "ticketStatus") !== "CANCELLED") {
      const attempts = num(ticket, "attemptCount") ?? 0;
      this.alerts.upsert({
        // The alert is identified by Ticket ID and target call sign (Req 31.13).
        id, type: "UNDELIVERED", createdMs: this.alerts.get(id)?.createdMs ?? at,
        subject: str(ticket, "callSign") ? `${ticketId} ${str(ticket, "callSign")}` : String(ticketId),
        detail: `Ticket ${ticketId} is undelivered after ${attempts} attempts. Resend the ticket or call the driver.`,
      });
    } else {
      this.alerts.resolve(id);
    }
  }

  private syncNoContactAlert(callSign: string, flag: boolean, at: number): void {
    const id = `no-contact-${callSign}`;
    if (!flag) {
      this.alerts.resolve(id);
      return;
    }
    const last = this.trucks.get(callSign)?.lastSeenMs;
    this.alerts.upsert({
      id, type: "NO_CONTACT", createdMs: this.alerts.get(id)?.createdMs ?? at, subject: callSign,
      detail: last != null
        ? `Truck ${callSign} has sent no frame since ${formatLocalTime(last)}. Call the driver on voice.`
        : `Truck ${callSign} has sent no frame. Call the driver on voice.`,
    });
  }

  // ----------------------------------------------------------------- helpers

  private truckFromWire(w: Wire): TruckView {
    const callSign = str(w, "callSign")!;
    return {
      callSign,
      vehicleClass: str(w, "vehicleClass"),
      lastStatus: num(w, "lastStatus"),
      lastStatusMs: ms(w, "lastStatusTs"),
      lastSeenMs: ms(w, "lastSeenAt"),
      lastLat: num(w, "lastLat"),
      lastLon: num(w, "lastLon"),
      lastPositionMs: ms(w, "lastPositionTs"),
      noContact: typeof w.noContact === "boolean" ? w.noContact : this.noContactFlags.get(callSign) ?? false,
      loadingSite: str(w, "loadingSite"),
    };
  }

  /** The row for a call sign, created when a frame arrives from a truck the snapshot did not list. */
  private truck(callSign: string): TruckView {
    let t = this.trucks.get(callSign);
    if (!t) {
      t = {
        callSign, vehicleClass: null, lastStatus: null, lastStatusMs: null, lastSeenMs: null, lastLat: null,
        lastLon: null, lastPositionMs: null, noContact: this.noContactFlags.get(callSign) ?? false, loadingSite: null,
      };
      this.trucks.set(callSign, t);
    }
    return t;
  }

  private movePosition(t: TruckView, lat: number | null, lon: number | null, atMs: number): void {
    if (lat === null || lon === null) return;
    if (t.lastPositionMs !== null && atMs < t.lastPositionMs) return;
    t.lastLat = lat;
    t.lastLon = lon;
    t.lastPositionMs = atMs;
  }

  private setFlag(callSign: string, flag: boolean): boolean {
    const prev = this.noContactFlags.get(callSign) ?? false;
    this.noContactFlags.set(callSign, flag);
    const t = this.trucks.get(callSign);
    if (t && t.noContact !== flag) {
      t.noContact = flag;
      return true;
    }
    return prev !== flag;
  }

  private inventoryKey(w: Wire): string {
    return `${str(w, "plantCode") ?? ""}:${str(w, "aggregate") ?? ""}`;
  }

  /** Keeps the highest revision of a ticket. */
  private putTicket(ticket: Wire): void {
    const id = num(ticket, "ticketId");
    if (id === null) return;
    const prev = this.tickets.get(id);
    if (prev && (num(prev, "revision") ?? 0) > (num(ticket, "revision") ?? 0)) return;
    this.tickets.set(id, ticket);
  }

  /** Site Demurrage is keyed by Ticket ID and replaced on update. Loading events are keyed by `id` and appended (Req 9.8). */
  private putDemurrage(event: Wire): void {
    // A loading event has an `id`. One already listed by the snapshot replaces its row, so it shows once (Req 9.5, 9.6).
    const id = num(event, "id");
    if (id !== null && num(event, "ticketId") === null) {
      const i = this.demurrage.findIndex((e) => num(e, "id") === id && num(e, "ticketId") === null);
      if (i >= 0) {
        this.demurrage = this.demurrage.map((e, j) => (j === i ? event : e));
        return;
      }
    }
    const ticketId = num(event, "ticketId");
    if (ticketId !== null) {
      const i = this.demurrage.findIndex((e) => num(e, "ticketId") === ticketId);
      if (i >= 0) {
        this.demurrage = this.demurrage.map((e, j) => (j === i ? event : e));
        return;
      }
    }
    this.demurrage = [...this.demurrage, event].slice(-MAX_DEMURRAGE);
  }

  private emit(): void {
    this.view = this.build();
    for (const l of [...this.listeners]) l();
  }

  private build(): FleetSnapshot {
    const times = Object.values(this.lastUpdate).filter((t): t is number => t !== null);
    return {
      connection: this.connection,
      load: { ...this.load },
      lastUpdateMs: { ...this.lastUpdate },
      lastUpdateAnyMs: times.length ? Math.max(...times) : null,
      trucks: [...this.trucks.values()].map((t) => ({ ...t })).sort((a, b) => (a.callSign < b.callSign ? -1 : a.callSign > b.callSign ? 1 : 0)),
      frames: [...this.frames],
      inventory: [...this.inventory.values()],
      tickets: [...this.tickets.values()],
      tonnageToday: [...this.tonnage],
      hydration: [...this.hydration],
      pours: [...this.pours.values()],
      returnedConcrete: [...this.returned.values()],
      demurrage: [...this.demurrage],
      volumeSummary: this.volumeSummary,
      operationalDayOffsetMinutes: this.dayOffsetMinutes,
      counts: structuredClone(this.counts),
    };
  }
}
