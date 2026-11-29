// Alert severity, ordering and the alert store of the Alert Area (Req 46.5, 46.6, 46.7).
import type { SeverityName } from "../../design/status";

/** Alert types the Alert Area shows. `UNDELIVERED` is a ticket alert, `NO_CONTACT` a truck flag. */
export const ALERT_TYPE_NAMES = [
  "UNDELIVERED", "NO_CONTACT", "HYDRATION_EXPIRY",
  "HYDRATION_WARNING", "LOW_STOCK", "TONNAGE_REVIEW", "VOLUME_REVIEW", "NO_TX_STATION",
  "DUMP_UNROUTED", // haul-cubic-yards Req 12.5: same severity as the Haul Review Alert, acknowledge only
] as const;
export type AlertTypeName = (typeof ALERT_TYPE_NAMES)[number];

const SEVERITY_BY_TYPE: Record<AlertTypeName, SeverityName> = {
  UNDELIVERED: "critical",
  NO_CONTACT: "critical",
  HYDRATION_EXPIRY: "critical",
  HYDRATION_WARNING: "warning",
  LOW_STOCK: "warning",
  TONNAGE_REVIEW: "warning",
  VOLUME_REVIEW: "warning",
  NO_TX_STATION: "warning",
  DUMP_UNROUTED: "warning",
};

/** Pure severity mapping of design.md "Alert Area" (Req 46.6). */
export function severityOf(alertType: AlertTypeName): SeverityName {
  return SEVERITY_BY_TYPE[alertType];
}

const SEVERITY_RANK: Record<SeverityName, number> = { critical: 0, warning: 1, info: 2 };

/** Types whose rows have an `OPEN` button for the correction dialog (Req 46.6). */
export function hasOpenAction(alertType: AlertTypeName): boolean {
  return alertType === "TONNAGE_REVIEW" || alertType === "VOLUME_REVIEW";
}

/**
 * Labels that differ from the type name. The type ids stay (Req 10.5); only the words on screen change
 * (haul-cubic-yards Req 10.3, 12.5). `VOLUME_REVIEW` keeps its name.
 */
export const ALERT_TYPE_LABEL_OVERRIDES: Partial<Record<AlertTypeName, string>> = {
  TONNAGE_REVIEW: "HAUL REVIEW",
  DUMP_UNROUTED: "UNROUTED DUMP",
};

/** Alert type in caps with spaces, for example `NO TX STATION`, or its override such as `HAUL REVIEW`. */
export function alertTypeLabel(alertType: AlertTypeName): string {
  return ALERT_TYPE_LABEL_OVERRIDES[alertType] ?? alertType.replace(/_/g, " ");
}

export type AlertStatus = "ACTIVE" | "ACKNOWLEDGED";

/** What the `OPEN` and `ACK` actions of an alert need (Req 30.18, 36.7). Absent for alerts raised in the browser. */
export interface AlertRef {
  /** Server alert id, for `POST /api/alerts/{id}/ack`. */
  serverId?: number;
  callSign?: string | null;
  /** Tonnage entry of a Tonnage Review Alert. Null until the `DUMPED_AT_HOPPER` frame links one (Req 30.17). */
  tonnageLogId?: number | null;
  /** Ticket of a Volume Review Alert. Null for a pour that names no ticket. */
  ticketId?: number | null;
}

export interface AlertItem {
  id: string;
  type: AlertTypeName;
  /** UTC milliseconds when the alert was raised. */
  createdMs: number;
  /** Call sign, Ticket ID or plant. */
  subject: string;
  /** One line of detail. */
  detail: string;
  status: AlertStatus;
  /** UTC milliseconds when the dispatcher acknowledged the alert. */
  acknowledgedMs?: number;
  ref?: AlertRef;
}

