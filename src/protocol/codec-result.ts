/** Result type shared by payload decoders. `reason` is a short machine-readable string. */
export type DecodeResult<T> = { ok: true; value: T } | { ok: false; reason: string };

export const decodeOk = <T>(value: T): DecodeResult<T> => ({ ok: true, value });
export const decodeFail = <T = never>(reason: string): DecodeResult<T> => ({ ok: false, reason });
