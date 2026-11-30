import { MARK_HZ, SPACE_HZ } from "./nrzi-hdlc";

export const CAD_WINDOW_MS = 20;
export const DEFAULT_QUIET_PERIOD_MS = 2000;
export const RMS_BUSY_FACTOR = 3;
/** Warm-up after the microphone is granted: the floor is seeded from this much audio (cad-busy-latch 2.1). */
export const WARMUP_MS = 500;
/** Span of recent window RMS values whose minimum is the noise floor (cad-busy-latch 2.2). */
export const RMS_TRACK_MS = 3000;
/**
 * The floor is this percentile of the ring, not its minimum. A single quiet window (a dropout, a
 * trough of slow level wander, a lull in low-frequency room noise) would otherwise set a floor so
 * low that ordinary 20 ms windows exceed 3 times it, and each such window restarts the quiet period.
 */
export const RMS_FLOOR_PERCENTILE = 0.2;
/** A window is AFSK-like when at least this share of its power is at 1200 Hz plus 2200 Hz (cad-busy-latch 2.3). */
export const TONE_FRACTION_BUSY = 0.25;
/**
 * Constant-envelope carrier test (cad-busy-latch 3.1). Random-data AFSK spreads its power
 * over roughly 1 to 2.5 kHz, so only about 4 % of a window sits in the two tone bins and the
 * tone fraction alone would drop out of busy once the floor has adapted to a long frame. A
 * window whose peak is at most this multiple of its RMS (a sine is 1.41, uniform noise 1.73,
 * Gaussian hiss 3 or more) and whose zero-crossing rate lies in the AFSK range is a carrier.
 */
export const CARRIER_MAX_CREST = 1.6;
export const CARRIER_MIN_HZ = 1100;
export const CARRIER_MAX_HZ = 2300;
/** Lower bound so a digitally silent input does not make the floor zero. */
export const MIN_RMS_FLOOR = 1e-4;
/** Percentile of the warm-up window RMS values used to seed the floor (robust to leading zero windows). */
const WARMUP_SEED_PERCENTILE = 0.25;

export type ChannelState = "quiet" | "busy" | "unavailable";

export interface ChannelActivityOptions {
  quietPeriodMs?: number;
  /** Kept for compatibility. The floor is now a minimum over `RMS_TRACK_MS`, so this is not used. */
  floorAlpha?: number;
}

/**
 * Channel Activity Detector (Req 13.17, 13.24, 23.3, 23.4, 32.10). Plain class so Node
 * can test it; the decoder worklet feeds it each render quantum through `push`.
 * Time is derived from the sample count, so there is no clock dependency.
 *
 * The RMS floor is the `RMS_FLOOR_PERCENTILE` window RMS of the last `RMS_TRACK_MS`, updated on every window,
 * so steady noise can never latch the state to busy for longer than the span plus the quiet
 * period (cad-busy-latch 2.1, 2.2). AFSK is recognised from the window itself, not from the
 * floor, so it stays busy however far the floor has risen (cad-busy-latch 2.3, 3.1, 3.2).
 */
export class ChannelActivityDetector {
  private readonly windowSize: number;
  private readonly quietPeriodMs: number;
  private readonly buffer: Float32Array;
  private filled = 0;
  private readonly coeffs: [number, number];
  /** Zero-crossing count that corresponds to `CARRIER_MIN_HZ` and `CARRIER_MAX_HZ` in one window. */
  private readonly carrierMinCrossings: number;
  private readonly carrierMaxCrossings: number;

  // Warm-up buffers and floor-tracking rings, all allocated once.
  private readonly warmRms: Float64Array;
  private readonly warmTone: Float64Array;
  private warmCount = 0;
  private warming = true;
  private readonly rmsRing: Float64Array;
  private readonly toneRing: Float64Array;
  private readonly scratch: Float64Array;
  private ringPos = 0;

  private rmsFloor = MIN_RMS_FLOOR;
  private toneFloor = 0;
  private busy = false;
  private quietMs = 0;
  /** The previous window was above `RMS_BUSY_FACTOR` times the floor. */
  private prevHigh = false;
  private micGranted = false;
  private emitting = false;

  constructor(
    private readonly sampleRate: number,
    options: ChannelActivityOptions = {},
  ) {
    this.windowSize = Math.max(1, Math.round((CAD_WINDOW_MS / 1000) * sampleRate));
    this.quietPeriodMs = options.quietPeriodMs ?? DEFAULT_QUIET_PERIOD_MS;
    this.buffer = new Float32Array(this.windowSize);
    this.coeffs = [
      2 * Math.cos((2 * Math.PI * MARK_HZ) / sampleRate),
      2 * Math.cos((2 * Math.PI * SPACE_HZ) / sampleRate),
    ];
    // A carrier at f Hz crosses zero 2 * f times per second.
    const windowSeconds = this.windowSize / sampleRate;
    this.carrierMinCrossings = 2 * CARRIER_MIN_HZ * windowSeconds;
    this.carrierMaxCrossings = 2 * CARRIER_MAX_HZ * windowSeconds;
    const warmWindows = Math.max(1, Math.round(WARMUP_MS / CAD_WINDOW_MS));
    const ringWindows = Math.max(1, Math.round(RMS_TRACK_MS / CAD_WINDOW_MS));
    this.warmRms = new Float64Array(warmWindows);
    this.warmTone = new Float64Array(warmWindows);
    this.rmsRing = new Float64Array(ringWindows);
    this.toneRing = new Float64Array(ringWindows);
    this.scratch = new Float64Array(ringWindows);
  }

