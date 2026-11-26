// Map Bounds: the rectangle in decimal degrees inside which site coordinates
// are accepted (Req 7.9, 20.1, 20.3). Pure module with no imports, so it is
// usable from config/, the server, and both browser apps.

export interface MapBounds {
  /** Minimum longitude, degrees. */
  west: number;
  /** Minimum latitude, degrees. */
  south: number;
  /** Maximum longitude, degrees. */
  east: number;
  /** Maximum latitude, degrees. */
  north: number;
}

/** Bounding box of the Vector Basemap (Req 7.9). */
export const DEFAULT_MAP_BOUNDS: MapBounds = Object.freeze({
  west: -61.95,
  south: 10.03,
  east: -60.89,
  north: 10.85,
});

export type BoundsField = "latitude" | "longitude";

/**
 * True when the point lies inside the bounds. The edges are inclusive: the
 * bounds equal the basemap bounding box (Req 7.9), and Req 20.1 rejects only
 * values "outside" it. NaN and infinities are never in bounds.
 */
export function inBounds(lat: number, lon: number, bounds: MapBounds): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= bounds.south &&
    lat <= bounds.north &&
    lon >= bounds.west &&
    lon <= bounds.east
  );
}

/**
 * Validation message for a coordinate field outside the bounds. Names the
 * field, states the allowed range in degrees and the action (Req 20.1, 20.3).
 */
export function boundsMessage(field: BoundsField, bounds: MapBounds): string {
  const [min, max] = field === "latitude" ? [bounds.south, bounds.north] : [bounds.west, bounds.east];
  const name = field === "latitude" ? "Latitude" : "Longitude";
  return `${name} is outside the map bounds. Enter a ${field} from ${min} to ${max} degrees.`;
}
