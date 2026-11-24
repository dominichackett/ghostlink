import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MIC_DENIED_MESSAGE, MIC_RETRY_LABEL } from "../../src/copy/radio-receiver";
import { RADIO_INGEST_PATH, RETRY_MS, RadioReceiver, type ReceiverDeps } from "../../src/dashboard/radio-receiver";
import type { ChannelState } from "../../src/modem/channel-activity";
import type { ModemHostListeners, ModemResult } from "../../src/modem/modem-host";
import { encodeBeaconPayload } from "../../src/protocol/beacon-payload";
import { encodeFrame } from "../../src/protocol/frame";
import { encodeLoadedPayload } from "../../src/protocol/loaded-payload";
import { encodePourPayload } from "../../src/protocol/pour-payload";
import { encodeTicketAckPayload } from "../../src/protocol/ticket-ack-payload";
import { encodeTicketDownlinkPayload } from "../../src/protocol/ticket-downlink";
import { encodeTicketRefPayload } from "../../src/protocol/ticket-ref-payload";
import { StatusCode, type StatusCodeValue } from "../../src/protocol/types";
import type { ClientMessage } from "../../src/server/sync/messages";

const T0 = Date.parse("2025-03-10T14:00:00.000Z");

function frameBytes(status: StatusCodeValue, payload: Uint8Array = new Uint8Array(0), seq = 1): Uint8Array {
  return encodeFrame({ callSign: "RM01", source: 0x0001, destination: 0x0020, status, lat: 10.5, lon: -61.4, timestamp: 1_700_000_000, seq }, payload);
}

const SAMPLES: Record<string, Uint8Array> = {
  A0: frameBytes(StatusCode.LOADED, encodeLoadedPayload({ tonnageTenths: 180, scaleTicket: "S1" })),
  A1: frameBytes(StatusCode.EN_ROUTE),
  A2: frameBytes(StatusCode.DUMPED_AT_HOPPER),
  A3: frameBytes(StatusCode.RETURNING),
  B0: frameBytes(StatusCode.POSITION_BEACON, encodeBeaconPayload({ speedKmh: 40, headingDeg: 90, lastStatus: 0xa1 })),
  C1: frameBytes(StatusCode.TICKET_ACK, encodeTicketAckPayload({ ticketId: 10482, revision: 1 })),
  D0: frameBytes(StatusCode.ARRIVED_ON_SITE, encodeTicketRefPayload({ ticketId: 10482, revision: 1 })),
  D1: frameBytes(StatusCode.POUR_STARTED, encodeTicketRefPayload({ ticketId: 10482, revision: 1 })),
  D2: frameBytes(StatusCode.POUR_COMPLETE, encodePourPayload({ ticketId: 10482, revision: 1, pouredTenths: 60, returnedTenths: 0, reasonCode: 0, signee: "J Ali" })),
  D3: frameBytes(StatusCode.RETURNED_TO_PLANT, encodeTicketRefPayload({ ticketId: 10482, revision: 1 })),
};
const DOWNLINK = frameBytes(StatusCode.TICKET_DOWNLINK, encodeTicketDownlinkPayload({ ticketId: 10482, revision: 2, fragIndex: 0, fragCount: 1, fragment: new Uint8Array([1, 2, 3]) }));

