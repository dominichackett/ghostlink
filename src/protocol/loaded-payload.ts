import { decodeFail, decodeOk, type DecodeResult } from "./codec-result";
import { LOADED_FIXED_LEN, MAX_SCALE_TICKET_LEN } from "./constants";
import type { LoadedPayload } from "./types";

const SCALE_TICKET_RE = /^[A-Za-z0-9-]*$/;

/** Encode the 0xA0 tonnage payload (Req 3.15). Tonnage bounds are not checked (Req 3.17). */
export function encodeLoadedPayload(p: LoadedPayload): Uint8Array {
  if (!Number.isInteger(p.tonnageTenths) || p.tonnageTenths < 0 || p.tonnageTenths > 0xffff) {
    throw new RangeError("tonnageTenths must be a uint16");
  }
  if (p.scaleTicket.length > MAX_SCALE_TICKET_LEN || !SCALE_TICKET_RE.test(p.scaleTicket)) {
    throw new RangeError("scaleTicket must be 0-16 characters of [A-Za-z0-9-]");
  }
  const out = new Uint8Array(LOADED_FIXED_LEN + p.scaleTicket.length);
  out[0] = p.tonnageTenths >> 8;
  out[1] = p.tonnageTenths & 0xff;
  out[2] = p.scaleTicket.length;
  for (let i = 0; i < p.scaleTicket.length; i++) out[3 + i] = p.scaleTicket.charCodeAt(i);
  return out;
}

/** Decode a non-empty 0xA0 payload. Empty payloads are handled by the frame layer (Req 3.16). */
export function decodeLoadedPayload(bytes: Uint8Array): DecodeResult<LoadedPayload> {
  if (bytes.length < LOADED_FIXED_LEN) return decodeFail("loaded_payload_length");
  const n = bytes[2];
  if (n > MAX_SCALE_TICKET_LEN) return decodeFail("loaded_ticket_too_long");
  if (bytes.length !== LOADED_FIXED_LEN + n) return decodeFail("loaded_payload_length");
  let scaleTicket = "";
  for (let i = 0; i < n; i++) {
    const b = bytes[3 + i];
    const ok = (b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a) || b === 0x2d;
    if (!ok) return decodeFail("loaded_ticket_character");
    scaleTicket += String.fromCharCode(b);
  }
  return decodeOk({ tonnageTenths: (bytes[0] << 8) | bytes[1], scaleTicket });
}
