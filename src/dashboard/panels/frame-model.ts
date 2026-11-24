// Pure model of the frame list, the counters bar and the channel display (Req 6.1, 6.6, 6.7, 6.8, 27.4, 32.21).
import { DestinationCode, SourceCode, StatusCode } from "../../protocol/types";
import type { Channel, SessionCounts, Wire } from "../../server/sync/messages";
import type { FrameEntry } from "../fleet-state";
import { loadStatusOf } from "./fleet-model";
import type { LoadStatusName } from "../../design/status";

export const CHANNELS: readonly Channel[] = ["RADIO", "INTERNET"];

function invert(table: Record<string, number>): Map<number, string> {
  return new Map(Object.entries(table).map(([name, code]) => [code, name]));
}
const SOURCE_NAMES = invert(SourceCode);
const DEST_NAMES = invert(DestinationCode);

const hex = (n: number) => `0x${n.toString(16).toUpperCase().padStart(4, "0")}`;

/** `TAPANA_QTZ` for a source code, or `0x0003` for a code the protocol does not name. */
export function sourceName(code: number | null): string {
  return code === null ? "" : SOURCE_NAMES.get(code) ?? hex(code);
}

export function destinationName(code: number | null): string {
  return code === null ? "" : DEST_NAMES.get(code) ?? hex(code);
}

/** Coordinates in decimal degrees with four decimals, for example `10.6000, -61.3000`. */
export function formatCoordinates(lat: number | null, lon: number | null): string {
  return lat === null || lon === null ? "" : `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
}

const num = (w: Wire, k: string): number | null => (typeof w[k] === "number" && Number.isFinite(w[k]) ? (w[k] as number) : null);
const str = (w: Wire, k: string): string | null => (typeof w[k] === "string" ? (w[k] as string) : null);
const ms = (w: Wire, k: string): number | null => {
  const s = str(w, k);
  const t = s === null ? NaN : Date.parse(s);
  return Number.isNaN(t) ? null : t;
};

export type FrameKind = { kind: "load"; status: LoadStatusName } | { kind: "ack" } | { kind: "beacon" } | { kind: "other"; code: number | null };

export interface FrameRow {
  frameId: string;
  callSign: string;
  source: string;
  destination: string;
  kind: FrameKind;
  coordinates: string;
  frameMs: number;
  receivedMs: number | null;
  channel: Channel;
}

function kindOf(code: number | null): FrameKind {
  const status = loadStatusOf(code);
  if (status) return { kind: "load", status };
  if (code === StatusCode.TICKET_ACK) return { kind: "ack" };
  if (code === StatusCode.POSITION_BEACON) return { kind: "beacon" };
  return { kind: "other", code };
}

/**
 * Rows of the frame list, newest first by frame time (Req 6.1). A Frame ID appears once, with the Channel of first
 * receipt (Req 6.8). The input is already de-duplicated by `FleetState`, and this function keeps the first row of a
 * repeated Frame ID so a caller that did not de-duplicate gets the same result.
 */
export function buildFrameRows(frames: readonly FrameEntry[]): FrameRow[] {
  const seen = new Set<string>();
  const rows: FrameRow[] = [];
  for (const f of frames) {
    if (seen.has(f.frameId)) continue;
    seen.add(f.frameId);
    rows.push({
      frameId: f.frameId,
      callSign: str(f.frame, "callSign") ?? "",
      source: sourceName(num(f.frame, "sourceCode")),
      destination: destinationName(num(f.frame, "destCode")),
      kind: kindOf(num(f.frame, "status")),
      coordinates: formatCoordinates(num(f.frame, "lat"), num(f.frame, "lon")),
      frameMs: f.frameMs,
      receivedMs: ms(f.frame, "receivedAt"),
      channel: f.channel,
    });
  }
  return rows.sort((a, b) => b.frameMs - a.frameMs || (a.frameId < b.frameId ? -1 : a.frameId > b.frameId ? 1 : 0));
}

export interface CounterGroup {
  id: "status" | "beacons" | "acks";
  radio: number;
  internet: number;
}

export interface CounterView {
  valid: number;
  discarded: number;
  /** Status frames, beacons and ACKs, each with its own Channel counts. Never summed together (Req 27.4, 32.21). */
  groups: readonly [CounterGroup, CounterGroup, CounterGroup];
}

export function counterView(counts: SessionCounts): CounterView {
  return {
    valid: counts.validStatusFrames,
    discarded: counts.discards,
    groups: [
      { id: "status", radio: counts.statusFrames.RADIO, internet: counts.statusFrames.INTERNET },
      { id: "beacons", radio: counts.beacons.RADIO, internet: counts.beacons.INTERNET },
      { id: "acks", radio: counts.acks.RADIO, internet: counts.acks.INTERNET },
    ],
  };
}

export interface ChannelRow {
  channel: Channel;
  /** Frames in the list whose first arrival was on this Channel. */
  frames: number;
  lastCallSign: string | null;
  lastMs: number | null;
}

/** One row per Channel, from the first-arrival Channel of each listed frame (Req 6.1, 6.8). */
export function channelSummary(rows: readonly FrameRow[]): ChannelRow[] {
  return CHANNELS.map((channel) => {
    const own = rows.filter((r) => r.channel === channel);
    const last = own.reduce<FrameRow | null>((best, r) => (best === null || r.frameMs > best.frameMs ? r : best), null);
    return { channel, frames: own.length, lastCallSign: last?.callSign ?? null, lastMs: last?.frameMs ?? null };
  });
}
