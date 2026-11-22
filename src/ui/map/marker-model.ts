/**
 * Pure marker model for the Dashboard map (Req 47.3, 47.4, 47.5, 49.4).
 * No DOM and no colour values: fills are referred to by token name and drawn by CSS Modules.
 * Shape tables follow design.md "Offline map".
 */
import type { SystemConfig } from "../../../config/config-schema";
import { formatLocalTime } from "../../copy/format";
import { LOAD_STATUS_VISUALS, NO_CONTACT_VISUAL, type LoadStatusName } from "../../design/status";
import type { ColorToken } from "../../design/tokens";
import type { IconId } from "../icons/registry";

export type TruckShape = "hexagon" | "square" | "diamond" | "pentagon" | "triangle";

/** Dump classes take these shapes in System Configuration order. */
export const DUMP_SHAPES = ["square", "diamond", "pentagon", "triangle"] as const satisfies readonly TruckShape[];
export const READY_MIX_SHAPE = "hexagon" as const satisfies TruckShape;

/** Marker box on the 24-unit style grid is 28 px; shape outlines on a 28-unit viewBox. */
export const MARKER_VIEWBOX = 28;

/** Polygon points inside the 28-unit viewBox, inset so the 2 px outline stays inside. */
export const SHAPE_POINTS: Record<TruckShape, string> = {
  hexagon: "7,3 21,3 27,14 21,25 7,25 1,14",
  square: "3,3 25,3 25,25 3,25",
  diamond: "14,1 27,14 14,27 1,14",
  pentagon: "14,2 26,10.5 21.5,25 6.5,25 2,10.5",
  triangle: "14,3 26,25 2,25",
};

type VehicleClasses = SystemConfig["vehicleClasses"];

/**
 * Ready-mix is a hexagon. Dump classes are square, diamond, pentagon, triangle in configuration order.
 * `validateConfig()` rejects more than four dump classes, so a fifth class is a programming error.
 */
export function markerShapeFor(vehicleClass: string, classes: VehicleClasses): TruckShape {
  const def = classes[vehicleClass];
  if (!def) throw new RangeError(`Vehicle class ${vehicleClass} is not in the System Configuration. Add it before showing its trucks.`);
  if (def.kind === "READY_MIX") return READY_MIX_SHAPE;
  const dump = Object.keys(classes).filter((name) => classes[name]!.kind === "DUMP");
  const shape = DUMP_SHAPES[dump.indexOf(vehicleClass)];
  if (!shape) throw new RangeError(`Vehicle class ${vehicleClass} is dump class ${dump.indexOf(vehicleClass) + 1}; at most ${DUMP_SHAPES.length} have a marker shape.`);
  return shape;
}

export interface TruckPosition {
  callSign: string;
  vehicleClass: string;
  /** Most recent load status, or null before the first status frame. */
  status: LoadStatusName | null;
  lat: number;
  lon: number;
  /** Heading of the last beacon in degrees clockwise from north. */
  headingDeg?: number | null;
  /** UTC milliseconds of the last position. */
  positionAtMs: number;
  noContact: boolean;
}

export interface TruckMarkerView {
  callSign: string;
  shape: TruckShape;
  /** Colour token, without the `--color-` prefix. */
  fillToken: ColorToken;
  outlineToken: ColorToken;
  outline: "solid" | "dashed";
  glyphId: IconId;
  headingDeg: number | null;
  label: string;
  /** Second label line of the NO CONTACT variant, otherwise null. */
  secondLine: string | null;
  lngLat: [number, number];
  /** Text equivalent used for the accessible name and the fleet table. */
  text: string;
}

/** `HH:mm` of a UTC time in America/Port_of_Spain. */
export function formatHm(utcMs: number): string {
  return formatLocalTime(utcMs).slice(0, 5);
}

export function truckMarkerView(t: TruckPosition, classes: VehicleClasses): TruckMarkerView {
  const shape = markerShapeFor(t.vehicleClass, classes);
  const mixer = classes[t.vehicleClass]!.kind === "READY_MIX";
  const heading = typeof t.headingDeg === "number" && Number.isFinite(t.headingDeg) ? ((t.headingDeg % 360) + 360) % 360 : null;
  const statusText = t.status ? LOAD_STATUS_VISUALS[t.status].label : "No status";
  if (t.noContact) {
    const second = `${NO_CONTACT_VISUAL.label} ${formatHm(t.positionAtMs)}`;
    return {
      callSign: t.callSign, shape, fillToken: "surface", outlineToken: "severity-critical", outline: "dashed",
      glyphId: "signal-off", headingDeg: heading, label: t.callSign, secondLine: second, lngLat: [t.lon, t.lat],
      text: `${t.callSign}, ${second}, last status ${statusText}`,
    };
  }
  return {
    callSign: t.callSign, shape,
    fillToken: t.status ? LOAD_STATUS_VISUALS[t.status].colorToken : "surface-raised",
    outlineToken: "marker-outline", outline: "solid",
    glyphId: mixer ? "mixer-truck" : "dump-truck", headingDeg: heading, label: t.callSign, secondLine: null,
    lngLat: [t.lon, t.lat], text: `${t.callSign}, ${statusText}, position at ${formatHm(t.positionAtMs)}`,
  };
}

export type SiteMarkerKind = "quarry" | "plant" | "pour";
export type SiteShape = "triangle" | "circle" | "pin";

export const SITE_SHAPES: Record<SiteMarkerKind, { shape: SiteShape; glyphId: IconId }> = {
  quarry: { shape: "triangle", glyphId: "quarry" },
  plant: { shape: "circle", glyphId: "silo" },
  pour: { shape: "pin", glyphId: "site-flag" },
};

/** Ticket states in which the Customer Pour Site is still open (Req 47.4). */
export const OPEN_POUR_SITE_STATUSES = ["CREATED", "SENT", "ACKNOWLEDGED", "ARRIVED_POURING"] as const;

export interface PourSiteTicket {
  ticketId: number;
  jobSite: string;
  siteLat: number;
  siteLon: number;
  ticketStatus: string;
}

export interface SiteMarkerView {
  key: string;
  kind: SiteMarkerKind;
  shape: SiteShape;
  glyphId: IconId;
  label: string;
  /** Ticket ID of a Customer Pour Site, otherwise null. */
  secondLine: string | null;
  lngLat: [number, number];
  text: string;
}

/** Quarries are the loading sites of the configuration. Every other configured site is a plant. */
export function siteMarkerViews(
  config: Pick<SystemConfig, "sites" | "loadingSites">,
  tickets: readonly PourSiteTicket[] = [],
): SiteMarkerView[] {
  const out: SiteMarkerView[] = [];
  for (const [code, site] of Object.entries(config.sites)) {
    const kind: SiteMarkerKind = Object.prototype.hasOwnProperty.call(config.loadingSites, code) ? "quarry" : "plant";
    out.push({
      key: code, kind, ...SITE_SHAPES[kind], label: site.name, secondLine: null, lngLat: [site.lon, site.lat], text: site.name,
    });
  }
  const open = new Set<string>(OPEN_POUR_SITE_STATUSES);
  const seen = new Set<number>();
  for (const t of tickets) {
    if (!open.has(t.ticketStatus) || seen.has(t.ticketId)) continue;
    seen.add(t.ticketId);
    const second = `Ticket ${t.ticketId}`;
    out.push({
      key: `ticket-${t.ticketId}`, kind: "pour", ...SITE_SHAPES.pour, label: t.jobSite, secondLine: second,
      lngLat: [t.siteLon, t.siteLat], text: `${t.jobSite}, ${second}`,
    });
  }
  return out;
}
