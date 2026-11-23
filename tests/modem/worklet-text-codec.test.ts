import { describe, it, expect } from "vitest";
import { Utf8Decoder, Utf8Encoder } from "../../src/modem/worklet-text-codec";

// The worklet codec stands in for the native classes inside AudioWorkletGlobalScope (Req 1.6, 2.1).
describe("worklet UTF-8 codec", () => {
  const nativeFatal = new TextDecoder("utf-8", { fatal: true });
  const native = new TextDecoder("utf-8");
  const enc = new TextEncoder();

  it("encodes like the native TextEncoder", () => {
    for (const s of ["", "TICKET 10482", "6.0 m³", "Café Arima", "\u{1F69A}", "a\uD800b", "\uDC00"]) {
      expect(Array.from(new Utf8Encoder().encode(s))).toEqual(Array.from(enc.encode(s)));
    }
  });

  it("decodes valid input like the native TextDecoder", () => {
    for (const s of ["", "KAMAL CONSTRUCTION", "m³ é ü", "\u{1F69A} RM-07"]) {
      const bytes = enc.encode(s);
      expect(new Utf8Decoder("utf-8", { fatal: true }).decode(bytes)).toBe(nativeFatal.decode(bytes));
    }
  });

  it("throws on malformed input in fatal mode and replaces it otherwise, like the native decoder", () => {
    const cases = [[0xff], [0xc3], [0xe2, 0x82], [0xed, 0xa0, 0x80], [0xf4, 0x90, 0x80, 0x80], [0xc0, 0xaf], [0x41, 0x80, 0x42]];
    for (const c of cases) {
      const bytes = Uint8Array.from(c);
      expect(() => new Utf8Decoder("utf-8", { fatal: true }).decode(bytes)).toThrow(TypeError);
      expect(() => nativeFatal.decode(bytes)).toThrow(TypeError);
      expect(new Utf8Decoder().decode(bytes)).toBe(native.decode(bytes));
    }
  });
});
