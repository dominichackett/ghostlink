// Public configuration the ticket form and list read from `GET /api/config` (same origin, Req 13.13, 31.2). The form
// validates with the same rules as the server, so it needs the provisioned call signs, their vehicle classes and the
// ticket limits. Pure parts only: the React hook is in `use-ticket-config.ts`.
import type { TicketValidationConfig } from "../../server/tickets/ticket-validation";
import type { PickerSite } from "../../ui/map/pin-picker-model";

export interface ReturnReasonEntry {
  code: number;
  name: string;
  label: string;
}

export interface TicketConfig extends TicketValidationConfig {
  /** Configured sites for the Site select and the Pin Picker. Absent in a config built by hand. */
  sites?: readonly PickerSite[];
  pour: {
    returnReasons: readonly ReturnReasonEntry[];
    /** Volume Tolerance in m³ (Req 36.6, 38.6). Absent when the config body does not carry it. */
    volumeToleranceM3?: number;
  };
}

export const CONFIG_PATH = "/api/config";

/**
 * Protocol Sites (quarries are the loading sites, every other one is a plant) and Saved Pour Sites of the config body, for
 * the Site select and the reference markers of the Pin Picker (ghostlink-admin-maps Req 21.12, 21.15). An entry without a
 * name and coordinates is skipped. Saved Pour Sites follow the Protocol Sites, by name.
 */
export function parsePickerSites(body: Record<string, unknown>): PickerSite[] {
  const loading = isObj(body.loadingSites) ? body.loadingSites : {};
  const out: PickerSite[] = [];
  const read = (code: string, v: unknown, kind: PickerSite["kind"]) => {
    if (isObj(v) && typeof v.name === "string" && isNum(v.lat) && isNum(v.lon)) out.push({ code, name: v.name, lat: v.lat, lon: v.lon, kind });
  };
  if (isObj(body.sites)) {
    for (const [code, v] of Object.entries(body.sites)) read(code, v, Object.prototype.hasOwnProperty.call(loading, code) ? "quarry" : "plant");
  }
  const saved: PickerSite[] = [];
  if (isObj(body.savedSites)) {
    const before = out.length;
    for (const [code, v] of Object.entries(body.savedSites)) read(code, v, "pour");
    saved.push(...out.splice(before));
    saved.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }
  return [...out, ...saved];
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Reads the parts of the public config body that tickets use. Returns null when a part is missing or malformed. */
export function parseTicketConfig(body: unknown): TicketConfig | null {
  if (!isObj(body) || !isObj(body.callSigns) || !isObj(body.vehicleClasses) || !isObj(body.tickets)) return null;
  const t = body.tickets;
  if (!isNum(t.maxVolumeM3) || !isNum(t.notesMaxBytes) || !isNum(t.fragmentSizeBytes)) return null;
  const callSigns: Record<string, { vehicleClass: string }> = {};
  for (const [k, v] of Object.entries(body.callSigns)) {
    if (isObj(v) && typeof v.vehicleClass === "string") callSigns[k] = { vehicleClass: v.vehicleClass };
  }
  const vehicleClasses: Record<string, { kind: string }> = {};
  for (const [k, v] of Object.entries(body.vehicleClasses)) {
    if (isObj(v) && typeof v.kind === "string") vehicleClasses[k] = { kind: v.kind };
  }
  const b = isObj(body.map) && isObj(body.map.bounds) ? body.map.bounds : null;
  if (!b || !isNum(b.west) || !isNum(b.south) || !isNum(b.east) || !isNum(b.north)) return null;
  const reasons: ReturnReasonEntry[] = [];
  const pour = isObj(body.pour) ? body.pour : {};
  for (const r of Array.isArray(pour.returnReasons) ? pour.returnReasons : []) {
    if (isObj(r) && isNum(r.code) && typeof r.name === "string") {
      reasons.push({ code: r.code, name: r.name, label: typeof r.label === "string" ? r.label : r.name });
    }
  }
  return {
    callSigns, vehicleClasses,
    tickets: { maxVolumeM3: t.maxVolumeM3, notesMaxBytes: t.notesMaxBytes, fragmentSizeBytes: t.fragmentSizeBytes },
    map: { bounds: { west: b.west, south: b.south, east: b.east, north: b.north } },
    sites: parsePickerSites(body),
    pour: { returnReasons: reasons, ...(isNum(pour.volumeToleranceM3) ? { volumeToleranceM3: pour.volumeToleranceM3 } : {}) },
  };
}

/** Provisioned ready-mix call signs, in name order: the targets a ticket may name (Req 31.2). */
export function readyMixCallSigns(config: TicketValidationConfig): string[] {
  return Object.entries(config.callSigns)
    .filter(([, c]) => config.vehicleClasses[c.vehicleClass]?.kind === "READY_MIX")
    .map(([callSign]) => callSign)
    .sort();
}

/** Return Reason names by code, for the ticket list (Req 35.18, 36.15). */
export function reasonLabels(config: TicketConfig | null): ReadonlyMap<number, string> {
  return new Map((config?.pour.returnReasons ?? []).map((r) => [r.code, r.label]));
}

export type TicketConfigLoad =
  | { status: "loading" }
  | { status: "ready"; config: TicketConfig }
  | { status: "error" };

/** Loads the config once. Never throws. */
export async function loadTicketConfig(fetchFn: (url: string) => Promise<{ ok: boolean; json(): Promise<unknown> }>): Promise<TicketConfigLoad> {
  try {
    const res = await fetchFn(CONFIG_PATH);
    if (!res.ok) return { status: "error" };
    const config = parseTicketConfig(await res.json());
    return config ? { status: "ready", config } : { status: "error" };
  } catch {
    return { status: "error" };
  }
}