/** Severity first (critical, warning, info), then older first, then id (Req 46.6). */
export function orderAlerts<T extends Pick<AlertItem, "id" | "type" | "createdMs">>(alerts: readonly T[]): T[] {
  return [...alerts].sort((a, b) =>
    SEVERITY_RANK[severityOf(a.type)] - SEVERITY_RANK[severityOf(b.type)]
    || a.createdMs - b.createdMs
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Age text such as `4 min` or `1 h 05 min`. */
export function formatAlertAge(createdMs: number, nowMs: number): string {
  const minutes = Math.max(0, Math.floor((nowMs - createdMs) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

export const SEVERITY_WORD: Record<SeverityName, string> = { critical: "Critical", warning: "Warning", info: "Info" };

/** One sentence for the live regions, for example `Critical: UNDELIVERED 10482. Ticket 10482 is ...` (Req 46.7). */
export function alertAnnouncement(alert: Pick<AlertItem, "type" | "subject" | "detail">): string {
  return `${SEVERITY_WORD[severityOf(alert.type)]}: ${alertTypeLabel(alert.type)} ${alert.subject}. ${alert.detail}`;
}

/**
 * The announcements of the alerts in `active` that are not in `seen`, split by politeness: `critical` is spoken
 * assertively, `other` politely. It adds the new ids to `seen`. Alerts that arrive in one render all come back, so the
 * caller can join them into one message per level instead of keeping only the last (Req 46.7, 49.1).
 */
export function newAnnouncements(
  active: readonly Pick<AlertItem, "id" | "type" | "subject" | "detail">[],
  seen: Set<string>,
): { critical: string[]; other: string[] } {
  const out = { critical: [] as string[], other: [] as string[] };
  for (const a of active) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    (severityOf(a.type) === "critical" ? out.critical : out.other).push(alertAnnouncement(a));
  }
  return out;
}

export type AlertStorage = Pick<Storage, "getItem" | "setItem">;
export interface AlertStoreOptions {
  /** Where browser-local acknowledgements are kept across a reload. None: they last for the page load. */
  storage?: AlertStorage | null;
}

export const LOCAL_ACKS_KEY = "ghostlink_dash_local_acks";

function readLocalAcks(storage: AlertStorage): Map<string, number> {
  const out = new Map<string, number>();
  try {
    const raw: unknown = JSON.parse(storage.getItem(LOCAL_ACKS_KEY) ?? "[]");
    if (Array.isArray(raw)) {
      for (const e of raw) if (Array.isArray(e) && typeof e[0] === "string" && typeof e[1] === "number") out.set(e[0], e[1]);
    }
  } catch {
    // Unreadable record: start with none.
  }
  return out;
}

export interface AlertStoreSnapshot {
  /** Active alerts in display order. */
  active: readonly AlertItem[];
  /** Acknowledged alerts, most recently acknowledged first. */
  acknowledged: readonly AlertItem[];
}

/**
 * Keeps an alert until the system resolves it or the dispatcher acknowledges it (Req 46.7).
 * Acknowledged alerts stay in their own list. `resolve` removes an alert from either list.
 */
export class AlertStore {
  private readonly items = new Map<string, AlertItem>();
  private readonly listeners = new Set<() => void>();
  private snapshot: AlertStoreSnapshot = { active: [], acknowledged: [] };
  /**
   * Acknowledgements of the alerts the dashboard derives from a condition and the server does not keep
   * (`UNDELIVERED`, `NO_CONTACT`), id to time (Req 31.13, 28.9, 46.7). Delivery notices are events, not conditions,
   * so they are not kept.
   */
  private readonly localAcks: Map<string, number>;
  private readonly storage: AlertStorage | null;

  constructor(options: AlertStoreOptions = {}) {
    this.storage = options.storage ?? null;
    this.localAcks = this.storage ? readLocalAcks(this.storage) : new Map();
  }

  /**
   * Adds an alert, or updates its text. An acknowledged alert stays acknowledged. An alert the dispatcher acknowledged
   * in an earlier page load comes back acknowledged while its condition still holds (Req 46.7).
   */
  upsert(alert: Omit<AlertItem, "status" | "acknowledgedMs"> & Partial<Pick<AlertItem, "status" | "acknowledgedMs">>): void {
    const prev = this.items.get(alert.id);
    const kept = this.localAcks.get(alert.id);
    this.items.set(alert.id, {
      ...alert,
      status: prev?.status ?? (kept !== undefined ? "ACKNOWLEDGED" : alert.status) ?? "ACTIVE",
      acknowledgedMs: prev?.acknowledgedMs ?? kept ?? alert.acknowledgedMs,
    });
    this.emit();
  }

  acknowledge(id: string, nowMs: number): void {
    const a = this.items.get(id);
    if (!a || a.status === "ACKNOWLEDGED") return;
    this.items.set(id, { ...a, status: "ACKNOWLEDGED", acknowledgedMs: nowMs });
    if (this.storage && (a.type === "UNDELIVERED" || a.type === "NO_CONTACT")) {
      this.localAcks.set(id, nowMs);
      this.saveLocalAcks();
    }
    this.emit();
  }

  /** The system resolved the alert, so its condition ended. A later return of the condition is a new alert. */
  resolve(id: string): void {
    if (this.localAcks.delete(id)) this.saveLocalAcks();
    if (this.items.delete(id)) this.emit();
  }

  private saveLocalAcks(): void {
    try {
      this.storage?.setItem(LOCAL_ACKS_KEY, JSON.stringify([...this.localAcks]));
    } catch {
      // Storage full or unavailable: the acknowledgement lasts for this page load only.
    }
  }

  get(id: string): AlertItem | undefined {
    return this.items.get(id);
  }

  getSnapshot = (): AlertStoreSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private emit(): void {
    const all = [...this.items.values()];
    this.snapshot = {
      active: orderAlerts(all.filter((a) => a.status === "ACTIVE")),
      acknowledged: all.filter((a) => a.status === "ACKNOWLEDGED")
        .sort((a, b) => (b.acknowledgedMs ?? 0) - (a.acknowledgedMs ?? 0)),
    };
    for (const l of this.listeners) l();
  }
}
