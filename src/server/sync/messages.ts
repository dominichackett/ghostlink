/**
 * Sync wire messages (design, Sync protocol; Req 7.2, 7.3, 7.8).
 * Every message is plain JSON data. Times are ISO 8601 UTC strings, tonnage and volume are integer tenths and
 * charges are integer cents, as in the database.
 */
import type { AgentChannel } from "../agent/crew-agent";

export type Channel = AgentChannel;
/** JSON-safe object: `Date` values are already ISO strings. */
export type Wire = Record<string, unknown>;

export interface ChannelCounts {
  RADIO: number;
  INTERNET: number;
}

/** Server-side session counters since the process started (Req 6.6, 6.7, 27.4, 32.21). Kept separate per kind. */
export interface SessionCounts {
  statusFrames: ChannelCounts;
  beacons: ChannelCounts;
  acks: ChannelCounts;
  /** Valid status frames, `statusFrames.RADIO + statusFrames.INTERNET`. */
  validStatusFrames: number;
  /** Frames the dashboard decoders discarded, reported with `decoder.discard` (Req 6.6). */
  discards: number;
}

export interface SnapshotMessage {
  type: "snapshot";
  fleet: Wire[];
  inventory: Wire[];
  /** `ACTIVE` and `ACKNOWLEDGED` alerts. */
  alerts: Wire[];
  tickets: Wire[];
  counts: SessionCounts;
  hydration: Wire[];
  /** Tonnage entries of the current operational day. */
  tonnageToday: Wire[];
  pours: Wire[];
  returnedConcrete: Wire[];
  /** Latest loading and Site Demurrage events, oldest first, so the billing log survives a reload (Req 9.6, 9.8). */
  demurrage: Wire[];
  /** `DailyVolumeSummary` of the current operational day (Req 39.5). */
  volumeSummaryToday: Wire;
  /**
   * `server.operationalDayOffsetMinutes` at snapshot time. The client groups Pour Records into operational days with it
   * (task 20.10, Req 39.5). An older server sends none and the client uses the configured default.
   */
  operationalDayOffsetMinutes?: number;
  /**
   * Configuration Version active when the snapshot was built. The client reloads `GET /api/config` when it is newer than
   * the one it holds (ghostlink-admin-maps Req 3.10, 13.3). 0 means no database configuration is active.
   */
  configVersion: number;
}

export type BroadcastMessage =
  | { type: "frame"; frame: Wire; channel: Channel }
  | { type: "beacon"; position: Wire; channel: Channel; positionUpdated: boolean }
  | { type: "ack"; callSign: string; frameId: string; ticketId: number | null; revision: number | null; channel: Channel }
  | { type: "ticket"; ticket: Wire }
  | { type: "tonnage"; entry: Wire }
  | { type: "inventory"; plant: string; aggregate: "QUARTZITE" | "LIMESTONE"; level: number }
  | { type: "pour"; pour: Wire; ticket: Wire | null }
  | { type: "returned"; record: Wire }
  | { type: "demurrage"; event: Wire }
  | { type: "alert"; alert: Wire }
  | { type: "noContact"; callSign: string; flag: boolean }
  | { type: "counts"; counts: SessionCounts }
  /** The active configuration changed. Sent after the new configuration is active (ghostlink-admin-maps Req 3.10, 13.4). */
  | { type: "config"; version: number }
  /** Delivery notice for every dashboard client, for example no Transmit Station or no audio (Req 32.9). */
  | { type: "notice"; code: string; message: string };

/** Sent to the Transmit Station client only. */
export type StationMessage =
  | { type: "tx.cmd"; attemptId: number; frames: unknown[] }
  | { type: "notice"; code: string; message: string };

/**
 * First message on every connection, before the snapshot. Carries the session id the client sends to
 * `PUT /api/transmit-station` (Req 32.8). Not an event, so it does not break "snapshot precedes events" (Req 7.3).
 */
