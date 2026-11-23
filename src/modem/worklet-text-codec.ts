// UTF-8 `TextEncoder` and `TextDecoder` for the worklet bundles (scripts/build-worklets.ts injects this file).
// `AudioWorkletGlobalScope` has no text codecs, and the protocol modules the decoder worklet imports create them at
// module load (`pour-payload.ts`, `ticket-body.ts`). Without this the decoder worklet fails to register and the
// Driver App enters `AUDIO_FAULT` (Req 1.6, 2.1). The native classes are used wherever they exist.

/** Strict UTF-8 decoder: with `fatal` it throws `TypeError` on malformed input, else it emits U+FFFD. */
export class Utf8Decoder {
  readonly encoding = "utf-8";
  readonly fatal: boolean;

  constructor(label = "utf-8", options: { fatal?: boolean } = {}) {
    if (!/^utf-?8$/i.test(label)) throw new RangeError(`Unsupported encoding ${label}`);
    this.fatal = options.fatal === true;
  }

  decode(input?: ArrayBufferView | ArrayBuffer): string {
    if (input === undefined) return "";
    const b =
      input instanceof Uint8Array
        ? input
        : ArrayBuffer.isView(input)
          ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
          : new Uint8Array(input);
    let out = "";
    let i = 0;
    // Skip a byte order mark, as the native decoder does by default.
    if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) i = 3;
    while (i < b.length) {
      const c = b[i];
      let need = 0;
      let cp = 0;
      let lower = 0x80;
      let upper = 0xbf;
      if (c < 0x80) {
        out += String.fromCharCode(c);
        i++;
        continue;
      } else if (c >= 0xc2 && c <= 0xdf) {
        need = 1;
        cp = c & 0x1f;
      } else if (c >= 0xe0 && c <= 0xef) {
        need = 2;
        cp = c & 0x0f;
        if (c === 0xe0) lower = 0xa0;
        if (c === 0xed) upper = 0x9f;
      } else if (c >= 0xf0 && c <= 0xf4) {
        need = 3;
        cp = c & 0x07;
        if (c === 0xf0) lower = 0x90;
        if (c === 0xf4) upper = 0x8f;
      } else {
        out += this.bad();
        i++;
        continue;
      }
      let j = 1;
      for (; j <= need; j++) {
        const n = b[i + j];
        if (n === undefined || n < lower || n > upper) break;
        cp = (cp << 6) | (n & 0x3f);
        lower = 0x80;
        upper = 0xbf;
      }
      if (j <= need) {
        out += this.bad();
        i += j; // the bytes consumed so far form one malformed sequence
        continue;
      }
      out += String.fromCodePoint(cp);
      i += need + 1;
    }
    return out;
  }

  private bad(): string {
    if (this.fatal) throw new TypeError("The encoded data was not valid utf-8.");
    return "\uFFFD";
  }
}

/** UTF-8 encoder. Lone surrogates become U+FFFD, as with the native encoder. */
export class Utf8Encoder {
  readonly encoding = "utf-8";

  encode(input = ""): Uint8Array {
    const out: number[] = [];
    for (let i = 0; i < input.length; i++) {
      let cp = input.charCodeAt(i);
      if (cp >= 0xd800 && cp <= 0xdbff) {
        const next = input.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          cp = 0x10000 + ((cp - 0xd800) << 10) + (next - 0xdc00);
          i++;
        } else {
          cp = 0xfffd;
        }
      } else if (cp >= 0xdc00 && cp <= 0xdfff) {
        cp = 0xfffd;
      }
      if (cp < 0x80) out.push(cp);
      else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
      else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    }
    return Uint8Array.from(out);
  }
}

type Globals = { TextDecoder?: typeof globalThis.TextDecoder; TextEncoder?: typeof globalThis.TextEncoder };
const g = globalThis as unknown as Globals;

// esbuild `inject` replaces the free identifiers `TextDecoder` and `TextEncoder` in the bundle with these exports.
const NativeDecoder = g.TextDecoder;
const NativeEncoder = g.TextEncoder;
export { NativeDecoder as NativeTextDecoder, NativeEncoder as NativeTextEncoder };
const WorkletTextDecoder = (NativeDecoder ?? Utf8Decoder) as unknown as typeof globalThis.TextDecoder;
const WorkletTextEncoder = (NativeEncoder ?? Utf8Encoder) as unknown as typeof globalThis.TextEncoder;
export { WorkletTextDecoder as TextDecoder, WorkletTextEncoder as TextEncoder };
