/**
 * Frame encoder and `parseFrame` (Req 3.1, 3.6, 3.8, 3.13, 3.14, 3.17, 3.20, 3.25, 3.26, 3.33, 3.34).
 * All multi-byte integers are big-endian; lat/lon are float32.
 * Validation order: length, version, CRC, allowed status, payload shape.
 */
import { decodeBeaconPayload } from "./beacon-payload";
import {
  CALL_SIGN_LEN,
  CRC_LEN,
  HEADER_LEN,
  MAX_FRAME_LEN,
  MAX_PAYLOAD_LEN,
  MIN_FRAME_LEN,
  OFFSET,
} from "./constants";
import { crc16 } from "./crc16";
import { decodeLoadedPayload } from "./loaded-payload";
import { decodePourPayload } from "./pour-payload";
import { decodeTicketAckPayload } from "./ticket-ack-payload";
import { decodeTicketDownlinkPayload } from "./ticket-downlink";
import { decodeTicketRefPayload } from "./ticket-ref-payload";
import {
  DECODE_STATUS_CODES,
  INGEST_STATUS_CODES,
  PROTOCOL_VERSION,
  StatusCode,
  type FrameHeader,
  type FramePayload,
  type ParseMode,
  type RawFrame,
  type StatusCodeValue,
} from "./types";

export type FrameRejectionReason =
  | "length"
  | "version"
  | "crc"
  | "status_not_allowed"
  | "call_sign"
  | "payload_length"
  | "payload_shape";

export interface FrameRejection {
  ok: false;
  reason: FrameRejectionReason;
  /** Detail from the payload codec when `reason` is `payload_shape` or `payload_length`. */
  detail?: string;
}

export interface ParsedFrame {
  ok: true;
  header: FrameHeader;
  /** Raw payload bytes (a copy). */
  payload: Uint8Array;
  /** Typed payload for the header status. */
  body: FramePayload;
}

export type ParseFrameResult = ParsedFrame | FrameRejection;

export interface ParseFrameOptions {
  mode: ParseMode;
}

const CALL_SIGN_RE = /^[A-Z0-9-]+$/;

export type EncodeHeader = Omit<FrameHeader, "version" | "payloadLen"> & { version?: number };

const isUint = (n: number, max: number) => Number.isInteger(n) && n >= 0 && n <= max;

/** Build a frame: header, payload, CRC-16. Throws RangeError on out-of-range header fields. */
export function encodeFrame(header: EncodeHeader, payload: Uint8Array = new Uint8Array(0)): Uint8Array {
  if (payload.length > MAX_PAYLOAD_LEN) throw new RangeError("payload exceeds 255 bytes");
  if (header.callSign.length < 1 || header.callSign.length > CALL_SIGN_LEN || !CALL_SIGN_RE.test(header.callSign)) {
    throw new RangeError("callSign must be 1-8 characters of [A-Z0-9-]");
  }
  const version = header.version ?? PROTOCOL_VERSION;
  if (!isUint(version, 0xff)) throw new RangeError("version must be a uint8");
  if (!isUint(header.source, 0xffff)) throw new RangeError("source must be a uint16");
  if (!isUint(header.destination, 0xffff)) throw new RangeError("destination must be a uint16");
  if (!isUint(header.status, 0xff)) throw new RangeError("status must be a uint8");
  if (!isUint(header.timestamp, 0xffffffff)) throw new RangeError("timestamp must be a uint32");
  if (!isUint(header.seq, 0xffff)) throw new RangeError("seq must be a uint16");

  const out = new Uint8Array(HEADER_LEN + payload.length + CRC_LEN);
  const dv = new DataView(out.buffer);
  out[OFFSET.version] = version;
  for (let i = 0; i < header.callSign.length; i++) out[OFFSET.callSign + i] = header.callSign.charCodeAt(i);
  dv.setUint16(OFFSET.source, header.source, false);
  dv.setUint16(OFFSET.destination, header.destination, false);
  out[OFFSET.status] = header.status;
  dv.setFloat32(OFFSET.lat, header.lat, false);
  dv.setFloat32(OFFSET.lon, header.lon, false);
  dv.setUint32(OFFSET.timestamp, header.timestamp, false);
  dv.setUint16(OFFSET.seq, header.seq, false);
  out[OFFSET.payloadLen] = payload.length;
  out.set(payload, OFFSET.payload);
  dv.setUint16(HEADER_LEN + payload.length, crc16(out.subarray(0, HEADER_LEN + payload.length)), false);
  return out;
}