function harness(opts: { startResult?: ModemResult; status?: () => number; reportOk?: boolean } = {}) {
  let listeners: ModemHostListeners = {};
  let startResult: ModemResult = opts.startResult ?? { ok: true };
  const posts: { url: string; method: string; type: string | undefined; body: Uint8Array }[] = [];
  const reports: ClientMessage[] = [];
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  let starts = 0;
  let status = opts.status ?? (() => 200);
  const deps: ReceiverDeps = {
    modem: {
      startRx: async () => { starts += 1; return startResult; },
      stopRx: () => undefined,
      setListeners: (l) => { listeners = l; },
    },
    fetch: async (url, init) => {
      posts.push({ url, method: init.method, type: init.headers["Content-Type"], body: init.body });
      const s = status();
      if (s === -1) throw new Error("network down");
      return { status: s, ok: s >= 200 && s < 300 };
    },
    report: (m) => { reports.push(m); return opts.reportOk ?? true; },
    now: () => T0,
    setTimeout: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length - 1; },
    clearTimeout: (h) => { timers[h as number].live = false; },
  };
  const rx = new RadioReceiver(deps);
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return { rx, posts, reports, timers, settle, emit: (b: Uint8Array) => listeners.onFrame?.(b), discard: (r: string) => listeners.onDiscard?.(r), channel: (s: ChannelState) => listeners.onChannel?.(s), starts: () => starts, setStart: (r: ModemResult) => { startResult = r; }, setStatus: (f: () => number) => { status = f; } };
}

describe("RadioReceiver submit (Req 6.9, 27.9)", () => {
  it("POSTs every 0xA*, 0xB0, 0xC1 and 0xD* frame to /api/frames/radio with the exact bytes", async () => {
    const h = harness();
    await h.rx.start();
    for (const b of Object.values(SAMPLES)) h.emit(b);
    await h.settle();
    expect(h.posts).toHaveLength(Object.keys(SAMPLES).length);
    for (const [i, b] of Object.values(SAMPLES).entries()) {
      expect(h.posts[i].url).toBe(RADIO_INGEST_PATH);
      expect(h.posts[i].method).toBe("POST");
      expect(h.posts[i].type).toBe("application/octet-stream");
      expect([...h.posts[i].body]).toEqual([...b]);
    }
    expect(h.rx.getSnapshot().submitted).toBe(10);
    expect(h.reports).toHaveLength(0);
  });

  it("counts a 4xx answer as rejected and does not resend it", async () => {
    const h = harness({ status: () => 400 });
    await h.rx.start();
    h.emit(SAMPLES.A1);
    await h.settle();
    expect(h.rx.getSnapshot()).toMatchObject({ submitted: 0, rejected: 1, pending: 0 });
    expect(h.timers).toHaveLength(0);
  });

  it("keeps a frame that failed with a network error or 5xx and retries it after 5 s", async () => {
    let fail = true;
    const h = harness({ status: () => (fail ? -1 : 200) });
    await h.rx.start();
    h.emit(SAMPLES.A1);
    await h.settle();
    expect(h.rx.getSnapshot().pending).toBe(1);
    expect(h.timers[0].ms).toBe(RETRY_MS);
    fail = false;
    h.timers[0].fn();
    await h.settle();
    expect(h.rx.getSnapshot()).toMatchObject({ pending: 0, submitted: 1 });
    expect(h.posts).toHaveLength(2);
  });

  it("discards a frame the protocol module cannot parse and reports it", async () => {
    const h = harness();
    await h.rx.start();
    const bad = SAMPLES.A1.slice();
    bad[bad.length - 1] ^= 0xff; // corrupt the CRC
    h.emit(bad);
    await h.settle();
    expect(h.posts).toHaveLength(0);
    expect(h.reports).toEqual([{ type: "decoder.discard", reason: "parse:crc" }]);
  });
});

describe("RadioReceiver 0xC0 (Req 32.22)", () => {
  it("reports downlinkSeen over the WebSocket and does not POST", async () => {
    const h = harness();
    await h.rx.start();
    h.emit(DOWNLINK);
    await h.settle();
    expect(h.posts).toHaveLength(0);
    expect(h.reports).toEqual([{
      type: "decoder.downlinkSeen", callSign: "RM01", ticketId: 10482, revision: 2, fragIndex: 0, receivedAt: new Date(T0).toISOString(),
    }]);
    expect(h.rx.getSnapshot().downlinkSeen).toBe(1);
    expect(h.rx.getSnapshot().submitted).toBe(0);
  });

  // Feature: radio-kiro, Property 9: Ingest accepts a frame if and only if its CRC is valid (dashboard side: 0xC0 is never submitted)
  it("never POSTs a 0xC0 frame for any ticket, revision or fragment", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 0xffffffff }), fc.integer({ min: 1, max: 255 }), fc.integer({ min: 1, max: 255 }), fc.integer({ min: 0, max: 254 }), async (ticketId, revision, fragCount, idx) => {
        const fragIndex = idx % fragCount;
        const h = harness();
        await h.rx.start();
        h.emit(frameBytes(StatusCode.TICKET_DOWNLINK, encodeTicketDownlinkPayload({ ticketId, revision, fragIndex, fragCount, fragment: new Uint8Array([7]) })));
        expect(h.posts).toHaveLength(0);
        expect(h.reports).toMatchObject([{ type: "decoder.downlinkSeen", ticketId, revision, fragIndex }]);
      }),
      { numRuns: 100 },
    );
  });
});

