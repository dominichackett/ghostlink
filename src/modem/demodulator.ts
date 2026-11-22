import { MAX_FRAME_LEN } from "../protocol/constants";
import { parseFrame, type FrameRejectionReason } from "../protocol/frame";
import { BAUD, HDLC_FLAG, MARK_HZ, SPACE_HZ, STUFF_RUN, hdlcDestuff, stuffBytes } from "./nrzi-hdlc";

/** Why a candidate was dropped: a `parseFrame` rejection or a framing failure. */
export type DiscardReason = FrameRejectionReason | "abort" | "bit_stuffing" | "alignment";

export type DemodEvent = { type: "frame"; bytes: Uint8Array } | { type: "discard"; reason: DiscardReason };

/** PLL inertia: fraction of the phase kept on a tone transition (Req 2.2). */
export const PLL_INERTIA_LOCKED = 0.74;
export const PLL_INERTIA_SEARCHING = 0.5;

const TWO_PI = 2 * Math.PI;
const PLL_RANGE = 2 ** 32; // 32-bit phase counter
const PLL_HALF = 2 ** 31;
/** Seven consecutive 1-bits are an abort or idle line (design: frame loss). */
const ABORT_RUN = STUFF_RUN + 2;
/** Longest stuffed frame plus slack for flags; beyond this the candidate is dropped. */
const MAX_CANDIDATE_BITS = Math.ceil(MAX_FRAME_LEN * 8 * (STUFF_RUN + 1) / STUFF_RUN) + 32;
/** Mark and space energy below this means digital silence: the tone is held. */
const SILENCE_ENERGY = 1e-12;

/**
 * Bell 202 AFSK demodulator (Req 2.2-2.5, 3.6, 3.13, 3.14, 3.17, 3.25). Plain class so Node
 * can test it; the AudioWorklet calls `process` once per quantum and forwards the events.
 *
 * Pipeline: quadrature mix at 1200 and 2200 Hz, sliding-window integration over
 * `round(sampleRate/1200)` samples, discriminator `|mark|^2 - |space|^2`, digital PLL bit
 * clock sampled at mid-bit, NRZI decode, `0x7E` flag search, de-stuffing, then `parseFrame`.
 */
export class AfskDemodulator {
  private readonly window: number;
  private readonly bufMarkI: Float64Array;
  private readonly bufMarkQ: Float64Array;
  private readonly bufSpaceI: Float64Array;
  private readonly bufSpaceQ: Float64Array;
  private sumMarkI = 0;
  private sumMarkQ = 0;
  private sumSpaceI = 0;
  private sumSpaceQ = 0;
  private winPos = 0;
  private markPhase = 0;
  private spacePhase = 0;
  private readonly markInc: number;
  private readonly spaceInc: number;

  private readonly pllStep: number;
  private pll = 0;
  private lastRawTone = 1;
  private prevTone = 1; // tone sampled for the previous bit (NRZI reference)

  private shift = 0; // last 8 decoded bits, newest in bit 7
  private ones = 0;
  private inFrame = false;
  private afterFrame = false; // a candidate was just evaluated; the next empty flag ends the burst
  private bits: number[] = [];
  private events: DemodEvent[] = [];
  private samplesSinceReset = 0;

  constructor(readonly sampleRate: number) {
    this.window = Math.max(2, Math.round(sampleRate / BAUD));
    this.bufMarkI = new Float64Array(this.window);
    this.bufMarkQ = new Float64Array(this.window);
    this.bufSpaceI = new Float64Array(this.window);
    this.bufSpaceQ = new Float64Array(this.window);
    this.markInc = (TWO_PI * MARK_HZ) / sampleRate;
    this.spaceInc = (TWO_PI * SPACE_HZ) / sampleRate;
    this.pllStep = PLL_RANGE / (sampleRate / BAUD);
  }

  /** True while a frame is being collected (PLL uses the locked inertia). */
  get locked(): boolean {
    return this.inFrame;
  }

  /** Drop all state, including any partial frame. */
  reset(): void {
    this.bufMarkI.fill(0);
    this.bufMarkQ.fill(0);
    this.bufSpaceI.fill(0);
    this.bufSpaceQ.fill(0);
    this.sumMarkI = this.sumMarkQ = this.sumSpaceI = this.sumSpaceQ = 0;
    this.winPos = 0;
    this.markPhase = this.spacePhase = 0;
    this.pll = 0;
    this.lastRawTone = this.prevTone = 1;
    this.shift = 0;
    this.ones = 0;
    this.inFrame = false;
    this.afterFrame = false;
    this.bits = [];
    this.samplesSinceReset = 0;
  }

  /**
   * Feed one block of audio. Returns the events completed inside this block, so a valid
   * frame is reported by the call that contains its closing flag (Req 2.5).
   */
  process(samples: Float32Array): DemodEvent[] {
    this.events = [];
    const n = this.window;
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i];
      const mc = Math.cos(this.markPhase) * x;
      const ms = Math.sin(this.markPhase) * x;
      const sc = Math.cos(this.spacePhase) * x;
      const ss = Math.sin(this.spacePhase) * x;
      this.markPhase += this.markInc;
      if (this.markPhase >= TWO_PI) this.markPhase -= TWO_PI;
      this.spacePhase += this.spaceInc;
      if (this.spacePhase >= TWO_PI) this.spacePhase -= TWO_PI;

