import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  ChannelActivityDetector,
  CAD_WINDOW_MS,
  MIN_RMS_FLOOR,
  RMS_TRACK_MS,
  WARMUP_MS,
} from "../../src/modem/channel-activity";
import { AfskModulator, RENDER_QUANTUM } from "../../src/modem/modulator";

const SR = 48000;
const MS = SR / 1000;

function noise(ms: number, amp: number, seed = 1): Float32Array {
  const out = new Float32Array(ms * MS);
  let s = seed;
  for (let i = 0; i < out.length; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    out[i] = (s / 0xffffffff - 0.5) * 2 * amp;
  }
  return out;
}

function tone(ms: number, hz: number, amp: number): Float32Array {
  const out = new Float32Array(ms * MS);
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / SR);
  return out;
}

/** Granted detector with 600 ms of hiss pushed, which is past the 500 ms warm-up (cad-busy-latch 2.1). */
function ready(quietPeriodMs = 2000) {
  const d = new ChannelActivityDetector(SR, { quietPeriodMs });
  d.setMicrophoneGranted(true);
  d.push(noise(WARMUP_MS + 100, 0.01));
  return d;
}

describe("ChannelActivityDetector", () => {
  it("is unavailable without microphone permission", () => {
    const d = new ChannelActivityDetector(SR);
    expect(d.state).toBe("unavailable");
    expect(d.push(tone(100, 1200, 0.5))).toBe("unavailable");
  });

  it("is unavailable while the app is emitting audio", () => {
    const d = ready();
    d.setEmitting(true);
    expect(d.state).toBe("unavailable");
    d.setEmitting(false);
    expect(d.state).toBe("quiet");
  });

  it("stays quiet on steady background noise", () => {
    const d = ready();
    expect(d.push(noise(1000, 0.01, 7))).toBe("quiet");
  });

  it("reports busy on a broadband level above 3x the floor", () => {
    const d = ready();
    expect(d.push(noise(100, 0.05, 3))).toBe("busy");
  });

  it("reports busy on a 1200 Hz or 2200 Hz tone", () => {
    for (const hz of [1200, 2200]) {
      const d = ready();
      expect(d.push(tone(100, hz, 0.1))).toBe("busy");
    }
  });

  it("stays busy until quiet for the quiet period", () => {
    const d = ready(500);
    d.push(tone(100, 1200, 0.3));
    expect(d.state).toBe("busy");
    expect(d.push(noise(400, 0.01, 5))).toBe("busy");
    expect(d.push(noise(200, 0.01, 6))).toBe("quiet");
  });

  it("restarts the quiet period when activity returns", () => {
    const d = ready(500);
    d.push(tone(100, 2200, 0.3));
    d.push(noise(400, 0.01, 5));
    d.push(tone(40, 2200, 0.3));
    expect(d.push(noise(400, 0.01, 6))).toBe("busy");
    expect(d.push(noise(200, 0.01, 8))).toBe("quiet");
  });

  it("does not raise the floor within the tracking span", () => {
    const d = ready();
    const before = d.noiseFloor.rms;
    d.push(tone(500, 1200, 0.5));
    expect(d.noiseFloor.rms).toBeCloseTo(before, 10);
  });

  it("raises the floor after the tracking span under steady noise", () => {
    const d = ready(500);
    const before = d.noiseFloor.rms;
    // Louder hiss for longer than RMS_TRACK_MS plus the quiet period replaces every ring entry.
    d.push(noise(RMS_TRACK_MS + 1000, 0.05, 11));
    expect(d.noiseFloor.rms).toBeGreaterThan(before * 3);
    expect(d.state).toBe("quiet");
  });

  it("reports quietForMs 0 during warm-up and counts afterwards", () => {
    const d = new ChannelActivityDetector(SR);
    d.setMicrophoneGranted(true);
    for (let t = 0; t < WARMUP_MS; t += CAD_WINDOW_MS) {
      expect(d.push(noise(CAD_WINDOW_MS, 0.01, 20 + t))).toBe("quiet");
      expect(d.quietForMs).toBe(0);
    }
    d.push(noise(100, 0.01, 21));
    expect(d.quietForMs).toBeGreaterThan(0);
  });

  it("reports busy for a tone during warm-up", () => {
    const d = new ChannelActivityDetector(SR);
    d.setMicrophoneGranted(true);
    expect(d.push(tone(100, 1200, 0.3))).toBe("busy");
  });

  it("is not pinned to the minimum floor by leading zeros", () => {
    const d = new ChannelActivityDetector(SR, { quietPeriodMs: 500 });
    d.setMicrophoneGranted(true);
    d.push(new Float32Array(100 * MS));
    d.push(noise(1000, 0.01, 31));
    expect(d.noiseFloor.rms).toBeGreaterThan(MIN_RMS_FLOOR * 10);
    expect(d.state).toBe("quiet");
  });

  it("restarts the warm-up when the microphone is granted again", () => {
    const d = ready();
    d.setMicrophoneGranted(false);
    d.setMicrophoneGranted(true);
    d.push(noise(300, 0.05, 41));
    expect(d.quietForMs).toBe(0);
    d.push(noise(300, 0.05, 42));
    // The floor is reseeded from the new, louder level, so it is not busy against the old floor.
    expect(d.noiseFloor.rms).toBeGreaterThan(0.02);
    expect(d.state).toBe("quiet");
  });

  it("keeps the floor and skips warm-up across setEmitting", () => {
    const d = ready();
    const before = d.noiseFloor.rms;
    d.setEmitting(true);
    d.push(noise(1000, 0.05, 51));
    d.setEmitting(false);
    expect(d.noiseFloor.rms).toBe(before);
    d.push(noise(40, 0.01, 52));
    expect(d.quietForMs).toBe(40);
  });

  it("handles quanta that do not align with 20 ms windows", () => {
    const d = ready();
    const t = tone(100, 1200, 0.3);
    for (let i = 0; i < t.length; i += 128) d.push(t.subarray(i, i + 128));
    expect(d.state).toBe("busy");
  });
});

