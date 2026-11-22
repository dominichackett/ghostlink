import { AfskModulator } from "./modulator";

/**
 * TX Encoder worklet (Req 1.1, 1.4, 23.7). Thin wrapper over `AfskModulator`.
 * Messages in: `{type:"tx", bytes}` and `{type:"abort"}`.
 * Messages out: `{type:"started"}`, `{type:"done"}`, `{type:"aborted"}`.
 * A message is handled between render quanta, so a `tx` starts on the next 128-sample
 * quantum and an `abort` zeroes the output from the next quantum.
 */
export type EncoderInMessage = { type: "tx"; bytes: Uint8Array } | { type: "abort" };
export type EncoderOutMessage = { type: "started" } | { type: "done" } | { type: "aborted" };

export const ENCODER_PROCESSOR_NAME = "afsk-encoder";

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

export class AfskEncoderProcessor extends scope.AudioWorkletProcessor {
  private readonly modulator: AfskModulator;

  constructor(options?: { processorOptions?: { sampleRate?: number; amplitude?: number } }) {
    super(options);
    const po = options?.processorOptions ?? {};
    const rate = po.sampleRate ?? (globalThis as unknown as { sampleRate: number }).sampleRate;
    this.modulator = new AfskModulator(rate, po.amplitude);
    this.port.onmessage = (e) => {
      const msg = e.data as EncoderInMessage;
      if (msg.type === "tx") {
        this.modulator.load(msg.bytes);
        this.post({ type: "started" });
      } else if (msg.type === "abort") {
        const was = this.modulator.isActive;
        this.modulator.abort();
        if (was) this.post({ type: "aborted" });
      }
    };
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const channel = outputs[0]?.[0];
    if (!channel) return true;
    const wasActive = this.modulator.isActive;
    const more = this.modulator.render(channel);
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(channel);
    if (wasActive && !more) this.post({ type: "done" });
    return true;
  }

  private post(m: EncoderOutMessage): void {
    this.port.postMessage(m);
  }
}

if (typeof scope.registerProcessor === "function") {
  scope.registerProcessor(ENCODER_PROCESSOR_NAME, AfskEncoderProcessor);
}
