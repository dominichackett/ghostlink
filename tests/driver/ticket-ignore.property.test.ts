import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { FrameAssembler, type AssembledFrame } from "../../src/driver/frame-assembler";
import type { FixSource } from "../../src/driver/geo-service";
import { MemoryStorage, Outbox } from "../../src/driver/outbox";
import { SessionStore } from "../../src/driver/session-store";
import { TicketReceiver, type ReceivedTicket } from "../../src/driver/ticket-receiver";
import { encodeBeaconPayload } from "../../src/protocol/beacon-payload";
import { encodeFrame } from "../../src/protocol/frame";
import { fragment } from "../../src/protocol/fragment";
import { encodeLoadedPayload } from "../../src/protocol/loaded-payload";
import { encodePourPayload } from "../../src/protocol/pour-payload";
import { encodeTicketAckPayload } from "../../src/protocol/ticket-ack-payload";
import { encodeTicketBody } from "../../src/protocol/ticket-body";
import { encodeTicketDownlinkPayload } from "../../src/protocol/ticket-downlink";
import { StatusCode, STATUS_CODE_VALUES, type TicketBody } from "../../src/protocol/types";
import { memoryStorage } from "./memory-storage";

const NOW = 1_700_000_000_000;
const SIGNS = Object.keys(systemConfig.callSigns);
const STORED = "MIX-01";

const BODY: TicketBody = {
  action: 0,
  batchTime: 1_700_000_000,
  siteLat: 10.5,
  siteLon: -61.25,
  volumeTenths: 60,
  mixDesign: "C25",
  customer: "Acme Builders",
  jobSite: "Chaguanas Block 4",
  notes: "",
};

function ticketFrames(ticketId: number, revision: number, callSign: string, fragSize: number): Uint8Array[] {
  const parts = fragment(encodeTicketBody(BODY), fragSize);
  return parts.map((p, i) =>
    encodeFrame(
      { callSign, source: 0, destination: 0, status: StatusCode.TICKET_DOWNLINK, lat: 0, lon: 0, timestamp: NOW / 1000, seq: i },
      encodeTicketDownlinkPayload({ ticketId, revision, fragIndex: i, fragCount: parts.length, fragment: p }),
    ),
  );
}

function payloadFor(status: number, n: number): Uint8Array {
  switch (status) {
    case StatusCode.LOADED:
      return encodeLoadedPayload({ tonnageTenths: n % 65536, scaleTicket: "S1" });
    case StatusCode.POSITION_BEACON:
      return encodeBeaconPayload({ speedKmh: n % 200, headingDeg: n % 360, lastStatus: 0 });
    case StatusCode.TICKET_ACK:
      return encodeTicketAckPayload({ ticketId: 1 + n, revision: 1 });
    case StatusCode.POUR_COMPLETE:
      return encodePourPayload({ ticketId: 1 + n, revision: 1, pouredTenths: 50, returnedTenths: 0, reasonCode: 0, signee: "A" });
    default:
      return new Uint8Array(0);
  }
}

function setup(callSign: string | null) {
  const storage = new MemoryStorage();
  const outbox = new Outbox({ storage, now: () => NOW, staleBeaconAgeSec: () => 60 });
  const writes: string[] = [];
  const putTicket = outbox.putTicket.bind(outbox);
  const putPartial = outbox.putPartial.bind(outbox);
  outbox.putTicket = ((...a: Parameters<typeof putTicket>) => (writes.push("ticket"), putTicket(...a))) as typeof outbox.putTicket;
  outbox.putPartial = ((...a: Parameters<typeof putPartial>) => (writes.push("partial"), putPartial(...a))) as typeof outbox.putPartial;
  const session = new SessionStore(memoryStorage());
  if (callSign) session.setCallSign(callSign);
  const geo: FixSource = { getFix: async () => null, latestFix: () => null, isStale: () => true };
  const assembler = new FrameAssembler({ session, geo, now: () => NOW });
  const sent: AssembledFrame[] = [];
  const displayed: ReceivedTicket[] = [];
  const cancelled: ReceivedTicket[] = [];
  const rx = new TicketReceiver({
    outbox,
    assembler,
    selector: { send: async (f) => void sent.push(f), reachable: async () => true },
    callSign: () => session.getCallSign(),
    now: () => NOW,
    timers: { setTimeout: () => 0, clearTimeout: () => undefined },
    isOnline: () => false,
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
    createEventSource: () => {
      throw new Error("unused");
    },
    pollIntervalSec: () => 15,
    reassemblyTimeoutSec: () => 600,
    onDisplay: (t) => displayed.push(t),
    onCancel: (t) => cancelled.push(t),
  });
  return { rx, outbox, writes, sent, displayed, cancelled };
}

