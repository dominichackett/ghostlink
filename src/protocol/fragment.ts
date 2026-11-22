/** Ticket Body fragmentation (Req 3.21, 3.22). */
export const MIN_FRAGMENT_SIZE = 16;
export const MAX_FRAGMENT_SIZE = 248;

/** Splits `body` into consecutive pieces of `fragSize` bytes (the last may be shorter). Concatenation equals `body`. */
export function fragment(body: Uint8Array, fragSize: number): Uint8Array[] {
  if (!Number.isInteger(fragSize) || fragSize < MIN_FRAGMENT_SIZE || fragSize > MAX_FRAGMENT_SIZE) {
    throw new RangeError(`fragSize must be an integer from ${MIN_FRAGMENT_SIZE} to ${MAX_FRAGMENT_SIZE}`);
  }
  const out: Uint8Array[] = [];
  for (let o = 0; o < body.length; o += fragSize) out.push(body.subarray(o, o + fragSize));
  return out;
}

export function concatFragments(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
