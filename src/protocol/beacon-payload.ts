import { decodeFail, decodeOk, type DecodeResult } from "./codec-result";
import { BEACON_PAYLOAD_LEN } from "./constants";
import type { BeaconPayload } from "./types";

export function isValidLastStatus(b: number): boolean {
  return b === 0x00 || (b >= 0xa0 && b <= 0xa3) || (b >= 0xd0 && b <= 0xd3);
}

/** Encode the 0xB0 payload. Speed is rounded and capped at 255 (Req 3.11). */
export function encodeBeaconPayload(p: BeaconPayload): Uint8Array {
  if (!Number.isInteger(p.headingDeg) || p.headingDeg < 0 || p.headingDeg > 359) {
    throw new RangeError("headingDeg must be an integer 0-359");
  }
  if (!isValidLastStatus(p.lastStatus)) throw new RangeError("lastStatus is not a valid status code");
  const speed = Math.min(255, Math.max(0, Math.round(p.speedKmh)));
  return Uint8Array.of(speed, p.headingDeg >> 8, p.headingDeg & 0xff, p.lastStatus);
}

export function decodeBeaconPayload(bytes: Uint8Array): DecodeResult<BeaconPayload> {
  if (bytes.length !== BEACON_PAYLOAD_LEN) return decodeFail("beacon_payload_length");
  const headingDeg = (bytes[1] << 8) | bytes[2];
  if (headingDeg > 359) return decodeFail("beacon_heading_range");
  if (!isValidLastStatus(bytes[3])) return decodeFail("beacon_last_status");
  return decodeOk({ speedKmh: bytes[0], headingDeg, lastStatus: bytes[3] });
}
