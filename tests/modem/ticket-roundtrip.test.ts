import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { AfskDemodulator, type DemodEvent } from "../../src/modem/demodulator";
import { AfskModulator, RENDER_QUANTUM } from "../../src/modem/modulator";
import { encodeFrame, parseFrame } from "../../src/protocol/frame";
import { concatFragments, fragment, MAX_FRAGMENT_SIZE, MIN_FRAGMENT_SIZE } from "../../src/protocol/fragment";
import { Reassembler, type ReassemblyResult } from "../../src/protocol/reassembler";
import { decodeTicketBody, encodeTicketBody } from "../../src/protocol/ticket-body";
import { decodeTicketDownlinkPayload, encodeTicketDownlinkPayload } from "../../src/protocol/ticket-downlink";
import { StatusCode, type TicketBody } from "../../src/protocol/types";

const PAD = 2048;

function modulate(bytes: Uint8Array, sr: number): Float32Array {
  const m = new AfskModulator(sr);
  m.load(bytes);
  const out = new Float32Array(Math.ceil(m.length / RENDER_QUANTUM) * RENDER_QUANTUM + PAD * 2);
  const q = new Float32Array(RENDER_QUANTUM);
  let pos = PAD;
  let more = true;
  while (more) {
    more = m.render(q);
    out.set(q, pos);
    pos += RENDER_QUANTUM;
  }
  return out;
}

function demodulate(audio: Float32Array, sr: number): DemodEvent[] {
  const d = new AfskDemodulator(sr);
  const events: DemodEvent[] = [];
  for (let i = 0; i + RENDER_QUANTUM <= audio.length; i += RENDER_QUANTUM) {
    events.push(...d.process(audio.subarray(i, i + RENDER_QUANTUM)));
  }
  return events;
}

const unit = fc.constantFrom(...Array.from("abcXYZ 019-./#"), "\u00e9", "\u20ac", "\u6f22");
const coord = (lim: number) => fc.double({ min: -lim, max: lim, noNaN: true }).map(Math.fround);

const ticketBody: fc.Arbitrary<TicketBody> = fc.record({
  action: fc.constantFrom<0 | 1>(0, 1),
  batchTime: fc.integer({ min: 0, max: 0xffffffff }),
  siteLat: coord(90),
  siteLon: coord(180),
  volumeTenths: fc.integer({ min: 0, max: 0xffff }),
  mixDesign: fc.stringMatching(/^[ -~]{0,16}$/),
  customer: fc.string({ unit, maxLength: 20 }),
  jobSite: fc.string({ unit, maxLength: 20 }),
  notes: fc.string({ unit, maxLength: 80 }),
});

const scenario = fc.record({
  body: ticketBody,
  callSign: fc.stringMatching(/^[A-Z0-9-]{1,8}$/),
  ticketId: fc.integer({ min: 1, max: 0xffffffff }),
  revision: fc.integer({ min: 1, max: 255 }),
  fragSize: fc.integer({ min: MIN_FRAGMENT_SIZE, max: MAX_FRAGMENT_SIZE }),
  seq: fc.integer({ min: 0, max: 0xffff }),
  timestamp: fc.integer({ min: 0, max: 0xffffffff }),
  extrasBefore: fc.array(fc.nat(), { maxLength: 4 }),
  extrasAfter: fc.array(fc.nat(), { maxLength: 4 }),
  shuffleSeed: fc.nat(),
  sampleRate: fc.constantFrom(44100, 48000),
});

type Scenario = typeof scenario extends fc.Arbitrary<infer T> ? T : never;

function buildFrames(s: Scenario) {
  const bodyBytes = encodeTicketBody(s.body);
  const parts = fragment(bodyBytes, s.fragSize);
  expect(concatFragments(parts)).toEqual(bodyBytes);
  const frames = parts.map((fragmentBytes, fragIndex) =>
    encodeFrame(
      {
        callSign: s.callSign,
        source: 0x10,
        destination: 0x20,
        status: StatusCode.TICKET_DOWNLINK,
        lat: 0,
        lon: 0,
        timestamp: s.timestamp,
        seq: (s.seq + fragIndex) & 0xffff,
      },
      encodeTicketDownlinkPayload({ ticketId: s.ticketId, revision: s.revision, fragIndex, fragCount: parts.length, fragment: fragmentBytes }),
    ),
  );
  // Every frame at least once, in a seed-driven order, with repeats before and after.
  const n = frames.length;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => ((a * 7919 + s.shuffleSeed) % 104729) - ((b * 7919 + s.shuffleSeed) % 104729));
  const sequence = [...s.extrasBefore.map((x) => x % n), ...order, ...s.extrasAfter.map((x) => x % n)];
  return { bodyBytes, frames, sequence };
}

function deliver(s: Scenario, bodyBytes: Uint8Array, received: Uint8Array[]): void {
  const r = new Reassembler();
  const completes: Extract<ReassemblyResult, { kind: "complete" }>[] = [];
  for (const bytes of received) {
    const parsed = parseFrame(bytes, { mode: "decode" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const payload = decodeTicketDownlinkPayload(parsed.payload);
    expect(payload).not.toBeNull();
    const res = r.receive(payload!);
    expect(res.kind === "pending" || res.kind === "complete").toBe(true);
    if (res.kind === "complete") completes.push(res);
  }
  // A repeat after completion may re-complete a one-fragment ticket; every completion must be equal.
  expect(completes.length).toBeGreaterThanOrEqual(1);
  for (const c of completes) {
    expect(c.ticketId).toBe(s.ticketId);
    expect(c.revision).toBe(s.revision);
    expect(c.body).toEqual(bodyBytes);
    expect(c.ticket).toEqual(s.body);
  }
  expect(decodeTicketBody(bodyBytes)).toEqual(s.body);
}

describe("ticket round trip through fragments, bytes and audio", () => {
  // Feature: radio-kiro, Property 27: Ticket round trip through fragments, bytes and audio
  // Validates: Requirements 3.21, 3.22, 3.23, 12.23, 32.6
  it("Feature: radio-kiro, Property 27: Ticket round trip through fragments, bytes and audio (bytes)", () => {
    fc.assert(
      fc.property(scenario, (s) => {
        const { bodyBytes, frames, sequence } = buildFrames(s);
        deliver(s, bodyBytes, sequence.map((i) => frames[i]));
      }),
      { numRuns: 500 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("Feature: radio-kiro, Property 27: Ticket round trip through fragments, bytes and audio (audio)", () => {
    fc.assert(
      fc.property(scenario, (s) => {
        const { bodyBytes, frames, sequence } = buildFrames(s);
        const heard = new Map<number, Uint8Array>();
        for (const i of new Set(sequence)) {
          const events = demodulate(modulate(frames[i], s.sampleRate), s.sampleRate);
          expect(events).toEqual([{ type: "frame", bytes: frames[i] }]);
          heard.set(i, (events[0] as { bytes: Uint8Array }).bytes);
        }
        deliver(s, bodyBytes, sequence.map((i) => heard.get(i)!));
      }),
      { numRuns: 100 },
    );
  }, 600_000);
});
