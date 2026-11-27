// Pure admin session helpers (Req 9.3, 9.4, 9.5, 9.6, 9.7, 9.14, 9.23).
// No clock, database or environment access: the caller injects `now`.
//
// Secrets: nothing here is keyed by a configured secret. As design.md
// specifies, the CSRF Token is HMAC-SHA-256 keyed by the session token's own
// bytes, so no server-wide HMAC secret exists and none needs storing.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE_NAME = "ghostlink_admin";
export const CSRF_HEADER = "X-GhostLink-CSRF";
export const IDLE_TIMEOUT_MS = 15 * 60 * 1000;
export const ABSOLUTE_TIMEOUT_MS = 8 * 60 * 60 * 1000;
const CSRF_CONTEXT = "ghostlink-csrf-v1";

export type SessionStatus = "valid" | "idle" | "absolute" | "disabled";

export interface SessionTimes {
  createdAt: Date;
  lastSeenAt: Date;
}

/** 32 random bytes as base64url (Req 9.1). */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/** SHA-256 of the token as 64 lowercase hex characters. Only this is stored (Req 9.5). */
export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** base64url(HMAC-SHA256(key = token bytes, data = "ghostlink-csrf-v1")). */
export function csrfFor(token: string): string {
  return createHmac("sha256", Buffer.from(token, "base64url"))
    .update(CSRF_CONTEXT, "utf8")
    .digest("base64url");
}

/** Constant-time string comparison; false on any length mismatch. */
export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) {
    // Compare against itself so the work done does not depend on the mismatch.
    timingSafeEqual(ba, ba);
    return false;
  }
  return timingSafeEqual(ba, bb);
}

/** True when `supplied` is the CSRF Token for `token`. */
export function csrfMatches(token: string, supplied: string): boolean {
  return safeEqual(csrfFor(token), supplied);
}

/**
 * Valid only while the last activity is under 15 minutes old, the creation is
 * under 8 hours old and the account is enabled (Req 9.6, 9.7, 9.23).
 * Otherwise returns the first violated condition: idle, absolute, disabled.
 */
export function evaluateSession(
  row: SessionTimes,
  accountEnabled: boolean,
  now: Date,
): SessionStatus {
  const t = now.getTime();
  if (t - row.lastSeenAt.getTime() >= IDLE_TIMEOUT_MS) return "idle";
  if (t - row.createdAt.getTime() >= ABSOLUTE_TIMEOUT_MS) return "absolute";
  if (!accountEnabled) return "disabled";
  return "valid";
}

/**
 * Set-Cookie value for the session cookie (Req 9.3, 9.4): HttpOnly,
 * SameSite=Strict, Path=/, no expiry attribute, and Secure only over HTTPS.
 */
export function buildSessionCookie(token: string, https: boolean): string {
  return `${SESSION_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Strict${https ? "; Secure" : ""}`;
}

/** Set-Cookie value that clears the session cookie on sign-out (Req 9.9). */
export function buildClearedSessionCookie(https: boolean): string {
  return `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${https ? "; Secure" : ""}`;
}
