/**
 * SyncHub (task 12.1; Req 7.2, 7.3, 7.5, 7.6, 7.7, 7.8, 27.4, 27.5, 32.8, 32.21, 36.14, 37.8, 38.9, 39.5).
 * Transport-agnostic. `server.ts` wraps each `ws` socket or SSE response in a `SyncClient` and calls `attach`
 * (task 12.2). The hub sends the snapshot first, then maps the `AgentEvent`s published after commit to the wire
 * messages of the design's Sync protocol and fans them out. A client that throws is removed and closed, and
 * neither the other clients nor the publisher see the error. `AgentEvent`s exist only for a first receipt, so a
 * duplicate frame produces no message (Req 7.6).
 */
import type { AgentEvent } from "../agent/crew-agent";
import type { AgentRepo, AlertRow, DeliveryAttempt, PourRecord, TicketRow } from "../db/agent-repo";
import type { FrameRow, TonnageLogRow } from "../db/agent-repo";
import type { VolumeReportService } from "../reports/volume-report";
import { operationalDayBounds } from "../reports/operational-day";
import { decodeTicketAckPayload } from "../../protocol/ticket-ack-payload";
import {
  toWire,
  type BroadcastMessage, type Channel, type ClientMessage, type DownlinkSeenMessage, type ServerMessage, type SessionCounts,
  type SnapshotMessage, type StationMessage, type StationRole, type Wire,
} from "./messages";

/**
 * Ticket wire row: the ticket plus its latest delivery attempt, so the ticket list shows the Transport and time of
 * the latest attempt (Req 31.12). `lastAttempt` is null before the first attempt.
 */
function ticketWire(ticket: TicketRow, attempt: DeliveryAttempt | undefined): Wire {
  return {
    ...(toWire(ticket) as Wire),
    lastAttempt: attempt ? { transport: attempt.transport, startedAt: toWire(attempt.startedAt), result: attempt.result } : null,
  };
}

/** A connected dashboard session. `send` must not block. `close` is called when the hub drops the client. */
export interface SyncClient {
  send(message: ServerMessage): void;
  close?(): void;
}

/** Returned by `attach`. The transport forwards client messages to `receive` and calls `detach` on disconnect. */
export interface SyncSession {
  readonly id: string;
  receive(message: ClientMessage): void;
  detach(): void;
}

export type StationReport =
  | { type: "tx.done"; attemptId: number; endedAt?: string }
  | { type: "tx.failed"; attemptId: number; reason?: string };

export interface SyncHubOptions {
  repo: AgentRepo;
  volumeReport: Pick<VolumeReportService, "summaryToday">;
  /** Source of `AgentEvent`s, normally `services.subscribeEvents`. Returns the unsubscribe function. */
  subscribe: (listener: (event: AgentEvent) => void) => () => void;
  getOffsetMinutes: () => number;
  /** `tickets.pollIntervalSec`. Driver Presence lasts 2 x this after a poll (Req 32.4). */
  getPollIntervalSec?: () => number;
  /** Latest revision of each ticket for the snapshot. Supplied by the Ticket Service (task 14), none until then. */
  listTickets?: () => Promise<TicketRow[]>;
  /** Active Configuration Version for the snapshot's `configVersion`. Default 0. */
  getConfigVersion?: () => number;
  /** Source of configuration changes, normally `ConfigProvider.subscribe`. The hub broadcasts a `config` message for each. */
  subscribeConfig?: (listener: (version: number) => void) => () => void;
  now?: () => Date;
  log?: (message: string, error?: unknown) => void;
}

/** `decoder.downlinkSeen` flood protection (see `logDownlinkSeen`). */
export const DOWNLINK_DEDUPE_MS = 30_000;
export const DOWNLINK_SESSION_WINDOW_MS = 60_000;
export const DOWNLINK_SESSION_LIMIT = 30;

/** Upper bound on the Pour and Returned Concrete lists in the snapshot. */
export const SNAPSHOT_LIST_LIMIT = 500;

/** Demurrage events in the snapshot. The newest are kept, which is as many as the dashboard billing log holds. */
export const SNAPSHOT_DEMURRAGE_LIMIT = 200;

interface Entry {
  id: string;
  client: SyncClient;
  /** False until the snapshot is sent. Events that arrive meanwhile wait in `queue` (Req 7.3). */
  ready: boolean;
  queue: BroadcastMessage[];
}

