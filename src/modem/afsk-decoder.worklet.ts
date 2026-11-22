import { ChannelActivityDetector, type ChannelState } from "./channel-activity";
import { AfskDemodulator, type DemodEvent } from "./demodulator";

/**
 * RX Decoder worklet (Req 2.1, 2.6, 2.8, 23.3). Thin wrapper over `AfskDemodulator` and
 * `ChannelActivityDetector`.
 * Messages in: `{type:"config", micGranted?, emitting?, quietPeriodMs?}` and `{type:"reset"}`.
 * Messages out: the demodulator events (`frame`, `discard`) and `{type:"channel", state}`
 * when the channel state changes. Decoding pauses while `emitting` is true.
 */
export type DecoderInMessage =
  | { type: "config"; micGranted?: boolean; emitting?: boolean; quietPeriodMs?: number }
  | { type: "reset" };
export type DecoderOutMessage = DemodEvent | { type: "channel"; state: ChannelState };

export const DECODER_PROCESSOR_NAME = "afsk-decoder";

interface WorkletScope {
  AudioWorkletProcessor: new (options?: unknown) => {
    port: {
      onmessage: ((e: { data: unknown }) => void) | null;
      postMessage(m: unknown): void;
    };
  };
  registerProcessor(name: string, ctor: unknown): void;
}

const scope = globalThis as unknown as WorkletScope;

export class AfskDecoderProcessor extends scope.AudioWorkletProcessor {
  private demod: AfskDemodulator;
  private cad: ChannelActivityDetector;
  private readonly rate: number;
  private emitting = false;
  private lastChannel: ChannelState = "unavailable";

  constructor(options?: { processorOptions?: { sampleRate?: number; quietPeriodMs?: number } }) {
    super(options);
    const po = options?.processorOptions ?? {};
    this.rate = po.sampleRate ?? (globalThis as unknown as { sampleRate: number }).sampleRate;
    this.demod = new AfskDemodulator(this.rate);
    this.cad = new ChannelActivityDetector(this.rate, { quietPeriodMs: po.quietPeriodMs });
    this.port.onmessage = (e) => this.onMessage(e.data as DecoderInMessage);
  }

  private onMessage(msg: DecoderInMessage): void {
    if (msg.type === "reset") {
      this.demod.reset();
      return;
    }
    if (msg.quietPeriodMs !== undefined) {
      const granted = msg.micGranted ?? this.cad.available;
      this.cad = new ChannelActivityDetector(this.rate, { quietPeriodMs: msg.quietPeriodMs });
      this.cad.setMicrophoneGranted(granted);
      this.cad.setEmitting(this.emitting);
    }
    if (msg.micGranted !== undefined) this.cad.setMicrophoneGranted(msg.micGranted);
    if (msg.emitting !== undefined) {
      if (msg.emitting && !this.emitting) this.demod.reset();
      this.emitting = msg.emitting;
      this.cad.setEmitting(msg.emitting);
    }
    this.reportChannel();
  }

  process(inputs: Float32Array[][]): boolean {
    const input = inputs[0]?.[0];
    if (!input) return true;
    this.cad.push(input);
    this.reportChannel();
    if (this.emitting) return true;
    for (const ev of this.demod.process(input)) this.port.postMessage(ev);
    return true;
  }

  private reportChannel(): void {
    const state = this.cad.state;
    if (state !== this.lastChannel) {
      this.lastChannel = state;
      this.port.postMessage({ type: "channel", state } satisfies DecoderOutMessage);
    }
  }
}

if (typeof scope.registerProcessor === "function") {
  scope.registerProcessor(DECODER_PROCESSOR_NAME, AfskDecoderProcessor);
}
