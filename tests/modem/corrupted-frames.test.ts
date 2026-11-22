import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { AfskDemodulator, type DemodEvent } from "../../src/modem/demodulator";
import { AfskModulator, RENDER_QUANTUM } from "../../src/modem/modulator";
import { encodeFrame, parseFrame } from "../../src/protocol/frame";
import { encodeLoadedPayload } from "../../src/protocol/loaded-payload";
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

function demodulate(audio: Float32Array, sr: number): DemodEvent[] {
  const pad = 2000;
  const d = new AfskDemodulator(sr);
  const padded = new Float32Array(audio.length + 2 * pad);
  padded.set(audio, pad);
  const events: DemodEvent[] = [];
  for (let i = 0; i < padded.length; i += RENDER_QUANTUM) {
    events.push(...d.process(padded.subarray(i, i + RENDER_QUANTUM)));
  }
  return events;
}

const frameArb = fc.record({
  callSign: fc.stringMatching(/^[A-Z0-9-]{1,8}$/),
  seq: fc.integer({ min: 0, max: 0xffff }),
  timestamp: fc.integer({ min: 0, max: 0xffffffff }),
  source: fc.integer({ min: 0, max: 0xffff }),
  destination: fc.integer({ min: 0, max: 0xffff }),
  loaded: fc.option(
    fc.record({ tonnageTenths: fc.integer({ min: 1, max: 999 }), scaleTicket: fc.stringMatching(/^[A-Za-z0-9-]{0,16}$/) }),
    { nil: undefined },
  ),
});

describe("corrupted frame rejection", () => {
  it("Feature: radio-kiro, Property 4: Corrupted frames are rejected by the decoder", () => {
    // **Validates: Requirements 2.4, 3.6, 12.4**
    fc.assert(
      fc.property(
        frameArb,
        fc.nat(),
        fc.integer({ min: 1, max: 255 }),
        fc.constantFrom(44100, 48000),
        (h, pos, mask, sr) => {
          const { loaded, ...header } = h;
          const frame = loaded
            ? encodeFrame({ ...base, ...header, status: StatusCode.LOADED }, encodeLoadedPayload(loaded))
            : encodeFrame({ ...base, ...header });
          const bad = frame.slice();
          bad[pos % bad.length] ^= mask;

          for (const mode of ["decode", "ingest"] as const) {
            expect(parseFrame(bad, { mode }).ok).toBe(false);
          }
          const events = demodulate(modulate(bad, sr), sr);
          expect(events.filter((e) => e.type === "frame")).toEqual([]);
        },
      ),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("rejects a corrupted frame and still decodes the next intact one", () => {
    const sr = 44100;
    const good = encodeFrame({ ...base, seq: 9 });
    const bad = encodeFrame(base).slice();
    bad[5] ^= 0x10;
    const audio = new Float32Array([...modulate(bad, sr), ...modulate(good, sr)]);
    const frames = demodulate(audio, sr).filter((e) => e.type === "frame");
    expect(frames).toEqual([{ type: "frame", bytes: good }]);
  }, 30_000); // property run; parallel load can exceed the 5 s default
});