const emptyCounts = (): SessionCounts => ({
  statusFrames: { RADIO: 0, INTERNET: 0 },
  beacons: { RADIO: 0, INTERNET: 0 },
  acks: { RADIO: 0, INTERNET: 0 },
  validStatusFrames: 0,
  discards: 0,
});

/**
 * The wire keeps the stored column names. Only the repo aliases changed (haul-cubic-yards Req 10.5), so a dashboard
 * that was loaded before the deployment still reads the same keys.
 */
function framePublic(f: FrameRow): Wire {
  const { raw: _raw, payload: _payload, netVolumeTenths, loadTicket, volumeInBounds, ...rest } = f;
  return toWire({ ...rest, netTonnageTenths: netVolumeTenths, scaleTicket: loadTicket, tonnageInBounds: volumeInBounds }) as Wire;
}

/** Haul Log entry on the wire: `tonnageTenths`, `tonnageSource` and `scaleTicket` (haul-cubic-yards Req 10.5). */
function tonnageEntryWire(e: TonnageLogRow): Wire {
  const { volumeTenths, volumeSource, loadTicket, ...rest } = e;
  return toWire({ ...rest, tonnageTenths: volumeTenths, tonnageSource: volumeSource, scaleTicket: loadTicket }) as Wire;
}

export class SyncHub {
  private readonly clients = new Map<string, Entry>();
  private readonly unsubscribe: () => void;
  private readonly unsubscribeConfig: (() => void) | undefined;
  private readonly counts = emptyCounts();
  private readonly presence = new Map<string, { sse: number; lastPollAt: number }>();
  private readonly downlinkRecent = new Map<string, number>();
  private readonly downlinkRate = new Map<string, number[]>();
  private stationId: string | undefined;
  private stationAudio = false;
  private readonly stationListeners = new Set<(report: StationReport) => void>();
  private chain: Promise<void> = Promise.resolve();
  private seq = 0;
  private closed = false;

  constructor(private readonly o: SyncHubOptions) {
    this.unsubscribe = o.subscribe((event) => this.onEvent(event));
    // Queued behind the event chain, so a config message keeps its place among the events published before it.
    this.unsubscribeConfig = o.subscribeConfig?.((version) => {
      this.chain = this.chain.then(() => this.broadcast({ type: "config", version })).catch((error) => this.o.log?.("Sync config message failed.", error));
    });
  }

  get clientCount(): number {
    return this.clients.size;
  }

  /** Copy of the session counters (Req 6.6, 6.7, 27.4, 32.21). */
  getCounts(): SessionCounts {
    return structuredClone(this.counts);
  }

  /**
   * Registers a client and sends the snapshot before any event (Req 7.3). Resolves when the snapshot is sent
   * and queued events are flushed. A client whose snapshot cannot be sent is removed and closed.
   */
  async attach(client: SyncClient): Promise<SyncSession> {
    const entry: Entry = { id: `c${++this.seq}`, client, ready: false, queue: [] };
    if (this.closed) {
      this.safeClose(client);
    } else {
      this.clients.set(entry.id, entry);
      try {
        // The client needs its session id before anything else (Req 32.8).
        client.send({ type: "hello", sessionId: entry.id });
        const snapshot = await this.snapshot();
        if (this.clients.has(entry.id)) {
          client.send(snapshot);
          entry.ready = true;
          for (const m of entry.queue.splice(0)) this.deliver(entry, m);
          if (this.stationId) this.deliver(entry, { type: "station", role: this.stationRole(entry.id) });
        }
      } catch (error) {
        this.o.log?.("Sync snapshot failed.", error);
        this.drop(entry.id);
      }
    }
    return {
      id: entry.id,
      receive: (m) => this.receive(entry.id, m),
      detach: () => this.drop(entry.id, false),
    };
  }

