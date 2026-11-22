// One term per Glossary concept (Req 48.3, 48.6). Messages follow object, condition, action.
import systemConfig from "../../config/system-config";
import type { TicketStatusLabelKey, UiConfig } from "../../config/config-schema";
import { formatCode } from "./format";

export const terms = {
  ticket: "ticket",
  callSign: "call sign",
  pour: "pour",
  hopper: "hopper",
  silo: "silo",
  quarry: "quarry",
  plant: "plant",
  aggregate: "aggregate",
  dumpTruck: "dump truck",
  readyMixTruck: "ready-mix truck",
  loadStatus: "load status",
  demurrage: "demurrage",
  hydrationCountdown: "hydration countdown",
  positionBeacon: "position beacon",
  outbox: "outbox",
  transport: "transport",
  channel: "channel",
  netTonnage: "net tonnage",
  scaleTicketNumber: "scale ticket number",
  dispatcher: "dispatcher",
  driver: "driver",
} as const;

export type TermKey = keyof typeof terms;

/** Status labels come from `ui.statusLabels` of the System Configuration (Req 48.3). */
export function statusLabels(
  ui: Pick<UiConfig, "statusLabels"> = systemConfig.ui,
): Record<TicketStatusLabelKey, string> {
  return ui.statusLabels;
}

export function statusLabel(
  key: TicketStatusLabelKey,
  ui: Pick<UiConfig, "statusLabels"> = systemConfig.ui,
): string {
  return ui.statusLabels[key];
}

/** Upper-case form for badges and buttons. */
export function statusLabelDisplay(
  key: TicketStatusLabelKey,
  ui: Pick<UiConfig, "statusLabels"> = systemConfig.ui,
): string {
  return formatCode(statusLabel(key, ui));
}

// Message helpers: object, condition, action.

export function ticketUndelivered(ticketId: number, attempts: number): string {
  return `Ticket ${ticketId} is undelivered after ${attempts} attempts. Resend the ticket or call the driver.`;
}

export function gpsNoFix(): string {
  return "GPS has no fix. Move to open sky. Frames send with position 0.0, 0.0.";
}

export function backendUnreachable(): string {
  return "The server is unreachable. Frames send over VHF. Check the network when convenient.";
}

export function callSignRequired(): string {
  return "Call sign is empty. Enter your call sign to continue.";
}

export function tonnageOutOfRange(callSign: string, minText: string, maxText: string): string {
  return `Net tonnage for ${formatCode(callSign)} is outside ${minText} to ${maxText}. Check the scale ticket and enter the weight again.`;
}
