// Alert severity, ordering and the alert store of the Alert Area (Req 46.5, 46.6, 46.7).
import type { SeverityName } from "../../design/status";

/** Alert types the Alert Area shows. `UNDELIVERED` is a ticket alert, `NO_CONTACT` a truck flag. */
export const ALERT_TYPE_NAMES = [
  "UNDELIVERED", "NO_CONTACT", "HYDRATION_EXPIRY",
  "HYDRATION_WARNING", "LOW_STOCK", "TONNAGE_REVIEW", "VOLUME_REVIEW", "NO_TX_STATION",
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

/** Alert type in caps with spaces, for example `NO TX STATION`. */
export function alertTypeLabel(alertType: AlertTypeName): string {
  return alertType.replace(/_/g, " ");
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

const SEVERITY_WORD: Record<SeverityName, string> = { critical: "Critical", warning: "Warning", info: "Info" };

/** One sentence for the live regions, for example `Critical: UNDELIVERED 10482. Ticket 10482 is ...` (Req 46.7). */
export function alertAnnouncement(alert: Pick<AlertItem, "type" | "subject" | "detail">): string {
  return `${SEVERITY_WORD[severityOf(alert.type)]}: ${alertTypeLabel(alert.type)} ${alert.subject}. ${alert.detail}`;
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

  /** Adds an alert, or updates its text. An acknowledged alert stays acknowledged. */
  upsert(alert: Omit<AlertItem, "status" | "acknowledgedMs"> & Partial<Pick<AlertItem, "status" | "acknowledgedMs">>): void {
    const prev = this.items.get(alert.id);
    this.items.set(alert.id, {
      ...alert,
      status: prev?.status ?? alert.status ?? "ACTIVE",
      acknowledgedMs: prev?.acknowledgedMs ?? alert.acknowledgedMs,
    });
    this.emit();
  }

  acknowledge(id: string, nowMs: number): void {
    const a = this.items.get(id);
    if (!a || a.status === "ACKNOWLEDGED") return;
    this.items.set(id, { ...a, status: "ACKNOWLEDGED", acknowledgedMs: nowMs });
    this.emit();
  }

  resolve(id: string): void {
    if (this.items.delete(id)) this.emit();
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
