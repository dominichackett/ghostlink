// Live state of one open ticket detail (task 20.8; Req 38.8, 39.5). Plain TypeScript with no browser dependency, so Node
// tests drive it with an injected clock and a fake api.
//
// The latest revision, the Pour Record and the Site Demurrage charge come from the sync snapshot and are rebuilt
// synchronously in the same call that the snapshot changes, so a `pour` message shows in the detail at once, well inside
// the 200 ms of Requirement 39 criterion 5. The revision history and the delivery attempts come from
// `GET /api/tickets/{id}` and the Volume Audit Entries from `GET /api/pours/{id}/audit`. The audit is read again as soon
// as the Pour Record changes, and the history as soon as the ticket changes. A slow or failed read never holds back the
// data of the snapshot, and a reply that arrives after a newer request was sent is dropped.
import type { Wire } from "../../server/sync/messages";
import type { FleetSnapshot } from "../fleet-state";
import type { TicketDetailApi } from "./api";
import { parseAudit, parseTicketHistory, type AuditRow, type TicketHistory } from "./ticket-detail-model";

export interface Loadable<T> {
  status: "loading" | "ready" | "error";
  /** The last data read. Kept while a newer read fails, so the detail does not blank out. */
  data: T | null;
  /** Message of the failed read, with the action to take. */
  message: string | null;
  /** HTTP status of the failed read, 0 when the server was not reached. */
  httpStatus: number | null;
}

export interface TicketDetailState {
  ticketId: number;
  /** Latest revision from the sync snapshot, null when the ticket is not in the snapshot. */
  ticket: Wire | null;
  pour: Wire | null;
  siteDemurrageCents: number | null;
  offline: boolean;
  /** UTC ms of the last update of the `tickets` panel. */
  lastUpdateMs: number | null;
  history: Loadable<TicketHistory>;
  audit: Loadable<AuditRow[]>;
  /** Clock time at which the snapshot data above was applied. */
  appliedAtMs: number;
}

export interface TicketDetailSource {
  getSnapshot(): FleetSnapshot;
  subscribe(listener: () => void): () => void;
}

const loading = <T>(): Loadable<T> => ({ status: "loading", data: null, message: null, httpStatus: null });
const num = (w: Wire, k: string): number | null => (typeof w[k] === "number" && Number.isFinite(w[k]) ? (w[k] as number) : null);

function pourOf(snapshot: FleetSnapshot, ticketId: number): Wire | null {
  return snapshot.pours.find((p) => num(p, "ticketId") === ticketId) ?? null;
}

function ticketOf(snapshot: FleetSnapshot, ticketId: number): Wire | null {
  return snapshot.tickets.find((t) => num(t, "ticketId") === ticketId) ?? null;
}

function chargeOf(snapshot: FleetSnapshot, ticketId: number): number | null {
  for (const e of snapshot.demurrage) {
    const cents = num(e, "chargeCents");
    if (num(e, "ticketId") === ticketId && cents !== null && cents > 0) return cents;
  }
  return null;
}

/** What a change of the ticket does to the history: a new revision, status, delivery state or attempt. */
const ticketSignature = (t: Wire | null): string =>
  t === null ? "" : [num(t, "revision"), t.ticketStatus, t.deliveryState, num(t, "attemptCount")].join("|");

export class TicketDetailFeed {
  private state: TicketDetailState;
  private readonly listeners = new Set<() => void>();
  private off: (() => void) | null = null;
  private pourSig: string;
  private ticketSig: string;
  private wasOffline: boolean;
  private historySeq = 0;
  private auditSeq = 0;
  private disposed = false;

  constructor(
    private readonly ticketId: number,
    private readonly source: TicketDetailSource,
    private readonly api: TicketDetailApi,
    private readonly now: () => number = Date.now,
  ) {
    const s = source.getSnapshot();
    const pour = pourOf(s, ticketId);
    const ticket = ticketOf(s, ticketId);
    this.pourSig = JSON.stringify(pour);
    this.ticketSig = ticketSignature(ticket);
    this.wasOffline = s.connection === "offline";
    this.state = {
      ticketId, ticket, pour, siteDemurrageCents: chargeOf(s, ticketId), offline: this.wasOffline,
      lastUpdateMs: s.lastUpdateMs.tickets, history: loading(), audit: loading(), appliedAtMs: now(),
    };
  }

  getState = (): TicketDetailState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** Starts following the snapshot and reads the history and the audit. Calling it twice does nothing. */
  start(): void {
    if (this.off) return;
    this.disposed = false; // React strict mode starts, disposes and starts the same feed again
    this.off = this.source.subscribe(() => this.onSnapshot());
    void this.loadHistory();
    void this.loadAudit();
  }

  dispose(): void {
    this.disposed = true;
    this.off?.();
    this.off = null;
  }

  /** Reads the history and the audit again, for the RETRY control. */
  reload(): void {
    void this.loadHistory();
    void this.loadAudit();
  }

  private emit(next: TicketDetailState): void {
    this.state = next;
    for (const l of [...this.listeners]) l();
  }

  private onSnapshot(): void {
    if (this.disposed) return;
    const s = this.source.getSnapshot();
    const pour = pourOf(s, this.ticketId);
    const ticket = ticketOf(s, this.ticketId);
    const pourSig = JSON.stringify(pour);
    const ticketSig = ticketSignature(ticket);
    const offline = s.connection === "offline";
    const reconnected = this.wasOffline && !offline;
    const pourChanged = pourSig !== this.pourSig;
    const ticketChanged = ticketSig !== this.ticketSig;
    this.pourSig = pourSig;
    this.ticketSig = ticketSig;
    this.wasOffline = offline;
    const charge = chargeOf(s, this.ticketId);
    const cur = this.state;
    // Frames and beacons of other trucks change the snapshot all the time. They leave this ticket as it was.
    const same = ticket === cur.ticket && pour === cur.pour && charge === cur.siteDemurrageCents
      && offline === cur.offline && s.lastUpdateMs.tickets === cur.lastUpdateMs;
    if (!same) {
      this.emit({
        ...cur, ticket, pour, siteDemurrageCents: charge, offline, lastUpdateMs: s.lastUpdateMs.tickets, appliedAtMs: this.now(),
      });
    }
    if (pourChanged || reconnected) void this.loadAudit();
    if (ticketChanged || reconnected) void this.loadHistory();
  }

  private async loadHistory(): Promise<void> {
    const seq = ++this.historySeq;
    const res = await this.api.ticketDetail(this.ticketId);
    if (this.disposed || seq !== this.historySeq) return;
    const parsed = res.ok ? parseTicketHistory(res.body) : null;
    const history: Loadable<TicketHistory> = parsed
      ? { status: "ready", data: parsed, message: null, httpStatus: null }
      : {
        status: "error", data: this.state.history.data,
        message: res.ok ? "The server sent a ticket the dashboard could not read." : res.message,
        httpStatus: res.ok ? 200 : res.status,
      };
    this.emit({ ...this.state, history });
  }

  private async loadAudit(): Promise<void> {
    const seq = ++this.auditSeq;
    const res = await this.api.volumeAudit(this.ticketId);
    if (this.disposed || seq !== this.auditSeq) return;
    const parsed = res.ok ? parseAudit(res.body) : null;
    const audit: Loadable<AuditRow[]> = parsed
      ? { status: "ready", data: parsed, message: null, httpStatus: null }
      : {
        status: "error", data: this.state.audit.data,
        message: res.ok ? "The server sent audit entries the dashboard could not read." : res.message,
        httpStatus: res.ok ? 200 : res.status,
      };
    this.emit({ ...this.state, audit });
  }
}