  /** Builds the snapshot message from the repo and the volume report (Req 7.3, 39.5). */
  async snapshot(): Promise<SnapshotMessage> {
    const { repo } = this.o;
    const now = this.o.now?.() ?? new Date();
    const { start, end } = operationalDayBounds(now, this.o.getOffsetMinutes());
    const [fleet, inventory, alerts, hydration, tonnage, pours, returned, volume, tickets, demurrage, attempts] = await Promise.all([
      repo.listTrucks(),
      repo.listInventory(),
      repo.findAlerts({}),
      repo.listActiveHydration(),
      repo.listTonnageLog(start, end),
      repo.listPours({ limit: SNAPSHOT_LIST_LIMIT }),
      repo.listReturnedConcrete({ limit: SNAPSHOT_LIST_LIMIT }),
      this.o.volumeReport.summaryToday(now),
      this.o.listTickets?.() ?? Promise.resolve<TicketRow[]>([]),
      repo.listDemurrage(),
      repo.listLatestDeliveryAttempts(),
    ]);
    const lastAttempts = new Map(attempts.map((a) => [a.ticketId, a]));
    return {
      type: "snapshot",
      fleet: toWire(fleet),
      inventory: toWire(inventory),
      alerts: toWire(alerts.filter((a: AlertRow) => a.status !== "RESOLVED")),
      tickets: tickets.map((t) => ticketWire(t, lastAttempts.get(t.ticketId))),
      counts: this.getCounts(),
      hydration: toWire(hydration),
      tonnageToday: tonnage.map(tonnageEntryWire),
      pours: toWire(pours),
      returnedConcrete: toWire(returned),
      demurrage: toWire(demurrage.slice(-SNAPSHOT_DEMURRAGE_LIMIT)),
      volumeSummaryToday: toWire(volume) as unknown as Wire,
      operationalDayOffsetMinutes: this.o.getOffsetMinutes(),
      configVersion: this.o.getConfigVersion?.() ?? 0,
    };
  }

  /** Sends a message to every ready client. Clients still waiting for the snapshot get it after the snapshot. */
  broadcast(message: BroadcastMessage): void {
    for (const entry of [...this.clients.values()]) {
      if (entry.ready) this.deliver(entry, message);
      else entry.queue.push(message);
    }
  }

  // ---------------------------------------------------------------- events

  private onEvent(event: AgentEvent): void {
    // Serial, so messages keep the order in which the events were published.
    this.chain = this.chain.then(() => this.handle(event)).catch((error) => this.o.log?.("Sync event failed.", error));
  }

  /** Resolves when every event published so far has been broadcast. */
  flush(): Promise<void> {
    return this.chain;
  }

  private count(kind: "statusFrames" | "beacons" | "acks", channel: Channel): void {
    this.counts[kind][channel] += 1;
    if (kind === "statusFrames") this.counts.validStatusFrames += 1;
  }

  private async handle(e: AgentEvent): Promise<void> {
    const { repo } = this.o;
    switch (e.type) {
      case "status": {
        this.count("statusFrames", e.channel);
        const frame = await repo.getFrameByFrameId(e.frameId);
        if (frame) this.broadcast({ type: "frame", frame: framePublic(frame), channel: e.channel });
        this.broadcastCounts();
        return;
      }
      case "beacon": {
        this.count("beacons", e.channel);
        const rows = await repo.listPositions({ callSign: e.callSign, limit: 20, offset: 0 });
        const position = rows.find((p) => p.frameId === e.frameId);
        if (position) {
          this.broadcast({ type: "beacon", position: toWire(position) as Wire, channel: e.channel, positionUpdated: e.positionUpdated });
        }
        this.broadcastCounts();
        return;
      }
      case "ack": {
        this.count("acks", e.channel);
        const frame = await repo.getFrameByFrameId(e.frameId);
        const ref = frame?.payload ? decodeTicketAckPayload(frame.payload) : undefined;
        this.broadcast({
          type: "ack", callSign: e.callSign, frameId: e.frameId, channel: e.channel,
          ticketId: ref?.ok ? ref.value.ticketId : null, revision: ref?.ok ? ref.value.revision : null,
        });
        this.broadcastCounts();
        return;
      }
      case "ticket": {
        const ticket = await repo.getTicketLatest(e.ticketId);
        if (ticket) {
          const attempts = await repo.listDeliveryAttempts(ticket.ticketId);
          this.broadcast({ type: "ticket", ticket: ticketWire(ticket, attempts[attempts.length - 1]) });
        }
        return;
      }
      case "tonnage": {
        const entry = await repo.getTonnageLog(e.tonnageLogId);
        if (entry) this.broadcast({ type: "tonnage", entry: tonnageEntryWire(entry) });
        return;
      }
      case "inventory":
        this.broadcast({ type: "inventory", plant: e.plantCode, aggregate: e.aggregate, level: e.levelTenths });
        return;
      case "pour": {
        const ticket = await repo.getTicketLatest(e.pour.ticketId);
        this.broadcast({ type: "pour", pour: toWire<PourRecord>(e.pour) as unknown as Wire, ticket: ticket ? (toWire(ticket) as Wire) : null });
        return;
      }
      case "returned": {
        const { type: _type, ...record } = e;
        this.broadcast({ type: "returned", record: toWire(record) as Wire });
        return;
      }
      case "demurrage": {
        const { type: _type, ...rest } = e;
        this.broadcast({ type: "demurrage", event: toWire({ kind: e.ticketId === undefined ? "LOADING" : "SITE", ...rest }) as Wire });
        return;
      }
      case "alert":
      case "alertAck":
      case "alertResolved": {
        const alert = await repo.getAlert(e.alertId);
        if (alert) this.broadcast({ type: "alert", alert: toWire(alert) as Wire });
        return;
      }
      case "noContact":
        this.broadcast({ type: "noContact", callSign: e.callSign, flag: e.flag });
        return;
    }
  }

