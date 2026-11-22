/** 0xC0 TICKET_DOWNLINK payload codec (Req 3.19, 3.20). */
import { MAX_TICKET_FRAGMENT_LEN, TICKET_DOWNLINK_MIN_PAYLOAD_LEN } from "./constants";
import type { TicketDownlinkPayload } from "./types";

const HEADER = 7;

export function encodeTicketDownlinkPayload(p: TicketDownlinkPayload): Uint8Array {
  if (!Number.isInteger(p.ticketId) || p.ticketId < 1 || p.ticketId > 0xffffffff) throw new RangeError("ticketId out of range");
  if (!Number.isInteger(p.revision) || p.revision < 1 || p.revision > 255) throw new RangeError("revision out of range");
  if (!Number.isInteger(p.fragCount) || p.fragCount < 1 || p.fragCount > 255) throw new RangeError("fragCount out of range");
  if (!Number.isInteger(p.fragIndex) || p.fragIndex < 0 || p.fragIndex >= p.fragCount) throw new RangeError("fragIndex out of range");
  if (p.fragment.length < 1 || p.fragment.length > MAX_TICKET_FRAGMENT_LEN) throw new RangeError("fragment length out of range");
  const out = new Uint8Array(HEADER + p.fragment.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, p.ticketId);
  out[4] = p.revision;
  out[5] = p.fragIndex;
  out[6] = p.fragCount;
  out.set(p.fragment, HEADER);
  return out;
}

/** Returns `null` when the payload is not a valid 0xC0 payload. */
export function decodeTicketDownlinkPayload(payload: Uint8Array): TicketDownlinkPayload | null {
  if (payload.length < TICKET_DOWNLINK_MIN_PAYLOAD_LEN || payload.length > HEADER + MAX_TICKET_FRAGMENT_LEN) return null;
  const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const ticketId = dv.getUint32(0);
  const revision = payload[4];
  const fragIndex = payload[5];
  const fragCount = payload[6];
  if (ticketId < 1 || revision < 1 || fragCount < 1 || fragIndex >= fragCount) return null;
  return { ticketId, revision, fragIndex, fragCount, fragment: payload.slice(HEADER) };
}