export interface HelloMessage {
  type: "hello";
  sessionId: string;
}

/** Role of a dashboard session toward the single Transmit Station (Req 32.8, 32.10). */
export type StationRole = "none" | "this-browser" | "other-browser";

/**
 * Sent to each dashboard client on its own (not broadcast, because it differs per client) whenever the Transmit
 * Station changes, and after the snapshot when a station is enabled. A client that has not received one is `none`.
 * The station session id is never sent to other clients.
 */
export interface StationRoleMessage {
  type: "station";
  role: StationRole;
}

export type ServerMessage = HelloMessage | SnapshotMessage | BroadcastMessage | StationMessage | StationRoleMessage;

/** Messages a client sends (design, Sync protocol). */
export type ClientMessage =
  | { type: "decoder.discard"; reason?: string }
  | { type: "tx.done"; attemptId: number; endedAt?: string }
  | { type: "tx.failed"; attemptId: number; reason?: string }
  | { type: "station.state"; audioGranted: boolean }
  | DownlinkSeenMessage;

/**
 * A dashboard decoder heard a Ticket Downlink Frame (`0xC0`). The server only logs it as `DOWNLINK_SEEN`
 * (Req 32.22). Only the decoded identifiers are carried, never raw frame bytes.
 */
export interface DownlinkSeenMessage {
  type: "decoder.downlinkSeen";
  callSign: string;
  ticketId: number;
  revision: number;
  fragIndex: number;
  /** ISO 8601 time the dashboard decoded the frame. */
  receivedAt?: string;
}

const CALL_SIGN_RE = /^[A-Z0-9-]{1,16}$/;

/**
 * Validates an inbound client message at the trust boundary. Returns undefined for anything malformed,
 * so the transport can drop it without crashing.
 */
export function parseClientMessage(raw: unknown): ClientMessage | undefined {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const m = raw as Record<string, unknown>;
  const optString = (v: unknown) => v === undefined || (typeof v === "string" && v.length <= 500);
  const attemptId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  switch (m.type) {
    case "decoder.discard":
      return optString(m.reason) ? { type: "decoder.discard", ...(m.reason !== undefined ? { reason: m.reason as string } : {}) } : undefined;
    case "tx.done":
      return attemptId(m.attemptId) && optString(m.endedAt)
        ? { type: "tx.done", attemptId: m.attemptId, ...(m.endedAt !== undefined ? { endedAt: m.endedAt as string } : {}) }
        : undefined;
    case "tx.failed":
      return attemptId(m.attemptId) && optString(m.reason)
        ? { type: "tx.failed", attemptId: m.attemptId, ...(m.reason !== undefined ? { reason: m.reason as string } : {}) }
        : undefined;
    case "station.state":
      return typeof m.audioGranted === "boolean" ? { type: "station.state", audioGranted: m.audioGranted } : undefined;
    case "decoder.downlinkSeen": {
      const uint = (v: unknown, max: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= max;
      const at = m.receivedAt;
      if (typeof m.callSign !== "string" || !CALL_SIGN_RE.test(m.callSign)) return undefined;
      if (!uint(m.ticketId, 0xffffffff) || !uint(m.revision, 0xffff) || !uint(m.fragIndex, 0xff)) return undefined;
      if (at !== undefined && (typeof at !== "string" || at.length > 40 || Number.isNaN(Date.parse(at)))) return undefined;
      return {
        type: "decoder.downlinkSeen", callSign: m.callSign, ticketId: m.ticketId, revision: m.revision,
        fragIndex: m.fragIndex, ...(at !== undefined ? { receivedAt: at } : {}),
      };
    }
    default:
      return undefined;
  }
}

/** Recursively turns `Date` values into ISO strings so the message is JSON-safe. */
export function toWire<T>(value: T): T {
  if (value instanceof Date) return value.toISOString() as unknown as T;
  if (Array.isArray(value)) return value.map((v) => toWire(v)) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = toWire(v);
    return out as T;
  }
  return value;
}
