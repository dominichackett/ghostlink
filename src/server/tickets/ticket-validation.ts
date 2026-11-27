/**
 * Delivery Ticket field validation (Req 31.1, 31.2). Pure: no repo access. The "Ticket ID already in use" rule
 * needs stored state, so `TicketService` reports it as 409 (Req 31.11). Messages follow object, condition, action
 * and name the failing field (Req 31.2). A ticket is also checked against the protocol limits by encoding its
 * Ticket Body and splitting it into fragments, so a ticket that is accepted can always be sent (Req 3.21, 3.22).
 */
import { boundsMessage, inBounds, type MapBounds } from "../../../config/map-bounds";
import { terms } from "../../copy/terms";
import { fragment } from "../../protocol/fragment";
import { encodeTicketBody, TicketBodyError } from "../../protocol/ticket-body";
import { PLANT_CODES } from "../../protocol/plant-codes";
import type { NewTicket } from "../db/agent-repo";

export const MAX_TICKET_ID = 0xffffffff;
export const MAX_TICKET_REVISION = 255;
export const MAX_NAME_BYTES = 64;
export const MAX_MIX_DESIGN_CHARS = 16;
/** Fragment count limit of the 0xC0 payload (Req 3.19). */
export const MAX_FRAGMENTS = 255;

export type TicketField =
  | "ticketId" | "callSign" | "customer" | "jobSite" | "siteLat" | "siteLon" | "mixDesign" | "volumeM3"
  | "batchTime" | "notes" | "batchingPlant";

/** Fields a dispatcher enters (Req 31.1). `volumeM3` is cubic metres in steps of 0.1. */
export interface TicketInput {
  /** Omit or `null` to have the server assign the next Ticket ID (Req 31.1). */
  ticketId?: number | null;
  callSign: string;
  customer: string;
  jobSite: string;
  siteLat: number;
  siteLon: number;
  mixDesign: string;
  volumeM3: number;
  /** A `Date`, or an ISO 8601 string that carries `Z` or a numeric UTC offset. */
  batchTime: Date | string;
  notes?: string;
  batchingPlant?: string | null;
}

/** Ticket columns produced by validation. Status, revision, action and timestamps are set by the service. */
export type ValidTicketFields = Pick<
  NewTicket,
  "callSign" | "customer" | "jobSite" | "siteLat" | "siteLon" | "mixDesign" | "volumeTenths" | "batchTime" | "notes" | "batchingPlant"
>;

export interface TicketValidationError {
  ok: false;
  status: 400;
  field: TicketField;
  message: string;
}

export type TicketValidation = { ok: true; fields: ValidTicketFields; ticketId?: number } | TicketValidationError;

/**
 * The part of the configuration the rules read. The server passes its `ResolvedConfig`, the dashboard form passes the
 * public `GET /api/config` body, so both sides run the same rules (Req 31.2).
 */
export interface TicketValidationConfig {
  callSigns: Readonly<Record<string, { vehicleClass: string }>>;
  vehicleClasses: Readonly<Record<string, { kind: string }>>;
  tickets: { maxVolumeM3: number; notesMaxBytes: number; fragmentSizeBytes: number };
  /** Active Map Bounds (Req 20.3). */
  map: { bounds: MapBounds };
}
/** Site coordinates of the stored revision an update replaces. */
export interface PreviousSite { siteLat: number; siteLon: number }
type Cfg = TicketValidationConfig;

const bad = (field: TicketField, message: string): TicketValidationError => ({ ok: false, status: 400, field, message });
const utf8 = new TextEncoder();
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/i;
const T = terms.ticket;

/** Parses the batch time. Returns `undefined` when it is not a valid UTC time. Whole seconds only, as the Ticket Body holds. */
export function parseBatchTime(v: unknown): Date | undefined {
  let d: Date;
  if (v instanceof Date) d = new Date(v.getTime());
  else if (typeof v === "string" && ISO_WITH_ZONE.test(v.trim())) d = new Date(v.trim().replace(" ", "T"));
  else return undefined;
  const ms = d.getTime();
  if (!Number.isFinite(ms)) return undefined;
  const seconds = Math.floor(ms / 1000);
  if (seconds < 0 || seconds > 0xffffffff) return undefined;
  return new Date(seconds * 1000);
}

/** Checks a Ticket ID alone (Req 31.2). */
export function validateTicketId(id: unknown): TicketValidationError | undefined {
  if (typeof id !== "number" || !Number.isInteger(id) || id < 1 || id > MAX_TICKET_ID) {
    return bad("ticketId", `Ticket ID is not a whole number from 1 to ${MAX_TICKET_ID}. Enter a valid ID or leave it blank.`);
  }
  return undefined;
}

/**
 * Validates every field of a Delivery Ticket (Req 31.2). The first failing field is reported, in form order.
 * A blank `ticketId` (`undefined` or `null`) is valid and returns no `ticketId`.
 * `previous` holds the site coordinates of the stored revision on an update (Req 20.2).
 */
