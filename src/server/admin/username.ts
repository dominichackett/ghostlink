// Admin Username rules (Req 8.2, 8.3, 8.4, 8.5, 8.21).

/** Names the Configuration Audit Trail uses as actors (Req 8.4). */
export const RESERVED_USERNAMES: readonly string[] = ["system", "host-cli"];

/** 3 to 32 characters, starts with a letter or digit (Req 8.2). Applied to the lowercase form. */
export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,31}$/;

export type UsernameRule = "pattern" | "reserved";

export type UsernameResult =
  | { ok: true; username: string }
  | { ok: false; rule: UsernameRule };

/** Lowercase conversion; two usernames are the same when equal after it (Req 8.3). */
export function normaliseUsername(s: string): string {
  return s.toLowerCase();
}

/** Accepts `s` iff its lowercase form matches the pattern and is not reserved (Req 8.21). */
export function validateUsername(s: string): UsernameResult {
  const username = normaliseUsername(s);
  if (!USERNAME_PATTERN.test(username)) return { ok: false, rule: "pattern" };
  if (RESERVED_USERNAMES.includes(username)) return { ok: false, rule: "reserved" };
  return { ok: true, username };
}
