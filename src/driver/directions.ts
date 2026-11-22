// Driver App Directions logic (Req 15.4-15.11, 15.14, 15.15, 33.16). Pure, no network, no React.
import { DestinationCode } from "../protocol/types";
import { buildDeepLink, type NavApp } from "../geo/deeplink";
import { etaSeconds, haversine, type LatLon } from "../geo/directions";
import type { Route } from "./session-store";
export type SiteCoordinates = Record<string, { name: string; lat: number; lon: number }>;
export interface ActiveTicketSite {
  siteLat: number;
  siteLon: number;
  /** Optional job site name for display. */
  jobSite?: string;
}
export interface Destination extends LatLon {
  kind: "ACTIVE_TICKET" | "ROUTE";
  name: string;
}
const isCoord = (lat: unknown, lon: unknown): boolean =>
  typeof lat === "number" && typeof lon === "number" && Number.isFinite(lat) && Number.isFinite(lon) &&
  Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
/** Config site code for a route destination code, e.g. `0x0020` -> `CONCRETE_PLANT_1`. */
export function siteCodeOfDestination(code: number): string | null {
  for (const [name, value] of Object.entries(DestinationCode)) {
    if (value === code && name !== "DOWNLINK") return name;
  }
  return null;
}
/**
 * Destination of the Directions Screen: the Active Ticket's site coordinates when one exists,
 * else the selected route destination's configured Site Coordinates (Req 15.4, 15.5, 15.14, 15.15, 33.16).
 * Returns null when no coordinates are available (Req 15.11).
 */
export function resolveDestination(
  activeTicket: ActiveTicketSite | null | undefined,
  route: Route | null | undefined,
  sites: SiteCoordinates,
): Destination | null {
  if (activeTicket && isCoord(activeTicket.siteLat, activeTicket.siteLon)) {
    return {
      kind: "ACTIVE_TICKET",
      name: activeTicket.jobSite ?? "Customer pour site",
      lat: activeTicket.siteLat,
      lon: activeTicket.siteLon,
    };
  }
  if (activeTicket) return null; // The Active Ticket sets the destination, so no route fallback (Req 15.15).
  if (!route) return null;
  const code = siteCodeOfDestination(route.destination);
  const site = code ? sites[code] : undefined;
  if (!site || !isCoord(site.lat, site.lon)) return null;
  return { kind: "ROUTE", name: site.name, lat: site.lat, lon: site.lon };
}
export interface OfflineView {
  distanceM: number;
  bearingDeg: number;
  /** Arrow rotation relative to the device heading, `[0, 360)`; equals the bearing when heading is unknown. */
  arrowDeg: number;
  /** Seconds, or undefined when speed is zero or unavailable (Req 15.10). */
  etaSeconds: number | undefined;
}
export interface DirectionsInput {
  destination: Destination | null;
  position: LatLon | null;
  /** Metres per second. */
  speedMs?: number;
  headingDeg?: number;
  online: boolean;
  app?: NavApp;
}
export type DirectionsView =
  | { kind: "NO_COORDINATES"; message: string }
  | { kind: "READY"; destination: Destination; deepLink?: string; offline?: OfflineView; noPosition: boolean };
const norm360 = (d: number) => ((d % 360) + 360) % 360;
/** Offline Directions from on-device data only (Req 15.8, 15.9). */
export function offlineView(from: LatLon, to: LatLon, speedMs?: number, headingDeg?: number): OfflineView {
  const { distanceM, bearingDeg } = haversine(from, to);
  const arrowDeg = headingDeg === undefined || !Number.isFinite(headingDeg) ? bearingDeg : norm360(bearingDeg - headingDeg);
  return { distanceM, bearingDeg, arrowDeg, etaSeconds: etaSeconds(distanceM, speedMs) };
}
export function noCoordinatesMessage(): string {
  return "The selected destination has no coordinates. Directions are unavailable. Ask dispatch for the site location.";
}
/**
 * View data for the Directions Screen. Online: Navigation Deep Link (Req 15.6). Offline: distance, bearing
 * arrow and ETA (Req 15.8). Without destination coordinates: a message only (Req 15.11).
 */
export function buildDirectionsView(input: DirectionsInput): DirectionsView {
  const { destination, position } = input;
  if (!destination) return { kind: "NO_COORDINATES", message: noCoordinatesMessage() };
  if (input.online) {
    return {
      kind: "READY",
      destination,
      noPosition: position === null,
      deepLink: position ? buildDeepLink(destination, position, input.app) : undefined,
    };
  }
  return {
    kind: "READY",
    destination,
    noPosition: position === null,
    offline: position ? offlineView(position, destination, input.speedMs, input.headingDeg) : undefined,
  };
}
