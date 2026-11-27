// Shared flow of the Host Commands (ghostlink-admin-maps Req 8.13-8.16, 25.13, 25.14): validation before any
// connection, password entry, the MySQL connection and the pool close. Scripts stay thin and tests inject the
// input, the output and the connection.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DrizzleAccountRepo } from "../../src/server/admin/drizzle-account-repo";
import { AdminService } from "../../src/server/admin/admin-service";
import { validatePasswordPolicy, type PasswordRule } from "../../src/server/admin/password";
import { validateUsername } from "../../src/server/admin/username";
import { createPool } from "../../src/server/db/pool";
import { HostInputError, parseHostArgs, type HostInput } from "./host-prompt";

/** Rule-specific messages, the same text the Admin API returns for the same rule (admin-service.ts). */
export const PASSWORD_RULE_MESSAGES: Record<PasswordRule, string> = {
  length: "The password is not 10 to 128 characters long. Use 10 to 128 characters.",
  common: "The password is on the list of common passwords. Choose a different password.",
  username: "The password equals the username. Choose a different password.",
};
export const USERNAME_RULE_MESSAGES = {
  pattern: "The username must be 3 to 32 characters from a-z, 0-9, full stop, underscore and hyphen, and start with a letter or digit.",
  reserved: "The username is reserved. Choose a different username.",
} as const;

export const EXIT_OK = 0;
export const EXIT_FAILED = 1;
export const EXIT_USAGE = 2;

/** The AdminService operations a Host Command calls. */
export type HostService = Pick<AdminService, "createFirstAccountFromHost" | "resetPasswordFromHost">;

export interface HostConnection {
  service: HostService;
  /** Closes the connection pool. Called once, on every path after `connect` succeeded. */
  close(): Promise<void>;
}

export interface HostDeps {
  input: HostInput;
  out: (line: string) => void;
  err: (line: string) => void;
  connect: () => Promise<HostConnection>;
}

/** Builds the pool and the Drizzle account repo from the MYSQL_* variables. Throws when a variable is missing. */
export async function connectMysql(env: Record<string, string | undefined> = process.env): Promise<HostConnection> {
  const pool = createPool({ poolSize: 2 }, env);
  try {
    const conn = await pool.getConnection();
    conn.release();
  } catch (e) {
    await pool.end().catch(() => undefined);
    throw e;
  }
  const service = new AdminService({ repo: DrizzleAccountRepo.fromPool(pool) });
  return { service, close: () => pool.end() };
}

export function messageOf(e: unknown): string {
  return e instanceof Error && e.message ? e.message : String(e);
}

/** True when the module is the entry script (so importing it in a test runs nothing). */
export function isMain(metaUrl: string): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  const a = resolve(fileURLToPath(metaUrl));
  const b = resolve(entry);
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

export type Checked<T> = { ok: true; value: T } | { ok: false; message: string };

/** Validates a new Admin Username before any connection (Req 8.13). Returns the lowercase form. */
export function checkNewUsername(raw: string): Checked<string> {
  const r = validateUsername(raw);
  return r.ok ? { ok: true, value: r.username } : { ok: false, message: USERNAME_RULE_MESSAGES[r.rule] };
}

export function checkPassword(password: string, username: string): Checked<string> {
  const r = validatePasswordPolicy(password, username);
  return r.ok ? { ok: true, value: password } : { ok: false, message: PASSWORD_RULE_MESSAGES[r.rule] };
}

export interface CommandArgs {
  username?: string;
  passwordStdin: boolean;
}

/** Parses the arguments, reporting a refusal or a usage error on `err`. */
export function readArgs(argv: readonly string[], deps: HostDeps): CommandArgs | undefined {
  const parsed = parseHostArgs(argv);
  if (!parsed.ok) {
    deps.err(parsed.message);
    return undefined;
  }
  return parsed;
}

/**
 * The password: first line of standard input with `--password-stdin`, otherwise two hidden prompts that must match.
 * Returns an error message instead of throwing for the expected failures.
 */
export async function obtainPassword(passwordStdin: boolean, label: string, input: HostInput): Promise<Checked<string>> {
  try {
    if (passwordStdin) return { ok: true, value: await input.readStdinLine() };
    const first = await input.readSecret(`${label}: `);
    const second = await input.readSecret(`${label} again: `);
    if (first !== second) return { ok: false, message: "The two passwords differ. Run the command again and type the same password twice." };
    return { ok: true, value: first };
  } catch (e) {
    if (e instanceof HostInputError) return { ok: false, message: e.message };
    throw e;
  }
}

/** Reads the username from `--username` or a prompt. */
export async function obtainUsername(args: CommandArgs, input: HostInput): Promise<Checked<string>> {
  if (args.username !== undefined) return { ok: true, value: args.username };
  if (args.passwordStdin) {
    return { ok: false, message: "--password-stdin uses standard input for the password, so the username cannot be prompted. Add --username <name>." };
  }
  try {
    return { ok: true, value: (await input.readLine("Admin Username: ")).trim() };
  } catch (e) {
    if (e instanceof HostInputError) return { ok: false, message: e.message };
    throw e;
  }
}

/** Connects, runs `fn`, and closes the pool on every path. Connection and database errors become `message`. */
export async function withConnection<T>(
  deps: HostDeps,
  fn: (service: HostService) => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; message: string }> {
  let conn: HostConnection;
  try {
    conn = await deps.connect();
  } catch (e) {
    return { ok: false, message: `Cannot connect to MySQL: ${messageOf(e).replace(/\.?\s*$/, ".")} Check the MYSQL_* variables in .env.local and that MySQL is running.` };
  }
  try {
    return { ok: true, value: await fn(conn.service) };
  } catch (e) {
    return { ok: false, message: `The database request failed: ${messageOf(e)}` };
  } finally {
    await conn.close().catch(() => undefined);
  }
}
