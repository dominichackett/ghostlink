import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { AfskModulator, DEFAULT_AMPLITUDE, RAMP_MS, RENDER_QUANTUM } from "../../src/modem/modulator";
import { SPACE_HZ, MARK_HZ } from "../../src/modem/nrzi-hdlc";
import { encodeFrame } from "../../src/protocol/frame";
import { encodeLoadedPayload } from "../../src/protocol/loaded-payload";
import { encodeTicketDownlinkPayload } from "../../src/protocol/ticket-downlink";
import { MAX_TICKET_FRAGMENT_LEN } from "../../src/protocol/constants";
import { StatusCode } from "../../src/protocol/types";

const u16 = fc.integer({ min: 0, max: 0xffff });
const u32 = fc.integer({ min: 0, max: 0xffffffff });

const header = fc.record({
  callSign: fc.stringMatching(/^[A-Z0-9-]{1,8}$/),
  source: u16,
  destination: u16,
  lat: fc.double({ min: -90, max: 90, noNaN: true }),
  lon: fc.double({ min: -180, max: 180, noNaN: true }),
  timestamp: u32,
  seq: u16,
});

const frameBytes = fc.oneof(
  fc
    .record({ header, tonnageTenths: u16, scaleTicket: fc.stringMatching(/^[A-Za-z0-9-]{0,16}$/) })
    .map(({ header: h, ...p }) => encodeFrame({ ...h, status: StatusCode.LOADED }, encodeLoadedPayload(p))),
  fc
    .record({
      header,
      ticketId: fc.integer({ min: 1, max: 0xffffffff }),
      revision: fc.integer({ min: 1, max: 255 }),
      fragment: fc.uint8Array({ minLength: 1, maxLength: MAX_TICKET_FRAGMENT_LEN }),
    })
    .map(({ header: h, ...p }) =>
      encodeFrame(
        { ...h, status: StatusCode.TICKET_DOWNLINK },
        encodeTicketDownlinkPayload({ ...p, fragIndex: 0, fragCount: 1 }),
      ),
    ),
);

function render(bytes: Uint8Array, sr: number): Float32Array {
  const m = new AfskModulator(sr);
  m.load(bytes);
  const out = new Float32Array(Math.ceil(m.length / RENDER_QUANTUM) * RENDER_QUANTUM);
  const q = new Float32Array(RENDER_QUANTUM);
  let pos = 0;
  let more = true;
  while (more) {
    more = m.render(q);
    out.set(q, pos);
    pos += RENDER_QUANTUM;
  }
  return out.subarray(0, m.length || out.length);
}

describe("AFSK encoder amplitude and phase continuity", () => {
  // Feature: radio-kiro, Property 5: Encoder output is amplitude bounded
  // Validates: Requirements 1.3, 12.3
  it("Feature: radio-kiro, Property 5: Encoder output is amplitude bounded", () => {
    fc.assert(
      fc.property(frameBytes, fc.constantFrom(44100, 48000), (bytes, sr) => {
        const audio = render(bytes, sr);
        expect(audio.length).toBeGreaterThan(0);
        const maxPhaseStep = (2 * Math.PI * Math.max(SPACE_HZ, MARK_HZ)) / sr;
        // The raised-cosine ramp changes the gain by at most this much per sample.
        const rampSamples = Math.max(1, Math.round((RAMP_MS / 1000) * sr));
        const maxGainStep = Math.PI / (2 * rampSamples);
        const maxStep = DEFAULT_AMPLITUDE * (maxPhaseStep + maxGainStep);
        let prev = 0;
        for (let i = 0; i < audio.length; i++) {
          const s = audio[i];
          if (!Number.isFinite(s) || Math.abs(s) > 1.0) {
            throw new Error(`sample ${i} out of bounds: ${s}`);
          }
          if (Math.abs(s - prev) > Math.max(maxStep, 1e-6) + 1e-6) {
            throw new Error(`step at ${i} is ${Math.abs(s - prev)}, above ${maxStep}`);
          }
          prev = s;
        }
      }),
      { numRuns: 200 },
    );
  }, 120_000);
});