  setMicrophoneGranted(granted: boolean): void {
    if (granted !== this.micGranted) {
      this.resetRun();
      // Restart the warm-up whenever the microphone is granted again (cad-busy-latch 2.1).
      if (granted) this.startWarmup();
    }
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
    this.prevHigh = false;
  }

  private startWarmup(): void {
    this.warming = true;
    this.warmCount = 0;
    this.ringPos = 0;
    this.rmsFloor = MIN_RMS_FLOOR;
    this.toneFloor = 0;
  }

  /** Seeds both rings from the 25th percentile of the warm-up windows. */
  private finishWarmup(): void {
    this.warmRms.sort();
    this.warmTone.sort();
    const idx = Math.floor(WARMUP_SEED_PERCENTILE * (this.warmRms.length - 1));
    const rmsSeed = this.warmRms[idx];
    const toneSeed = this.warmTone[idx];
    this.rmsRing.fill(rmsSeed);
    this.toneRing.fill(toneSeed);
    this.ringPos = 0;
    this.rmsFloor = Math.max(rmsSeed, MIN_RMS_FLOOR);
    this.toneFloor = toneSeed;
    this.warming = false;
  }

  /** Value at `RMS_FLOOR_PERCENTILE` of a ring, using the preallocated scratch buffer (no allocation). */
  private ringPercentile(ring: Float64Array): number {
    this.scratch.set(ring);
    this.scratch.sort();
    return this.scratch[Math.floor(RMS_FLOOR_PERCENTILE * (ring.length - 1))];
  }

  private processWindow(): void {
    const n = this.windowSize;
    let sumSq = 0;
    let peak = 0;
    let crossings = 0;
    let prevNeg = this.buffer[0] < 0;
    let s1a = 0, s2a = 0, s1b = 0, s2b = 0;
    const [ca, cb] = this.coeffs;
    for (let k = 0; k < n; k++) {
      const x = this.buffer[k];
      sumSq += x * x;
      const ax = x < 0 ? -x : x;
      if (ax > peak) peak = ax;
      const neg = x < 0;
      if (neg !== prevNeg) crossings++;
      prevNeg = neg;
      const sa = x + ca * s1a - s2a;
      s2a = s1a;
      s1a = sa;
      const sb = x + cb * s1b - s2b;
      s2b = s1b;
      s1b = sb;
    }
    const power = sumSq / n;
    const rms = Math.sqrt(power);
    const pw = (a1: number, a2: number, c: number) => a1 * a1 + a2 * a2 - c * a1 * a2;
    // Normalised so a pure tone of amplitude A gives about A^2 / 2 per tone.
    const tone = (2 * (pw(s1a, s2a, ca) + pw(s1b, s2b, cb))) / (n * n);

    // AFSK present in this window, decided from the window alone (cad-busy-latch 2.3, 3.1, 3.2).
    const afsk =
      rms > MIN_RMS_FLOOR &&
      (tone >= TONE_FRACTION_BUSY * power ||
        (peak <= CARRIER_MAX_CREST * rms &&
          crossings >= this.carrierMinCrossings &&
          crossings <= this.carrierMaxCrossings));

    if (this.warming) {
      // Warm-up: only AFSK decides busy and quiet time is not counted.
      this.warmRms[this.warmCount] = rms;
      this.warmTone[this.warmCount] = tone;
      this.warmCount++;
      this.busy = afsk;
      this.quietMs = 0;
      if (this.warmCount >= this.warmRms.length) this.finishWarmup();
      return;
    }

    // Minimum statistics: the floor is the quietest window of the last RMS_TRACK_MS.
    this.rmsRing[this.ringPos] = rms;
    this.toneRing[this.ringPos] = tone;
    this.ringPos = (this.ringPos + 1) % this.rmsRing.length;
    this.rmsFloor = Math.max(this.ringPercentile(this.rmsRing), MIN_RMS_FLOOR);
    this.toneFloor = this.ringPercentile(this.toneRing);

    // An isolated over-threshold window (a click, a window-to-window RMS excursion of low-frequency
    // noise) is ignored; the level rule needs two consecutive windows. AFSK is immediate.
    const high = rms > this.rmsFloor * RMS_BUSY_FACTOR;
    const loud = (high && this.prevHigh) || afsk;
    this.prevHigh = high;
    if (loud) {
      this.busy = true;
      this.quietMs = 0;
      return;
    }
    this.quietMs += CAD_WINDOW_MS;
    if (this.busy && this.quietMs >= this.quietPeriodMs) this.busy = false;
  }
}
