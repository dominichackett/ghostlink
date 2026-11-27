import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { normaliseUsername, validateUsername } from "../../src/server/admin/username";
import { COMMON_PASSWORDS, isCommonPassword } from "../../src/server/admin/common-passwords";

const PATTERN = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const RESERVED = ["system", "host-cli"];

const usernameChars = "abcdefghijklmnopqrstuvwxyz0123456789._-ABCXYZ ";
const nearMiss = fc
  .array(fc.constantFrom(...usernameChars.split("")), { minLength: 0, maxLength: 36 })
  .map((a) => a.join(""));
const anyString = fc.oneof(nearMiss, fc.string({ maxLength: 40 }), fc.constantFrom("system", "SYSTEM", "Host-CLI", "host-cli", "ab", "a".repeat(32), "a".repeat(33)));

describe("Property 22: Username validation predicate", () => {
  // Feature: ghostlink-admin-maps, Property 22: Username validation predicate
  // **Validates: Requirements 8.2, 8.3, 8.4, 8.21**
  it("Feature: ghostlink-admin-maps, Property 22: Username validation predicate", () => {
    fc.assert(
      fc.property(anyString, (s) => {
        const lower = s.toLowerCase();
        const expected = PATTERN.test(lower) && !RESERVED.includes(lower);
        const result = validateUsername(s);
        expect(result.ok).toBe(expected);
        if (result.ok) {
          expect(result.username).toBe(lower);
          expect(normaliseUsername(normaliseUsername(s))).toBe(normaliseUsername(s));
        }
      }),
      { numRuns: 500 },
    );
  });

  it("Property 22: strings differing only in letter case normalise to the same value", () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z0-9][a-z0-9._-]{2,31}$/),
        fc.array(fc.boolean(), { minLength: 32, maxLength: 32 }),
        (base, flips) => {
          const varied = [...base].map((c, i) => (flips[i] ? c.toUpperCase() : c)).join("");
          expect(normaliseUsername(varied)).toBe(normaliseUsername(base));
          expect(validateUsername(varied).ok).toBe(validateUsername(base).ok);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("rejects the reserved names in any case and accepts a plain name", () => {
    expect(validateUsername("System")).toEqual({ ok: false, rule: "reserved" });
    expect(validateUsername("HOST-CLI")).toEqual({ ok: false, rule: "reserved" });
    expect(validateUsername("ab")).toEqual({ ok: false, rule: "pattern" });
    expect(validateUsername("-abc")).toEqual({ ok: false, rule: "pattern" });
    expect(validateUsername("Ann.Lee")).toEqual({ ok: true, username: "ann.lee" });
  });
});

describe("Common Password List", () => {
  it("holds at least 200 lowercase entries of 10 or more characters", () => {
    expect(COMMON_PASSWORDS.size).toBeGreaterThanOrEqual(200);
    for (const entry of COMMON_PASSWORDS) {
      expect(entry.length).toBeGreaterThanOrEqual(10);
      expect(entry).toBe(entry.toLowerCase());
    }
  });

  it("matches without case", () => {
    expect(isCommonPassword("PassWord123")).toBe(true);
    expect(isCommonPassword("not-on-the-list-9x")).toBe(false);
  });
});
