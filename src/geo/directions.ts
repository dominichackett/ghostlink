// Pure geographic helpers for the Driver App Directions module (Req 15.8-15.10).

export interface LatLon {
  lat: number;
  lon: number;
}

export const EARTH_RADIUS_M = 6371008.8;

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** Great-circle distance in metres and initial bearing in degrees `[0, 360)` from `a` to `b` (Req 15.9). */
export function haversine(a: LatLon, b: LatLon): { distanceM: number; bearingDeg: number } {
  const φ1 = rad(a.lat);
  const φ2 = rad(b.lat);
  const Δφ = φ2 - φ1;
  const Δλ = rad(b.lon - a.lon);
  const h = Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
  const distanceM = 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  const bearingDeg = distanceM === 0 ? 0 : (deg(Math.atan2(y, x)) + 360) % 360;
  return { distanceM, bearingDeg: bearingDeg >= 360 ? 0 : bearingDeg };
}

/** Seconds to travel `distanceM` at `speedMs`; undefined when speed is zero or unavailable (Req 15.10). */
export function etaSeconds(distanceM: number, speedMs?: number): number | undefined {
  return speedMs !== undefined && speedMs > 0 ? distanceM / speedMs : undefined;
}

/** Point reached by travelling `distanceM` from `from` along the initial `bearingDeg`. */
export function destinationPoint(from: LatLon, bearingDeg: number, distanceM: number): LatLon {
  const δ = distanceM / EARTH_RADIUS_M;
  const θ = rad(bearingDeg);
  const φ1 = rad(from.lat);
  const λ1 = rad(from.lon);
  const sinφ2 = Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ);
  const φ2 = Math.asin(Math.max(-1, Math.min(1, sinφ2)));
  const λ2 =
    λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return { lat: deg(φ2), lon: ((deg(λ2) + 540) % 360) - 180 };
}
