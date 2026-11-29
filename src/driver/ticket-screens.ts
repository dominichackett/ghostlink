// Pure rules of the Ticket View, Cancel Notice and Directions Screen (task 18.3; Req 15.2, 15.3, 15.6-15.13, 33.15-33.18,
// 33.21, 33.25). No React, no network. Geo maths stays in `src/geo/`, destination and view rules in `directions.ts`, and
// the Active Ticket and Last Poured Ticket in `ticket-receiver.ts` and `ticket-ref-store.ts`.

import { formatBearing, formatDistance, formatEta } from "../copy/format";
import { directionsArrowLabel } from "../copy/terms";
import { buildDeepLink, type NavApp } from "../geo/deeplink";
import { buildDirectionsView, type Destination } from "./directions";

/** Screens of the Driver App that a status button or a control opens (mirrors `DriverScreenId`). */
export type TicketScreenId =
  | "haulEntry"
  | "plantPicker"
  | "pourEntry"
  | "noTicketNotice"
  | "directions"
  | "ticketView"
  | "cancelNotice";

export interface ScreenState {
  /** The Active Ticket. The Last Poured Ticket is never part of this state, so it cannot reach the ticket view. */
  activeTicket: unknown | null;
  cancelNotice: unknown | null;
}

/**
 * Screen to render. `requested` is the screen the driver opened, or null for `Main`.
 * - A pending cancellation notice replaces `Main`, the ticket view and Directions, whose destination just changed
 *   (Req 33.17). Entry screens keep the driver's input and show the notice after they close.
 * - The ticket view needs an Active Ticket: it closes when a Pour Complete is confirmed or a cancellation arrives
 *   (Req 33.15, 33.25).
 * - The notice screen needs a pending notice.
 * Directions never opens by itself: only a request opens it (Req 15.2).
 */
export function resolveScreen(requested: TicketScreenId | null, state: ScreenState): TicketScreenId | null {
  const noticeCovers = requested === null || requested === "ticketView" || requested === "directions";
  if (state.cancelNotice && noticeCovers) return "cancelNotice";
  if (requested === "ticketView" && !state.activeTicket) return null;
  if (requested === "cancelNotice" && !state.cancelNotice) return null;
  return requested;
}

/** Size of the status dock on the Directions Screen and the ticket view (agreed design decision). */
export const DOCK_SIZE = 4;
/** One slot of the status dock: a status button, or the fixed button that opens the sheet with every status. */
export type DockItem<T> = { kind: "status"; button: T } | { kind: "all" };
/**
 * Slots of the status dock, always {@link DOCK_SIZE} or fewer (Req 15.3, 15.12, 33.21).
 * - A Vehicle Class with {@link DOCK_SIZE} or fewer buttons (dump trucks) shows all of them, unchanged.
 * - A longer set (ready-mix trucks) shows the next `DOCK_SIZE - 1` statuses in lifecycle order after the current
 *   status, then a fixed last slot "ALL STATUSES" that opens the sheet with the full set. The last slot never moves.
 * - The lifecycle is a loop: after the last status (RETURNED_TO_PLANT) the truck is loaded again, so the window wraps
 *   to the start of the list, as the Main screen offers LOADED again after a delivery (Req 5.11). The dock therefore
 *   always holds 3 statuses and never leaves an empty slot.
 * - Without a current status (or one that is not in the set) the dock shows the first 3 statuses.
 * The Main screen keeps every button (Req 5.1, 5.11).
 */
export function dockButtons<T extends { code: number }>(
  buttons: readonly T[],
  currentCode: number | null | undefined,
  size: number = DOCK_SIZE,
): DockItem<T>[] {
  if (buttons.length <= size) return buttons.map((button) => ({ kind: "status", button }));
  const next = size - 1;
  const at = currentCode == null ? -1 : buttons.findIndex((b) => b.code === currentCode);
  const items: DockItem<T>[] = [];
  for (let i = 1; i <= next; i++) items.push({ kind: "status", button: buttons[(at + i + buttons.length) % buttons.length] });
  items.push({ kind: "all" });
  return items;
}
/**
 * Angle for the arrow's CSS rotation that is closest to the previous one, so a bearing moving from 359 to 1 turns
 * 2 degrees and not 358 (the transition otherwise spins the long way round). The result may leave `[0, 360)`.
 */
export function unwrapAngle(previous: number | null, next: number): number {
  if (previous === null || !Number.isFinite(previous)) return next;
  const delta = ((((next - previous) % 360) + 540) % 360) - 180;
  return previous + delta;
}

export interface NavLink {
  app: NavApp;
  url: string;
}

export const NAV_APPS: readonly NavApp[] = ["google", "apple", "waze"];

export interface OfflineDirectionsText {
  distance: string;
  bearing: string;
  eta: string;
  /** Arrow rotation in degrees `[0, 360)`: bearing minus device heading (Req 15.8). */
  arrowDeg: number;
  /** Text alternative of the arrow. */
  label: string;
}

export type DirectionsModel =
  | { kind: "NO_COORDINATES"; message: string }
  | {
      kind: "READY";
      destinationName: string;
      /** Navigation Deep Links, offered only online and with a GPS position (Req 15.6, 15.7). Empty otherwise. */
      links: NavLink[];
      /** Distance, bearing arrow and ETA, only offline and with a GPS position (Req 15.8). */
      offline: OfflineDirectionsText | null;
      /** There is no GPS position, so neither links nor offline data can be built. */
      noPosition: boolean;
      online: boolean;
    };

export interface DirectionsModelInput {
  destination: Destination | null;
  position: { lat: number; lon: number; speedMs?: number; headingDeg?: number } | null;
  online: boolean;
}

/**
 * Content of the Directions Screen. Without destination coordinates only the message is returned and neither a link
 * nor offline data (Req 15.11). Online gives the deep links of three navigation apps, offline gives distance, arrow and
 * ETA computed on the device (Req 15.6-15.10).
 */
export function buildDirectionsModel(input: DirectionsModelInput): DirectionsModel {
  const view = buildDirectionsView({
    destination: input.destination,
    position: input.position,
    speedMs: input.position?.speedMs,
    headingDeg: input.position?.headingDeg,
    online: input.online,
  });
  if (view.kind === "NO_COORDINATES") return view;
  const links: NavLink[] =
    view.deepLink && input.position
      ? NAV_APPS.map((app) => ({ app, url: buildDeepLink(view.destination, input.position!, app) }))
      : [];
  const o = view.offline;
  return {
    kind: "READY",
    destinationName: view.destination.name,
    links,
    offline: o
      ? {
          distance: formatDistance(o.distanceM),
          bearing: formatBearing(o.bearingDeg),
          eta: formatEta(o.etaSeconds),
          arrowDeg: o.arrowDeg,
          label: directionsArrowLabel(formatDistance(o.distanceM), formatBearing(o.arrowDeg)),
        }
      : null,
    noPosition: view.noPosition,
    online: input.online,
  };
}
