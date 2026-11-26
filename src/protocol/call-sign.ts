// Shared call sign pattern: 1 to CALL_SIGN_LEN characters of [A-Z0-9-] (Req 5.1, 5.2).
import { CALL_SIGN_LEN } from "./constants";

export const CALL_SIGN_RE = new RegExp(`^[A-Z0-9-]{1,${CALL_SIGN_LEN}}$`);

export function isValidCallSign(s: string): boolean {
  return CALL_SIGN_RE.test(s);
}

export function normaliseCallSignInput(s: string): string {
  return s.toUpperCase();
}
