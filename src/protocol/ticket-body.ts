/**
 * Ticket Body codec (Req 3.21). Big-endian, float32 coordinates.
 * Layout: action(1) batchTime(4) siteLat(4) siteLon(4) volumeTenths(2)
 * then length-prefixed mixDesign (ASCII, 0-16), customer (UTF-8, 0-64),
 * jobSite (UTF-8, 0-64), notes (UTF-8, 0-255).
 */
import type { TicketBody } from "./types";

export const TICKET_BODY_FIXED_LEN = 15;
export const MAX_MIX_DESIGN_LEN = 16;
export const MAX_CUSTOMER_LEN = 64;
export const MAX_JOB_SITE_LEN = 64;
export const MAX_NOTES_LEN = 255;

export class TicketBodyError extends Error {
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "TicketBodyError";
  }
}

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });

function encodeField(name: string, value: string, max: number, ascii: boolean): Uint8Array {
  let bytes: Uint8Array;
  if (ascii) {
    for (let i = 0; i < value.length; i++) {
      const c = value.charCodeAt(i);
      if (c < 0x20 || c > 0x7e) throw new TicketBodyError(`${name} must be printable ASCII`, name);
    }
    bytes = enc.encode(value);
  } else {
    bytes = enc.encode(value);
  }
  if (bytes.length > max) throw new TicketBodyError(`${name} exceeds ${max} bytes`, name);
  return bytes;
}

function checkUint(name: string, v: number, max: number): void {
  if (!Number.isInteger(v) || v < 0 || v > max) throw new TicketBodyError(`${name} out of range`, name);
}

export function encodeTicketBody(body: TicketBody): Uint8Array {
  if (body.action !== 0 && body.action !== 1) throw new TicketBodyError("action must be 0 or 1", "action");
  checkUint("batchTime", body.batchTime, 0xffffffff);
  checkUint("volumeTenths", body.volumeTenths, 0xffff);
  if (!Number.isFinite(body.siteLat)) throw new TicketBodyError("siteLat must be finite", "siteLat");
  if (!Number.isFinite(body.siteLon)) throw new TicketBodyError("siteLon must be finite", "siteLon");

  const mix = encodeField("mixDesign", body.mixDesign, MAX_MIX_DESIGN_LEN, true);
  const customer = encodeField("customer", body.customer, MAX_CUSTOMER_LEN, false);
  const jobSite = encodeField("jobSite", body.jobSite, MAX_JOB_SITE_LEN, false);
  const notes = encodeField("notes", body.notes, MAX_NOTES_LEN, false);

  const out = new Uint8Array(TICKET_BODY_FIXED_LEN + 4 + mix.length + customer.length + jobSite.length + notes.length);
  const dv = new DataView(out.buffer);
  dv.setUint8(0, body.action);
  dv.setUint32(1, body.batchTime);
  dv.setFloat32(5, body.siteLat);
  dv.setFloat32(9, body.siteLon);
  dv.setUint16(13, body.volumeTenths);
  let o = TICKET_BODY_FIXED_LEN;
  for (const f of [mix, customer, jobSite, notes]) {
    out[o++] = f.length;
    out.set(f, o);
    o += f.length;
  }
  return out;
}

/** Parses a Ticket Body. Throws `TicketBodyError` on any structural error or trailing bytes. */
export function decodeTicketBody(bytes: Uint8Array): TicketBody {
  if (bytes.length < TICKET_BODY_FIXED_LEN + 4) throw new TicketBodyError("ticket body too short");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const action = dv.getUint8(0);
  if (action !== 0 && action !== 1) throw new TicketBodyError("action must be 0 or 1", "action");
  let o = TICKET_BODY_FIXED_LEN;
  const read = (name: string, max: number, ascii: boolean): string => {
    if (o >= bytes.length) throw new TicketBodyError("ticket body truncated", name);
    const len = bytes[o++];
    if (len > max) throw new TicketBodyError(`${name} exceeds ${max} bytes`, name);
    if (o + len > bytes.length) throw new TicketBodyError("ticket body truncated", name);
    const slice = bytes.subarray(o, o + len);
    o += len;
    if (ascii) {
      for (const b of slice) if (b < 0x20 || b > 0x7e) throw new TicketBodyError(`${name} must be printable ASCII`, name);
    }
    try {
      return dec.decode(slice);
    } catch {
      throw new TicketBodyError(`${name} is not valid UTF-8`, name);
    }
  };
  const mixDesign = read("mixDesign", MAX_MIX_DESIGN_LEN, true);
  const customer = read("customer", MAX_CUSTOMER_LEN, false);
  const jobSite = read("jobSite", MAX_JOB_SITE_LEN, false);
  const notes = read("notes", MAX_NOTES_LEN, false);
  if (o !== bytes.length) throw new TicketBodyError("ticket body has trailing bytes");
  return {
    action,
    batchTime: dv.getUint32(1),
    siteLat: dv.getFloat32(5),
    siteLon: dv.getFloat32(9),
    volumeTenths: dv.getUint16(13),
    mixDesign,
    customer,
    jobSite,
    notes,
  };
}
