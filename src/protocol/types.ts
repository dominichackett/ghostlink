/**
 * Frame Protocol v0x02: single source of truth for types and codes.
 * All multi-byte integers are big-endian; floats are IEEE 754 binary32.
 */

export const PROTOCOL_VERSION = 0x02;

/** Source codes (Req 3.2). 0x0000 is used for downlink frames. */
export const SourceCode = {
  DOWNLINK: 0x0000,
  TAPANA_QTZ: 0x0001,
  MARACAS_LMS: 0x0002,
} as const;
export type SourceCodeValue = (typeof SourceCode)[keyof typeof SourceCode];

/** Destination codes (Req 3.3). 0x0000 is used for downlink frames. */
export const DestinationCode = {
  DOWNLINK: 0x0000,
  BLOCK_PLANT: 0x0010,
  CONCRETE_PLANT_1: 0x0020,
  CONCRETE_PLANT_2: 0x0021,
  CONCRETE_PLANT_3: 0x0022,
  CONCRETE_PLANT_4: 0x0023,
  CONCRETE_PLANT_5: 0x0024,
} as const;
export type DestinationCodeValue = (typeof DestinationCode)[keyof typeof DestinationCode];

/** Status codes (Req 3.4, 3.10, 3.18, 3.28). */
export const StatusCode = {
  LOADED: 0xa0,
  EN_ROUTE: 0xa1,
  DUMPED_AT_HOPPER: 0xa2,
  RETURNING: 0xa3,
  POSITION_BEACON: 0xb0,
  TICKET_DOWNLINK: 0xc0,
  TICKET_ACK: 0xc1,
  ARRIVED_ON_SITE: 0xd0,
  POUR_STARTED: 0xd1,
  POUR_COMPLETE: 0xd2,
  RETURNED_TO_PLANT: 0xd3,
} as const;
export type StatusCodeName = keyof typeof StatusCode;
export type StatusCodeValue = (typeof StatusCode)[StatusCodeName];

export const STATUS_CODE_VALUES: readonly StatusCodeValue[] = Object.values(StatusCode);

/** Status codes accepted by the AFSK decoder (Req 3.13). */
export const DECODE_STATUS_CODES: readonly StatusCodeValue[] = STATUS_CODE_VALUES;

/** Status codes accepted by the ingest endpoint: all except 0xC0 (Req 3.13, 3.26). */
export const INGEST_STATUS_CODES: readonly StatusCodeValue[] = STATUS_CODE_VALUES.filter(
  (c) => c !== StatusCode.TICKET_DOWNLINK,
);

export function isStatusCode(n: number): n is StatusCodeValue {
  return (STATUS_CODE_VALUES as readonly number[]).includes(n);
}

/** Decoded 29-byte header. `callSign` has trailing 0x00 padding removed. */
export interface FrameHeader {
  version: number;
  callSign: string;
  source: number;
  destination: number;
  status: StatusCodeValue;
  lat: number;
  lon: number;
  /** uint32 Unix seconds */
  timestamp: number;
  /** uint16 Sequence Number */
  seq: number;
  payloadLen: number;
}

/** Raw frame: header plus payload bytes (CRC is validated/appended by the codec). */
export interface RawFrame {
  header: FrameHeader;
  payload: Uint8Array;
}

/**
 * 0xA0 haul volume payload (Req 3.15). The bytes are unchanged; `volumeTenths` is cubic yards in tenths
 * and `loadTicket` is the load ticket number (haul-cubic-yards Req 2.1, 2.2).
 */
export interface LoadedPayload {
  volumeTenths: number;
  loadTicket: string;
}

/** 0xB0 beacon payload (Req 3.11). */
export interface BeaconPayload {
  speedKmh: number;
  headingDeg: number;
  /** 0xA0-0xA3, 0xD0-0xD3, or 0x00 */
  lastStatus: number;
}

/** 0xC0 ticket downlink payload (Req 3.20). */
export interface TicketDownlinkPayload {
  ticketId: number;
  revision: number;
  fragIndex: number;
  fragCount: number;
  fragment: Uint8Array;
}

/** 0xC1 ticket ACK payload (Req 3.24). */
export interface TicketAckPayload {
  ticketId: number;
  revision: number;
}

/** 0xD0, 0xD1, 0xD3 ticket reference payload (Req 3.29). */
export interface TicketRefPayload {
  ticketId: number;
  revision: number;
}

/** 0xD2 pour complete payload (Req 3.30). */
export interface PourCompletePayload {
  ticketId: number;
  revision: number;
  pouredTenths: number;
  returnedTenths: number;
  reasonCode: number;
  signee: string;
}

/** Ticket Body (Req 3.21). */
export interface TicketBody {
  /** 0x00 issue/update, 0x01 cancel */
  action: 0 | 1;
  batchTime: number;
  siteLat: number;
  siteLon: number;
  volumeTenths: number;
  mixDesign: string;
  customer: string;
  jobSite: string;
  notes: string;
}

export type FramePayload =
  | { status: typeof StatusCode.LOADED; payload: LoadedPayload | null }
  | { status: typeof StatusCode.EN_ROUTE | typeof StatusCode.DUMPED_AT_HOPPER | typeof StatusCode.RETURNING; payload: null }
  | { status: typeof StatusCode.POSITION_BEACON; payload: BeaconPayload }
  | { status: typeof StatusCode.TICKET_DOWNLINK; payload: TicketDownlinkPayload }
  | { status: typeof StatusCode.TICKET_ACK; payload: TicketAckPayload }
  | {
      status: typeof StatusCode.ARRIVED_ON_SITE | typeof StatusCode.POUR_STARTED | typeof StatusCode.RETURNED_TO_PLANT;
      payload: TicketRefPayload;
    }
  | { status: typeof StatusCode.POUR_COMPLETE; payload: PourCompletePayload };

/** Parse modes (Req 3.13, 3.26). */
export type ParseMode = "decode" | "ingest";
