import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { FrameAssembler, type AssembledFrame } from "../../src/driver/frame-assembler";
import type { FixSource } from "../../src/driver/geo-service";
import { MemoryStorage, Outbox } from "../../src/driver/outbox";
import { PourEntryStore } from "../../src/driver/pour-entry-store";
import { SessionStore } from "../../src/driver/session-store";
import { TicketRefStore } from "../../src/driver/ticket-ref-store";
import { TransportSelector, type FetchLike } from "../../src/driver/transport-selector";
import { TxQueue, type AudioEmitter } from "../../src/driver/tx-queue";
import { AfskDemodulator, type DemodEvent } from "../../src/modem/demodulator";
import { AfskModulator, RENDER_QUANTUM } from "../../src/modem/modulator";
import { MAX_SIGNEE_LEN } from "../../src/protocol/constants";
import { parseFrame } from "../../src/protocol/frame";
import { frameId } from "../../src/protocol/frame-id";
import { decodePourPayload } from "../../src/protocol/pour-payload";
import { StatusCode, type PourCompletePayload } from "../../src/protocol/types";
import { memoryStorage } from "./memory-storage";

// Feature: radio-kiro, Property 41: POUR_COMPLETE frame round trip and transport-identical bytes
// **Validates: Requirements 3.30, 3.31, 3.34, 12.28**
// tasks.md 16.22 and design.md Property 41 list the same requirements.

const NOW = 1_700_000_000_000;
const RATES = [44100, 48000] as const;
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

const byteLen = (s: string) => new TextEncoder().encode(s).length;
const signeeArb = fc.oneof(
  fc.string({ unit: "grapheme", maxLength: MAX_SIGNEE_LEN }).filter((s) => byteLen(s) <= MAX_SIGNEE_LEN),
  fc.constantFrom("", "a".repeat(32), "é".repeat(16), "€".repeat(10) + "ab", "😀".repeat(8), "Ramkissoon-José"),
);
const entryArb: fc.Arbitrary<PourCompletePayload> = fc.record({
  ticketId: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 0xffffffff })),
  revision: fc.integer({ min: 0, max: 255 }),
  pouredTenths: fc.integer({ min: 0, max: 0xffff }),
  returnedTenths: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 0xffff })),
  reasonCode: fc.oneof(fc.constantFrom(...systemConfig.pour.returnReasons.map((r) => r.code), 0), fc.integer({ min: 0, max: 255 })),
  signee: signeeArb,
});

class FakeEmitter implements AudioEmitter {
  calls: Uint8Array[] = [];
  tx(bytes: Uint8Array) {
    this.calls.push(bytes);
    return Promise.resolve("done" as const);
  }
  abort() {}
}

function setup(online: boolean, clock: { t: number }) {
  const outbox = new Outbox({ storage: new MemoryStorage(), now: () => clock.t, staleBeaconAgeSec: () => 120 });
  const session = new SessionStore(memoryStorage());
  session.setCallSign("RM-07");
  session.setRoute({ source: 0x01, destination: 0x20 });
  const geo: FixSource = { getFix: async () => ({ lat: 10.6, lon: -61.4 }) as never, latestFix: () => null, isStale: () => true };
  const assembler = new FrameAssembler({ session, geo, now: () => clock.t });
  const emitter = new FakeEmitter();
  const posts: Uint8Array[] = [];
  const fetch: FetchLike = async (_url, init) => {
    if (init.method === "POST") posts.push(init.body!);
    return { status: 200 };
  };
  const selector = new TransportSelector({
    settings: () => ({ ...systemConfig.transport, autoResendOutbox: false }),
    hold: () => systemConfig.beacon,
    outbox,
    txQueue: new TxQueue(emitter),
    fetch,
    isOnline: () => online,
    channel: { channelState: () => "quiet" },
    timers: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as never) },
    random: () => 0.5,
  });
  const pourEntries = new PourEntryStore({ outbox });
  const store = new TicketRefStore({
    outbox,
    tickets: { activeTicket: () => null, markPoured: async () => undefined },
    pourEntries,
    assembler,
    selector,
  });
  return { assembler, selector, emitter, posts, pourEntries, store };
}

describe("Property 41: POUR_COMPLETE frame round trip and transport-identical bytes", () => {
  it("Feature: radio-kiro, Property 41: POUR_COMPLETE frame round trip and transport-identical bytes", async () => {
    await fc.assert(
      fc.asyncProperty(entryArb, async (entry) => {
        const clock = { t: NOW };
        const expected: PourCompletePayload = { ...entry, reasonCode: entry.returnedTenths > 0 ? entry.reasonCode : 0 };

        const net = setup(true, clock);
        const stored = await net.store.confirmPour(entry);
        expect(stored).toEqual(expected);
        const frame = await net.assembler.buildPourComplete(stored);

        // Bytes: the 0xD2 frame parses in ingest mode, payload is 11 + N, and the decoded payload equals the entry.
        const parsed = parseFrame(frame.bytes, { mode: "ingest" });
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        expect(parsed.header.status).toBe(StatusCode.POUR_COMPLETE);
        expect(parsed.payload.length).toBe(11 + byteLen(entry.signee));
        expect(parsed.body).toMatchObject({ status: StatusCode.POUR_COMPLETE, payload: expected });
        const dec = decodePourPayload(parsed.payload);
        expect(dec.ok && dec.value).toEqual(expected);
        expect(frameId(parsed.header.callSign, parsed.header.seq, parsed.header.timestamp)).toBe(frame.frameId);

        // Audio at both rates: identical bytes, hence identical fields and Frame ID.
        for (const sr of RATES) {
          expect(demodulate(modulate(frame.bytes, sr), sr)).toEqual([{ type: "frame", bytes: frame.bytes }]);
        }

        // INTERNET and VHF carry the same unmodified bytes.
        const r1 = await net.selector.send(frame);
        expect(r1).toMatchObject({ transport: "INTERNET", delivered: true });
        const vhf = setup(false, clock);
        const r2 = await vhf.selector.send(frame);
        expect(r2).toMatchObject({ transport: "VHF", emitted: true });
        expect(net.posts).toHaveLength(1);
        expect(vhf.emitter.calls).toHaveLength(1);
        expect(Array.from(net.posts[0])).toEqual(Array.from(frame.bytes));
        expect(Array.from(vhf.emitter.calls[0])).toEqual(Array.from(frame.bytes));

        // Resend of the persisted entry: same payload, new Sequence Number and timestamp (Req 35.14).
        if (entry.ticketId !== 0) {
          const persisted = (await net.pourEntries.get(entry.ticketId))!;
          clock.t += 60_000;
          const again: AssembledFrame = await net.assembler.buildPourComplete(persisted);
          expect(again.seq).toBe(frame.seq + 1);
          expect(again.timestamp).toBeGreaterThan(frame.timestamp);
          const p2 = parseFrame(again.bytes, { mode: "ingest" });
          expect(p2.ok && Array.from(p2.payload)).toEqual(Array.from(parsed.payload));
        }
      }),
      { numRuns: 100 },
    );
  }, 300_000);
});
