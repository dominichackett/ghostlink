// Haversine distance and initial bearing (Req 15.9). Implemented in `directions.ts` with
// the other pure helpers; re-exported here at the path design.md names.
export { haversine, etaSeconds, destinationPoint, EARTH_RADIUS_M } from "./directions";
export type { LatLon } from "./directions";
