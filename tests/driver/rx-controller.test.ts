import { describe, expect, it, vi } from "vitest";
import { DetectorChannelSource } from "../../src/driver/channel-source";
import { RxController, type RxModem } from "../../src/driver/rx-controller";
import { TxQueue } from "../../src/driver/tx-queue";
import { ChannelActivityDetector } from "../../src/modem/channel-activity";
import type { ModemHostListeners, ModemResult } from "../../src/modem/modem-host";

function setup(result: ModemResult = { ok: true }) {
  let listeners: ModemHostListeners = {};
  const modem: RxModem = {
    startRx: vi.fn(async () => result),
    stopRx: vi.fn(),
    setListeners: (l) => (listeners = l),
  };
  const frames: Uint8Array[] = [];
  const rx = new RxController({ modem, onFrame: (b) => frames.push(b) });
  return { rx, modem, frames, hear: (b: Uint8Array) => listeners.onFrame?.(b), channel: (s: "quiet" | "busy") => listeners.onChannel?.(s) };
}

describe("RxController", () => {
  it("starts the decoder and passes frames to the receiver (Req 33.1)", async () => {
    const h = setup();
    expect(await h.rx.start()).toBe("listening");
    h.hear(new Uint8Array([1, 2]));
    expect(h.frames).toEqual([new Uint8Array([1, 2])]);
    expect(h.rx.channelState(2000)).toBe("quiet");
    h.channel("busy");
    expect(h.rx.channelState(2000)).toBe("busy");
  });

  it("a microphone denial sets the denied state, reports unavailable CAD and can be retried (Req 33.3)", async () => {
    const h = setup({ ok: false, reason: "PERMISSION_DENIED", detail: "denied" });
    expect(await h.rx.start()).toBe("denied");
    expect(h.rx.permissionDenied).toBe(true);
    expect(h.rx.channelState(2000)).toBe("unavailable");
    h.hear(new Uint8Array([9]));
    expect(h.frames).toHaveLength(0);
    vi.mocked(h.modem.startRx).mockResolvedValueOnce({ ok: true });
    expect(await h.rx.start()).toBe("listening");
    expect(h.rx.permissionDenied).toBe(false);
  });

  it("an audio fault is a separate state and a thrown start does not escape", async () => {
    const h = setup({ ok: false, reason: "AUDIO_FAULT", detail: "x" });
    expect(await h.rx.start()).toBe("fault");
    vi.mocked(h.modem.startRx).mockRejectedValueOnce(new Error("boom"));
    expect(await h.rx.start()).toBe("fault");
  });

  it("pauses decoding during any TX and resumes after (Req 33.2, 33.24)", async () => {
    const h = setup();
    await h.rx.start();
    const emitter = { tx: vi.fn(() => new Promise<"done">((r) => (finish = () => r("done")))), abort: vi.fn() };
    let finish = () => {};
    const queue = new TxQueue(emitter);
    queue.onActivity((a) => h.rx.setTxActive(a));

    const sent = queue.enqueue(new Uint8Array([1]), "STATUS");
    expect(h.rx.paused).toBe(true);
    expect(h.rx.channelState(2000)).toBe("unavailable");
    h.hear(new Uint8Array([7]));
    expect(h.frames).toHaveLength(0);
    finish();
    await sent;
    expect(h.rx.paused).toBe(false);
    h.hear(new Uint8Array([8]));
    expect(h.frames).toEqual([new Uint8Array([8])]);
  });

  it("stop releases the decoder", async () => {
    const h = setup();
    await h.rx.start();
    h.rx.stop();
    expect(h.modem.stopRx).toHaveBeenCalled();
    expect(h.rx.rxState).toBe("off");
  });
});

describe("DetectorChannelSource", () => {
  it("returns the detector state (Req 23.3, 23.4)", () => {
    const detector = new ChannelActivityDetector(8000, { quietPeriodMs: 2000 });
    const source = new DetectorChannelSource(detector);
    expect(source.channelState(2000)).toBe("unavailable");
    detector.setMicrophoneGranted(true);
    expect(source.channelState(2000)).toBe("quiet");
    detector.setEmitting(true);
    expect(source.channelState(2000)).toBe("unavailable");
  });
});
