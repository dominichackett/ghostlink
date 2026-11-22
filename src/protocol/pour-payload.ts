import { decodeFail, decodeOk, type DecodeResult } from "./codec-result";
import { MAX_SIGNEE_LEN, POUR_COMPLETE_FIXED_LEN } from "./constants";
import type { PourCompletePayload } from "./types";

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });
const utf8Encoder = new TextEncoder();

const isUint = (n: number, max: number) => Number.isInteger(n) && n >= 0 && n <= max;

/**
 * Encode the 0xD2 payload (Req 3.30). Volumes and reason code are written as given;
 * only structure is checked (Req 3.31).
 */
export function encodePourPayload(p: PourCompletePayload): Uint8Array {
  if (!isUint(p.ticketId, 0xffffffff)) throw new RangeError("ticketId must be a uint32");
  if (!isUint(p.revision, 0xff)) throw new RangeError("revision must be a uint8");
  if (!isUint(p.pouredTenths, 0xffff)) throw new RangeError("pouredTenths must be a uint16");
  if (!isUint(p.returnedTenths, 0xffff)) throw new RangeError("returnedTenths must be a uint16");
  if (!isUint(p.reasonCode, 0xff)) throw new RangeError("reasonCode must be a uint8");
  const signee = utf8Encoder.encode(p.signee);
  if (signee.length > MAX_SIGNEE_LEN) throw new RangeError("signee exceeds 32 UTF-8 bytes");
  const out = new Uint8Array(POUR_COMPLETE_FIXED_LEN + signee.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, p.ticketId, false);
  out[4] = p.revision;
  dv.setUint16(5, p.pouredTenths, false);
  dv.setUint16(7, p.returnedTenths, false);
  out[9] = p.reasonCode;
  out[10] = signee.length;
  out.set(signee, POUR_COMPLETE_FIXED_LEN);
  return out;
}

export function decodePourPayload(bytes: Uint8Array): DecodeResult<PourCompletePayload> {
  if (bytes.length < POUR_COMPLETE_FIXED_LEN) return decodeFail("pour_payload_length");
  const n = bytes[10];
  if (n > MAX_SIGNEE_LEN) return decodeFail("pour_signee_too_long");
  if (bytes.length !== POUR_COMPLETE_FIXED_LEN + n) return decodeFail("pour_payload_length");
  let signee: string;
  try {
    signee = utf8Decoder.decode(bytes.subarray(POUR_COMPLETE_FIXED_LEN, POUR_COMPLETE_FIXED_LEN + n));
  } catch {
    return decodeFail("pour_signee_utf8");
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return decodeOk({
    ticketId: dv.getUint32(0, false),
    revision: bytes[4],
    pouredTenths: dv.getUint16(5, false),
    returnedTenths: dv.getUint16(7, false),
    reasonCode: bytes[9],
    signee,
  });
}
