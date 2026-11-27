// Pure model of the ticket form (Req 31.1, 31.2). Validation is `validateTicketInput` of the Ticket Service, the same
// function the REST routes run, so the form and the server reject the same tickets with the same message. The form adds
// only the reading of what the dispatcher typed: text to numbers, and the batch time in Port of Spain time to UTC.
import { formatLocalDateTime, parseLocalDateTime } from "../../copy/format";
import {
  validateTicketInput, type PreviousSite, type TicketField, type TicketInput, type TicketValidationConfig,
} from "../../server/tickets/ticket-validation";
import { formatCoord, type PinSite } from "../../ui/map/pin-model";
import { CUSTOM_SITE } from "../../ui/map/pin-picker-model";
import type { TicketListRow } from "./ticket-model";

/** Text of every control. Numbers stay text until submit, so a half-typed value is never changed under the cursor. */
export interface TicketFormValues {
  ticketId: string;
  callSign: string;
  customer: string;
  jobSite: string;
  siteLat: string;
  siteLon: string;
  mixDesign: string;
  volume: string;
  batchTime: string;
  notes: string;
  /** A plant code, or an empty string for none. */
  batchingPlant: string;
}

export type TicketFormErrors = Partial<Record<TicketField, string>>;

/** Form order of the fields. The first failing field is reported and focused. */
export const FORM_FIELD_ORDER: readonly TicketField[] = [
  "ticketId", "callSign", "customer", "jobSite", "siteLat", "siteLon", "mixDesign", "volumeM3", "batchTime", "notes", "batchingPlant",
];

export const BATCH_TIME_MESSAGE =
  "Batch time is not a valid time. Enter the date and time as YYYY-MM-DD HH:mm in 24-hour Port of Spain time.";

export function emptyFormValues(nowMs: number): TicketFormValues {
  return {
    ticketId: "", callSign: "", customer: "", jobSite: "", siteLat: "", siteLon: "", mixDesign: "", volume: "",
    batchTime: formatLocalDateTime(nowMs), notes: "", batchingPlant: "",
  };
}

export function valuesFromRow(row: TicketListRow): TicketFormValues {
  return {
    ticketId: String(row.ticketId),
    callSign: row.callSign,
    customer: row.customer,
    jobSite: row.jobSite,
    siteLat: String(row.siteLat),
    siteLon: String(row.siteLon),
    mixDesign: row.mixDesign,
    volume: (row.volumeTenths / 10).toFixed(1),
    batchTime: row.batchMs === null ? "" : formatLocalDateTime(row.batchMs),
    notes: row.notes,
    batchingPlant: row.batchingPlant ?? "",
  };
}

const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)$/;
const WHOLE = /^\d+$/;

/** A typed decimal as a number. Anything that is not a plain decimal is `NaN`, which the rules then reject. */
export function parseDecimal(text: string): number {
  const t = text.trim();
  return DECIMAL.test(t) ? Number(t) : Number.NaN;
}

/** The request body for the typed values. A blank Ticket ID is `null`, a ticket ID that is not whole digits is `NaN`. */
export function toTicketInput(values: TicketFormValues): { input: TicketInput; batchTimeReadable: boolean } {
  const id = values.ticketId.trim();
  const iso = parseLocalDateTime(values.batchTime);
  return {
    batchTimeReadable: iso !== null,
    input: {
      ticketId: id === "" ? null : WHOLE.test(id) ? Number(id) : Number.NaN,
      callSign: values.callSign,
      customer: values.customer,
      jobSite: values.jobSite,
      siteLat: parseDecimal(values.siteLat),
      siteLon: parseDecimal(values.siteLon),
      mixDesign: values.mixDesign,
      volumeM3: parseDecimal(values.volume),
      // Text that is not a time goes through unchanged, so the batch time rule fails at its place in the order.
      batchTime: iso ?? values.batchTime,
      notes: values.notes,
      batchingPlant: values.batchingPlant === "" ? null : values.batchingPlant,
    },
  };
}

export type TicketFormValidation =
  | { ok: true; input: TicketInput }
  | { ok: false; field: TicketField; message: string };

/**
 * Validates with the server's rules. `editing` is true for an update, where the Ticket ID is fixed and the server
 * ignores it. Only the first failing rule is reported, as the server does (Req 31.2). `previous` is the stored
 * revision's site, so an edit that keeps it skips the Map Bounds check as the server does (Req 20.2, 20.3).
 */
export function validateTicketForm(
  values: TicketFormValues, config: TicketValidationConfig, editing = false, previous?: PreviousSite,
): TicketFormValidation {
  const { input, batchTimeReadable } = toTicketInput(values);
  const checked = validateTicketInput(editing ? { ...input, ticketId: null } : input, config, editing ? previous : undefined);
  if (!checked.ok) {
    const message = checked.field === "batchTime" && !batchTimeReadable ? BATCH_TIME_MESSAGE : checked.message;
    return { ok: false, field: checked.field, message };
  }
  return { ok: true, input };
}

/** Request body of an update: the fields without the Ticket ID. */
export function updateBody(input: TicketInput): Omit<TicketInput, "ticketId"> {
  const { ticketId: _ticketId, ...rest } = input;
  void _ticketId;
  return rest;
}

/** What the Site select holds: `CUSTOM` or the code of a configured site (ghostlink-admin-maps Req 21.12). */
export type SiteChoice = string;

/**
 * Selecting a configured site (Req 21.13): both coordinate fields take the site's coordinates at 6 decimals, and the job
 * site name takes the site's name only when the job site field is empty (or blank).
 */
export function applySite(values: TicketFormValues, site: PinSite): TicketFormValues {
  return {
    ...values,
    siteLat: formatCoord(site.lat),
    siteLon: formatCoord(site.lon),
    jobSite: values.jobSite.trim() === "" ? site.name : values.jobSite,
  };
}

/** The Site select after a change of a coordinate field, the pin or `Clear pin`: back to `Custom location` (Req 21.14). */
export const siteChoiceAfterEdit = (): SiteChoice => CUSTOM_SITE;

/** `Clear pin`: both coordinate fields are emptied and nothing else changes (Req 21.16). */
export function clearPin(values: TicketFormValues): TicketFormValues {
  return { ...values, siteLat: "", siteLon: "" };
}

/** Both coordinate fields set from the pin's position (Req 21.2, 21.3). */
export function withCoordinates(values: TicketFormValues, lat: string, lon: string): TicketFormValues {
  return { ...values, siteLat: lat, siteLon: lon };
}

/** Maps the form field names to the keys of `TicketFormValues`. */
export const VALUE_KEY: Readonly<Record<TicketField, keyof TicketFormValues>> = {
  ticketId: "ticketId", callSign: "callSign", customer: "customer", jobSite: "jobSite", siteLat: "siteLat",
  siteLon: "siteLon", mixDesign: "mixDesign", volumeM3: "volume", batchTime: "batchTime", notes: "notes",
  batchingPlant: "batchingPlant",
};
