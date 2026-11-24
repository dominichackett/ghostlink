// Dashboard sync client (Req 7.1, 7.3, 7.4, 46.11). Connects to the WebSocket `/ws`, falls back to the SSE stream
// `/api/events` when the WebSocket cannot be opened, applies the snapshot before any event, shows a disconnected
// state and reconnects every 5 s. The WebSocket, EventSource, fetch and timers are injected, so Node tests run
// without a browser. Every URL is relative to the GhostLink server (same origin, offline LAN use).
import type { PanelId } from "../copy/panel-states";
import type { ClientMessage, ServerMessage, StationRole } from "../server/sync/messages";
import { FleetState, type ConnectionState, type FleetSnapshot, type LoadState } from "./fleet-state";
import type { AlertStore } from "../ui/alerts/severity";

/** Reconnect interval after a lost connection (Req 7.4). */
export const RECONNECT_MS = 5_000;
export const WS_PATH = "/ws";
export const SSE_PATH = "/api/events";
export const FLEET_PATH = "/api/fleet";

const WS_OPEN = 1;

export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(): void;
  onopen: ((e: unknown) => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: unknown) => void) | null;
  onerror: ((e: unknown) => void) | null;
}

export interface EventSourceLike {
  close(): void;
  onopen: ((e: unknown) => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onerror: ((e: unknown) => void) | null;
}

export interface SyncClientDeps {
  /** `path` is `/ws`. The browser implementation builds the `ws:` or `wss:` URL from `location`. */
  createWebSocket(path: string): WebSocketLike;
  createEventSource(path: string): EventSourceLike;
  fetch(input: string, init?: { signal?: AbortSignal }): Promise<{ ok: boolean; json(): Promise<unknown> }>;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** Deps backed by the browser. Only the page origin is contacted. */
export function browserSyncDeps(): SyncClientDeps {
  return {
    createWebSocket: (path) => {
      const scheme = location.protocol === "https:" ? "wss:" : "ws:";
      return new WebSocket(`${scheme}//${location.host}${path}`) as unknown as WebSocketLike;
    },
    createEventSource: (path) => new EventSource(path) as unknown as EventSourceLike,
    fetch: (input, init) => fetch(input, init),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  };
}

export type SyncTransport = "ws" | "sse";

export interface SyncClientOptions {
  fleet?: FleetState;
  deps?: SyncClientDeps;
  reconnectMs?: number;
  /** Sees every parsed server message, for example `tx.cmd` for the Transmit Station module. */
  onMessage?: (message: ServerMessage) => void;
}

interface Link {
  gen: number;
  transport: SyncTransport;
  ws?: WebSocketLike;
  es?: EventSourceLike;
  opened: boolean;
  snapshot: boolean;
}

export class SyncClient {
  readonly fleet: FleetState;
  private readonly deps: SyncClientDeps;
  private readonly reconnectMs: number;
  private link: Link | null = null;
  private gen = 0;
  private timer: unknown = null;
  private running = false;
  private id: string | null = null;
  private fleetFetch: AbortController | null = null;
  private stationRole: StationRole = "none";
  private readonly stationListeners = new Set<() => void>();
  private readonly onMessage?: (message: ServerMessage) => void;

  constructor(options: SyncClientOptions = {}) {
    this.onMessage = options.onMessage;
    this.fleet = options.fleet ?? new FleetState();
    this.deps = options.deps ?? browserSyncDeps();
    this.reconnectMs = options.reconnectMs ?? RECONNECT_MS;
  }

  // Panels read these four values (Req 46.9, 46.10, 46.11).
  get connectionState(): ConnectionState {
    return this.fleet.connectionState;
  }
  loadState(panel: PanelId): LoadState {
    return this.fleet.getSnapshot().load[panel];
  }
  lastUpdateMs(panel: PanelId): number | null {
    return this.fleet.getSnapshot().lastUpdateMs[panel];
  }
  get alerts(): AlertStore {
    return this.fleet.alerts;
  }
  getSnapshot = (): FleetSnapshot => this.fleet.getSnapshot();
  subscribe = (listener: () => void): (() => void) => this.fleet.subscribe(listener);

  /** Role of this browser toward the Transmit Station, from the `station` messages of the server (Req 32.8, 32.10). */
  getStationRole = (): StationRole => this.stationRole;

  subscribeStation = (listener: () => void): (() => void) => {
    this.stationListeners.add(listener);
    return () => { this.stationListeners.delete(listener); };
  };

  private setStationRole(role: StationRole): void {
    if (role === this.stationRole) return;
    this.stationRole = role;
    for (const l of [...this.stationListeners]) l();
  }

  /** Session id from the `hello` message, for `PUT /api/transmit-station` (Req 32.8). */
  get sessionId(): string | null {
    return this.id;
  }

  /** The transport of the open connection, or null while disconnected. */
  get transport(): SyncTransport | null {
    return this.link?.opened ? this.link.transport : null;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.connect("ws");
  }