      const p = this.winPos;
      this.sumMarkI += mc - this.bufMarkI[p];
      this.sumMarkQ += ms - this.bufMarkQ[p];
      this.sumSpaceI += sc - this.bufSpaceI[p];
      this.sumSpaceQ += ss - this.bufSpaceQ[p];
      this.bufMarkI[p] = mc;
      this.bufMarkQ[p] = ms;
      this.bufSpaceI[p] = sc;
      this.bufSpaceQ[p] = ss;
      this.winPos = p + 1 === n ? 0 : p + 1;

      // Recompute the sums now and then so rounding error cannot accumulate.
      if (++this.samplesSinceReset >= 1 << 16) this.resync();

      const markE = this.sumMarkI * this.sumMarkI + this.sumMarkQ * this.sumMarkQ;
      const spaceE = this.sumSpaceI * this.sumSpaceI + this.sumSpaceQ * this.sumSpaceQ;
      let tone = this.lastRawTone;
      if (markE + spaceE > SILENCE_ENERGY) tone = markE - spaceE >= 0 ? 1 : 0;
      this.clock(tone);
    }
    const out = this.events;
    this.events = [];
    return out;
  }

  private resync(): void {
    this.samplesSinceReset = 0;
    let a = 0;
    let b = 0;
    let c = 0;
    let d = 0;
    for (let i = 0; i < this.window; i++) {
      a += this.bufMarkI[i];
      b += this.bufMarkQ[i];
      c += this.bufSpaceI[i];
      d += this.bufSpaceQ[i];
    }
    this.sumMarkI = a;
    this.sumMarkQ = b;
    this.sumSpaceI = c;
    this.sumSpaceQ = d;
  }

  /** Digital PLL: a tone change pulls the counter toward the bit boundary; a wrap samples the bit. */
  private clock(tone: number): void {
    if (tone !== this.lastRawTone) {
      this.pll *= this.inFrame ? PLL_INERTIA_LOCKED : PLL_INERTIA_SEARCHING;
      this.lastRawTone = tone;
    }
    this.pll += this.pllStep;
    if (this.pll >= PLL_HALF) {
      this.pll -= PLL_RANGE;
      this.onTone(tone);
    }
  }

  /** One sampled tone (mid-bit): NRZI decode and feed the framer. */
  private onTone(tone: number): void {
    const bit = tone === this.prevTone ? 1 : 0;
    this.prevTone = tone;
    this.shift = (this.shift >> 1) | (bit << 7);
    this.ones = bit === 1 ? this.ones + 1 : 0;

    if (!this.inFrame) {
      if (this.shift === HDLC_FLAG) this.startFrame();
      return;
    }
    this.bits.push(bit);
    if (this.shift === HDLC_FLAG) {
      this.closeFrame();
    } else if (this.ones >= ABORT_RUN) {
      // The run of 1-bits is idle line or an abort. Only content before it counts as a loss,
      // and less than one byte (such as ramp-down after a trailing flag) is never a frame.
      const hadContent = this.bits.length - ABORT_RUN >= 8;
      this.inFrame = false;
      this.bits = [];
      if (hadContent) this.discard("abort");
    } else if (this.bits.length > MAX_CANDIDATE_BITS) {
      this.inFrame = false;
      this.bits = [];
      this.discard("length");
    }
  }

  private startFrame(): void {
    this.inFrame = true;
    this.afterFrame = false;
    this.bits = [];
  }

  /** A flag ended the bits collected since the previous flag: evaluate them. */
  private closeFrame(): void {
    const raw = this.bits.slice(0, this.bits.length - 8); // drop the closing flag itself
    this.bits = []; // the closing flag may open the next frame
    if (raw.length === 0) {
      // Repeated leading flags keep the frame open. A repeated flag after a valid frame is
      // the trailing flag, so stop collecting: what follows is ramp-down noise or a preamble.
      if (this.afterFrame) {
        this.afterFrame = false;
        this.inFrame = false;
      }
      return;
    }
    // Only a valid frame arms the trailing-flag stop. A discarded candidate is often noise
    // that a spurious flag opened before a preamble; the flag that closed it is then the
    // first leading flag, and the next flag must keep the frame open (Req 2.7).
    this.afterFrame = false;
    const bytes = hdlcDestuff(raw);
    if (bytes === null) return this.discard("bit_stuffing");
    if (stuffBytes(bytes).length !== raw.length) return this.discard("alignment");
    const parsed = parseFrame(bytes, { mode: "decode" });
    if (parsed.ok) {
      this.afterFrame = true;
      this.events.push({ type: "frame", bytes });
    } else this.discard(parsed.reason);
  }

  private discard(reason: DiscardReason): void {
    this.events.push({ type: "discard", reason });
  }
}