  private broadcastCounts(): void {
    this.broadcast({ type: "counts", counts: this.getCounts() });
  }

  // --------------------------------------------------------------- clients

  private receive(id: string, m: ClientMessage): void {
    if (!this.clients.has(id) || !m || typeof m !== "object") return;
    switch (m.type) {
      case "decoder.discard":
        this.counts.discards += 1; // Req 6.6
        this.broadcastCounts();
        return;
      case "decoder.downlinkSeen":
        void this.logDownlinkSeen(id, m);
        return;
      case "station.state":
        if (id === this.stationId) this.stationAudio = m.audioGranted === true;
        else this.o.log?.(`Ignored station.state from session ${id}, which is not the Transmit Station.`);
        return;
      case "tx.done":
      case "tx.failed":
        if (id !== this.stationId) { // only the Transmit Station reports transmissions
          this.o.log?.(`Ignored ${m.type} for attempt ${m.attemptId} from session ${id}, which is not the Transmit Station.`);
          return;
        }
        for (const l of [...this.stationListeners]) {
          try {
            l(m);
          } catch (error) {
            this.o.log?.("Station listener failed.", error);
          }
        }
        return;
    }
  }

  /**
   * Logs a `0xC0` frame a dashboard decoded as `DOWNLINK_SEEN`, never ingesting it (Req 32.22). Any session may
   * report. Flood rule: an identical report (call sign, ticket, revision, fragment) is ignored for
   * `DOWNLINK_DEDUPE_MS` hub-wide, since several dashboards hear one transmission, and each session is limited to
   * `DOWNLINK_SESSION_LIMIT` logged reports per `DOWNLINK_SESSION_WINDOW_MS`. Best effort: never throws.
   */
  private async logDownlinkSeen(sessionId: string, m: DownlinkSeenMessage): Promise<void> {
    const now = (this.o.now?.() ?? new Date()).getTime();
    const key = `${m.callSign}|${m.ticketId}|${m.revision}|${m.fragIndex}`;
    for (const [k, t] of this.downlinkRecent) if (now - t >= DOWNLINK_DEDUPE_MS) this.downlinkRecent.delete(k);
    if (this.downlinkRecent.has(key)) return;
    const hits = (this.downlinkRate.get(sessionId) ?? []).filter((t) => now - t < DOWNLINK_SESSION_WINDOW_MS);
    if (hits.length >= DOWNLINK_SESSION_LIMIT) {
      this.downlinkRate.set(sessionId, hits);
      return;
    }
    hits.push(now);
    this.downlinkRate.set(sessionId, hits);
    this.downlinkRecent.set(key, now);
    try {
      await this.o.repo.insertEventLog({
        kind: "DOWNLINK_SEEN", at: new Date(now),
        detail: {
          callSign: m.callSign, ticketId: m.ticketId, revision: m.revision, fragIndex: m.fragIndex,
          ...(m.receivedAt !== undefined ? { receivedAt: m.receivedAt } : {}), sessionId,
        },
      });
    } catch (error) {
      this.o.log?.("Logging DOWNLINK_SEEN failed.", error);
    }
  }

  private deliver(entry: Entry, message: ServerMessage): boolean {
    try {
      entry.client.send(message);
      return true;
    } catch (error) {
      this.o.log?.(`Sync client ${entry.id} failed and was removed.`, error);
      this.drop(entry.id);
      return false;
    }
  }

  private safeClose(client: SyncClient): void {
    try {
      client.close?.();
    } catch {
      // The client is already broken.
    }
  }