  stop(): void {
    this.running = false;
    this.clearTimer();
    this.closeLink();
    this.fleet.setConnection("offline");
    this.setStationRole("none");
  }

  /**
   * Sends a client message over the WebSocket. The SSE stream cannot carry client messages, so it returns false
   * there and while disconnected.
   */
  send(message: ClientMessage): boolean {
    const ws = this.link?.transport === "ws" && this.link.opened ? this.link.ws : undefined;
    if (!ws || ws.readyState !== WS_OPEN) return false;
    try {
      ws.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  // ------------------------------------------------------------ connection

  private connect(transport: SyncTransport): void {
    if (!this.running) return;
    this.clearTimer();
    this.closeLink();
    const link: Link = { gen: ++this.gen, transport, opened: false, snapshot: false };
    this.link = link;
    try {
      if (transport === "ws") {
        const ws = this.deps.createWebSocket(WS_PATH);
        link.ws = ws;
        ws.onopen = () => this.onOpen(link);
        ws.onmessage = (e) => this.onData(link, e.data);
        ws.onclose = () => this.onClosed(link);
        ws.onerror = () => undefined; // `close` follows an error
      } else {
        const es = this.deps.createEventSource(SSE_PATH);
        link.es = es;
        es.onopen = () => this.onOpen(link);
        es.onmessage = (e) => this.onData(link, e.data);
        es.onerror = () => this.onClosed(link); // the client owns the 5 s retry, not the EventSource
      }
    } catch {
      this.onClosed(link);
    }
  }

  private onOpen(link: Link): void {
    if (link.gen !== this.gen) return;
    link.opened = true;
    this.fleet.setConnection("online");
  }

  private onClosed(link: Link): void {
    if (link.gen !== this.gen || !this.running) return;
    const wasOpen = link.opened;
    const gotSnapshot = link.snapshot;
    this.closeLink();
    this.fleet.setConnection("offline");
    this.setStationRole("none"); // the role is unknown while disconnected
    // The server drops a client whose snapshot failed, so panels that never loaded show their error state (Req 46.9).
    if (wasOpen && !gotSnapshot) this.fleet.markError();
    // A WebSocket that never opened falls back to SSE at once. Anything else waits 5 s (Req 7.4).
    if (link.transport === "ws" && !wasOpen) this.connect("sse");
    else this.timer = this.deps.setTimeout(() => this.connect("ws"), this.reconnectMs);
  }

  private onData(link: Link, data: unknown): void {
    if (link.gen !== this.gen || typeof data !== "string") return;
    let message: ServerMessage;
    try {
      message = JSON.parse(data) as ServerMessage;
    } catch {
      return;
    }
    if (message === null || typeof message !== "object") return;
    this.onMessage?.(message);
    switch (message.type) {
      case "hello":
        if (typeof message.sessionId === "string") this.id = message.sessionId;
        this.setStationRole("none"); // a new connection starts without a station until the server says otherwise
        return;
      case "station":
        if (message.role === "none" || message.role === "this-browser" || message.role === "other-browser") this.setStationRole(message.role);
        return;
      case "snapshot":
        link.snapshot = this.fleet.applySnapshot(message);
        if (link.snapshot) void this.seedNoContact(link);
        return;
      case "tx.cmd":
        return; // handled through `onMessage` by the Transmit Station module
      default:
        // Snapshot first: an event before the snapshot is dropped, the snapshot then carries its effect (Req 7.3).
        if (link.snapshot) this.fleet.applyMessage(message);
    }
  }

  /** The snapshot carries no `NO CONTACT` flags, so read them once from `GET /api/fleet` (Req 28.8). */
  private async seedNoContact(link: Link): Promise<void> {
    this.fleetFetch?.abort();
    const controller = typeof AbortController === "undefined" ? null : new AbortController();
    this.fleetFetch = controller;
    try {
      const res = await this.deps.fetch(FLEET_PATH, controller ? { signal: controller.signal } : undefined);
      if (!res.ok) return;
      const body = (await res.json()) as { fleet?: unknown };
      if (link.gen === this.gen && Array.isArray(body.fleet)) this.fleet.seedNoContact(body.fleet);
    } catch {
      // Best effort: the `noContact` messages keep the flags current.
    }
  }

  private closeLink(): void {
    const link = this.link;
    this.link = null;
    this.fleetFetch?.abort();
    this.fleetFetch = null;
    if (!link) return;
    link.gen = -1; // late callbacks of this link are ignored
    for (const handle of [link.ws, link.es]) {
      if (!handle) continue;
      handle.onopen = null;
      handle.onmessage = null;
      handle.onerror = null;
      if ("onclose" in handle) (handle as WebSocketLike).onclose = null;
      try {
        handle.close();
      } catch {
        // Already closed.
      }
    }
  }

  private clearTimer(): void {
    if (this.timer !== null) this.deps.clearTimeout(this.timer);
    this.timer = null;
  }
}
