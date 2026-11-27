import { defaultImageryPath } from "../static-tiles";
import { readSatelliteInfo, type SatelliteInfo } from "./pmtiles-header";

/** Body of `GET /api/map/types` (ghostlink-admin-maps Req 15.9, 16.3). */
export interface MapTypesBody {
  satellite: SatelliteInfo;
}

/** The result is cached for 5 seconds (design: Server, map routes). */
export const MAP_TYPES_TTL_MS = 5000;

let cache: { path: string; at: number; value: SatelliteInfo } | null = null;

/** Satellite availability for the tileset at `filePath`. Never throws. */
export async function getMapTypes(
  filePath: string = defaultImageryPath(),
  now: number = Date.now(),
): Promise<MapTypesBody> {
  if (cache && cache.path === filePath && now - cache.at >= 0 && now - cache.at < MAP_TYPES_TTL_MS) {
    return { satellite: cache.value };
  }
  let value: SatelliteInfo;
  try {
    value = await readSatelliteInfo(filePath);
  } catch {
    value = { available: false, reason: "tileset could not be read" };
  }
  cache = { path: filePath, at: now, value };
  return { satellite: value };
}

/** Drop the cached result. For tests. */
export function resetMapTypesCache(): void {
  cache = null;
}
