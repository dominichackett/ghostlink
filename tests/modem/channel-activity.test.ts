import { describe, it, expect } from "vitest";
import { ChannelActivityDetector } from "../../src/modem/channel-activity";

const SR = 48000;
const MS = SR / 1000;

function noise(ms: number, amp: number, seed = 1): Float32Array {
  const out = new Float32Array(ms * MS);
  let s = seed;
  for (let i = 0; i < out.length; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    out[i] = (s / 0xffffffff - 0.5) * 2 * amp;
  }
  return out;
}

function tone(ms: number, hz: number, amp: number): Float32Array {
  const out = new Float32Array(ms * MS);
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / SR);
  return out;
}

function ready(quietPeriodMs = 2000) {
  const d = new ChannelActivityDetector(SR, { quietPeriodMs });
  d.setMicrophoneGranted(true);
  d.push(noise(200, 0.01));
  return d;
}

describe("ChannelActivityDetector", () => {
  it("is unavailable without microphone permission", () => {
    const d = new ChannelActivityDetector(SR);
    expect(d.state).toBe("unavailable");
    expect(d.push(tone(100, 1200, 0.5))).toBe("unavailable");
  });

  it("is unavailable while the app is emitting audio", () => {
    const d = ready();
    d.setEmitting(true);
    expect(d.state).toBe("unavailable");
    d.setEmitting(false);
    expect(d.state).toBe("quiet");
  });

  it("stays quiet on steady background noise", () => {
    const d = ready();
    expect(d.push(noise(1000, 0.01, 7))).toBe("quiet");
  });

  it("reports busy on a broadband level above 3x the floor", () => {
    const d = ready();
    expect(d.push(noise(100, 0.05, 3))).toBe("busy");
  });

  it("reports busy on a 1200 Hz or 2200 Hz tone", () => {
    for (const hz of [1200, 2200]) {
      const d = ready();
      expect(d.push(tone(100, hz, 0.1))).toBe("busy");
    }
  });

  it("stays busy until quiet for the quiet period", () => {
    const d = ready(500);
    d.push(tone(100, 1200, 0.3));
    expect(d.state).toBe("busy");
    expect(d.push(noise(400, 0.01, 5))).toBe("busy");
    expect(d.push(noise(200, 0.01, 6))).toBe("quiet");
  });

  it("restarts the quiet period when activity returns", () => {
    const d = ready(500);
    d.push(tone(100, 2200, 0.3));
    d.push(noise(400, 0.01, 5));
    d.push(tone(40, 2200, 0.3));
    expect(d.push(noise(400, 0.01, 6))).toBe("busy");
    expect(d.push(noise(200, 0.01, 8))).toBe("quiet");
  });

  it("does not raise the floor during busy windows", () => {
    const d = ready();
    const before = d.noiseFloor.rms;
    d.push(tone(500, 1200, 0.5));
    expect(d.noiseFloor.rms).toBeCloseTo(before, 10);
  });

  it("handles quanta that do not align with 20 ms windows", () => {
    const d = ready();
    const t = tone(100, 1200, 0.3);
    for (let i = 0; i < t.length; i += 128) d.push(t.subarray(i, i + 128));
    expect(d.state).toBe("busy");
  });
});
