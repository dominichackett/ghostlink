import type { DecodeResult } from "./codec-result";
import { decodeTicketRefPayload, encodeTicketRefPayload } from "./ticket-ref-payload";
import type { TicketAckPayload } from "./types";

/** 0xC1 payload: Ticket ID uint32 and revision uint8, 5 bytes (Req 3.24). */
export function encodeTicketAckPayload(p: TicketAckPayload): Uint8Array {
  return encodeTicketRefPayload(p);
}

export function decodeTicketAckPayload(bytes: Uint8Array): DecodeResult<TicketAckPayload> {
  const r = decodeTicketRefPayload(bytes);
  return r.ok ? r : { ok: false, reason: "ticket_ack_payload_length" };
}
