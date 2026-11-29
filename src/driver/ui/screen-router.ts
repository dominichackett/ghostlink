// Screen router of the Driver App shell (task 18.1). `Main` is the home screen. The other task screens plug in here:
// task 18.2 registers `haulEntry`, task 18.3 registers `directions`, `ticketView` and `cancelNotice`, and task 18.5
// registers `pourEntry` and `noTicketNotice`. A screen that has no renderer is treated as unavailable: the status
// button reports it, and the menu and ticket card hide or disable the Directions control (Req 15.1, 29.1, 35.1).

import { createElement, type ReactNode } from "react";
import type { DriverController, DriverViewModel } from "./driver-controller";
import { CancelNotice } from "./CancelNotice";
import { Directions } from "./Directions";
import { HaulEntry } from "./HaulEntry";
import { NoTicketNotice } from "./NoTicketNotice";
import { PlantPicker } from "./PlantPicker";
import { PourEntry } from "./PourEntry";
import { TicketView } from "./TicketView";

export type DriverScreenId =
  | "haulEntry"
  /** Plant Picker: opened by DUMPED AT HOPPER when the route has no plant or no quarry (haul-cubic-yards Req 11.1, 11.8). */
  | "plantPicker"
  | "pourEntry"
  | "noTicketNotice"
  | "directions"
  | "ticketView"
  | "cancelNotice";

export interface DriverScreenProps {
  controller: DriverController;
  view: DriverViewModel;
  /** Returns to `Main`. */
  onClose: () => void;
  /** Sends a status from a screen that has a status dock (Directions, ticket view, cancellation notice). */
  onTapStatus?: (code: number) => void;
  /** Message of the last status that could not be sent or opened. */
  notice?: string | null;
  /** Opens another screen, for example Directions from the ticket view. False when it is not available. */
  onOpenScreen?: (id: DriverScreenId) => boolean;
}

export type DriverScreenRenderer = (props: DriverScreenProps) => ReactNode;

/**
 * Registry filled by the screen tasks. Add one entry per screen. This file has no JSX, so entries use `createElement`.
 * Task 18.2 registered `haulEntry`; task 18.3 registered `directions`, `ticketView` and `cancelNotice`; task 18.5 registered `pourEntry` and `noTicketNotice`;
 * haul-cubic-yards task 11.3 registered `plantPicker`.
 */
export const SCREEN_RENDERERS: Partial<Record<DriverScreenId, DriverScreenRenderer>> = {
  haulEntry: (props) => createElement(HaulEntry, props),
  plantPicker: (props) => createElement(PlantPicker, props),
  pourEntry: (props) => createElement(PourEntry, props),
  noTicketNotice: (props) => createElement(NoTicketNotice, props),
  directions: (props) => createElement(Directions, props),
  ticketView: (props) => createElement(TicketView, props),
  cancelNotice: (props) => createElement(CancelNotice, props),
};

export interface ScreenRouter {
  /** Opens a screen when a renderer is registered. Returns false when it is not available. */
  open(id: DriverScreenId): boolean;
  /** Whether a renderer is registered for the screen. */
  has(id: DriverScreenId): boolean;
}