describe("RadioReceiver discards and microphone (Req 2.6, 6.6)", () => {
  it("reports each decoder discard over the WebSocket", async () => {
    const h = harness();
    await h.rx.start();
    h.discard("crc");
    h.discard("short");
    expect(h.reports).toEqual([{ type: "decoder.discard", reason: "crc" }, { type: "decoder.discard", reason: "short" }]);
    expect(h.rx.getSnapshot().discards).toBe(2);
  });

  it("shows a permission error with a retry prompt, and listens after a successful retry", async () => {
    const h = harness({ startResult: { ok: false, reason: "PERMISSION_DENIED", detail: "NotAllowedError" } });
    expect(await h.rx.start()).toBe("denied");
    expect(h.rx.getSnapshot().state).toBe("denied");
    expect(h.rx.getSnapshot().error).toEqual({ message: MIC_DENIED_MESSAGE, retryLabel: MIC_RETRY_LABEL });
    h.setStart({ ok: true });
    expect(await h.rx.retry()).toBe("listening");
    expect(h.rx.getSnapshot().error).toBeNull();
    expect(h.starts()).toBe(2);
  });

  it("shows a decoder fault error for an audio fault and never throws", async () => {
    const h = harness({ startResult: { ok: false, reason: "AUDIO_FAULT", detail: "no worklet" } });
    expect(await h.rx.start()).toBe("fault");
    expect(h.rx.getSnapshot().error?.retryLabel).toBe(MIC_RETRY_LABEL);
  });

  it("notifies subscribers on every status change", async () => {
    const h = harness();
    let n = 0;
    h.rx.subscribe(() => { n += 1; });
    await h.rx.start();
    expect(n).toBeGreaterThanOrEqual(2); // starting, listening
  });
});

describe("RadioReceiver channel busy state (task 5.3, Req 32.10)", () => {
  it("follows the Channel Activity Detector while listening and tells subscribers", async () => {
    const h = harness();
    let calls = 0;
    h.rx.subscribe(() => { calls += 1; });
    await h.rx.start();
    expect(h.rx.getSnapshot().busy).toBe(false);
    const before = calls;
    h.channel("busy");
    expect(h.rx.getSnapshot().busy).toBe(true);
    expect(calls).toBe(before + 1);
    h.channel("busy"); // no change, no notification
    expect(calls).toBe(before + 1);
    h.channel("quiet");
    expect(h.rx.getSnapshot().busy).toBe(false);
  });

  it("clears busy when the detector has no microphone and when the receiver stops", async () => {
    const h = harness();
    await h.rx.start();
    h.channel("busy");
    h.channel("unavailable");
    expect(h.rx.getSnapshot().busy).toBe(false);
    h.channel("busy");
    expect(h.rx.getSnapshot().busy).toBe(true);
    h.rx.stop();
    expect(h.rx.getSnapshot().busy).toBe(false);
  });

  it("is never busy while the receiver is not listening", async () => {
    const h = harness({ startResult: { ok: false, reason: "PERMISSION_DENIED", detail: "NotAllowedError" } });
    h.channel("busy"); // before start
    await h.rx.start();
    expect(h.rx.getSnapshot()).toMatchObject({ state: "denied", busy: false });
  });
});