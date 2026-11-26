import type { ChannelState } from "./channel-activity";
import type { DemodEvent } from "./demodulator";

/**
 * Modem host (Req 1.1, 1.4, 1.6, 1.7, 2.1, 2.6, 2.8, 23.7). Owns the `AudioContext`, the
 * encoder and decoder worklet nodes and the microphone capture. It has no UI or app
 * dependency, so the Driver App and the Dispatch Dashboard (Transmit Station) share it.
 * The browser APIs are injected through `ModemHostDeps` so Node tests can supply mocks.
 */

export const ENCODER_NAME = "afsk-encoder";
export const DECODER_NAME = "afsk-decoder";

/** Microphone constraints: all processing is off so the AFSK tones are not altered (Req 2.1). */
export const MIC_CONSTRAINTS = {
  audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
} as const;

export type ModemFailure =
  | { ok: false; reason: "AUDIO_FAULT"; detail: string }
  | { ok: false; reason: "PERMISSION_DENIED"; detail: string }
  /** No audio APIs on this origin (plain HTTP, no AudioWorklet or microphone API). Not a fault: HTTP transport still works. */
  | { ok: false; reason: "UNAVAILABLE"; detail: string };
export type ModemResult = { ok: true } | ModemFailure;

export type TxOutcome = "done" | "aborted";

export interface MessagePortLike {
  onmessage: ((e: { data: unknown }) => void) | null;
  postMessage(message: unknown): void;
}
export interface AudioNodeLike {
  connect(dest: unknown): unknown;
  disconnect(): void;
}
export interface WorkletNodeLike extends AudioNodeLike {
  port: MessagePortLike;
}
export interface AudioContextLike {
  readonly sampleRate: number;
  readonly destination: unknown;
  readonly audioWorklet: { addModule(url: string | URL): Promise<void> };
  resume(): Promise<void>;
  close(): Promise<void>;
  createMediaStreamSource(stream: unknown): AudioNodeLike;
  createGain(): AudioNodeLike & { gain: { value: number } };
}
export interface MediaStreamLike {
  getTracks(): { stop(): void }[];
}

export interface ModemHostDeps {
  createContext(): AudioContextLike;
  createWorkletNode(ctx: AudioContextLike, name: string, options: unknown): WorkletNodeLike;
  getUserMedia(constraints: typeof MIC_CONSTRAINTS): Promise<MediaStreamLike>;
  /** False when the page cannot use the audio APIs, as on a plain-HTTP LAN origin. Absent means available. */
  audioSupported?(): boolean;
}

export interface ModemHostOptions {
  encoderModuleUrl: string | URL;
  decoderModuleUrl: string | URL;
  quietPeriodMs?: number;
}

export interface ModemHostListeners {
  onFrame?(bytes: Uint8Array): void;
  onDiscard?(reason: string): void;
  onChannel?(state: ChannelState): void;
}

/** Deps backed by the real Web Audio API. */
export function browserDeps(): ModemHostDeps {
  return {
    createContext: () => new AudioContext() as unknown as AudioContextLike,
    createWorkletNode: (ctx, name, options) =>
      new AudioWorkletNode(ctx as unknown as AudioContext, name, options as AudioWorkletNodeOptions) as unknown as WorkletNodeLike,
    getUserMedia: (c) => navigator.mediaDevices.getUserMedia(c) as Promise<MediaStreamLike>,
    audioSupported: browserAudioSupported,
  };
}

/**
 * `AudioWorklet` and `getUserMedia` exist only in secure contexts (HTTPS or localhost). A phone that opens the app over
 * plain HTTP on the LAN has neither, so audio is reported as unavailable instead of faulting (Req 1.6).
 */
export function browserAudioSupported(): boolean {
  if (typeof AudioContext === "undefined" || typeof AudioWorkletNode === "undefined") return false;
  return typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function";
}

function unavailable(): ModemFailure {
  return { ok: false, reason: "UNAVAILABLE", detail: "Audio needs HTTPS or localhost." };
}

