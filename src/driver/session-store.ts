// Driver App session state in localStorage (Req 4.2, 4.4, 5.8, 5.9, 25.6, 29.3).
// The storage object is injected so tests can use an in-memory fake.

import { MAX_SEQ } from "../protocol/constants";

export const CALL_SIGN_KEY = "ghostlink_call_sign";
export const ROUTE_KEY = "ghostlink_route";
export const LAST_HAUL_VOLUME_KEY = "ghostlink_last_haul_volume";
/** Key of the former tonne entry. It is removed at startup and never read (haul-cubic-yards Req 2.7). */
export const LEGACY_LAST_TONNAGE_KEY = "ghostlink_last_tonnage";
export const BEACON_PAUSED_KEY = "ghostlink_beacon_paused";
export const SEQ_KEY_PREFIX = "ghostlink_seq_";

export const seqKey = (callSign: string) => `${SEQ_KEY_PREFIX}${callSign}`;

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Source and destination codes of the last used route (Req 5.8). */
export interface Route {
  source: number;
  destination: number;
}

export class SessionStore {
  /**
   * Removes the former `ghostlink_last_tonnage` entry once, here at startup, and never parses it: a tonne value must not
   * prefill a cubic yard field (haul-cubic-yards Req 2.6, 2.7). Only that one key is touched. Call sign, route, outbox,
   * tickets and sequence numbers stay as they are.
   */
  constructor(private readonly storage: KeyValueStorage) {
    try {
      storage.removeItem(LEGACY_LAST_TONNAGE_KEY);
    } catch {
      // Storage that refuses a removal still works for the new key. The old value is never read.
    }
  }

  getCallSign(): string | null {
    const v = this.storage.getItem(CALL_SIGN_KEY);
    return v && v.length > 0 ? v : null;
  }

  /** Persist the selected call sign (Req 4.2). */
  setCallSign(callSign: string): void {
    this.storage.setItem(CALL_SIGN_KEY, callSign);
  }

  /** "Change Driver" clears only the call sign; Sequence Numbers stay per call sign (Req 4.4). */
  clearCallSign(): void {
    this.storage.removeItem(CALL_SIGN_KEY);
  }

  getRoute(): Route | null {
    const raw = this.storage.getItem(ROUTE_KEY);
    if (!raw) return null;
    try {
      const v = JSON.parse(raw) as Partial<Route>;
      return isUint16(v.source) && isUint16(v.destination) ? { source: v.source, destination: v.destination } : null;
    } catch {
      return null;
    }
  }

  setRoute(route: Route): void {
    this.storage.setItem(ROUTE_KEY, JSON.stringify({ source: route.source, destination: route.destination }));
  }

  /** Last haul volume in tenths of a cubic yard entered for this call sign, or null (Req 29.3; haul-cubic-yards Req 2.6). */
  getLastHaulVolumeTenths(callSign: string): number | null {
    const raw = this.storage.getItem(LAST_HAUL_VOLUME_KEY);
    if (!raw) return null;
    try {
      const v = JSON.parse(raw) as { callSign?: unknown; tenths?: unknown };
      return v.callSign === callSign && typeof v.tenths === "number" && Number.isInteger(v.tenths) && v.tenths > 0
        ? v.tenths
        : null;
    } catch {
      return null;
    }
  }

  setLastHaulVolumeTenths(callSign: string, tenths: number): void {
    this.storage.setItem(LAST_HAUL_VOLUME_KEY, JSON.stringify({ callSign, tenths }));
  }

  isBeaconPaused(): boolean {
    return this.storage.getItem(BEACON_PAUSED_KEY) === "true";
  }

  setBeaconPaused(paused: boolean): void {
    this.storage.setItem(BEACON_PAUSED_KEY, paused ? "true" : "false");
  }

  /** Last Sequence Number issued for the call sign (0 when none yet). */
  peekSeq(callSign: string): number {
    const n = Number(this.storage.getItem(seqKey(callSign)));
    return Number.isInteger(n) && n >= 0 && n <= MAX_SEQ ? n : 0;
  }

  /**
   * Increment modulo 65536, persist, then return the new value (Req 5.9, 25.6).
   * The first number issued for a call sign is 1; 65535 is followed by 0.
   */
  nextSeq(callSign: string): number {
    const next = (this.peekSeq(callSign) + 1) % (MAX_SEQ + 1);
    this.storage.setItem(seqKey(callSign), String(next));
    return next;
  }
}

function isUint16(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 0xffff;
}
