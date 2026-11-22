import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  HDLC_FLAG,
  buildToneSequence,
  hdlcDestuff,
  hdlcEncode,
  nrziDecode,
  nrziEncode,
  preambleBitCount,
  stuffBytes,
} from "../../src/modem/nrzi-hdlc";
import { AfskModulator, RENDER_QUANTUM } from "../../src/modem/modulator";

const frameArb = fc.uint8Array({ minLength: 31, maxLength: 286 });
const rateArb = fc.constantFrom(44100, 48000, 16000, 22050);

function renderAll(m: AfskModulator, quantum = RENDER_QUANTUM): Float32Array {
  const chunks: Float32Array[] = [];
  let more = true;
  while (more) {
    const q = new Float32Array(quantum);
    more = m.render(q);
    chunks.push(q);
  }
  const out = new Float32Array(chunks.length * quantum);
  chunks.forEach((c, i) => out.set(c, i * quantum));
  return out;
}

describe("nrzi-hdlc", () => {
  it("emits LSB-first flag bits 0,1,1,1,1,1,1,0", () => {
    const bits = hdlcEncode(new Uint8Array(0), 1, 0);
    expect(Array.from(bits)).toEqual([0, 1, 1, 1, 1, 1, 1, 0]);
    expect(HDLC_FLAG).toBe(0x7e);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("stuffs a zero after five 1-bits", () => {
    expect(stuffBytes(Uint8Array.of(0xff))).toEqual([1, 1, 1, 1, 1, 0, 1, 1, 1]);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("NRZI: a 0 toggles the tone and a 1 keeps it", () => {
    expect(Array.from(nrziEncode([1, 0, 0, 1, 0], 1))).toEqual([1, 0, 1, 1, 0]);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("preamble is 360 bits for 300 ms and alternates tones", () => {
    expect(preambleBitCount()).toBe(360);
    const tones = buildToneSequence(new Uint8Array(31));
    for (let i = 1; i < 360; i++) expect(tones[i]).not.toBe(tones[i - 1]);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("Feature: radio-kiro, Property: stuff/destuff and NRZI round trip", () => {
    fc.assert(
      fc.property(frameArb, (bytes) => {
        const stuffed = stuffBytes(bytes);
        // no run of six 1-bits in the stuffed body
        expect(stuffed.join("")).not.toContain("111111");
        expect(Array.from(hdlcDestuff(stuffed)!)).toEqual(Array.from(bytes));
        const bits = hdlcEncode(bytes);
        expect(Array.from(nrziDecode(nrziEncode(bits)))).toEqual(Array.from(bits));
      }),
      { numRuns: 500 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

describe("AfskModulator", () => {
  it("produces the expected duration and stops", () => {
    const sr = 44100;
    const frame = new Uint8Array(40).fill(0x55);
    const m = new AfskModulator(sr);
    m.load(frame);
    const bits = buildToneSequence(frame).length;
    expect(m.length).toBe(Math.ceil((bits * sr) / 1200));
    renderAll(m);
    expect(m.isActive).toBe(false);
    expect(m.render(new Float32Array(128))).toBe(false);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("abort zeroes the output from the next quantum", () => {
    const m = new AfskModulator(48000);
    m.load(new Uint8Array(40));
    m.render(new Float32Array(128));
    m.abort();
    const q = new Float32Array(128).fill(1);
    expect(m.render(q)).toBe(false);
    expect(q.every((v) => v === 0)).toBe(true);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("ramps start and end near zero", () => {
    const m = new AfskModulator(48000);
    m.load(new Uint8Array(31));
    const out = renderAll(m);
    expect(Math.abs(out[0])).toBe(0);
    let last = out.length - 1;
    while (last > 0 && out[last] === 0) last--;
    expect(Math.abs(out[last])).toBeLessThan(0.01);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("Feature: radio-kiro, Property 12.3: |sample| never exceeds 0.8 (<= 1.0)", () => {
    fc.assert(
      fc.property(frameArb, rateArb, (bytes, sr) => {
        const m = new AfskModulator(sr);
        m.load(bytes);
        const out = renderAll(m);
        let max = 0;
        for (const v of out) max = Math.max(max, Math.abs(v));
        expect(max).toBeLessThanOrEqual(0.8 + 1e-6);
      }),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("Feature: radio-kiro, Property: phase is continuous and quantum size does not change output", () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 31, maxLength: 80 }), rateArb, (bytes, sr) => {
        const a = new AfskModulator(sr);
        a.load(bytes);
        const x = renderAll(a, 128);
        // largest per-sample step of a 2200 Hz sine at amplitude 0.8
        const maxStep = 0.8 * 2 * Math.PI * 2200 / sr + 1e-3;
        let maxDelta = 0;
        for (let i = 1; i < x.length; i++) {
          maxDelta = Math.max(maxDelta, Math.abs(x[i] - x[i - 1]));
        }
        expect(maxDelta).toBeLessThanOrEqual(maxStep);
        const b = new AfskModulator(sr);
        b.load(bytes);
        const y = renderAll(b, 100);
        let diffs = 0;
        for (let i = 0; i < Math.min(x.length, y.length); i++) if (y[i] !== x[i]) diffs++;
        expect(diffs).toBe(0);
      }),
      { numRuns: 100 },
    );
  }, 60000);
});
