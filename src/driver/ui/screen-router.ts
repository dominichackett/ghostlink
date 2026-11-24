// Screen router of the Driver App shell (task 18.1). `Main` is the home screen. The other task screens plug in here:
// task 18.2 registers `haulEntry`, task 18.3 registers `directions`, `ticketView` and `cancelNotice`, and task 18.5
// registers `pourEntry` and `noTicketNotice`. A screen that has no renderer is treated as unavailable: the status
// button reports it, and the menu and ticket card hide or disable the Directions control (Req 15.1, 29.1, 35.1).

import { createElement, type ReactNode } from "react";
import type { DriverController, DriverViewModel } from "./driver-controller";
import { HaulEntry } from "./HaulEntry";

export type DriverScreenId =
  | "haulEntry"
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
}

export type DriverScreenRenderer = (props: DriverScreenProps) => ReactNode;

/**
 * Registry filled by the screen tasks. Add one entry per screen. This file has no JSX, so entries use `createElement`.
 * Task 18.2 registered `haulEntry`.
 */
export const SCREEN_RENDERERS: Partial<Record<DriverScreenId, DriverScreenRenderer>> = {
  haulEntry: (props) => createElement(HaulEntry, props),
};

export interface ScreenRouter {
  /** Opens a screen when a renderer is registered. Returns false when it is not available. */
  open(id: DriverScreenId): boolean;
  /** Whether a renderer is registered for the screen. */
  has(id: DriverScreenId): boolean;
}
