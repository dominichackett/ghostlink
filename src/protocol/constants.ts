/** Protocol constants (Req 3.1, 3.8, 3.20, 3.30). */
export { PROTOCOL_VERSION } from "./types";

export const CALL_SIGN_LEN = 8;
export const HEADER_LEN = 29;
export const CRC_LEN = 2;
export const MIN_FRAME_LEN = HEADER_LEN + CRC_LEN; // 31
export const MAX_PAYLOAD_LEN = 255;
export const MAX_FRAME_LEN = HEADER_LEN + MAX_PAYLOAD_LEN + CRC_LEN; // 286

/** Header field byte offsets. */
export const OFFSET = {
  version: 0,
  callSign: 1,
  source: 9,
  destination: 11,
  status: 13,
  lat: 14,
  lon: 18,
  timestamp: 22,
  seq: 26,
  payloadLen: 28,
  payload: 29,
} as const;

export const BEACON_PAYLOAD_LEN = 4;
export const TICKET_REF_PAYLOAD_LEN = 5;
export const TICKET_ACK_PAYLOAD_LEN = 5;
export const POUR_COMPLETE_FIXED_LEN = 11;
export const MAX_SIGNEE_LEN = 32;
export const MAX_POUR_COMPLETE_FRAME_LEN = 74;
export const LOADED_FIXED_LEN = 3;
export const MAX_SCALE_TICKET_LEN = 16;
export const TICKET_DOWNLINK_MIN_PAYLOAD_LEN = 8;
export const MAX_TICKET_FRAGMENT_LEN = 248;

export const MAX_SEQ = 0xffff;

export const CRC16_CHECK_VALUE = 0x29b1;
