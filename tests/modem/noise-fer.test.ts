import { describe, expect, it } from "vitest";
import { AfskDemodulator } from "../../src/modem/demodulator";
import { AfskModulator, RENDER_QUANTUM } from "../../src/modem/modulator";
import { encodeFrame } from "../../src/protocol/frame";
import { StatusCode } from "../../src/protocol/types";

// Seeded PRNG (mulberry32) and Box-Muller for repeatable white Gaussian noise.
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rand: () => number): number {
  const u = Math.max(rand(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

function modulate(bytes: Uint8Array, sr: number): Float32Array {
  const m = new AfskModulator(sr);
  m.load(bytes);
  const chunks: Float32Array[] = [];
  let more = true;
  while (more) {
    const q = new Float32Array(RENDER_QUANTUM);
    more = m.render(q);
    chunks.push(q);
  }
  const out = new Float32Array(chunks.length * RENDER_QUANTUM);
  chunks.forEach((c, i) => out.set(c, i * RENDER_QUANTUM));
  return out;
}

function runFer(sr: number, frames: number, snrDb: number, seed: number) {
  const rand = rng(seed);
  const pad = 2000;
  let errors = 0;
  for (let n = 0; n < frames; n++) {
    const frame = encodeFrame({
      callSign: "DT-101",
      source: 1,
      destination: 2,
      status: StatusCode.EN_ROUTE,
      lat: 10.5,
      lon: -61.4,
      timestamp: 1_700_000_000 + n,
      seq: n & 0xffff,
    });
    const clean = modulate(frame, sr);
    let power = 0;
    for (const v of clean) power += v * v;
    power /= clean.length;
    const sigma = Math.sqrt(power / 10 ** (snrDb / 10));
    const audio = new Float32Array(clean.length + 2 * pad);
    for (let i = 0; i < audio.length; i++) {
      const s = i >= pad && i < pad + clean.length ? clean[i - pad] : 0;
      audio[i] = s + sigma * gaussian(rand);
    }
    const d = new AfskDemodulator(sr);
    let ok = false;
    for (let i = 0; i < audio.length; i += RENDER_QUANTUM) {
      for (const e of d.process(audio.subarray(i, i + RENDER_QUANTUM))) {
        if (e.type === "frame" && e.bytes.length === frame.length && e.bytes.every((b, k) => b === frame[k])) ok = true;
      }
    }
    if (!ok) errors++;
  }
  return errors / frames;
}

describe("modem frame error rate in white noise (Req 1.4, 2.7)", () => {
  for (const sr of [44100, 48000]) {
    it(`decodes at least 99% of 1000 frames at 10 dB SNR, ${sr} Hz`, () => {
      expect(runFer(sr, 1000, 10, 0x5eed + sr)).toBeLessThanOrEqual(0.01);
    }, 120_000);
  }
});