// --- cad-busy-latch: bug condition exploration (written, not run, at the user's request) ---

const LATCH_QUIET_PERIOD_MS = 500;
/** Expected bound: floor tracking span + quiet period + 1 s. */
const LATCH_BOUND_MS = RMS_TRACK_MS + LATCH_QUIET_PERIOD_MS + 1000;

function zerosAt(sr: number, ms: number): Float32Array {
  return new Float32Array(Math.round((ms * sr) / 1000));
}

function hissAt(sr: number, ms: number, amp: number, seed: number): Float32Array {
  const out = new Float32Array(Math.round((ms * sr) / 1000));
  let s = seed >>> 0;
  for (let i = 0; i < out.length; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    out[i] = (s / 0xffffffff - 0.5) * 2 * amp;
  }
  return out;
}

/** Pushes `samples` in quanta of `quantum` samples and returns the state after each push. */
function pushInQuanta(d: ChannelActivityDetector, samples: Float32Array, quantum: number): string[] {
  const states: string[] = [];
  for (let i = 0; i < samples.length; i += quantum) {
    states.push(d.push(samples.subarray(i, Math.min(i + quantum, samples.length))));
  }
  return states;
}

describe("ChannelActivityDetector busy latch", () => {
  const rateArb = fc.constantFrom(16000, 44100, 48000);
  const quantumArb = fc.integer({ min: 64, max: 512 });
  const seedArb = fc.integer({ min: 1, max: 0x7fffffff });

  it("Feature: cad-busy-latch, Property 1: Detector does not latch busy on steady noise (silent start)", () => {
    // Validates: Requirements 1.1, 2.1
    fc.assert(
      fc.property(
        rateArb,
        quantumArb,
        fc.integer({ min: 20, max: 400 }),
        fc.double({ min: 0.002, max: 0.5, noNaN: true }),
        seedArb,
        (sr, quantum, silenceMs, amp, seed) => {
          const d = new ChannelActivityDetector(sr, { quietPeriodMs: LATCH_QUIET_PERIOD_MS });
          d.setMicrophoneGranted(true);
          pushInQuanta(d, zerosAt(sr, silenceMs), quantum);
          pushInQuanta(d, hissAt(sr, LATCH_BOUND_MS, amp, seed), quantum);
          expect(d.state).toBe("quiet");
          const after = pushInQuanta(d, hissAt(sr, 1000, amp, seed + 1), quantum);
          expect(after.every((s) => s === "quiet")).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("Feature: cad-busy-latch, Property 1: Detector does not latch busy on steady noise (noise step)", () => {
    // Validates: Requirements 1.2, 2.2
    fc.assert(
      fc.property(
        rateArb,
        quantumArb,
        fc.double({ min: 0.002, max: 0.02, noNaN: true }),
        fc.double({ min: 3, max: 25, noNaN: true }),
        seedArb,
        (sr, quantum, amp, ratio, seed) => {
          const d = new ChannelActivityDetector(sr, { quietPeriodMs: LATCH_QUIET_PERIOD_MS });
          d.setMicrophoneGranted(true);
          pushInQuanta(d, hissAt(sr, 1000, amp, seed), quantum);
          const stepAmp = Math.min(0.5, amp * ratio);
          pushInQuanta(d, hissAt(sr, LATCH_BOUND_MS, stepAmp, seed + 1), quantum);
          expect(d.state).toBe("quiet");
          const after = pushInQuanta(d, hissAt(sr, 1000, stepAmp, seed + 2), quantum);
          expect(after.every((s) => s === "quiet")).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });
});

// --- cad-busy-latch: preservation (written, not run, at the user's request) ---

/** Renders each frame with the real modulator and concatenates them back to back. */
function afskAudio(sr: number, frames: Uint8Array[], amp: number): Float32Array {
  const parts: Float32Array[] = [];
  for (const bytes of frames) {
    const m = new AfskModulator(sr, amp);
    m.load(bytes);
    const total = m.length;
    const out = new Float32Array(total);
    for (let i = 0; i < total; i += RENDER_QUANTUM) {
      const q = new Float32Array(RENDER_QUANTUM);
      m.render(q);
      out.set(q.subarray(0, Math.min(RENDER_QUANTUM, total - i)), i);
    }
    parts.push(out);
  }
  const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}

function mixed(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(Math.max(a.length, b.length));
  for (let i = 0; i < out.length; i++) out[i] = (a[i] ?? 0) + (b[i] ?? 0);
  return out;
}

/**
 * Pushes `signal` in render quanta and returns true when every state reported
 * after a quantum lying inside [fromSample, toSample] is `busy`.
 */
function busyThroughout(
  d: ChannelActivityDetector,
  signal: Float32Array,
  fromSample: number,
  toSample: number,
): boolean {
  let ok = true;
  for (let i = 0; i < signal.length; i += RENDER_QUANTUM) {
    const end = Math.min(i + RENDER_QUANTUM, signal.length);
    const state = d.push(signal.subarray(i, end));
    if (end >= fromSample && end <= toSample && state !== "busy") ok = false;
  }
  return ok;
}

describe("ChannelActivityDetector preservation", () => {
  const rateArb = fc.constantFrom(16000, 44100, 48000);
  const seedArb = fc.integer({ min: 1, max: 0x7fffffff });
  const frameArb = fc.uint8Array({ minLength: 31, maxLength: 286 });
  const maxFrameArb = fc.uint8Array({ minLength: 286, maxLength: 286 });
  const ONSET_GRACE_MS = 40;
  const HISS_LEAD_MS = 600;

  /** Granted detector that has seen 600 ms of hiss, so any warm-up has finished. */
  function warmDetector(sr: number, amp: number, seed: number): ChannelActivityDetector {
    const d = new ChannelActivityDetector(sr, { quietPeriodMs: 2000 });
    d.setMicrophoneGranted(true);
    pushInQuanta(d, hissAt(sr, HISS_LEAD_MS, amp, seed), RENDER_QUANTUM);
    return d;
  }

  it("Feature: cad-busy-latch, Property 2: Preservation of AFSK, speech, quiet period and availability (AFSK frame stays busy)", () => {
    // Validates: Requirements 3.1, 3.6
    fc.assert(
      fc.property(frameArb, rateArb, seedArb, (bytes, sr, seed) => {
        const d = warmDetector(sr, 0.01, seed);
        const audio = afskAudio(sr, [bytes], 0.5);
        const from = Math.round((ONSET_GRACE_MS * sr) / 1000);
        expect(busyThroughout(d, audio, from, audio.length)).toBe(true);
      }),
      { numRuns: 100 },
    );
  }, 60_000);

  it("Feature: cad-busy-latch, Property 2: Preservation of AFSK, speech, quiet period and availability (10 s AFSK stays busy)", () => {
    // Validates: Requirements 3.1
    // Five maximum-length frames (about 10 s each run); 100 runs is still affordable.
    fc.assert(
      fc.property(maxFrameArb, rateArb, seedArb, (bytes, sr, seed) => {
        const d = warmDetector(sr, 0.01, seed);
        const audio = afskAudio(sr, [bytes, bytes, bytes, bytes, bytes], 0.5);
        const from = Math.round((ONSET_GRACE_MS * sr) / 1000);
        expect(busyThroughout(d, audio, from, audio.length)).toBe(true);
      }),
      { numRuns: 100 },
    );
  }, 300_000);

  it("Feature: cad-busy-latch, Property 2: Preservation of AFSK, speech, quiet period and availability (AFSK over hiss at 10:1)", () => {
    // Validates: Requirements 3.2
    fc.assert(
      fc.property(
        frameArb,
        rateArb,
        seedArb,
        fc.double({ min: 0.005, max: 0.05, noNaN: true }),
        (bytes, sr, seed, hissAmp) => {
          const d = warmDetector(sr, hissAmp, seed);
          const tonePart = afskAudio(sr, [bytes], Math.min(0.9, hissAmp * 10));
          const audio = mixed(tonePart, hissAt(sr, (tonePart.length * 1000) / sr, hissAmp, seed + 1));
          const from = Math.round((ONSET_GRACE_MS * sr) / 1000);
          expect(busyThroughout(d, audio, from, tonePart.length)).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  }, 60_000);

  it("Feature: cad-busy-latch, Property 2: Preservation of AFSK, speech, quiet period and availability (tone during warm-up is busy)", () => {
    // Validates: Requirements 3.1, 3.2
    fc.assert(
      fc.property(
        rateArb,
        fc.constantFrom(1200, 2200),
        fc.integer({ min: 100, max: 400 }),
        fc.double({ min: 0.05, max: 0.8, noNaN: true }),
        (sr, hz, ms, amp) => {
          const d = new ChannelActivityDetector(sr, { quietPeriodMs: 2000 });
          d.setMicrophoneGranted(true);
          const t = new Float32Array(Math.round((ms * sr) / 1000));
          for (let i = 0; i < t.length; i++) t[i] = amp * Math.sin((2 * Math.PI * hz * i) / sr);
          const from = Math.round((ONSET_GRACE_MS * sr) / 1000);
          expect(busyThroughout(d, t, from, t.length)).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("Feature: cad-busy-latch, Property 2: Preservation of AFSK, speech, quiet period and availability (speech bursts report busy)", () => {
    // Validates: Requirements 3.3
    const burstArb = fc.record({
      burstMs: fc.integer({ min: 100, max: 500 }),
      pauseMs: fc.integer({ min: 300, max: 1500 }),
      amp: fc.double({ min: 0.2, max: 0.6, noNaN: true }),
    });
    fc.assert(
      fc.property(
        rateArb,
        seedArb,
        fc.double({ min: 0.002, max: 0.01, noNaN: true }),
        fc.array(burstArb, { minLength: 2, maxLength: 5 }),
        (sr, seed, hissAmp, bursts) => {
          const d = warmDetector(sr, hissAmp, seed);
          let n = 0;
          for (const b of bursts) {
            n++;
            const states = pushInQuanta(d, hissAt(sr, b.burstMs, b.amp, seed + 10 * n), RENDER_QUANTUM);
            expect(states[states.length - 1]).toBe("busy");
            pushInQuanta(d, hissAt(sr, b.pauseMs, hissAmp, seed + 10 * n + 1), RENDER_QUANTUM);
          }
        },
      ),
      { numRuns: 100 },
    );
  }, 60_000);

  it("Feature: cad-busy-latch, Property 2: Preservation of AFSK, speech, quiet period and availability (unavailable without microphone or while emitting)", () => {
    // Validates: Requirements 3.5, 3.6
    fc.assert(
      fc.property(
        rateArb,
        seedArb,
        fc.double({ min: 0.002, max: 0.5, noNaN: true }),
        fc.integer({ min: 20, max: 1000 }),
        (sr, seed, amp, ms) => {
          const sig = hissAt(sr, ms, amp, seed);
          const noMic = new ChannelActivityDetector(sr);
          expect(noMic.push(sig)).toBe("unavailable");
          expect(noMic.state).toBe("unavailable");

          const d = warmDetector(sr, 0.01, seed);
          d.setEmitting(true);
          expect(d.push(sig)).toBe("unavailable");
          expect(d.state).toBe("unavailable");
          d.setEmitting(false);
          expect(d.state).not.toBe("unavailable");
        },
      ),
      { numRuns: 100 },
    );
  });

  it("Feature: cad-busy-latch, Property 2: Preservation of AFSK, speech, quiet period and availability (API shape and quiet period after tone)", () => {
    // Validates: Requirements 3.4, 3.6
    fc.assert(
      fc.property(
        rateArb,
        seedArb,
        fc.integer({ min: 1, max: 512 }),
        fc.integer({ min: 300, max: 1000 }),
        (sr, seed, quantum, quietPeriodMs) => {
          const d = new ChannelActivityDetector(sr, { quietPeriodMs });
          d.setMicrophoneGranted(true);
          pushInQuanta(d, hissAt(sr, HISS_LEAD_MS, 0.01, seed), quantum);
          expect(d.state).toBe("quiet");
          expect(typeof d.quietForMs).toBe("number");
          expect(d.noiseFloor.rms).toBeGreaterThan(0);
          expect(d.noiseFloor.tone).toBeGreaterThanOrEqual(0);

          const t = new Float32Array(Math.round((100 * sr) / 1000));
          for (let i = 0; i < t.length; i++) t[i] = 0.3 * Math.sin((2 * Math.PI * 1200 * i) / sr);
          pushInQuanta(d, t, quantum);
          expect(d.state).toBe("busy");

          // Still busy before the quiet period has elapsed, quiet shortly after it.
          pushInQuanta(d, hissAt(sr, quietPeriodMs - 100, 0.01, seed + 1), quantum);
          expect(d.state).toBe("busy");
          pushInQuanta(d, hissAt(sr, 200, 0.01, seed + 2), quantum);
          expect(d.state).toBe("quiet");
        },
      ),
      { numRuns: 100 },
    );
  }, 60_000);
});

// --- cad-busy-latch: constant-envelope carrier clause (written, not run, at the user's request) ---

/** Gaussian hiss from the same LCG using Box-Muller, with standard deviation `sigma`. */
function gaussianHiss(ms: number, sigma: number, seed: number): Float32Array {
  const out = new Float32Array(ms * MS);
  let s = seed >>> 0;
  const next = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s + 1) / 0x100000001;
  };
  for (let i = 0; i < out.length; i++) {
    out[i] = sigma * Math.sqrt(-2 * Math.log(next())) * Math.cos(2 * Math.PI * next());
  }
  return out;
}

describe("ChannelActivityDetector carrier clause", () => {
  const AFSK_AMP = 0.5;
  const AFSK_RMS = AFSK_AMP / Math.SQRT2;

  it("keeps AFSK busy after the floor has adapted to the frame", () => {
    const bytes = Uint8Array.from({ length: 286 }, (_, i) => (i * 73 + 41) & 0xff);
    const audio = afskAudio(SR, [bytes, bytes, bytes], AFSK_AMP);
    expect(audio.length / MS).toBeGreaterThan(RMS_TRACK_MS + 1000);
    const d = ready();
    const before = d.noiseFloor.rms;
    const from = 40 * MS;
    expect(busyThroughout(d, audio, from, audio.length)).toBe(true);
    // The floor has risen to the AFSK level, so only the carrier test can be holding busy.
    expect(d.noiseFloor.rms).toBeGreaterThan(before * 3);
  });

  it("does not treat uniform hiss at the AFSK RMS as a carrier", () => {
    const d = ready(500);
    // Uniform noise of amplitude a has RMS a / sqrt(3).
    d.push(noise(RMS_TRACK_MS + 1500, AFSK_RMS * Math.sqrt(3), 61));
    expect(d.noiseFloor.rms).toBeGreaterThan(0.1);
    expect(d.state).toBe("quiet");
  });

  it("does not treat Gaussian hiss at the AFSK RMS as a carrier", () => {
    const d = ready(500);
    d.push(gaussianHiss(RMS_TRACK_MS + 1500, AFSK_RMS, 71));
    expect(d.noiseFloor.rms).toBeGreaterThan(0.1);
    expect(d.state).toBe("quiet");
  });
});