export function validateTicketInput(input: TicketInput, config: Cfg, previous?: PreviousSite): TicketValidation {
  let ticketId: number | undefined;
  if (input.ticketId !== undefined && input.ticketId !== null) {
    const e = validateTicketId(input.ticketId);
    if (e) return e;
    ticketId = input.ticketId;
  }

  const cs = typeof input.callSign === "string" ? config.callSigns[input.callSign] : undefined;
  if (!cs || config.vehicleClasses[cs.vehicleClass]?.kind !== "READY_MIX") {
    return bad("callSign", `Target ${terms.callSign} ${JSON.stringify(input.callSign ?? "")} is not a provisioned ready-mix ${terms.callSign}. Choose a ready-mix truck.`);
  }

  for (const [field, label] of [["customer", "Customer name"], ["jobSite", "Job site name"]] as const) {
    const v = input[field];
    if (typeof v !== "string" || v.trim() === "") return bad(field, `${label} is empty. Enter a ${label.toLowerCase()}.`);
    if (utf8.encode(v).length > MAX_NAME_BYTES) {
      return bad(field, `${label} is longer than ${MAX_NAME_BYTES} bytes. Shorten the ${label.toLowerCase()}.`);
    }
  }

  if (typeof input.siteLat !== "number" || !Number.isFinite(input.siteLat) || input.siteLat < -90 || input.siteLat > 90) {
    return bad("siteLat", "Site latitude is outside -90 to 90. Enter a latitude in degrees.");
  }
  if (typeof input.siteLon !== "number" || !Number.isFinite(input.siteLon) || input.siteLon < -180 || input.siteLon > 180) {
    return bad("siteLon", "Site longitude is outside -180 to 180. Enter a longitude in degrees.");
  }
  // Map Bounds (Req 20.1, 20.2, 20.3, 20.6): after the range checks above. An update that keeps both coordinates of
  // the stored revision skips the check, so an old ticket stays editable after the bounds shrink.
  const unchanged = previous !== undefined && input.siteLat === previous.siteLat && input.siteLon === previous.siteLon;
  const bounds = config.map.bounds;
  if (!unchanged && !inBounds(input.siteLat, input.siteLon, bounds)) {
    if (input.siteLat < bounds.south || input.siteLat > bounds.north) return bad("siteLat", boundsMessage("latitude", bounds));
    return bad("siteLon", boundsMessage("longitude", bounds));
  }

  const mix = input.mixDesign;
  if (typeof mix !== "string" || mix.length === 0) return bad("mixDesign", "Mix design code is empty. Enter a mix design code.");
  if (mix.length > MAX_MIX_DESIGN_CHARS) {
    return bad("mixDesign", `Mix design code is longer than ${MAX_MIX_DESIGN_CHARS} characters. Shorten the code.`);
  }
  for (let i = 0; i < mix.length; i++) {
    const c = mix.charCodeAt(i);
    if (c < 0x20 || c > 0x7e) return bad("mixDesign", "Mix design code contains a non-ASCII character. Use ASCII characters only.");
  }

  const v = input.volumeM3;
  const maxM3 = config.tickets.maxVolumeM3;
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
    return bad("volumeM3", "Volume is not greater than 0.0 m³. Enter a volume in steps of 0.1 m³.");
  }
  const volumeTenths = Math.round(v * 10);
  if (Math.abs(v * 10 - volumeTenths) > 1e-6) {
    return bad("volumeM3", "Volume is not a multiple of 0.1 m³. Round the volume to 0.1 m³.");
  }
  if (volumeTenths > Math.round(maxM3 * 10)) {
    return bad("volumeM3", `Volume is above the maximum of ${maxM3.toFixed(1)} m³. Enter a smaller volume or split the ${T}.`);
  }

  const batchTime = parseBatchTime(input.batchTime);
  if (!batchTime) {
    return bad("batchTime", "Batch time is not a valid UTC time. Enter a time such as 2025-01-01T08:30:00Z.");
  }

  const notes = input.notes ?? "";
  if (typeof notes !== "string" || utf8.encode(notes).length > config.tickets.notesMaxBytes) {
    return bad("notes", `Notes are longer than ${config.tickets.notesMaxBytes} bytes. Shorten the notes.`);
  }

  const plant = input.batchingPlant ?? null;
  if (plant !== null && !(PLANT_CODES as readonly string[]).includes(plant)) {
    return bad("batchingPlant", "Batching plant is not CONCRETE_PLANT_1 to CONCRETE_PLANT_5. Choose one of those plants or leave it blank.");
  }

  const fields: ValidTicketFields = {
    callSign: input.callSign, customer: input.customer, jobSite: input.jobSite, siteLat: input.siteLat,
    siteLon: input.siteLon, mixDesign: mix, volumeTenths, batchTime, notes,
    batchingPlant: plant as ValidTicketFields["batchingPlant"],
  };
  const limit = checkProtocolLimits(fields, config.tickets.fragmentSizeBytes);
  return limit ?? { ok: true, fields, ticketId };
}

/** The ticket must encode as a Ticket Body and split into at most 255 fragments (Req 3.21, 3.22). */
export function checkProtocolLimits(f: ValidTicketFields, fragmentSizeBytes: number): TicketValidationError | undefined {
  try {
    const body = encodeTicketBody({
      action: 0, batchTime: Math.floor(f.batchTime.getTime() / 1000), siteLat: f.siteLat, siteLon: f.siteLon,
      volumeTenths: f.volumeTenths, mixDesign: f.mixDesign, customer: f.customer, jobSite: f.jobSite, notes: f.notes ?? "",
    });
    if (fragment(body, fragmentSizeBytes).length > MAX_FRAGMENTS) {
      return bad("notes", `${T} needs more than ${MAX_FRAGMENTS} fragments. Shorten the notes or names.`);
    }
  } catch (e) {
    if (e instanceof TicketBodyError) {
      const map: Record<string, TicketField> = {
        mixDesign: "mixDesign", customer: "customer", jobSite: "jobSite", notes: "notes",
        batchTime: "batchTime", volumeTenths: "volumeM3", siteLat: "siteLat", siteLon: "siteLon",
      };
      return bad(map[e.field ?? ""] ?? "notes", `${T} does not fit the radio ${T} format: ${e.message}. Correct the field.`);
    }
    throw e;
  }
  return undefined;
}
