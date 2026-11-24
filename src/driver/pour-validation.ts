// Pour Complete Entry validation (Req 35.3-35.10, 35.15, 35.18). Pure functions, no React.
// All volumes are integer tenths of m³, so no floating point is involved (Req 35.4).
// The Driver App blocks only what Req 35.10 lists. A total above the ticket volume but within
// the Volume Tolerance is accepted and the server decides on a Volume Review Alert (Req 36.6).
import { MAX_SIGNEE_LEN } from "../protocol/constants";
import { ReturnReason } from "../protocol/return-reasons";
import { formatQuantity } from "../copy/format";
import { pourMessages, pourValuesLine } from "../copy/terms";

export type PourEntryError = "VOLUME" | "TOTAL" | "REASON" | "SIGNEE";

export interface PourEntryInput {
  /** Ticket volume in tenths of m³, or null when no ticket exists (frame with Ticket ID 0, Req 35.15). */
  ticketTenths: number | null;
  pouredTenths: number;
  returnedTenths: number;
  reasonCode: number;
  signee: string;
  /** Volume Tolerance in tenths, `pour.volumeToleranceM3 * 10` (Req 35.18). */
  toleranceTenths: number;
  /** Codes from `pour.returnReasons` of the config (never `NONE`). */
  reasonCodes: ReadonlySet<number>;
}

export type PourEntryResult =
  | { ok: true }
  | { ok: false; error: PourEntryError; message: string; valuesLine: string; maxTotalTenths: number };

/** Volume Returned that follows the Volume Poured until overridden, never negative (Req 35.3, 35.5, 12.29). */
export function defaultReturned(ticketTenths: number, pouredTenths: number): number {
  return Math.max(0, ticketTenths - pouredTenths);
}

/**
 * Volume Returned shown on the Pour Complete Screen: the ticket volume minus the Volume Poured until the driver overrides it,
 * then the overridden value without recomputation (Req 35.5, 35.6). `overriddenTenths` is the keypad entry, null when empty.
 */
export function shownReturned(
  ticketTenths: number,
  pouredTenths: number,
  override: { active: boolean; tenths: number | null },
): number {
  return override.active ? (override.tenths ?? 0) : defaultReturned(ticketTenths, pouredTenths);
}
/** Return Reason Code to send: `NONE` when nothing was returned, else the selected code (Req 35.7, 35.8). */
export function effectiveReasonCode(returnedTenths: number, selected: number | null | undefined): number {
  return returnedTenths > 0 ? (selected ?? ReturnReason.NONE) : ReturnReason.NONE;
}

/** Configured reason codes and tolerance from the public `/api/config` (Req 35.18). */
export function pourConfigFrom(pour: {
  volumeToleranceM3: number;
  returnReasons: ReadonlyArray<{ code: number }>;
}): { toleranceTenths: number; reasonCodes: ReadonlySet<number> } {
  return {
    toleranceTenths: Math.round(pour.volumeToleranceM3 * 10),
    reasonCodes: new Set(pour.returnReasons.map((r) => r.code)),
  };
}

const isNonNegTenths = (n: number) => typeof n === "number" && Number.isInteger(n) && n >= 0;
const fmt = (tenths: number) => (Number.isFinite(tenths) ? formatQuantity(Math.round(tenths), "m³") : "not a number");

/**
 * Message of one failed rule in object, condition, action form (Req 35.10). The text is in `pourMessages`
 * (`src/copy/terms.ts`), one message per error code, and names only the rule that failed.
 */
export function pourEntryMessage(i: PourEntryInput, error: PourEntryError): string {
  switch (error) {
    case "VOLUME":
      return pourMessages.VOLUME(fmt(i.pouredTenths), fmt(i.returnedTenths));
    case "TOTAL":
      return pourMessages.TOTAL();
    case "REASON":
      return pourMessages.REASON(fmt(i.returnedTenths));
    case "SIGNEE":
      return pourMessages.SIGNEE(new TextEncoder().encode(i.signee).length, MAX_SIGNEE_LEN);
  }
}
/**
 * Values line of every invalid entry (Req 35.10): the entered Volume Poured and Volume Returned, the ticket volume and the
 * permitted maximum total, for example `Poured 5.0 m³ · Returned 1.0 m³ · Ticket 6.0 m³ · Max total 6.5 m³`.
 */
export function pourValuesText(i: PourEntryInput): string {
  const ticket = i.ticketTenths ?? 0;
  return pourValuesLine(fmt(i.pouredTenths), fmt(i.returnedTenths), fmt(ticket), fmt(ticket + i.toleranceTenths));
}

/**
 * Validate a Pour Complete entry (Req 35.10). Blocks, in order: a volume that is negative or not a
 * whole number of tenths; a total above ticket plus tolerance (inclusive); a Volume Returned above
 * zero without a configured reason; a Signee Name over 32 UTF-8 bytes. Nothing else blocks.
 * Skipped when no ticket exists (Req 35.15).
 */
export function validatePourEntry(i: PourEntryInput): PourEntryResult {
  if (i.ticketTenths === null) return { ok: true };
  const maxTotalTenths = i.ticketTenths + i.toleranceTenths;
  const bad = (error: PourEntryError): PourEntryResult => ({
    ok: false,
    error,
    message: pourEntryMessage(i, error),
    valuesLine: pourValuesText(i),
    maxTotalTenths,
  });
  if (!isNonNegTenths(i.pouredTenths) || !isNonNegTenths(i.returnedTenths)) return bad("VOLUME");
  if (i.pouredTenths + i.returnedTenths > maxTotalTenths) return bad("TOTAL");
  if (i.returnedTenths > 0 && (i.reasonCode === ReturnReason.NONE || !i.reasonCodes.has(i.reasonCode))) return bad("REASON");
  if (new TextEncoder().encode(i.signee).length > MAX_SIGNEE_LEN) return bad("SIGNEE");
  return { ok: true };
}
