import { describe, it, expect, vi, afterEach } from "vitest";
import { RadioFrameBuffer } from "../../src/server/ingest/radio-buffer";

const connErr = () => Object.assign(new Error("down"), { code: "ECONNREFUSED" });
const frame = (n: number) => new Uint8Array([n]);

afterEach(() => vi.useRealTimers());

describe("RadioFrameBuffer", () => {
  it("drops the oldest frame and logs on overflow", () => {
    const log = vi.fn();
    const b = new RadioFrameBuffer({ ingest: async () => {}, probe: async () => {}, maxFrames: 2, log });
    for (let i = 1; i <= 3; i++) b.push(frame(i), new Date(i));
    b.stop();
    expect(b.snapshot().map((f) => f.bytes[0])).toEqual([2, 3]);
    expect(b.dropped).toBe(1);
    expect(log).toHaveBeenCalledOnce();
  });

  it("flushes in order with the original receivedAt", async () => {
    const seen: [number, number][] = [];
    const b = new RadioFrameBuffer({
      ingest: async (bytes, ch, at) => {
        expect(ch).toBe("RADIO");
        seen.push([bytes[0], at.getTime()]);
      },
      probe: async () => {},
    });
    [1, 2, 3].forEach((n) => b.push(frame(n), new Date(n * 1000)));
    expect(await b.flush()).toBe(3);
    expect(seen).toEqual([[1, 1000], [2, 2000], [3, 3000]]);
    expect(b.size).toBe(0);
    expect(b.degraded).toBe(false);
  });

  it("stops at the first connection error and keeps the remainder", async () => {
    let calls = 0;
    const b = new RadioFrameBuffer({
      ingest: async () => {
        if (++calls === 2) throw connErr();
      },
      probe: async () => {},
    });
    [1, 2, 3].forEach((n) => b.push(frame(n)));
    expect(await b.flush()).toBe(1);
    expect(b.snapshot().map((f) => f.bytes[0])).toEqual([2, 3]);
    expect(b.degraded).toBe(true);
    b.stop();
  });

  it("discards a frame rejected for a non-connection reason and continues", async () => {
    const onRejected = vi.fn();
    const b = new RadioFrameBuffer({
      ingest: async (bytes) => {
        if (bytes[0] === 1) throw Object.assign(new Error("bad"), { status: 400 });
      },
      probe: async () => {},
      onRejected,
    });
    b.push(frame(1));
    b.push(frame(2));
    expect(await b.flush()).toBe(2);
    expect(onRejected).toHaveBeenCalledOnce();
    expect(b.size).toBe(0);
  });

  it("probes every 5 s while degraded and flushes once the probe succeeds", async () => {
    vi.useFakeTimers();
    let up = false;
    const probe = vi.fn(async () => {
      if (!up) throw connErr();
    });
    const ingest = vi.fn(async () => {});
    const b = new RadioFrameBuffer({ ingest, probe });
    b.push(frame(1));
    await vi.advanceTimersByTimeAsync(5000);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(ingest).not.toHaveBeenCalled();
    up = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(ingest).toHaveBeenCalledOnce();
    expect(b.degraded).toBe(false);
    await vi.advanceTimersByTimeAsync(20000);
    expect(probe).toHaveBeenCalledTimes(2);
  });
});
