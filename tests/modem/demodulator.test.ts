import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { AfskDemodulator, type DemodEvent } from "../../src/modem/demodulator";
import { AfskModulator, RENDER_QUANTUM } from "../../src/modem/modulator";
import { encodeFrame } from "../../src/protocol/frame";
import { encodeLoadedPayload } from "../../src/protocol/loaded-payload";
import { crc16 } from "../../src/protocol/crc16";
import { StatusCode } from "../../src/protocol/types";

const base = {
  callSign: "DT-101",
  source: 1,
  destination: 2,
  status: StatusCode.EN_ROUTE,
  lat: 10.5,
  lon: -61.4,
  timestamp: 1_700_000_000,
  seq: 7,
} as const;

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

/** Pad with silence, feed in 128-sample quanta, and collect events with the quantum they came from. */
function demodulate(audio: Float32Array, sr: number, pad = 2000): { events: DemodEvent[]; quanta: number[] } {
  const d = new AfskDemodulator(sr);
  const padded = new Float32Array(audio.length + 2 * pad);
  padded.set(audio, pad);
  const events: DemodEvent[] = [];
  const quanta: number[] = [];
  for (let i = 0; i < padded.length; i += RENDER_QUANTUM) {
    for (const e of d.process(padded.subarray(i, i + RENDER_QUANTUM))) {
      events.push(e);
      quanta.push(i / RENDER_QUANTUM);
    }
  }
  return { events, quanta };
}

describe("AfskDemodulator", () => {
  it.each([44100, 48000])("decodes a modulated frame at %i Hz", (sr) => {
    const frame = encodeFrame(base);
    const { events } = demodulate(modulate(frame, sr), sr);
    expect(events).toEqual([{ type: "frame", bytes: frame }]);
  });

  it("emits the frame within one quantum of the closing flag", () => {
    const sr = 44100;
    const frame = encodeFrame({ ...base, status: StatusCode.LOADED }, encodeLoadedPayload({ tonnageTenths: 185, scaleTicket: "AB-12" }));
    const audio = modulate(frame, sr);
    const pad = 2048; // multiple of 128
    const { quanta } = demodulate(audio, sr, pad);
    expect(quanta).toHaveLength(1);
    // Audio ends with 2 trailing flags (16 bits) and a short ramp; the first closing flag ends 16 bits before.
    const closingFlagEnd = pad + audio.length - Math.ceil((8 * sr) / 1200);
    expect(quanta[0] * RENDER_QUANTUM).toBeLessThanOrEqual(closingFlagEnd + RENDER_QUANTUM);
    expect(quanta[0] * RENDER_QUANTUM).toBeGreaterThan(pad);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("decodes two back-to-back frames", () => {
    const sr = 48000;
    const a = encodeFrame(base);
    const b = encodeFrame({ ...base, seq: 8 });
    const audio = new Float32Array([...modulate(a, sr), ...modulate(b, sr)]);
    const { events } = demodulate(audio, sr);
    expect(events).toEqual([
      { type: "frame", bytes: a },
      { type: "frame", bytes: b },
    ]);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("discards a frame with a bad CRC", () => {
    const sr = 44100;
    const bad = encodeFrame(base).slice();
    bad[bad.length - 1] ^= 0xff;
    const { events } = demodulate(modulate(bad, sr), sr);
    expect(events).toEqual([{ type: "discard", reason: "crc" }]);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("discards a frame with the wrong version", () => {
    const sr = 44100;
    const bad = encodeFrame(base).slice();
    bad[0] = 0x01;
    const crc = crc16(bad.subarray(0, bad.length - 2));
    bad[bad.length - 2] = crc >> 8;
    bad[bad.length - 1] = crc & 0xff;
    const { events } = demodulate(modulate(bad, sr), sr);
    expect(events).toEqual([{ type: "discard", reason: "version" }]);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("emits nothing for silence", () => {
    expect(demodulate(new Float32Array(20000), 44100).events).toEqual([]);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("decodes through stream chunking of any size", () => {
    const sr = 44100;
    const frame = encodeFrame(base);
    const audio = modulate(frame, sr);
    const d = new AfskDemodulator(sr);
    const events: DemodEvent[] = [];
    for (let i = 0; i < audio.length; i += 97) events.push(...d.process(audio.subarray(i, i + 97)));
    events.push(...d.process(new Float32Array(1000)));
    expect(events).toEqual([{ type: "frame", bytes: frame }]);
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("Feature: radio-kiro, round trip of random frames at 44.1 kHz and 48 kHz", () => {
    const frameArb = fc.record({
      callSign: fc.stringMatching(/^[A-Z0-9-]{1,8}$/),
      seq: fc.integer({ min: 0, max: 0xffff }),
      timestamp: fc.integer({ min: 0, max: 0xffffffff }),
      source: fc.integer({ min: 0, max: 0xffff }),
      destination: fc.integer({ min: 0, max: 0xffff }),
    });
    fc.assert(
      fc.property(frameArb, fc.constantFrom(44100, 48000), (h, sr) => {
        const frame = encodeFrame({ ...base, ...h });
        const { events } = demodulate(modulate(frame, sr), sr);
        expect(events).toEqual([{ type: "frame", bytes: frame }]);
      }),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});
