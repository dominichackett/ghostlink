import { decodeFail, decodeOk, type DecodeResult } from "./codec-result";
import { LOADED_FIXED_LEN, MAX_SCALE_TICKET_LEN } from "./constants";
import type { LoadedPayload } from "./types";
const LOAD_TICKET_RE = /^[A-Za-z0-9-]*$/;
/**
 * Encode the 0xA0 haul volume payload (Req 3.15, haul-cubic-yards Req 2.1). The wire bytes are unchanged
 * by the unit change. Haul Volume Bounds are not checked (Req 3.17, haul-cubic-yards Req 2.4).
 */
export function encodeLoadedPayload(p: LoadedPayload): Uint8Array {
  if (!Number.isInteger(p.volumeTenths) || p.volumeTenths < 0 || p.volumeTenths > 0xffff) {
    throw new RangeError("volumeTenths must be a uint16");
  }
  if (p.loadTicket.length > MAX_SCALE_TICKET_LEN || !LOAD_TICKET_RE.test(p.loadTicket)) {
    throw new RangeError("loadTicket must be 0-16 characters of [A-Za-z0-9-]");
  }
  const out = new Uint8Array(LOADED_FIXED_LEN + p.loadTicket.length);
  out[0] = p.volumeTenths >> 8;
  out[1] = p.volumeTenths & 0xff;
  out[2] = p.loadTicket.length;
  for (let i = 0; i < p.loadTicket.length; i++) out[3 + i] = p.loadTicket.charCodeAt(i);
  return out;
}
/** Decode a non-empty 0xA0 payload. Empty payloads are handled by the frame layer (Req 3.16). */
export function decodeLoadedPayload(bytes: Uint8Array): DecodeResult<LoadedPayload> {
  if (bytes.length < LOADED_FIXED_LEN) return decodeFail("loaded_payload_length");
  const n = bytes[2];
  if (n > MAX_SCALE_TICKET_LEN) return decodeFail("loaded_ticket_too_long");
  if (bytes.length !== LOADED_FIXED_LEN + n) return decodeFail("loaded_payload_length");
  let loadTicket = "";
  for (let i = 0; i < n; i++) {
    const b = bytes[3 + i];
    const ok = (b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a) || b === 0x2d;
    if (!ok) return decodeFail("loaded_ticket_character");
    loadTicket += String.fromCharCode(b);
  }
  return decodeOk({ volumeTenths: (bytes[0] << 8) | bytes[1], loadTicket });
}
