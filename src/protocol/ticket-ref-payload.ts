import { decodeFail, decodeOk, type DecodeResult } from "./codec-result";
import { TICKET_REF_PAYLOAD_LEN } from "./constants";
import type { TicketRefPayload } from "./types";

/** Encode a 5-byte Ticket ID + revision payload (Req 3.29). `0`/`0` means no ticket. */
export function encodeTicketRefPayload(p: TicketRefPayload): Uint8Array {
  if (!Number.isInteger(p.ticketId) || p.ticketId < 0 || p.ticketId > 0xffffffff) {
    throw new RangeError("ticketId must be a uint32");
  }
  if (!Number.isInteger(p.revision) || p.revision < 0 || p.revision > 0xff) {
    throw new RangeError("revision must be a uint8");
  }
  const out = new Uint8Array(TICKET_REF_PAYLOAD_LEN);
  new DataView(out.buffer).setUint32(0, p.ticketId, false);
  out[4] = p.revision;
  return out;
}

export function decodeTicketRefPayload(bytes: Uint8Array): DecodeResult<TicketRefPayload> {
  if (bytes.length !== TICKET_REF_PAYLOAD_LEN) return decodeFail("ticket_ref_payload_length");
  const ticketId = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, false);
  return decodeOk({ ticketId, revision: bytes[4] });
}
