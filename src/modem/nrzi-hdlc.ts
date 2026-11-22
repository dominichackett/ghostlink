/** HDLC framing and NRZI line coding for the Bell 202 modem (Req 1.2, 1.5). */

export const HDLC_FLAG = 0x7e;
export const BAUD = 1200;
export const MARK_HZ = 1200;
export const SPACE_HZ = 2200;
export const PREAMBLE_MS = 300;
export const DEFAULT_LEADING_FLAGS = 2;
export const DEFAULT_TRAILING_FLAGS = 2;
/** Consecutive 1-bits after which a 0 is inserted. */
export const STUFF_RUN = 5;

/** Number of preamble bits for a duration at 1200 baud (300 ms -> 360). */
export function preambleBitCount(ms: number = PREAMBLE_MS): number {
  return Math.round((ms * BAUD) / 1000);
}

/** Append the 8 bits of a byte, least significant bit first. */
function pushByteLsb(out: number[], byte: number): void {
  for (let i = 0; i < 8; i++) out.push((byte >> i) & 1);
}

/** Bit-stuff a byte sequence: insert a 0 after five consecutive 1-bits. Bytes are LSB first. */
export function stuffBytes(bytes: Uint8Array): number[] {
  const out: number[] = [];
  let ones = 0;
  for (const byte of bytes) {
    for (let i = 0; i < 8; i++) {
      const bit = (byte >> i) & 1;
      out.push(bit);
      if (bit === 1) {
        ones++;
        if (ones === STUFF_RUN) {
          out.push(0);
          ones = 0;
        }
      } else {
        ones = 0;
      }
    }
  }
  return out;
}

/**
 * Build the pre-NRZI bit stream: flags, stuffed body, flags.
 * Flags are never stuffed. The body is the complete frame including its CRC.
 */
export function hdlcEncode(
  frameBytes: Uint8Array,
  leadingFlags = DEFAULT_LEADING_FLAGS,
  trailingFlags = DEFAULT_TRAILING_FLAGS,
): Uint8Array {
  const bits: number[] = [];
  for (let i = 0; i < leadingFlags; i++) pushByteLsb(bits, HDLC_FLAG);
  for (const b of stuffBytes(frameBytes)) bits.push(b);
  for (let i = 0; i < trailingFlags; i++) pushByteLsb(bits, HDLC_FLAG);
  return Uint8Array.from(bits);
}

/** Remove bit stuffing. Returns null on a run of six or more 1-bits (flag or abort). Trailing partial byte bits are dropped. */
export function hdlcDestuff(bits: ArrayLike<number>): Uint8Array | null {
  const data: number[] = [];
  let ones = 0;
  for (let i = 0; i < bits.length; i++) {
    const bit = bits[i];
    if (ones === STUFF_RUN) {
      if (bit === 1) return null;
      ones = 0; // stuffed zero, drop it
      continue;
    }
    data.push(bit);
    ones = bit === 1 ? ones + 1 : 0;
  }
  const bytes = new Uint8Array(data.length >> 3);
  for (let i = 0; i < bytes.length; i++) {
    let v = 0;
    for (let j = 0; j < 8; j++) v |= data[i * 8 + j] << j;
    bytes[i] = v;
  }
  return bytes;
}

/**
 * NRZI encode. A 0 toggles the tone and a 1 keeps it.
 * Output is one tone per bit: 1 = mark (1200 Hz), 0 = space (2200 Hz).
 */
export function nrziEncode(bits: ArrayLike<number>, initialTone: 0 | 1 = 1): Uint8Array {
  const tones = new Uint8Array(bits.length);
  let tone: number = initialTone;
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === 0) tone ^= 1;
    tones[i] = tone;
  }
  return tones;
}

/** NRZI decode: same tone as the previous bit gives 1, a change gives 0. */
export function nrziDecode(tones: ArrayLike<number>, initialTone: 0 | 1 = 1): Uint8Array {
  const bits = new Uint8Array(tones.length);
  let prev: number = initialTone;
  for (let i = 0; i < tones.length; i++) {
    bits[i] = tones[i] === prev ? 1 : 0;
    prev = tones[i];
  }
  return bits;
}

/**
 * Full transmit tone sequence: preamble of zero bits (alternating mark/space tones),
 * then flags, stuffed frame and closing flags. Starts from the mark tone.
 */
export function buildToneSequence(
  frameBytes: Uint8Array,
  preambleMs: number = PREAMBLE_MS,
): Uint8Array {
  const pre = preambleBitCount(preambleMs);
  const body = hdlcEncode(frameBytes);
  const bits = new Uint8Array(pre + body.length); // preamble bits are 0
  bits.set(body, pre);
  return nrziEncode(bits, 1);
}
