/**
 * Selected Map Type of this browser and the server's satellite availability (ghostlink-admin-maps Req 18.6, 18.7, 18.13).
 * A `useSyncExternalStore` store over `localStorage`, the `storage` event of other tabs and an in-tab emitter, so the
 * Console map and the Pin Picker follow each other. `GET /api/map/types` is read once per page.
 */
import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { SatelliteInfo } from "../../server/map/pmtiles-header";
import {
  MAP_TYPE_STORAGE_KEY, availabilityOf, parseStoredMapType,
  type MapType, type MapTypeAvailability,
} from "./map-types";

export const MAP_TYPES_URL = "/api/map/types";

export interface MapTypeState {
  /** Raw stored value, or null when nothing is stored or storage is unreadable. */
  stored: string | null;
  /** Satellite availability from `/api/map/types`, or null until it has been read. */
  info: SatelliteInfo | null;
  status: "loading" | "ready";
}

const SERVER_STATE: MapTypeState = { stored: null, info: null, status: "loading" };
let state: MapTypeState = SERVER_STATE;
const listeners = new Set<() => void>();
let started = false;
let loading: Promise<SatelliteInfo> | null = null;
/** Value kept in memory when `localStorage` cannot be written (private mode, blocked storage). */
let memory: string | null = null;

function readStored(): string | null {
  try {
    return globalThis.localStorage?.getItem(MAP_TYPE_STORAGE_KEY) ?? memory;
  } catch {
    return memory;
  }
}

function emit(): void {
  for (const l of [...listeners]) l();
}

function parseBody(body: unknown): SatelliteInfo {
  const sat = (body as { satellite?: unknown } | null)?.satellite as { available?: unknown } | undefined;
  if (sat && sat.available === true) return sat as SatelliteInfo;
  if (sat && sat.available === false) {
    const reason = (sat as { reason?: unknown }).reason;
    return { available: false, reason: typeof reason === "string" ? reason : "tileset is not available" };
  }
  return { available: false, reason: "the server sent no map type information" };
}

/** Reads `GET /api/map/types` once per page. Never rejects: a failure is reported as an unavailable tileset. */
export function loadMapTypes(): Promise<SatelliteInfo> {
  loading ??= fetch(MAP_TYPES_URL, { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then(parseBody)
    .catch((): SatelliteInfo => ({ available: false, reason: "the server did not answer" }));
  return loading;
}

function start(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  window.addEventListener("storage", (e) => {
    if (e.key === null || e.key === MAP_TYPE_STORAGE_KEY) emit();
  });
  void loadMapTypes().then((info) => {
    state = { ...state, info, status: "ready" };
    emit();
  });
}

export function subscribeMapTypes(listener: () => void): () => void {
  listeners.add(listener);
  start();
  return () => {
    listeners.delete(listener);
  };
}

/** Snapshot with a stable identity while nothing changed, as `useSyncExternalStore` requires. */
export function getMapTypeState(): MapTypeState {
  const stored = readStored();
  if (stored !== state.stored) state = { ...state, stored };
  return state;
}

export const getServerMapTypeState = (): MapTypeState => SERVER_STATE;

/** Stores the Map Type for this browser and tells every subscriber (Req 18.6, 18.13). */
export function setStoredMapType(type: MapType): void {
  try {
    globalThis.localStorage?.setItem(MAP_TYPE_STORAGE_KEY, type);
    memory = null;
  } catch {
    memory = type;
  }
  emit();
}

/** Forgets everything the store holds. For tests. */
export function resetMapTypeStore(): void {
  state = SERVER_STATE;
  loading = null;
  memory = null;
  listeners.clear();
}

export interface UseMapType {
  /** Map Type to draw. `STREET` while availability is unknown, and for a stored value that is not available. */
  type: MapType;
  availability: MapTypeAvailability;
  info: SatelliteInfo | null;
  /** Reason the tileset is unavailable, for the description of the unavailable radios. */
  reason: string | undefined;
  status: MapTypeState["status"];
  /** Stores and selects a Map Type. Ignores one that is not available. */
  select: (type: MapType) => void;
}

/** Shared by the Console map and the Pin Picker (Req 18.13). */
export function useMapType(): UseMapType {
  const snap = useSyncExternalStore(subscribeMapTypes, getMapTypeState, getServerMapTypeState);
  // Until the server has answered, both imagery types are offered so the control does not flash "not installed".
  const availability = useMemo(
    () => (snap.status === "ready" ? availabilityOf(snap.info) : { SATELLITE: true, HYBRID: true }),
    [snap.status, snap.info],
  );
  const type = snap.status === "ready" ? parseStoredMapType(snap.stored, availability) : "STREET";
  const select = useCallback(
    (next: MapType) => {
      if (next === "STREET" || availability[next]) setStoredMapType(next);
    },
    [availability],
  );
  const reason = snap.info && !snap.info.available ? snap.info.reason : undefined;
  return { type, availability, info: snap.info, reason, status: snap.status, select };
}
