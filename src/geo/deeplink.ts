// Navigation Deep Link builders (Req 15.6, 15.7). Universal URLs, no network access.
import type { LatLon } from "./directions";
export type NavApp = "google" | "apple" | "waze";
const ll = (p: LatLon) => `${p.lat},${p.lon}`;
/** Google Maps, the default (Req 15.6). */
export function googleMapsUrl(origin: LatLon, destination: LatLon): string {
  return `https://www.google.com/maps/dir/?api=1&origin=${ll(origin)}&destination=${ll(destination)}&travelmode=driving`;
}
/** Apple Maps, offered on iOS (Req 15.7). */
export function appleMapsUrl(origin: LatLon, destination: LatLon): string {
  return `https://maps.apple.com/?saddr=${ll(origin)}&daddr=${ll(destination)}&dirflg=d`;
}
/** Waze (Req 15.7). Waze navigates from the device position, so it carries only the destination. */
export function wazeUrl(destination: LatLon): string {
  return `https://waze.com/ul?ll=${ll(destination)}&navigate=yes`;
}
/** Build the deep link for `app` (default Google Maps). */
export function buildDeepLink(destination: LatLon, origin: LatLon, app: NavApp = "google"): string {
  if (app === "apple") return appleMapsUrl(origin, destination);
  if (app === "waze") return wazeUrl(destination);
  return googleMapsUrl(origin, destination);
}