  private drop(id: string, close = true): void {
    const entry = this.clients.get(id);
    if (!entry) return;
    this.clients.delete(id);
    this.downlinkRate.delete(id);
    if (this.stationId === id) {
      this.clearStation();
      this.publishStation();
    }
    if (close) this.safeClose(entry.client);
  }

  // ------------------------------------------------------ Transmit Station

  /**
   * Makes the session the single Transmit Station. The previous station is disabled and told with a `notice`
   * (Req 32.8). Returns false for an unknown session.
   */
  enableStation(sessionId: string): boolean {
    const entry = this.clients.get(sessionId);
    if (!entry) return false;
    if (this.stationId === sessionId) return true;
    const previous = this.stationId ? this.clients.get(this.stationId) : undefined;
    this.clearStation();
    this.stationId = sessionId;
    this.publishStation();
    if (previous) {
      this.deliver(previous, {
        type: "notice", code: "STATION_DISABLED",
        message: "Transmit Station is disabled on this client because another client became the Transmit Station.",
      });
    }
    return true;
  }

  /** Disables the station when `sessionId` is the current one. */
  disableStation(sessionId: string): void {
    if (this.stationId !== sessionId) return;
    this.clearStation();
    this.publishStation();
  }

  private stationRole(id: string): StationRole {
    if (!this.stationId) return "none";
    return this.stationId === id ? "this-browser" : "other-browser";
  }

  /** Tells every ready client its own role toward the Transmit Station (Req 32.10). */
  private publishStation(): void {
    for (const entry of [...this.clients.values()]) {
      if (entry.ready) this.deliver(entry, { type: "station", role: this.stationRole(entry.id) });
    }
  }

  private clearStation(): void {
    this.stationId = undefined;
    this.stationAudio = false;
  }

  getStation(): { sessionId: string; audioGranted: boolean } | undefined {
    return this.stationId ? { sessionId: this.stationId, audioGranted: this.stationAudio } : undefined;
  }

  /** Sends `tx.cmd` or `notice` to the Transmit Station only. Returns false when there is none or the send failed. */
  sendToStation(message: StationMessage): boolean {
    const entry = this.stationId ? this.clients.get(this.stationId) : undefined;
    return entry ? this.deliver(entry, message) : false;
  }

  /**
   * Sends a `notice` to every dashboard client, used when there is no Transmit Station to receive it (Req 32.9).
   * Never throws.
   */
  broadcastNotice(code: string, message: string): void {
    this.broadcast({ type: "notice", code, message });
  }

  /** Receives `tx.done` and `tx.failed` from the Transmit Station. Returns an unsubscribe function. */
  onStationReport(listener: (report: StationReport) => void): () => void {
    this.stationListeners.add(listener);
    return () => void this.stationListeners.delete(listener);
  }

  // --------------------------------------------------------- Driver Presence

  /** An open SSE stream for the call sign. Call the returned function when the stream closes. */
  openPresence(callSign: string): () => void {
    const p = this.presence.get(callSign) ?? { sse: 0, lastPollAt: 0 };
    p.sse += 1;
    this.presence.set(callSign, p);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      p.sse = Math.max(0, p.sse - 1);
    };
  }

  /** A poll of `GET /api/tickets/pending` (Req 32.4). */
  recordPoll(callSign: string, at: Date = this.o.now?.() ?? new Date()): void {
    const p = this.presence.get(callSign) ?? { sse: 0, lastPollAt: 0 };
    p.lastPollAt = at.getTime();
    this.presence.set(callSign, p);
  }

  /** True with an open SSE stream, or a poll within 2 x the poll interval (design, Ticket Downlink Sender). */
  hasPresence(callSign: string, at: Date = this.o.now?.() ?? new Date()): boolean {
    const p = this.presence.get(callSign);
    if (!p) return false;
    if (p.sse > 0) return true;
    const windowMs = 2 * (this.o.getPollIntervalSec?.() ?? 15) * 1000;
    return p.lastPollAt > 0 && at.getTime() - p.lastPollAt <= windowMs;
  }

  // --------------------------------------------------------------- shutdown

  /** Unsubscribes from events and closes every client. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.unsubscribe();
    this.unsubscribeConfig?.();
    for (const entry of [...this.clients.values()]) this.drop(entry.id);
    this.stationListeners.clear();
    this.presence.clear();
  }
}
