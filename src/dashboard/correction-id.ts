// Correction ID of the correction dialogs: a UUID v4 made when a dialog opens and reused on retry (Req 30.7, 38.4).
// `crypto.randomUUID` exists only in secure contexts, and the dashboard is served over plain HTTP on the LAN, so the ID
// is built from `getRandomValues`, which every context has.

export type RandomBytes = (bytes: Uint8Array) => Uint8Array;

const browserRandom: RandomBytes = (bytes) => globalThis.crypto.getRandomValues(bytes);

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));

/** RFC 4122 version 4 UUID, lower case, 36 characters. */
export function newCorrectionId(random: RandomBytes = browserRandom): string {
  const b = random(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40; // version 4
  b[8] = (b[8]! & 0x3f) | 0x80; // variant 10
  const h = (i: number) => HEX[b[i]!]!;
  return `${h(0)}${h(1)}${h(2)}${h(3)}-${h(4)}${h(5)}-${h(6)}${h(7)}-${h(8)}${h(9)}-${h(10)}${h(11)}${h(12)}${h(13)}${h(14)}${h(15)}`;
}

export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
