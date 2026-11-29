// Builds Dispatch Frames for the Driver App (Req 5.2, 5.3, 5.4, 5.9, 22.5, 24.2, 25.6, 29.9, 33.13, 33.14).
// The same bytes go over HTTP and VHF (Req 3.34). Framing and CRC come from `src/protocol/`.

import { encodeBeaconPayload } from "../protocol/beacon-payload";
import { frameId } from "../protocol/frame-id";
import { encodeFrame } from "../protocol/frame";
import { encodeLoadedPayload } from "../protocol/loaded-payload";
import { encodePourPayload } from "../protocol/pour-payload";
import { encodeTicketAckPayload } from "../protocol/ticket-ack-payload";
import { encodeTicketRefPayload } from "../protocol/ticket-ref-payload";
import { StatusCode, type LoadedPayload, type PourCompletePayload, type StatusCodeValue } from "../protocol/types";
import type { FixSource, GpsFix } from "./geo-service";
import type { SessionStore } from "./session-store";

export interface AssembledFrame {
  bytes: Uint8Array;
  frameId: string;
  callSign: string;
  seq: number;
  /** Unix seconds. */
  timestamp: number;
  status: StatusCodeValue;
  lat: number;
  lon: number;
  /** True when the position is `0.0, 0.0` because no fix was available; the UI shows the notice (Req 5.4). */
  noFix: boolean;
  /** True only for `0xB0` (kept out of the Outbox). */
  isBeacon: boolean;
}

export interface AssemblerDeps {
  session: SessionStore;
  geo: FixSource;
  /** Clock in ms since the epoch. */
  now: () => number;
}

export type PlainStatus = typeof StatusCode.EN_ROUTE | typeof StatusCode.DUMPED_AT_HOPPER | typeof StatusCode.RETURNING;
export type TicketRefStatus =
  | typeof StatusCode.ARRIVED_ON_SITE
  | typeof StatusCode.POUR_STARTED
  | typeof StatusCode.RETURNED_TO_PLANT;

/** Ticket reference of the Active or Last Poured Ticket; `null` encodes `0`/`0` (Req 5.12). */
export interface TicketRef {
  ticketId: number;
  revision: number;
}

export interface BeaconInput {
  /** Last reported status code, or `0x00` (Req 22.5). */
  lastStatus: number;
}

export class FrameAssembler {
  constructor(private readonly deps: AssemblerDeps) {}

  /**
   * `EN_ROUTE`, `DUMPED_AT_HOPPER`, `RETURNING` (Req 5.2, 5.3). The Plant Picker passes the route it has just chosen so
   * the frame carries it while the stored route stays as it was until the frame is handed over (haul-cubic-yards Req 11.2, 11.5).
   */
  buildStatus(status: PlainStatus, route?: { source: number; destination: number }): Promise<AssembledFrame> {
    return this.build(status, new Uint8Array(0), { source: route?.source, destination: route?.destination });
  }

  /**
   * `LOADED`. A dump truck passes the haul volume payload and may override the source with the one chosen
   * on the Haul Entry Screen (Req 29.9). A ready-mix truck passes no payload (Req 3.16).
   */
  buildLoaded(payload?: LoadedPayload, source?: number): Promise<AssembledFrame> {
    return this.build(StatusCode.LOADED, payload ? encodeLoadedPayload(payload) : new Uint8Array(0), { source });
  }

  /** `ARRIVED_ON_SITE`, `POUR_STARTED`, `RETURNED_TO_PLANT` with a ticket reference (Req 5.12, 33.13). */
  buildTicketRef(status: TicketRefStatus, ref: TicketRef | null): Promise<AssembledFrame> {
    return this.build(status, encodeTicketRefPayload(ref ?? { ticketId: 0, revision: 0 }));
  }

  /** `POUR_COMPLETE` from a confirmed pour entry (Req 33.14, 35.13). */
  buildPourComplete(entry: PourCompletePayload): Promise<AssembledFrame> {
    return this.build(StatusCode.POUR_COMPLETE, encodePourPayload(entry));
  }

  /** `TICKET_ACK` (Req 3.24). */
  buildTicketAck(ref: TicketRef): Promise<AssembledFrame> {
    return this.build(StatusCode.TICKET_ACK, encodeTicketAckPayload(ref));
  }

  /**
   * Position beacon from the latest fix. Returns null when there is no fix or it is older than the
   * maximum GPS fix age, so the scheduler skips this interval (Req 24.2).
   */
  buildBeacon(input: BeaconInput): AssembledFrame | null {
    const fix = this.deps.geo.latestFix();
    if (!fix || this.deps.geo.isStale()) return null;
    const payload = encodeBeaconPayload({
      speedKmh: fix.speedKmh ?? 0,
      headingDeg: fix.headingDeg ?? 0,
      lastStatus: input.lastStatus,
    });
    return this.assemble(StatusCode.POSITION_BEACON, payload, fix, {});
  }

  private async build(
    status: StatusCodeValue,
    payload: Uint8Array,
    opts: { source?: number; destination?: number } = {},
  ): Promise<AssembledFrame> {
    const fix = await this.deps.geo.getFix();
    return this.assemble(status, payload, fix, opts);
  }

  /** Persists the incremented Sequence Number before returning the frame (Req 5.9, 25.6). */
  private assemble(
    status: StatusCodeValue,
    payload: Uint8Array,
    fix: GpsFix | null,
    opts: { source?: number; destination?: number },
  ): AssembledFrame {
    const { session, now } = this.deps;
    const callSign = session.getCallSign();
    if (!callSign) throw new Error("No call sign is selected. Select a call sign before sending.");
    const route = session.getRoute();
    const lat = fix ? fix.lat : 0;
    const lon = fix ? fix.lon : 0;
    const timestamp = Math.floor(now() / 1000);
    const seq = session.nextSeq(callSign);
    const bytes = encodeFrame(
      {
        callSign,
        source: opts.source ?? route?.source ?? 0,
        destination: opts.destination ?? route?.destination ?? 0,
        status,
        lat,
        lon,
        timestamp,
        seq,
      },
      payload,
    );
    return {
      bytes,
      frameId: frameId(callSign, seq, timestamp),
      callSign,
      seq,
      timestamp,
      status,
      lat,
      lon,
      noFix: fix === null,
      isBeacon: status === StatusCode.POSITION_BEACON,
    };
  }
}
