/**
 * Map Types of the Dashboard map: pure helpers (ghostlink-admin-maps Req 17.1-17.4, 16.1-16.3, 18.6-18.8).
 * No DOM and no storage access here, so the rules are testable in Node. The store is `map-type-store.ts`.
 */
import { imageryAttribution, imageryNotice, mapAttribution, mapTypeLabels } from "../../copy/terms";
import { styleFile, type MapStyleKind, type MapTheme } from "../../design/map-style";
import type { SatelliteInfo } from "../../server/map/pmtiles-header";

export const MAP_TYPES = ["STREET", "SATELLITE", "HYBRID"] as const;
export type MapType = (typeof MAP_TYPES)[number];

/** `localStorage` key of the selected Map Type, shared by the Console map and the Pin Picker (Req 18.6, 18.13). */
export const MAP_TYPE_STORAGE_KEY = "ghostlink_dash_map_type";

/** Which of the two imagery Map Types the server can draw. `STREET` is always available. */
export interface MapTypeAvailability {
  SATELLITE: boolean;
  HYBRID: boolean;
}

export const MAP_TYPE_LABELS: Record<MapType, string> = {
  STREET: mapTypeLabels.street,
  SATELLITE: mapTypeLabels.satellite,
  HYBRID: mapTypeLabels.hybrid,
};

export function isMapType(value: unknown): value is MapType {
  return typeof value === "string" && (MAP_TYPES as readonly string[]).includes(value);
}

/** Both imagery types are available exactly when the Satellite Tileset is (Req 17.3, 17.4). */
export function availabilityOf(info: SatelliteInfo | null | undefined): MapTypeAvailability {
  const on = info?.available === true;
  return { SATELLITE: on, HYBRID: on };
}

/**
 * Map Type to start with for a stored value: the value when it names a Map Type that is available, otherwise `STREET`.
 * The stored value itself is never changed (Req 18.7).
 */
export function parseStoredMapType(raw: unknown, availability: MapTypeAvailability): MapType {
  if (!isMapType(raw)) return "STREET";
  if (raw === "STREET") return "STREET";
  return availability[raw] ? raw : "STREET";
}

/** Style kind of a Map Type, as `data-map-type` carries it (lower case). */
export function styleKindFor(type: MapType): MapStyleKind {
  return type === "SATELLITE" ? "satellite" : type === "HYBRID" ? "hybrid" : "street";
}

/** Style file of a Map Type, relative to `public/map/` (Req 17.2-17.4). Only the street style follows the theme. */
export function styleFileFor(type: MapType, theme: MapTheme): string {
  return styleFile(styleKindFor(type), theme);
}

/** True for the Map Types that draw imagery, which put plates behind labels, controls and attribution (Req 19.3, 19.6). */
export const isImagery = (type: MapType): boolean => type !== "STREET";

/**
 * Markers get the two-ring outline exactly when `data-map-type` is `satellite` or `hybrid` (Req 19.1). `Markers.module.css`
 * selects on these two values, so this is the same rule as `isImagery` on the attribute value.
 */
export const hasImageryOutline = (kind: MapStyleKind): boolean => kind === "satellite" || kind === "hybrid";

/** Years named in a period such as `2024-01-01/2025-03-31`, in text order. */
function yearsIn(period: string): number[] {
  return (period.match(/\b(?:19|20)\d{2}\b/g) ?? []).map(Number);
}

/**
 * Imagery Attribution: the text of the tileset metadata, else the notice with the year or years of the Imagery
 * Period, else the notice alone (Req 16.1, 16.3).
 */
export function imageryAttributionFor(info: SatelliteInfo | null | undefined): string {
  if (info?.available) {
    if (info.attribution) return info.attribution;
    const years = info.period ? yearsIn(info.period) : [];
    if (years.length > 0) return imageryAttribution(years);
  }
  return imageryNotice;
}

/**
 * Attribution text of the map: the Vector Basemap attribution for `STREET`, the Imagery Attribution for `SATELLITE`,
 * and both for `HYBRID` (Req 16.1, 16.2).
 */
export function attributionFor(type: MapType, info: SatelliteInfo | null | undefined): string {
  if (type === "STREET") return mapAttribution;
  const imagery = imageryAttributionFor(info);
  return type === "SATELLITE" ? imagery : `${imagery} \u00B7 ${mapAttribution}`;
}
