import { MARK_HZ, SPACE_HZ } from "./nrzi-hdlc";

export const CAD_WINDOW_MS = 20;
export const DEFAULT_QUIET_PERIOD_MS = 2000;
export const RMS_BUSY_FACTOR = 3;
export const TONE_BUSY_FACTOR = 6;
export const DEFAULT_FLOOR_ALPHA = 0.1;
/** Lower bounds so a digitally silent input does not make the floor zero. */
export const MIN_RMS_FLOOR = 1e-4;
export const MIN_TONE_FLOOR = 1e-8;

export type ChannelState = "quiet" | "busy" | "unavailable";

export interface ChannelActivityOptions {
  quietPeriodMs?: number;
  floorAlpha?: number;
}

/**
 * Channel Activity Detector (Req 13.17, 13.24, 23.3, 23.4, 32.10). Plain class so Node
 * can test it; the decoder worklet feeds it each render quantum through `push`.
 * Time is derived from the sample count, so there is no clock dependency.
 */
export class ChannelActivityDetector {
  private readonly windowSize: number;
  private readonly quietPeriodMs: number;
  private readonly alpha: number;
  private readonly buffer: Float32Array;
  private filled = 0;
  private readonly coeffs: [number, number];

  private rmsFloor = 0;
  private toneFloor = 0;
  private floorSeeded = false;
  private busy = false;
  private quietMs = 0;
  private micGranted = false;
  private emitting = false;

  constructor(
    private readonly sampleRate: number,
    options: ChannelActivityOptions = {},
  ) {
    this.windowSize = Math.max(1, Math.round((CAD_WINDOW_MS / 1000) * sampleRate));
    this.quietPeriodMs = options.quietPeriodMs ?? DEFAULT_QUIET_PERIOD_MS;
    this.alpha = options.floorAlpha ?? DEFAULT_FLOOR_ALPHA;
    this.buffer = new Float32Array(this.windowSize);
    this.coeffs = [
      2 * Math.cos((2 * Math.PI * MARK_HZ) / sampleRate),
      2 * Math.cos((2 * Math.PI * SPACE_HZ) / sampleRate),
    ];
  }

  setMicrophoneGranted(granted: boolean): void {
    if (granted !== this.micGranted) this.resetRun();
    this.micGranted = granted;
  }

  /** True while the app itself is emitting audio, which makes the detector unavailable. */
  setEmitting(emitting: boolean): void {
    if (emitting !== this.emitting) this.resetRun();
    this.emitting = emitting;
  }

  get available(): boolean {
    return this.micGranted && !this.emitting;
  }

  get state(): ChannelState {
    if (!this.available) return "unavailable";
    return this.busy ? "busy" : "quiet";
  }

  /** Milliseconds of continuous quiet windows (0 while busy or unavailable). */
  get quietForMs(): number {
    return this.available ? this.quietMs : 0;
  }

  get noiseFloor(): { rms: number; tone: number } {
    return { rms: this.rmsFloor, tone: this.toneFloor };
  }

  /** Feed audio samples; returns the state after the last complete 20 ms window. */
  push(samples: Float32Array): ChannelState {
    if (!this.available) {
      this.filled = 0;
      return "unavailable";
    }
    let i = 0;
    while (i < samples.length) {
      const n = Math.min(this.windowSize - this.filled, samples.length - i);
      this.buffer.set(samples.subarray(i, i + n), this.filled);
      this.filled += n;
      i += n;
      if (this.filled === this.windowSize) {
        this.filled = 0;
        this.processWindow();
      }
    }
    return this.state;
  }

  private resetRun(): void {
    this.filled = 0;
    this.busy = false;
    this.quietMs = 0;
  }

  private processWindow(): void {
    const n = this.windowSize;
    let sumSq = 0;
    let s1a = 0, s2a = 0, s1b = 0, s2b = 0;
    const [ca, cb] = this.coeffs;
    for (let k = 0; k < n; k++) {
      const x = this.buffer[k];
      sumSq += x * x;
      const sa = x + ca * s1a - s2a;
      s2a = s1a;
      s1a = sa;
      const sb = x + cb * s1b - s2b;
      s2b = s1b;
      s1b = sb;
    }
    const rms = Math.sqrt(sumSq / n);
    const power = (a1: number, a2: number, c: number) => a1 * a1 + a2 * a2 - c * a1 * a2;
    // Normalised so a pure tone of amplitude A gives about A^2 / 2 per tone.
    const tone =
      (2 * (power(s1a, s2a, ca) + power(s1b, s2b, cb))) / (n * n);

    if (!this.floorSeeded) {
      this.rmsFloor = rms;
      this.toneFloor = tone;
      this.floorSeeded = true;
    }
    const rmsRef = Math.max(this.rmsFloor, MIN_RMS_FLOOR);
    const toneRef = Math.max(this.toneFloor, MIN_TONE_FLOOR);
    const loud = rms > rmsRef * RMS_BUSY_FACTOR || tone > toneRef * TONE_BUSY_FACTOR;

    if (loud) {
      this.busy = true;
      this.quietMs = 0;
      return;
    }
    // Quiet window: update the exponential noise floor and the quiet run.
    this.rmsFloor += this.alpha * (rms - this.rmsFloor);
    this.toneFloor += this.alpha * (tone - this.toneFloor);
    this.quietMs += CAD_WINDOW_MS;
    if (this.busy && this.quietMs >= this.quietPeriodMs) this.busy = false;
  }
}
