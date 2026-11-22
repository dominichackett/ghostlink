import { beforeAll, describe, expect, it } from "vitest";
import {
  MIC_CONSTRAINTS,
  ModemHost,
  type AudioContextLike,
  type ModemHostDeps,
  type WorkletNodeLike,
} from "../../src/modem/modem-host";
import { RENDER_QUANTUM } from "../../src/modem/modulator";

class FakePort {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  sent: unknown[] = [];
  postMessage(m: unknown) {
    this.sent.push(m);
  }
}

let registered: Record<string, new (o?: unknown) => any>;

beforeAll(() => {
  registered = {};
  (globalThis as any).AudioWorkletProcessor = class {
    port = new FakePort();
  };
  (globalThis as any).registerProcessor = (n: string, c: any) => (registered[n] = c);
});

describe("encoder worklet", () => {
  it("starts on the next quantum after tx, reports done, and aborts", async () => {
    await import("../../src/modem/afsk-encoder.worklet");
    const p = new registered["afsk-encoder"]({ processorOptions: { sampleRate: 48000 } });
    const out = [[new Float32Array(RENDER_QUANTUM)]];
    p.process([], out);
    expect(out[0][0].every((v: number) => v === 0)).toBe(true);

    p.port.onmessage!({ data: { type: "tx", bytes: new Uint8Array([1, 2, 3]) } });
    p.process([], out);
    expect(out[0][0].some((v: number) => v !== 0)).toBe(true);
    expect(p.port.sent).toContainEqual({ type: "started" });

    p.port.onmessage!({ data: { type: "abort" } });
    p.process([], out);
    expect(out[0][0].every((v: number) => v === 0)).toBe(true);
    expect(p.port.sent).toContainEqual({ type: "aborted" });
  });

  it("reports done when the frame finishes", async () => {
    await import("../../src/modem/afsk-encoder.worklet");
    const p = new registered["afsk-encoder"]({ processorOptions: { sampleRate: 48000 } });
    const out = [[new Float32Array(RENDER_QUANTUM)]];
    p.port.onmessage!({ data: { type: "tx", bytes: new Uint8Array([1]) } });
    for (let i = 0; i < 2000 && !p.port.sent.some((m: any) => m.type === "done"); i++) p.process([], out);
    expect(p.port.sent).toContainEqual({ type: "done" });
  });
});

describe("decoder worklet", () => {
  it("reports channel state changes and pauses while emitting", async () => {
    await import("../../src/modem/afsk-decoder.worklet");
    const p = new registered["afsk-decoder"]({ processorOptions: { sampleRate: 48000 } });
    p.port.onmessage!({ data: { type: "config", micGranted: true } });
    expect(p.port.sent).toContainEqual({ type: "channel", state: "quiet" });
    p.port.onmessage!({ data: { type: "config", emitting: true } });
    expect(p.port.sent).toContainEqual({ type: "channel", state: "unavailable" });
    expect(p.process([[new Float32Array(RENDER_QUANTUM)]])).toBe(true);
  });
});

function makeDeps(opts: { addModuleFails?: boolean; micError?: string } = {}) {
  const log: { ctxOptions?: unknown; nodes: { name: string; options: any; node: WorkletNodeLike & { port: FakePort } }[]; mic?: unknown; stopped: number } =
    { nodes: [], stopped: 0 };
  const ctx: AudioContextLike = {
    sampleRate: 44100,
    destination: {},
    audioWorklet: {
      addModule: async () => {
        if (opts.addModuleFails) throw new Error("bad module");
      },
    },
    resume: async () => {},
    close: async () => {},
    createMediaStreamSource: () => ({ connect: () => {}, disconnect: () => {} }),
    createGain: () => ({ gain: { value: 1 }, connect: () => {}, disconnect: () => {} }),
  };
  const deps: ModemHostDeps = {
    createContext: () => ctx,
    createWorkletNode: (_c, name, options) => {
      const node = { port: new FakePort(), connect: () => {}, disconnect: () => {} };
      log.nodes.push({ name, options, node });
      return node;
    },
    getUserMedia: async (c) => {
      log.mic = c;
      if (opts.micError) throw Object.assign(new Error("denied"), { name: opts.micError });
      return { getTracks: () => [{ stop: () => log.stopped++ }] };
    },
  };
  return { deps, log };
}

const urls = { encoderModuleUrl: "e.js", decoderModuleUrl: "d.js" };

describe("ModemHost", () => {
  it("passes the native sample rate and processes mic with all DSP off", async () => {
    const { deps, log } = makeDeps();
    const host = new ModemHost(urls, deps);
    expect(await host.initTx()).toEqual({ ok: true });
    expect(await host.startRx()).toEqual({ ok: true });
    expect(log.nodes.map((n) => n.options.processorOptions.sampleRate)).toEqual([44100, 44100]);
    expect(log.mic).toEqual(MIC_CONSTRAINTS);
    expect(MIC_CONSTRAINTS.audio).toEqual({ echoCancellation: false, noiseSuppression: false, autoGainControl: false });
  });

  it("tx resolves on done and abort resolves aborted", async () => {
    const { deps, log } = makeDeps();
    const host = new ModemHost(urls, deps);
    await host.initTx();
    const enc = log.nodes[0].node;
    const t1 = host.tx(new Uint8Array([1]));
    expect(enc.port.sent[0]).toMatchObject({ type: "tx" });
    enc.port.onmessage!({ data: { type: "done" } });
    expect(await t1).toBe("done");
    const t2 = host.tx(new Uint8Array([2]));
    host.abort();
    expect(enc.port.sent).toContainEqual({ type: "abort" });
    expect(await t2).toBe("aborted");
  });

  it("forwards decoder events", async () => {
    const { deps, log } = makeDeps();
    const host = new ModemHost(urls, deps);
    const frames: Uint8Array[] = [];
    host.setListeners({ onFrame: (b) => frames.push(b) });
    await host.startRx();
    log.nodes[0].node.port.onmessage!({ data: { type: "frame", bytes: new Uint8Array([9]) } });
    expect(frames).toHaveLength(1);
  });

  it("reports AUDIO_FAULT when addModule fails", async () => {
    const { deps } = makeDeps({ addModuleFails: true });
    const host = new ModemHost(urls, deps);
    expect(await host.initTx()).toMatchObject({ ok: false, reason: "AUDIO_FAULT" });
    expect(host.faulted).toBe(true);
  });

  it("reports PERMISSION_DENIED when the microphone is refused", async () => {
    const { deps } = makeDeps({ micError: "NotAllowedError" });
    const host = new ModemHost(urls, deps);
    expect(await host.startRx()).toMatchObject({ ok: false, reason: "PERMISSION_DENIED" });
    expect(host.faulted).toBe(false);
  });
});
