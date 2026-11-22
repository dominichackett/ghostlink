// Contracts between the Beacon Scheduler (task 16.4) and the modules that 16.3 and the modem provide.
// The scheduler depends only on these interfaces, never on the Transport Selector or the audio code.

import type { ChannelState } from "../modem/channel-activity";
import type { SendOutcome, StoredFrame } from "./outbox";

export type TransportKind = "INTERNET" | "VHF";

/** Start and end of a Status Transmission (Req 23.5, 23.6). */
export type StatusTransmissionEvent = "started" | "ended";

export type VhfSendResult = "completed" | "aborted";

/**
 * What the Transport Selector (task 16.3) implements for the Beacon Scheduler.
 *
 * - `currentTransport` runs the transport decision for a beacon (`navigator.onLine`, reachability check) and
 *   returns the chosen transport without sending anything (Req 16.1, 16.2, 23.1, 23.2).
 * - `sendInternet` POSTs the unmodified beacon bytes. It must NOT fall back to VHF itself. On `"failed"` the
 *   scheduler re-queues the beacon for VHF so the floor, CAD and jitter rules still apply (Req 23.2).
 * - `sendVhf` emits the beacon as AFSK audio and resolves `"completed"` when the audio finishes (Req 26.5), or
 *   `"aborted"` after `abortBeaconAudio()` (Req 23.7).
 * - `abortBeaconAudio` stops a beacon in flight so a Status Transmission can start within 50 ms (Req 23.7). Only
 *   a status aborts a beacon.
 * - `statusTransmissionInProgress` and `onStatusTransmission` report Status Transmissions, which cover every
 *   non-beacon frame the selector sends (Req 23.5, 23.6).
 */
export interface BeaconTransport {
  currentTransport(): Promise<TransportKind>;
  sendInternet(frame: StoredFrame): Promise<SendOutcome>;
  sendVhf(frame: StoredFrame): Promise<VhfSendResult>;
  abortBeaconAudio(): void;
  statusTransmissionInProgress(): boolean;
  /** Returns an unsubscribe function. */
  onStatusTransmission(listener: (event: StatusTransmissionEvent) => void): () => void;
}

/**
 * Channel Activity Detector as the scheduler sees it (Req 23.3, 23.4). `channelState(quietPeriodMs)` returns
 * `"quiet"` only when no activity was heard for `quietPeriodMs`, `"busy"` otherwise, and `"unavailable"` when the
 * detector cannot listen (no microphone permission or the app is emitting audio). An adapter over
 * `ChannelActivityDetector` returns its `state`, constructed with the same `beacon.cadQuietPeriodMs`.
 */
export interface ChannelSource {
  channelState(quietPeriodMs: number): ChannelState;
}
