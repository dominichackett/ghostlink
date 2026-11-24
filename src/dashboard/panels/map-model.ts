// Pure model of the map panel: truck and site markers from the sync snapshot and the System Configuration
// (Req 6.2, 28.8, 47.3, 47.4, 47.5). No React and no browser dependency, so Node tests drive it directly.
import type { SystemConfig } from "../../../config/config-schema";
import type { FleetSnapshot, TruckView } from "../fleet-state";
import { siteMarkerViews, truckMarkerView, type PourSiteTicket, type SiteMarkerView, type TruckMarkerView } from "../../ui/map/marker-model";
import { loadStatusOf } from "./fleet-model";

type MapConfig = Pick<SystemConfig, "vehicleClasses" | "sites" | "loadingSites">;

/** True when the truck has a position the map can draw. */
export function hasPosition(t: Pick<TruckView, "lastLat" | "lastLon">): boolean {
  return t.lastLat !== null && t.lastLon !== null;
}

/**
 * One marker per truck that has a position and a configured Vehicle Class. The fill is the load status of the last
 * status frame. A beacon moves the marker and never changes it (Req 47.3). A `NO CONTACT` truck keeps the position
 * and the time of its last beacon (Req 28.8, 47.5).
 */
export function truckViews(trucks: readonly TruckView[], classes: MapConfig["vehicleClasses"]): TruckMarkerView[] {
  const out: TruckMarkerView[] = [];
  for (const t of trucks) {
    if (!hasPosition(t) || t.vehicleClass === null || !Object.prototype.hasOwnProperty.call(classes, t.vehicleClass)) continue;
    out.push(truckMarkerView({
      callSign: t.callSign,
      vehicleClass: t.vehicleClass,
      status: loadStatusOf(t.lastStatus),
      lat: t.lastLat!,
      lon: t.lastLon!,
      positionAtMs: t.lastPositionMs ?? t.lastSeenMs ?? 0,
      noContact: t.noContact,
    }, classes));
  }
  return out.sort((a, b) => (a.callSign < b.callSign ? -1 : a.callSign > b.callSign ? 1 : 0));
}

const str = (w: Record<string, unknown>, k: string): string | null => (typeof w[k] === "string" ? (w[k] as string) : null);
const num = (w: Record<string, unknown>, k: string): number | null => (typeof w[k] === "number" && Number.isFinite(w[k]) ? (w[k] as number) : null);

/** Tickets with a pour site, from the snapshot wire rows. Rows with a missing field are skipped. */
export function pourSiteTickets(tickets: FleetSnapshot["tickets"]): PourSiteTicket[] {
  const out: PourSiteTicket[] = [];
  for (const t of tickets) {
    const ticketId = num(t, "ticketId");
    const jobSite = str(t, "jobSite");
    const siteLat = num(t, "siteLat");
    const siteLon = num(t, "siteLon");
    const ticketStatus = str(t, "ticketStatus");
    if (ticketId === null || jobSite === null || siteLat === null || siteLon === null || ticketStatus === null) continue;
    out.push({ ticketId, jobSite, siteLat, siteLon, ticketStatus });
  }
  return out;
}

export interface MapViews {
  trucks: TruckMarkerView[];
  sites: SiteMarkerView[];
}

export function buildMapViews(snapshot: Pick<FleetSnapshot, "trucks" | "tickets">, config: MapConfig): MapViews {
  return {
    trucks: truckViews(snapshot.trucks, config.vehicleClasses),
    sites: siteMarkerViews(config, pourSiteTickets(snapshot.tickets)),
  };
}
