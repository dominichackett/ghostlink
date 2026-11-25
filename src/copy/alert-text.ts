// Text of the Review alerts and of their actions on the Dispatch Dashboard (task 20.3; Req 30.18, 36.7, 46.6, 46.7).
// Messages follow object, condition, action and carry a unit on every quantity (Req 48.4).
import { formatQuantity } from "./format";

/** Raising conditions of a Volume Review Alert, as written by the pour tracking rule (Req 36.6). */
export const VOLUME_CONDITION_TEXT: Readonly<Record<string, string>> = {
  OVER_TOLERANCE: "Poured plus returned is above the ticket volume by more than the tolerance",
  UNLINKED: "The pour frame names no ticket",
  TICKET_CANCELLED: "The ticket is cancelled",
  REASON_INVALID: "The return reason is missing or not in the configured list",
};

const qty = (tenths: number | null | undefined, unit: "t" | "m³"): string =>
  typeof tenths === "number" && Number.isFinite(tenths) ? formatQuantity(tenths, unit) : `? ${unit}`;

/** Reported tonnage and the bounds of the Vehicle Class. The call sign is the row subject (Req 30.18). */
export function tonnageReviewDetail(reported: number | null, min: number | null, max: number | null): string {
  if (reported === null) return "Reported tonnage is outside the bounds of the vehicle class. Correct the tonnage entry.";
  const bounds = min !== null && max !== null ? ` Bounds are ${qty(min, "t")} to ${qty(max, "t")}.` : "";
  return `Reported ${qty(reported, "t")} is outside the vehicle class bounds.${bounds} Correct the tonnage entry.`;
}

export interface VolumeReviewFacts {
  ticketId: number | null;
  ticketVolumeTenths: number | null;
  pouredTenths: number | null;
  returnedTenths: number | null;
  toleranceTenths: number | null;
  conditions: readonly string[];
}

/** Ticket ID, ticket volume, Volume Poured, Volume Returned, Volume Tolerance and the raising condition (Req 36.7). */
export function volumeReviewDetail(f: VolumeReviewFacts): string {
  const ticket = f.ticketId === null ? "No ticket" : `Ticket ${f.ticketId}`;
  const why = f.conditions.map((c) => VOLUME_CONDITION_TEXT[c] ?? c).join("; ");
  return `${ticket}: ordered ${qty(f.ticketVolumeTenths, "m³")}, poured ${qty(f.pouredTenths, "m³")}, returned ${qty(f.returnedTenths, "m³")}, tolerance ${qty(f.toleranceTenths, "m³")}. ${why || "Volumes need review"}. Correct the volumes.`;
}

/** `OPEN` on a Tonnage Review Alert whose tonnage entry does not exist yet (Req 30.17). */
export function tonnageEntryMissingMessage(callSign: string): string {
  return `${callSign} has no tonnage entry yet. The entry is created when the truck reports Dumped at Hopper. Acknowledge the alert or open it again after that.`;
}

/** `OPEN` on a Volume Review Alert while the volume correction control (task 20.7) is not installed. */
export function volumeCorrectionUnavailableMessage(ticketId: number | null): string {
  const which = ticketId === null ? "this pour" : `ticket ${ticketId}`;
  return `The volume correction control for ${which} is not available in this version. The alert stays active until the volumes are corrected or you acknowledge it.`;
}

/** An `ACK` the server refused or could not receive. The alert stays active (Req 8.5). */
export function acknowledgeFailedMessage(subject: string, reason: string): string {
  return `Alert ${subject} was not acknowledged. ${reason} Press ACK again.`;
}
