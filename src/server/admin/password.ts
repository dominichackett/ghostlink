// Admin password policy and scrypt hashing (Req 8.6, 8.7, 8.9, 8.10, 8.11, 25.3).
// Nothing in this module logs a password or hash, or puts one in an error message (Req 8.12).

import { randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { isCommonPassword } from "./common-passwords";

export interface ScryptParams {
  N: number;
  r: number;
  p: number;
}

/** Production cost (Req 8.9). Tests may pass a weaker cost as a parameter, never as a global. */
export const DEFAULT_SCRYPT_PARAMS: Readonly<ScryptParams> = Object.freeze({ N: 131072, r: 8, p: 1 });

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;
export const SALT_BYTES = 16;
export const KEY_BYTES = 64;
/** 256 MiB. N=131072, r=8 needs 128 MiB. */
export const SCRYPT_MAXMEM = 256 * 1024 * 1024;
export const MAX_CONCURRENT_HASHES = 2;
export const TEMP_PASSWORD_LENGTH = 16;
export const TEMP_PASSWORD_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";

// Upper bounds on parameters read back from a stored string.
const MAX_N = 1 << 20;
const MAX_R = 32;
const MAX_P = 16;

export type PasswordRule = "length" | "common" | "username";

export type PasswordPolicyResult = { ok: true } | { ok: false; rule: PasswordRule };

/** Unicode NFKC (Req 8.6). Applied before the policy, hashing and verification. */
export function normalisePassword(password: string): string {
  return password.normalize("NFKC");
}

/**
 * Accepts the password iff its NFKC length is 10 to 128 characters, it is not on the
 * Common Password List and it differs from the username without case. No character-class
 * rules (Req 8.7).
 */
export function validatePasswordPolicy(password: string, username: string): PasswordPolicyResult {
  const normalised = normalisePassword(password);
  const length = Array.from(normalised).length;
  if (length < PASSWORD_MIN_LENGTH || length > PASSWORD_MAX_LENGTH) return { ok: false, rule: "length" };
  if (isCommonPassword(normalised)) return { ok: false, rule: "common" };
  if (normalised.toLowerCase() === normalisePassword(username).toLowerCase()) {
    return { ok: false, rule: "username" };
  }
  return { ok: true };
}

/** Counting semaphore that bounds concurrent scrypt work, so peak memory stays bounded. */
export class Semaphore {
  private available: number;
  private readonly waiters: Array<() => void> = [];

  constructor(permits: number) {
    this.available = permits;
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.available > 0) {
      this.available -= 1;
    } else {
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    try {
      return await task();
    } finally {
      const next = this.waiters.shift();
      if (next) next();
      else this.available += 1;
    }
  }
}

const hashSemaphore = new Semaphore(MAX_CONCURRENT_HASHES);

function maxmemFor(params: ScryptParams): number {
  return Math.max(SCRYPT_MAXMEM, 130 * params.N * params.r);
}

function deriveKey(password: string, salt: Buffer, params: ScryptParams): Promise<Buffer> {
  return hashSemaphore.run(
    () =>
      new Promise<Buffer>((resolve, reject) => {
        scrypt(
          normalisePassword(password),
          salt,
          KEY_BYTES,
          { N: params.N, r: params.r, p: params.p, maxmem: maxmemFor(params) },
          (err, key) => {
            // Fixed message: the underlying error text is not passed on.
            if (err) reject(new Error("Password hashing failed."));
            else resolve(key);
          },
        );
      }),
  );
}

function isPowerOfTwo(n: number): boolean {
  return Number.isInteger(n) && n >= 2 && (n & (n - 1)) === 0;
}

function validParams(params: ScryptParams): boolean {
  return (
    isPowerOfTwo(params.N) &&
    params.N <= MAX_N &&
    Number.isInteger(params.r) &&
    params.r >= 1 &&
    params.r <= MAX_R &&
    Number.isInteger(params.p) &&
    params.p >= 1 &&
    params.p <= MAX_P
  );
}

interface ParsedHash extends ScryptParams {
  salt: Buffer;
  hash: Buffer;
}

function parseStored(stored: string): ParsedHash | null {
  if (typeof stored !== "string") return null;
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return null;
  const [, n, r, p, saltB64, hashB64] = parts;
  if (!/^\d+$/.test(n) || !/^\d+$/.test(r) || !/^\d+$/.test(p)) return null;
  const params = { N: Number(n), r: Number(r), p: Number(p) };
  if (!validParams(params)) return null;
  const salt = Buffer.from(saltB64, "base64");
  const hash = Buffer.from(hashB64, "base64");
  if (salt.length === 0 || hash.length === 0) return null;
  return { ...params, salt, hash };
}

/**
 * Hashes the password into `scrypt$N$r$p$saltB64$hashB64` with a random 16-byte salt.
 * `params` is for tests only; the default is the production cost (Req 8.9).
 */
export async function hashPassword(
  password: string,
  params: ScryptParams = DEFAULT_SCRYPT_PARAMS,
): Promise<string> {
  if (!validParams(params)) throw new Error("Invalid scrypt cost parameters.");
  const salt = randomBytes(SALT_BYTES);
  const key = await deriveKey(password, salt, params);
  return `scrypt$${params.N}$${params.r}$${params.p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

/**
 * Compares in constant time (Req 8.10). The cost is read from the stored string.
 * An unreadable stored value returns false.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parseStored(stored);
  if (!parsed) return false;
  const key = await deriveKey(password, parsed.salt, parsed);
  // The derived key has the stored length, so timingSafeEqual cannot throw on a length mismatch.
  if (key.length !== parsed.hash.length) {
    const padded = Buffer.alloc(parsed.hash.length);
    key.copy(padded, 0, 0, Math.min(key.length, padded.length));
    timingSafeEqual(padded, parsed.hash);
    return false;
  }
  return timingSafeEqual(key, parsed.hash);
}

/** True when the stored cost is weaker than `current` in any parameter, or unreadable (Req 8.11). */
export function needsRehash(stored: string, current: ScryptParams = DEFAULT_SCRYPT_PARAMS): boolean {
  const parsed = parseStored(stored);
  if (!parsed) return true;
  return parsed.N < current.N || parsed.r < current.r || parsed.p < current.p;
}

/** 16 characters from an unambiguous alphabet, drawn with `crypto.randomInt` (Req 25.3). */
export function generateTemporaryPassword(): string {
  let out = "";
  for (let i = 0; i < TEMP_PASSWORD_LENGTH; i += 1) {
    out += TEMP_PASSWORD_ALPHABET[randomInt(TEMP_PASSWORD_ALPHABET.length)];
  }
  return out;
}