async function expectUntouched(t: ReturnType<typeof setup>) {
  await t.rx.idle();
  expect(t.displayed).toHaveLength(0);
  expect(t.cancelled).toHaveLength(0);
  expect(t.writes).toHaveLength(0);
  expect(t.sent).toHaveLength(0);
  expect(t.rx.storedTickets()).toHaveLength(0);
  expect(await t.outbox.allTickets()).toHaveLength(0);
  expect(await t.outbox.allPartials()).toHaveLength(0);
}

const ticketIdArb = fc.integer({ min: 1, max: 0xffffffff });
const revArb = fc.integer({ min: 1, max: 255 });
const fragSizeArb = fc.constantFrom(16, 24, 200);
const foreignArb = fc.constantFrom(...SIGNS.filter((s) => s !== STORED));

// Feature: radio-kiro, Property 28: Foreign and non-ticket frames are ignored
describe("Property 28: Foreign and non-ticket frames are ignored", () => {
  // Validates: Requirements 12.24, 33.6
  it("positive control: a 0xC0 set for the stored call sign is displayed and ACKed", async () => {
    const t = setup(STORED);
    ticketFrames(77, 1, STORED, 16).forEach((b) => t.rx.onRadioBytes(b));
    await t.rx.idle();
    expect(t.displayed.map((d) => d.ticketId)).toEqual([77]);
    expect(t.sent).toHaveLength(1);
    expect(t.writes).toContain("ticket");
  });

  it("ignores 0xC0 frames for a different call sign", async () => {
    await fc.assert(
      fc.asyncProperty(ticketIdArb, revArb, fragSizeArb, foreignArb, async (id, rev, size, cs) => {
        const t = setup(STORED);
        ticketFrames(id, rev, cs, size).forEach((b) => t.rx.onRadioBytes(b));
        await expectUntouched(t);
      }),
      { numRuns: 100 },
    );
  });

  it("ignores every non-0xC0 status, for the stored or any other call sign", async () => {
    const statuses = STATUS_CODE_VALUES.filter((s) => s !== StatusCode.TICKET_DOWNLINK);
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...statuses),
        fc.constantFrom(...SIGNS),
        fc.nat(60000),
        async (status, cs, n) => {
          const t = setup(STORED);
          const bytes = encodeFrame(
            { callSign: cs, source: 0, destination: 0, status, lat: 0, lon: 0, timestamp: NOW / 1000, seq: n },
            payloadFor(status, n),
          );
          t.rx.onRadioBytes(bytes);
          await expectUntouched(t);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("ignores random bytes and 0xC0 frames corrupted so the CRC fails", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ minLength: 0, maxLength: 300 }),
        ticketIdArb,
        fc.nat(1000),
        fc.integer({ min: 1, max: 255 }),
        async (junk, id, pos, xor) => {
          const t = setup(STORED);
          t.rx.onRadioBytes(junk);
          const good = ticketFrames(id, 1, STORED, 200)[0];
          const bad = Uint8Array.from(good);
          bad[pos % bad.length] ^= xor;
          t.rx.onRadioBytes(bad);
          await expectUntouched(t);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("ignores every frame when no call sign is stored", async () => {
    await fc.assert(
      fc.asyncProperty(ticketIdArb, revArb, fragSizeArb, fc.constantFrom(...SIGNS), async (id, rev, size, cs) => {
        const t = setup(null);
        ticketFrames(id, rev, cs, size).forEach((b) => t.rx.onRadioBytes(b));
        await expectUntouched(t);
      }),
      { numRuns: 100 },
    );
  });
});
