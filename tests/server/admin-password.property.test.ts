import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  DEFAULT_SCRYPT_PARAMS,
  generateTemporaryPassword,
  hashPassword,
  needsRehash,
  normalisePassword,
  validatePasswordPolicy,
  verifyPassword,
  TEMP_PASSWORD_ALPHABET,
} from "../../src/server/admin/password";
import { COMMON_PASSWORDS } from "../../src/server/admin/common-passwords";

const TEST_COST = { N: 16, r: 8, p: 1 };
const common = [...COMMON_PASSWORDS];

const upperSome = (s: string, flips: boolean[]) =>
  [...s].map((c, i) => (flips[i % flips.length] ? c.toUpperCase() : c)).join("");

const arbUsername = fc.stringMatching(/^[a-z0-9][a-z0-9._-]{2,31}$/);

describe("Property 9: Password policy predicate", () => {
  // Feature: ghostlink-admin-maps, Property 9: Password policy predicate
  // **Validates: Requirements 8.6, 8.8, 8.20**
  it("Feature: ghostlink-admin-maps, Property 9: Password policy predicate", () => {
    const arbPassword = fc.oneof(
      fc.string({ minLength: 0, maxLength: 140 }),
      fc.string({ minLength: 8, maxLength: 12 }),
      fc.string({ minLength: 126, maxLength: 131 }),
      fc.string({ unit: "grapheme", minLength: 8, maxLength: 12 }),
      fc.constantFrom("ＡＢＣＤＥＦＧＨＩＪ", "ｐａｓｓｗｏｒｄ１２３", "ﬁﬁﬁﬁﬁ"),
      fc
        .tuple(fc.constantFrom(...common), fc.array(fc.boolean(), { minLength: 1, maxLength: 8 }))
        .map(([c, f]) => upperSome(c, f)),
    );
    fc.assert(
      fc.property(arbPassword, arbUsername, fc.boolean(), (p, u, useUsername) => {
        // Sometimes make the password the username in another case, padded to a valid length.
        const candidate = useUsername ? upperSome(u.padEnd(10, "x"), [true, false]) : p;
        const user = useUsername ? u.padEnd(10, "x") : u;
        const n = candidate.normalize("NFKC");
        const length = Array.from(n).length;
        const expected =
          length >= 10 &&
          length <= 128 &&
          !COMMON_PASSWORDS.has(n.toLowerCase()) &&
          n.toLowerCase() !== user.normalize("NFKC").toLowerCase();
        expect(validatePasswordPolicy(candidate, user).ok).toBe(expected);
      }),
      { numRuns: 500 },
    );
  });

  it("has no composition rules and no expiry: lowercase-only and digit-only passwords pass", () => {
    expect(validatePasswordPolicy("zebra giraffe lion", "ann").ok).toBe(true);
    expect(validatePasswordPolicy("4815162342", "ann").ok).toBe(true);
  });

  it("names the rule that failed", () => {
    expect(validatePasswordPolicy("short", "ann")).toEqual({ ok: false, rule: "length" });
    expect(validatePasswordPolicy("x".repeat(129), "ann")).toEqual({ ok: false, rule: "length" });
    expect(validatePasswordPolicy("PassWord123", "ann")).toEqual({ ok: false, rule: "common" });
    expect(validatePasswordPolicy("Annabelle.Lee", "annabelle.lee")).toEqual({ ok: false, rule: "username" });
  });

  it("counts length after NFKC, so ten fullwidth digits are ten characters", () => {
    expect(normalisePassword("１２３４５６７８９０")).toBe("1234567890");
    expect(validatePasswordPolicy("４８１５１６２３４２", "ann").ok).toBe(true);
    expect(validatePasswordPolicy("１２３４５６７８９０", "ann")).toEqual({ ok: false, rule: "common" });
  });
});

describe("Property 10: Password hash round trip", () => {
  // Feature: ghostlink-admin-maps, Property 10: Password hash round trip
  // **Validates: Requirements 8.9, 8.10, 8.11**
  const arbAccepted = fc
    .string({ minLength: 10, maxLength: 40 })
    .filter((p) => validatePasswordPolicy(p, "someone").ok);

  it("Feature: ghostlink-admin-maps, Property 10: Password hash round trip", async () => {
    await fc.assert(
      fc.asyncProperty(arbAccepted, arbAccepted, async (first, second) => {
        const stored = await hashPassword(first, TEST_COST);
        expect(stored.startsWith("scrypt$16$8$1$")).toBe(true);
        expect(await verifyPassword(first, stored)).toBe(true);
        if (normalisePassword(first) !== normalisePassword(second)) {
          expect(await verifyPassword(second, stored)).toBe(false);
        }
      }),
      { numRuns: 100 },
    );
  }, 120_000);

  it("Property 10: needsRehash is true for weaker cost and false for the current cost", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(2, 4, 8, 16, 32),
        fc.constantFrom(1, 2, 4),
        async (N, p) => {
          const weak = await hashPassword("correct horse battery", { N, r: 1, p });
          expect(needsRehash(weak, { N: N * 2, r: 1, p })).toBe(true);
          expect(needsRehash(weak, { N, r: 2, p })).toBe(true);
          expect(needsRehash(weak, { N, r: 1, p: p + 1 })).toBe(true);
          expect(needsRehash(weak, { N, r: 1, p })).toBe(false);
          expect(needsRehash(weak, { N: N / 2 < 2 ? 2 : N / 2, r: 1, p })).toBe(false);
        },
      ),
      { numRuns: 100 },
    );
  }, 120_000);

  it("production default cost is N=131072, r=8, p=1", async () => {
    expect(DEFAULT_SCRYPT_PARAMS).toEqual({ N: 131072, r: 8, p: 1 });
    const stored = await hashPassword("a production cost password");
    expect(stored.startsWith("scrypt$131072$8$1$")).toBe(true);
    expect(stored.split("$")).toHaveLength(6);
    expect(Buffer.from(stored.split("$")[4], "base64")).toHaveLength(16);
    expect(needsRehash(stored)).toBe(false);
    expect(needsRehash(await hashPassword("a production cost password", TEST_COST))).toBe(true);
    expect(await verifyPassword("a production cost password", stored)).toBe(true);
  }, 60_000);

  it("uses a fresh salt per hash", async () => {
    const a = await hashPassword("same password here", TEST_COST);
    const b = await hashPassword("same password here", TEST_COST);
    expect(a).not.toBe(b);
  });

  it("returns false for an unreadable stored value and never echoes inputs in errors", async () => {
    expect(await verifyPassword("whatever password", "not-a-hash")).toBe(false);
    expect(await verifyPassword("whatever password", "scrypt$3$8$1$AAAA$AAAA")).toBe(false);
    expect(needsRehash("not-a-hash")).toBe(true);
    const secret = "secret-value-12345";
    await expect(hashPassword(secret, { N: 3, r: 8, p: 1 })).rejects.toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(secret) }),
    );
  });

  it("generates 16-character temporary passwords from the alphabet", () => {
    for (let i = 0; i < 50; i += 1) {
      const t = generateTemporaryPassword();
      expect(t).toHaveLength(16);
      for (const c of t) expect(TEMP_PASSWORD_ALPHABET).toContain(c);
    }
  });
});