function errorName(e: unknown): string {
  return typeof e === "object" && e !== null && "name" in e ? String((e as { name: unknown }).name) : "";
}
function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export class ModemHost {
  private ctx: AudioContextLike | null = null;
  private encoder: WorkletNodeLike | null = null;
  private decoder: WorkletNodeLike | null = null;
  private mic: MediaStreamLike | null = null;
  private micSource: AudioNodeLike | null = null;
  private sink: AudioNodeLike | null = null;
  private pendingTx: ((o: TxOutcome) => void) | null = null;
  private listeners: ModemHostListeners = {};
  private fault: ModemFailure | null = null;

  constructor(
    private readonly options: ModemHostOptions,
    private readonly deps: ModemHostDeps = browserDeps(),
  ) {}

  setListeners(listeners: ModemHostListeners): void {
    this.listeners = listeners;
  }

  /** Native sample rate of the context, or null before `initTx`/`startRx` succeeds. */
  get sampleRate(): number | null {
    return this.ctx?.sampleRate ?? null;
  }

  get faulted(): boolean {
    return this.fault !== null;
  }

  get rxActive(): boolean {
    return this.decoder !== null && this.mic !== null;
  }

  /** Create the context at the native rate and load the encoder (Req 1.1, 1.6). */
  async initTx(): Promise<ModemResult> {
    if (this.encoder) return { ok: true };
    if (this.fault) return this.fault;
    if (this.deps.audioSupported && !this.deps.audioSupported()) return unavailable();
    try {
      const ctx = await this.ensureContext();
      await ctx.audioWorklet.addModule(this.options.encoderModuleUrl);
      const node = this.deps.createWorkletNode(ctx, ENCODER_NAME, {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        processorOptions: { sampleRate: ctx.sampleRate },
      });
      node.port.onmessage = (e) => this.onEncoderMessage(e.data as { type: string });
      node.connect(ctx.destination);
      this.encoder = node;
      return { ok: true };
    } catch (e) {
      return this.audioFault(e);
    }
  }

  /**
   * Request the microphone and start the decoder (Req 2.1, 2.6). A refused permission gives
   * `PERMISSION_DENIED`; a worklet or node failure gives `AUDIO_FAULT`.
   */
  async startRx(): Promise<ModemResult> {
    if (this.decoder) return { ok: true };
    if (this.fault) return this.fault;
    if (this.deps.audioSupported && !this.deps.audioSupported()) return unavailable();
    let stream: MediaStreamLike;
    try {
      stream = await this.deps.getUserMedia(MIC_CONSTRAINTS);
    } catch (e) {
      const name = errorName(e);
      if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") {
        return { ok: false, reason: "PERMISSION_DENIED", detail: errorText(e) };
      }
      return this.audioFault(e);
    }
    try {
      const ctx = await this.ensureContext();
      await ctx.audioWorklet.addModule(this.options.decoderModuleUrl);
      const node = this.deps.createWorkletNode(ctx, DECODER_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        processorOptions: { sampleRate: ctx.sampleRate, quietPeriodMs: this.options.quietPeriodMs },
      });
      node.port.onmessage = (e) => this.onDecoderMessage(e.data as DemodEvent | { type: "channel"; state: ChannelState });
      const source = ctx.createMediaStreamSource(stream);
      source.connect(node);
      // Silent sink keeps the node in the render graph without playing the radio audio.
      const sink = ctx.createGain();
      sink.gain.value = 0;
      node.connect(sink);
      sink.connect(ctx.destination);
      this.mic = stream;
      this.micSource = source;
      this.sink = sink;
      this.decoder = node;
      node.port.postMessage({ type: "config", micGranted: true });
      return { ok: true };
    } catch (e) {
      for (const t of stream.getTracks()) t.stop();
      return this.audioFault(e);
    }
  }

  /** Transmit frame bytes. The encoder starts on the next 128-sample quantum (Req 1.4). */
  tx(bytes: Uint8Array): Promise<TxOutcome> {
    const encoder = this.encoder;
    if (!encoder) return Promise.reject(new Error("Modem transmitter is not initialised."));
    this.pendingTx?.("aborted");
    return new Promise<TxOutcome>((resolve) => {
      this.pendingTx = resolve;
      this.decoder?.port.postMessage({ type: "config", emitting: true });
      encoder.port.postMessage({ type: "tx", bytes });
    });
  }

  /** Zero the output from the next quantum (Req 23.7). */
  abort(): void {
    this.encoder?.port.postMessage({ type: "abort" });
    this.finishTx("aborted");
  }

  /** Stop the microphone and decoder; the encoder stays available. */
  stopRx(): void {
    this.decoder?.port.postMessage({ type: "config", micGranted: false });
    this.decoder?.disconnect();
    this.micSource?.disconnect();
    this.sink?.disconnect();
    for (const t of this.mic?.getTracks() ?? []) t.stop();
    this.decoder = this.mic = this.micSource = this.sink = null;
  }

  async close(): Promise<void> {
    this.abort();
    this.stopRx();
    this.encoder?.disconnect();
    this.encoder = null;
    const ctx = this.ctx;
    this.ctx = null;
    await ctx?.close();
  }

  private async ensureContext(): Promise<AudioContextLike> {
    if (!this.ctx) {
      this.ctx = this.deps.createContext(); // native sample rate: no sampleRate option
    }
    await this.ctx.resume();
    return this.ctx;
  }

  private audioFault(e: unknown): ModemFailure {
    this.fault = { ok: false, reason: "AUDIO_FAULT", detail: errorText(e) };
    return this.fault;
  }

  private finishTx(outcome: TxOutcome): void {
    const done = this.pendingTx;
    this.pendingTx = null;
    if (done) {
      this.decoder?.port.postMessage({ type: "config", emitting: false });
      done(outcome);
    }
  }

  private onEncoderMessage(msg: { type: string }): void {
    if (msg.type === "done") this.finishTx("done");
    else if (msg.type === "aborted") this.finishTx("aborted");
  }

  private onDecoderMessage(msg: DemodEvent | { type: "channel"; state: ChannelState }): void {
    if (msg.type === "frame") this.listeners.onFrame?.(msg.bytes);
    else if (msg.type === "discard") this.listeners.onDiscard?.(msg.reason);
    else if (msg.type === "channel") this.listeners.onChannel?.(msg.state);
  }
}
