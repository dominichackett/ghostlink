// Text of the Review alerts and of their actions on the Dispatch Dashboard (task 20.3; Req 30.18, 36.7, 46.6, 46.7).
// Messages follow object, condition, action and carry a unit on every quantity (Req 48.4).
import { DestinationCode, SourceCode } from "../protocol/types";
import { formatBatchTime, formatQuantity } from "./format";

/** Raising conditions of a Volume Review Alert, as written by the pour tracking rule (Req 36.6). */
export const VOLUME_CONDITION_TEXT: Readonly<Record<string, string>> = {
  OVER_TOLERANCE: "Poured plus returned is above the ticket volume by more than the tolerance",
  UNLINKED: "The pour frame names no ticket",
  TICKET_CANCELLED: "The ticket is cancelled",
  REASON_INVALID: "The return reason is missing or not in the configured list",
};

const qty = (tenths: number | null | undefined, unit: "yd³" | "m³"): string =>
  typeof tenths === "number" && Number.isFinite(tenths) ? formatQuantity(tenths, unit) : `? ${unit}`;

/** A `LOADED` frame stamped before the Haul Unit Cutover Time, as a Haul Review Alert names it (haul-cubic-yards Req 4.8). */
export interface PreCutoverFrame {
  frameId: number | null;
  callSign: string | null;
}

/**
 * Text of a Haul Review Alert (Req 30.18; haul-cubic-yards Req 4.8). With `preCutover` it names the frame that was sent
 * before the cutover, which adds nothing to any stockpile. Otherwise it gives the reported haul volume and the bounds of
 * the Vehicle Class. The call sign is the row subject.
 */
export function haulReviewDetail(
  reported: number | null,
  min: number | null,
  max: number | null,
  preCutover?: PreCutoverFrame,
): string {
  if (preCutover) {
    const frame = preCutover.frameId === null ? "A frame" : `Frame ${preCutover.frameId}`;
    const from = preCutover.callSign ? ` from ${preCutover.callSign}` : "";
    return `${frame}${from} was sent before the haul volume cutover and adds nothing to any stockpile. Book the load by hand if it was delivered.`;
  }
  if (reported === null) return "Reported haul volume is outside the bounds of the vehicle class. Correct the haul entry.";
  const bounds = min !== null && max !== null ? ` Bounds are ${qty(min, "yd³")} to ${qty(max, "yd³")}.` : "";
  return `Reported ${qty(reported, "yd³")} is outside the vehicle class bounds.${bounds} Correct the haul entry.`;
}

/** Text of a low-stock alert: level and threshold in `yd³` (haul-cubic-yards Req 5.5, 5.6). */
export function lowStockDetail(
  plant: string, aggregate: string, levelTenths: number | null, thresholdTenths: number | null,
): string {
  return `${plant} ${aggregate} stock is ${qty(levelTenths, "yd³")}, below ${qty(thresholdTenths, "yd³")}. Order aggregate.`;
}

const QUARRY_SOURCES: readonly number[] = [SourceCode.TAPANA_QTZ, SourceCode.MARACAS_LMS];
const isPlantDestination = (code: number | null): boolean =>
  code !== null && Object.entries(DestinationCode).some(([name, c]) => c === code && name !== "DOWNLINK");

/**
 * Text of an Unrouted Dump Alert (haul-cubic-yards Req 12.6). Names the one rule that failed: no destination plant, or,
 * when the destination is a plant, no quarry source. `frameTs` is UTC milliseconds. The frame ID names the dump when the
 * call sign is unknown.
 */
export function dumpUnroutedDetail(
  callSign: string | null,
  frameId: number | null,
  sourceCode: number | null,
  destCode: number | null,
  frameTs: number | null,
): string {
  const who = callSign ? `Dump from ${callSign}` : frameId === null ? "Dump" : `Dump in frame ${frameId}`;
  const at = frameTs === null || !Number.isFinite(frameTs) ? "" : ` at ${formatBatchTime(frameTs / 1000)}`;
  const missing =
    !isPlantDestination(destCode) ? "no destination plant" : sourceCode === null || !QUARRY_SOURCES.includes(sourceCode) ? "no quarry source" : "no route";
  return `${who}${at} has ${missing}. Call the driver and book the load by hand.`;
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

/** `OPEN` on a Haul Review Alert whose haul entry does not exist yet (Req 30.17). */
export function haulEntryMissingMessage(callSign: string): string {
  return `${callSign} has no haul entry yet. The entry is created when the truck reports Dumped at Hopper. Acknowledge the alert or open it again after that.`;
}

/** `OPEN` on a Volume Review Alert of a pour frame that names no ticket: there is no ticket volume to correct against. */
export function volumeCorrectionNoTicketMessage(callSign: string | null): string {
  const which = callSign ? `The pour of ${callSign}` : "This pour";
  return `${which} names no ticket, so its volumes cannot be corrected here. Check the pour with the driver, then acknowledge the alert.`;
}
/** An `ACK` the server refused or could not receive. The alert stays active (Req 8.5). */
export function acknowledgeFailedMessage(subject: string, reason: string): string {
  return `Alert ${subject} was not acknowledged. ${reason} Press ACK again.`;
}
