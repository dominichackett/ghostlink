import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  ABSOLUTE_TIMEOUT_MS,
  IDLE_TIMEOUT_MS,
  buildClearedSessionCookie,
  buildSessionCookie,
  csrfFor,
  csrfMatches,
  evaluateSession,
  hashToken,
  newToken,
  safeEqual,
} from "./session";

describe("session tokens", () => {
  it("newToken is 32 random bytes in base64url and hashToken is 64 hex chars", () => {
    const t = newToken();
    expect(Buffer.from(t, "base64url")).toHaveLength(32);
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newToken()).not.toBe(t);
    expect(hashToken(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(t)).not.toContain(t);
  });

  it("csrfFor is deterministic and differs per token", () => {
    const a = newToken();
    const b = newToken();
    expect(csrfFor(a)).toBe(csrfFor(a));
    expect(csrfFor(a)).not.toBe(csrfFor(b));
    expect(csrfMatches(a, csrfFor(a))).toBe(true);
    expect(csrfMatches(a, csrfFor(b))).toBe(false);
    expect(csrfMatches(a, "")).toBe(false);
  });

  it("safeEqual handles equal, different and different-length strings", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});

describe("session cookie", () => {
  it("has HttpOnly, SameSite=Strict, Path=/ and no expiry", () => {
    const c = buildSessionCookie("tok", false);
    expect(c).toBe("ghostlink_admin=tok; Path=/; HttpOnly; SameSite=Strict");
    expect(c).not.toMatch(/Secure|Expires|Max-Age/i);
  });
  it("adds Secure only over HTTPS", () => {
    expect(buildSessionCookie("tok", true)).toMatch(/; Secure$/);
    expect(buildClearedSessionCookie(true)).toMatch(/Max-Age=0; Secure$/);
    expect(buildClearedSessionCookie(false)).not.toMatch(/Secure/);
  });
});

describe("evaluateSession boundaries", () => {
  const created = new Date("2025-01-01T00:00:00Z");
  const at = (ms: number) => new Date(created.getTime() + ms);
  it("idle at exactly 15 minutes, valid just before", () => {
    const row = { createdAt: created, lastSeenAt: created };
    expect(evaluateSession(row, true, at(IDLE_TIMEOUT_MS - 1))).toBe("valid");
    expect(evaluateSession(row, true, at(IDLE_TIMEOUT_MS))).toBe("idle");
  });
  it("absolute at exactly 8 hours even when recently active", () => {
    const row = { createdAt: created, lastSeenAt: at(ABSOLUTE_TIMEOUT_MS - 1000) };
    expect(evaluateSession(row, true, at(ABSOLUTE_TIMEOUT_MS - 1))).toBe("valid");
    expect(evaluateSession(row, true, at(ABSOLUTE_TIMEOUT_MS))).toBe("absolute");
  });
  it("disabled account is not valid", () => {
    const row = { createdAt: created, lastSeenAt: created };
    expect(evaluateSession(row, false, at(1))).toBe("disabled");
  });
});

describe("evaluateSession properties", () => {
  // Feature: ghostlink-admin-maps, Property 12: Session validity is a pure function of time and account state
  // **Validates: Requirements 9.6, 9.7, 9.23**
  it("Feature: ghostlink-admin-maps, Property 12: Session validity is a pure function of time and account state", () => {
    const ms = fc.integer({ min: 0, max: 2 * ABSOLUTE_TIMEOUT_MS });
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 4_000_000_000_000 }),
        ms,
        ms,
        fc.boolean(),
        (base, createdAge, idleAge, enabled) => {
          const now = new Date(base + 3 * ABSOLUTE_TIMEOUT_MS);
          const createdAt = new Date(now.getTime() - createdAge);
          const lastSeenAt = new Date(now.getTime() - idleAge);
          const row = { createdAt, lastSeenAt };
          const result = evaluateSession(row, enabled, now);
          const idleOk = idleAge < IDLE_TIMEOUT_MS;
          const absOk = createdAge < ABSOLUTE_TIMEOUT_MS;
          expect(result === "valid").toBe(idleOk && absOk && enabled);
          if (!idleOk) expect(result).toBe("idle");
          else if (!absOk) expect(result).toBe("absolute");
          else if (!enabled) expect(result).toBe("disabled");
          // Pure: same inputs, same output.
          expect(evaluateSession(row, enabled, now)).toBe(result);
        },
      ),
      { numRuns: 500 },
    );
  });
});