/** Encode a `RawFrame` (header status and payload bytes as given). */
export function encodeRawFrame(frame: RawFrame): Uint8Array {
  return encodeFrame(frame.header, frame.payload);
}

function reject(reason: FrameRejectionReason, detail?: string): FrameRejection {
  return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail };
}

function parseBody(status: StatusCodeValue, payload: Uint8Array): { body: FramePayload } | FrameRejection {
  const shape = (detail: string) => reject("payload_shape", detail);
  switch (status) {
    case StatusCode.LOADED: {
      if (payload.length === 0) return { body: { status, payload: null } };
      const r = decodeLoadedPayload(payload);
      return r.ok ? { body: { status, payload: r.value } } : shape(r.reason);
    }
    case StatusCode.EN_ROUTE:
    case StatusCode.DUMPED_AT_HOPPER:
    case StatusCode.RETURNING:
      return payload.length === 0 ? { body: { status, payload: null } } : shape("status_payload_not_empty");
    case StatusCode.POSITION_BEACON: {
      const r = decodeBeaconPayload(payload);
      return r.ok ? { body: { status, payload: r.value } } : shape(r.reason);
    }
    case StatusCode.TICKET_DOWNLINK: {
      const p = decodeTicketDownlinkPayload(payload);
      return p ? { body: { status, payload: p } } : shape("ticket_downlink_payload");
    }
    case StatusCode.TICKET_ACK: {
      const r = decodeTicketAckPayload(payload);
      return r.ok ? { body: { status, payload: r.value } } : shape(r.reason);
    }
    case StatusCode.ARRIVED_ON_SITE:
    case StatusCode.POUR_STARTED:
    case StatusCode.RETURNED_TO_PLANT: {
      const r = decodeTicketRefPayload(payload);
      return r.ok ? { body: { status, payload: r.value } } : shape(r.reason);
    }
    case StatusCode.POUR_COMPLETE: {
      const r = decodePourPayload(payload);
      return r.ok ? { body: { status, payload: r.value } } : shape(r.reason);
    }
  }
}

/** Validate and decode a frame. Never throws for bad input. */
export function parseFrame(bytes: Uint8Array, options: ParseFrameOptions): ParseFrameResult {
  // 1. length
  if (bytes.length < MIN_FRAME_LEN || bytes.length > MAX_FRAME_LEN) return reject("length");
  // 2. version
  if (bytes[OFFSET.version] !== PROTOCOL_VERSION) return reject("version");
  // 3. CRC over every byte before the trailing CRC
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const crcAt = bytes.length - CRC_LEN;
  if (crc16(bytes.subarray(0, crcAt)) !== dv.getUint16(crcAt, false)) return reject("crc");
  // 4. allowed status code
  const status = bytes[OFFSET.status];
  const allowed: readonly number[] = options.mode === "ingest" ? INGEST_STATUS_CODES : DECODE_STATUS_CODES;
  if (!allowed.includes(status)) return reject("status_not_allowed");
  // 5. payload shape
  const payloadLen = bytes[OFFSET.payloadLen];
  if (bytes.length !== HEADER_LEN + payloadLen + CRC_LEN) return reject("payload_length");

  let end = OFFSET.callSign + CALL_SIGN_LEN;
  let signLen = CALL_SIGN_LEN;
  while (signLen > 0 && bytes[OFFSET.callSign + signLen - 1] === 0) signLen--;
  end = OFFSET.callSign + signLen;
  let callSign = "";
  for (let i = OFFSET.callSign; i < end; i++) callSign += String.fromCharCode(bytes[i]);
  if (signLen === 0 || !CALL_SIGN_RE.test(callSign)) return reject("call_sign");

  const payload = bytes.slice(OFFSET.payload, OFFSET.payload + payloadLen);
  const parsed = parseBody(status as StatusCodeValue, payload);
  if ("ok" in parsed) return parsed;

  const header: FrameHeader = {
    version: bytes[OFFSET.version],
    callSign,
    source: dv.getUint16(OFFSET.source, false),
    destination: dv.getUint16(OFFSET.destination, false),
    status: status as StatusCodeValue,
    lat: dv.getFloat32(OFFSET.lat, false),
    lon: dv.getFloat32(OFFSET.lon, false),
    timestamp: dv.getUint32(OFFSET.timestamp, false),
    seq: dv.getUint16(OFFSET.seq, false),
    payloadLen,
  };
  return { ok: true, header, payload, body: parsed.body };
}
