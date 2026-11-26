// RX controller (Req 33.1-33.3, 33.24, 2.1, 2.6). Owns the microphone permission, starts and stops the decoder and
// pauses decoding during any TX. Decoded frames go to the Ticket Receiver (task 16.5) through `onFrame`.

import type { ChannelState } from "../modem/channel-activity";
import type { ModemHostListeners, ModemResult } from "../modem/modem-host";
import type { ChannelSource } from "./transport-types";

/** The part of `ModemHost` the controller uses. */
export interface RxModem {
  startRx(): Promise<ModemResult>;
  stopRx(): void;
  setListeners(listeners: ModemHostListeners): void;
}

/** `unavailable`: the page has no audio APIs (plain-HTTP origin). Internet delivery still works. */
/** `denied` shows the "VHF ticket receipt is off" banner with an Enable control (Req 33.3). */
export type RxState = "off" | "starting" | "listening" | "denied" | "unavailable" | "fault";

export interface RxControllerDeps {
  modem: RxModem;
  /** Receives each frame decoded while RX is not paused. The Ticket Receiver registers here. */
  onFrame: (bytes: Uint8Array) => void;
  onDiscard?: (reason: string) => void;
}

export class RxController implements ChannelSource {
  private state: RxState = "off";
  private txActive = false;
  private channel: ChannelState = "unavailable";
  private starting: Promise<RxState> | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly deps: RxControllerDeps) {}

  get rxState(): RxState {
    return this.state;
  }

  /** True while the VHF ticket receipt is off because the microphone was refused (Req 33.3). */
  get permissionDenied(): boolean {
    return this.state === "denied";
  }

  get paused(): boolean {
    return this.txActive;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Requests the microphone and starts the decoder. Call on call sign selection and on launch with a stored call sign
   * (Req 33.1), and again from the Enable control after a denial (Req 33.3). A denial does not throw and does not
   * affect internet delivery.
   */
  start(): Promise<RxState> {
    if (this.state === "listening") return Promise.resolve(this.state);
    if (this.starting) return this.starting;
    this.set("starting");
    this.deps.modem.setListeners({
      onFrame: (bytes) => this.handleFrame(bytes),
      onDiscard: (reason) => this.deps.onDiscard?.(reason),
      onChannel: (state) => {
        this.channel = state;
      },
    });
    this.starting = this.deps.modem
      .startRx()
      .then<RxState>((r) => (r.ok ? "listening" : r.reason === "PERMISSION_DENIED" ? "denied" : r.reason === "UNAVAILABLE" ? "unavailable" : "fault"))
      .catch<RxState>(() => "fault")
      .then((next) => {
        this.starting = null;
        if (next === "listening") this.channel = "quiet"; // the detector starts quiet until the decoder reports
        this.set(next);
        return next;
      });
    return this.starting;
  }

  /** Stops the decoder and releases the microphone (Change Driver, Req 25.8). */
  stop(): void {
    this.deps.modem.stopRx();
    this.channel = "unavailable";
    this.set("off");
  }

  /** The TX queue reports audio output. Decoding stays paused while any frame is being sent (Req 33.2, 33.24). */
  setTxActive(active: boolean): void {
    if (this.txActive === active) return;
    this.txActive = active;
    this.emit();
  }

  /** CAD view for the ACK hold rule: unavailable without a microphone and while the app is transmitting (Req 23.3). */
  channelState(_quietPeriodMs: number): ChannelState {
    if (this.state !== "listening" || this.txActive) return "unavailable";
    return this.channel;
  }

  private handleFrame(bytes: Uint8Array): void {
    if (this.state !== "listening" || this.txActive) return;
    this.deps.onFrame(bytes);
  }

  private set(next: RxState): void {
    if (this.state === next) return;
    this.state = next;
    this.emit();
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}
