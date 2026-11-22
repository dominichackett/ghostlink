// Status buttons by Vehicle Class (Req 5.1, 5.11). Pure data and functions, no React.
import { StatusCode } from "../protocol/types";

export type VehicleKind = "DUMP" | "READY_MIX";

/** LOADED, EN_ROUTE, DUMPED_AT_HOPPER, RETURNING (Req 5.1). */
export const DUMP_BUTTONS = [
  StatusCode.LOADED,
  StatusCode.EN_ROUTE,
  StatusCode.DUMPED_AT_HOPPER,
  StatusCode.RETURNING,
] as const;

/** LOADED, EN_ROUTE, ARRIVED_ON_SITE, POUR_STARTED, POUR_COMPLETE, RETURNING, RETURNED_TO_PLANT; no DUMPED_AT_HOPPER (Req 5.11). */
export const READY_MIX_BUTTONS = [
  StatusCode.LOADED,
  StatusCode.EN_ROUTE,
  StatusCode.ARRIVED_ON_SITE,
  StatusCode.POUR_STARTED,
  StatusCode.POUR_COMPLETE,
  StatusCode.RETURNING,
  StatusCode.RETURNED_TO_PLANT,
] as const;

export type ButtonCode = (typeof DUMP_BUTTONS)[number] | (typeof READY_MIX_BUTTONS)[number];

/** Buttons in lifecycle order for a Vehicle Class kind (Req 5.1, 5.11). */
export function buttonsFor(kind: VehicleKind): readonly ButtonCode[] {
  return kind === "READY_MIX" ? READY_MIX_BUTTONS : DUMP_BUTTONS;
}

/** The part of the public `/api/config` this module reads: `callSigns[*].kind`. */
export interface ButtonConfig {
  callSigns: Record<string, { kind?: VehicleKind | null }>;
}

/**
 * Buttons for the stored call sign, from the Vehicle Class kind in the cached public config.
 * Returns null when the call sign or its kind is not in the config, so the caller can show a
 * "call sign is not provisioned" state and not guess a button set.
 */
export function buttonsForCallSign(config: ButtonConfig | null | undefined, callSign: string): readonly ButtonCode[] | null {
  const kind = config?.callSigns?.[callSign]?.kind;
  return kind === "DUMP" || kind === "READY_MIX" ? buttonsFor(kind) : null;
}
