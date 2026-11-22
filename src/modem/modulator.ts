import { BAUD, MARK_HZ, SPACE_HZ, buildToneSequence } from "./nrzi-hdlc";

export const DEFAULT_AMPLITUDE = 0.8;
export const RAMP_MS = 5;
export const RENDER_QUANTUM = 128;

const TWO_PI = 2 * Math.PI;

/**
 * Bell 202 AFSK modulator (Req 1.1-1.3, 1.5). Plain class so Node can test it;
 * the AudioWorklet is a thin wrapper that calls `render` once per quantum.
 * One phase accumulator runs for the whole transmission, so the phase is
 * continuous across tone changes and render quanta.
 */
export class AfskModulator {
  private phase = 0;
  private bitPhase = 0; // samples elapsed within the current bit
  private tones: Uint8Array = new Uint8Array(0);
  private bitIndex = 0;
  private sampleIndex = 0;
  private totalSamples = 0;
  private active = false;
  private readonly samplesPerBit: number;
  private readonly rampSamples: number;
  private readonly increments: [number, number];

  constructor(
    private readonly sampleRate: number,
    private readonly amplitude = DEFAULT_AMPLITUDE,
  ) {
    this.samplesPerBit = sampleRate / BAUD;
    this.rampSamples = Math.max(1, Math.round((RAMP_MS / 1000) * sampleRate));
    // index by tone: 0 = space, 1 = mark
    this.increments = [(TWO_PI * SPACE_HZ) / sampleRate, (TWO_PI * MARK_HZ) / sampleRate];
  }

  /** Build the tone queue (preamble, flags, stuffed body, NRZI) and start at the next render. */
  load(frameBytes: Uint8Array): void {
    this.tones = buildToneSequence(frameBytes);
    this.totalSamples = Math.ceil(this.tones.length * this.samplesPerBit);
    this.bitIndex = 0;
    this.bitPhase = 0;
    this.sampleIndex = 0;
    this.phase = 0;
    this.active = true;
  }

  /** Total samples the loaded frame will produce (0 when nothing is loaded). */
  get length(): number {
    return this.active ? this.totalSamples : 0;
  }

  get isActive(): boolean {
    return this.active;
  }

  /** Zero the output from the next quantum (Req 23.7). */
  abort(): void {
    this.active = false;
    this.tones = new Uint8Array(0);
  }

  /**
   * Fill one quantum. Returns true while more samples remain after this call,
   * false when the transmission has finished or nothing is loaded.
   */
  render(out: Float32Array): boolean {
    const n = out.length;
    if (!this.active) {
      out.fill(0);
      return false;
    }
    for (let i = 0; i < n; i++) {
      if (this.sampleIndex >= this.totalSamples) {
        out.fill(0, i);
        this.active = false;
        return false;
      }
      const tone = this.tones[Math.min(this.bitIndex, this.tones.length - 1)];
      let gain = 1;
      if (this.sampleIndex < this.rampSamples) {
        gain = 0.5 * (1 - Math.cos((Math.PI * this.sampleIndex) / this.rampSamples));
      }
      const fromEnd = this.totalSamples - 1 - this.sampleIndex;
      if (fromEnd < this.rampSamples) {
        gain = Math.min(gain, 0.5 * (1 - Math.cos((Math.PI * fromEnd) / this.rampSamples)));
      }
      out[i] = this.amplitude * gain * Math.sin(this.phase);

      this.phase += this.increments[tone];
      if (this.phase >= TWO_PI) this.phase -= TWO_PI;

      this.sampleIndex++;
      this.bitPhase += 1;
      if (this.bitPhase >= this.samplesPerBit) {
        this.bitPhase -= this.samplesPerBit;
        this.bitIndex++;
      }
    }
    if (this.sampleIndex >= this.totalSamples) {
      this.active = false;
      return false;
    }
    return true;
  }
}
