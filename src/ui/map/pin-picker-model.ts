/**
 * Pure parts of the Pin Picker that need no DOM and no MapLibre (ghostlink-admin-maps Req 21.10, 21.11, 21.13-21.16):
 * the reference markers, the Site select options, what a coordinate edit does to the pin, and the debounce of that edit.
 */
import { inBounds, type MapBounds } from "../../../config/map-bounds";
import { pinPickerLabels } from "../../copy/terms";
import { SITE_SHAPES, type SiteMarkerKind, type SiteMarkerView } from "./marker-model";
import type { PinTimers } from "./pin-announcer";
import { parseCoord, type PinPoint, type PinSite } from "./pin-model";

/** Delay between the last edit of a coordinate field and the move of the pin (Req 21.10). */
export const PIN_FIELD_DEBOUNCE_MS = 300;

/** A configured site the picker shows and the Site select offers. */
export interface PickerSite extends PinSite {
  kind: SiteMarkerKind;
}

/** Labelled reference markers of the sites, for the map. No truck markers (Req 21.15). */
export function pickerSiteViews(sites: readonly PickerSite[]): SiteMarkerView[] {
  return sites.map((s) => ({
    key: `${s.kind}:${s.code}`,
    kind: s.kind,
    ...SITE_SHAPES[s.kind],
    label: s.name,
    secondLine: null,
    lngLat: [s.lon, s.lat] as [number, number],
    text: s.name,
  }));
}

/** Value of the `Custom location` entry of the Site select (Req 21.12). */
export const CUSTOM_SITE = "CUSTOM";

export interface SiteSelectOption {
  value: string;
  label: string;
  group?: string;
}

/** `Custom location` first, then the Protocol Sites by type, then the Saved Pour Sites (Req 21.12). */
export function siteSelectOptions(sites: readonly PickerSite[]): SiteSelectOption[] {
  const groups: Array<[SiteMarkerKind, string]> = [
    ["quarry", pinPickerLabels.groupQuarries],
    ["plant", pinPickerLabels.groupPlants],
    ["pour", pinPickerLabels.groupSaved],
  ];
  const out: SiteSelectOption[] = [{ value: CUSTOM_SITE, label: pinPickerLabels.customLocation }];
  for (const [kind, group] of groups) {
    for (const s of sites) if (s.kind === kind) out.push({ value: s.code, label: s.name, group });
  }
  return out;
}

/** The pin the coordinate fields describe, or null when either is not a number or outside the world (Req 21.11). */
export function pinFromFields(lat: string, lon: string): PinPoint | null {
  const a = parseCoord(lat);
  const b = parseCoord(lon);
  if (a === null || b === null || Math.abs(a) > 90 || Math.abs(b) > 180) return null;
  return { lat: a, lon: b };
}

export type FieldSyncAction =
  | { kind: "move"; pin: PinPoint }
  | { kind: "remove" }
  | { kind: "keep" };

/**
 * What a coordinate edit does to the pin (Req 21.10, 21.11, 21.16). Both fields valid and inside the Map Bounds move
 * it. Both fields empty remove it. Anything else leaves the pin at its last valid position, and the form shows the
 * validation message.
 */
export function fieldSyncAction(lat: string, lon: string, bounds: MapBounds): FieldSyncAction {
  if (lat.trim() === "" && lon.trim() === "") return { kind: "remove" };
  const pin = pinFromFields(lat, lon);
  return pin && inBounds(pin.lat, pin.lon, bounds) ? { kind: "move", pin } : { kind: "keep" };
}

export interface FieldSync {
  /** Schedule the sync for the current field values, replacing a pending one. */
  push(lat: string, lon: string): void;
  /** Run a pending sync now (a blur of a field). */
  flush(): void;
  cancel(): void;
}

const realTimers: PinTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

/** Debounce of the field to pin sync: the last values win and are applied `delayMs` after the last `push` (Req 21.10). */
export function createFieldSync(
  apply: (lat: string, lon: string) => void,
  delayMs: number = PIN_FIELD_DEBOUNCE_MS,
  timers: PinTimers = realTimers,
): FieldSync {
  let handle: unknown = null;
  let pending: [string, string] | null = null;
  const cancel = () => {
    if (handle !== null) timers.clear(handle);
    handle = null;
    pending = null;
  };
  const flush = () => {
    const p = pending;
    cancel();
    if (p) apply(p[0], p[1]);
  };
  return {
    push(lat, lon) {
      if (handle !== null) timers.clear(handle);
      pending = [lat, lon];
      handle = timers.set(flush, delayMs);
    },
    flush,
    cancel,
  };
}
