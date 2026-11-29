// Haul Entry validation (Req 29.5, 29.10, 29.11; haul-cubic-yards Req 3.4, 3.5, 3.6, 3.10). Pure functions, no React.
// An out-of-bounds haul volume is blocked on the Driver App: the screen stays open and nothing is sent.
import { MAX_SCALE_TICKET_LEN } from "../protocol/constants";
import { formatQuantity } from "../copy/format";
import { haulVolumeMessages, terms } from "../copy/terms";
/** Inclusive Haul Volume Bounds in integer tenths of a cubic yard. A missing bound is not enforced. */
export interface HaulVolumeBoundsTenths {
  minTenths?: number | null;
  maxTenths?: number | null;
}
export type HaulVolumeError = "NOT_A_NUMBER" | "NOT_POSITIVE" | "NOT_TENTHS" | "OUT_OF_RANGE";
export type LoadTicketError = "TOO_LONG" | "BAD_CHARACTER";
export interface EntryResult<E extends string> {
  ok: boolean;
  error?: E;
  /** Message in object, condition, action form; present when `ok` is false. */
  message?: string;
}
/**
 * Haul Volume Bounds from `/api/config` `callSigns[*].minTons`/`maxTons` to tenths. The key names are kept (Req 10.5)
 * but the numbers are cubic yards (yd³).
 */
export function boundsFromTons(minTons?: number | null, maxTons?: number | null): HaulVolumeBoundsTenths {
  const t = (v?: number | null) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 10) : null);
  return { minTenths: t(minTons), maxTenths: t(maxTons) };
}
const LOAD_TICKET_RE = /^[A-Za-z0-9-]{0,16}$/;
/** Parse keypad text (`"18.5"`) to tenths. Returns NaN when it has more than one decimal digit or is not a number. */
export function parseTonnageTenths(text: string): number {
  const m = /^(\d+)(?:\.(\d?))?$/.exec(text.trim());
  if (!m) return Number.NaN;
  return Number(m[1]) * 10 + (m[2] ? Number(m[2]) : 0);
}
/**
 * Accept iff `tenths` is a positive integer count of 0.1 yd³ within the inclusive bounds (Req 3.4, 3.5, 3.10).
 * The entry is in tenths, so a value that is not a whole number of tenths is not a multiple of 0.1 yd³.
 */
export function validateEntry(tenths: number, bounds: HaulVolumeBoundsTenths): EntryResult<HaulVolumeError> {
  const fail = (error: HaulVolumeError): EntryResult<HaulVolumeError> => ({
    ok: false,
    error,
    message: haulVolumeEntryMessage(tenths, bounds),
  });
  if (typeof tenths !== "number" || Number.isNaN(tenths)) return fail("NOT_A_NUMBER");
  if (!Number.isInteger(tenths)) return fail("NOT_TENTHS");
  if (tenths <= 0) return fail("NOT_POSITIVE");
  if (tenths > 0xffff) return fail("OUT_OF_RANGE");
  if (bounds.minTenths != null && tenths < bounds.minTenths) return fail("OUT_OF_RANGE");
  if (bounds.maxTenths != null && tenths > bounds.maxTenths) return fail("OUT_OF_RANGE");
  return { ok: true };
}
/** Message naming only the rule that failed, with the entered value and the violated bound (Req 3.5). */
export function haulVolumeEntryMessage(tenths: number, bounds: HaulVolumeBoundsTenths): string {
  const error = haulVolumeErrorOf(tenths, bounds);
  if (error === "NOT_A_NUMBER") return haulVolumeMessages.notANumber();
  if (error === "NOT_TENTHS") {
    return haulVolumeMessages.notTenths(`${parseFloat((tenths / 10).toFixed(4))}\u00A0yd³`);
  }
  const entered = formatQuantity(tenths, "yd³");
  if (error === "NOT_POSITIVE") return haulVolumeMessages.notPositive(entered);
  const max = bounds.maxTenths ?? MAX_TENTHS;
  if (tenths > max) return haulVolumeMessages.aboveMax(entered, formatQuantity(max, "yd³"));
  return haulVolumeMessages.belowMin(entered, formatQuantity(bounds.minTenths ?? 1, "yd³"));
}
const MAX_TENTHS = 0xffff;
/** First failing rule, in the order `validateEntry` checks them. */
function haulVolumeErrorOf(tenths: number, bounds: HaulVolumeBoundsTenths): HaulVolumeError | null {
  if (typeof tenths !== "number" || Number.isNaN(tenths)) return "NOT_A_NUMBER";
  if (!Number.isInteger(tenths)) return "NOT_TENTHS";
  if (tenths <= 0) return "NOT_POSITIVE";
  if (tenths > MAX_TENTHS) return "OUT_OF_RANGE";
  if (bounds.minTenths != null && tenths < bounds.minTenths) return "OUT_OF_RANGE";
  if (bounds.maxTenths != null && tenths > bounds.maxTenths) return "OUT_OF_RANGE";
  return null;
}
/** Accept iff the Load Ticket Number matches `^[A-Za-z0-9-]{0,16}$` (Req 29.11). */
export function validateLoadTicket(value: string): EntryResult<LoadTicketError> {
  if (LOAD_TICKET_RE.test(value)) return { ok: true };
  const error: LoadTicketError = value.length > MAX_SCALE_TICKET_LEN ? "TOO_LONG" : "BAD_CHARACTER";
  return {
    ok: false,
    error,
    message:
      error === "TOO_LONG"
        ? `${capitalise(terms.loadTicketNumber)} "${value}" is longer than ${MAX_SCALE_TICKET_LEN} characters. Use up to ${MAX_SCALE_TICKET_LEN} letters, digits or hyphens.`
        : `${capitalise(terms.loadTicketNumber)} "${value}" has a character other than a letter, digit or hyphen. Use up to ${MAX_SCALE_TICKET_LEN} letters, digits or hyphens.`,
  };
}
const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/**
 * Input of `validateHaulEntry`. The property `scaleTicket` keeps its name until the Haul Entry screen is renamed in
 * haul-cubic-yards task 11.1; it holds the Load Ticket Number.
 */
export interface HaulEntryInput {
  tenths: number;
  scaleTicket: string;
}
export interface HaulEntryResult {
  ok: boolean;
  /** Result for the haul volume. The property name is kept for `HaulEntry.tsx` until task 11.1. */
  tonnage?: EntryResult<HaulVolumeError>;
  /** Result for the Load Ticket Number. The property name is kept for `HaulEntry.tsx` until task 11.1. */
  scaleTicket?: EntryResult<LoadTicketError>;
  messages: string[];
}
/** Validate both fields; any failure keeps the screen open and sends nothing (Req 3.5, 3.6). */
export function validateHaulEntry(input: HaulEntryInput, bounds: HaulVolumeBoundsTenths): HaulEntryResult {
  const volume = validateEntry(input.tenths, bounds);
  const loadTicket = validateLoadTicket(input.scaleTicket);
  const messages = [volume.message, loadTicket.message].filter((m): m is string => !!m);
  return { ok: volume.ok && loadTicket.ok, tonnage: volume, scaleTicket: loadTicket, messages };
}
/** Prefill: last haul volume entered for the call sign, else the Nominal Load in tenths (Req 3.3). */
export function prefillTenths(lastTenths: number | null, nominalTons?: number | null): number | null {
  if (lastTenths != null) return lastTenths;
  return typeof nominalTons === "number" && Number.isFinite(nominalTons) ? Math.round(nominalTons * 10) : null;
}
