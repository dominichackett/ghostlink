// Last Known Configuration Snapshot (ghostlink-admin-maps, Req 3.4, 3.7).
// A JSON file `{ version, config }` that the Config Provider writes after a database configuration is activated and reads
// at start when MySQL is unavailable. Reads validate with `validateConfig`, so a damaged or hand-edited file is refused and
// the caller falls back to the Seed File. Writes go to a temporary file in the same folder, are flushed, and are then
// renamed over the snapshot, so a reader sees the old or the new file and never a partial one.
//
// Windows: `rename` onto an existing file can fail with EPERM, EACCES or EBUSY while another process (a virus scanner, an
// editor, a reader) holds the target open. The write retries the rename a few times with a short pause. If it still fails,
// the old snapshot is left in place and the error is thrown. The old file is never deleted first, because that would leave
// no snapshot at all if the second step failed.
import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { validateConfig, type ResolvedConfig, type SystemConfig } from "../../../config/config-schema";

export const DEFAULT_SNAPSHOT_PATH = path.join(".cache", "config-snapshot.json");

/** `GHOSTLINK_CONFIG_SNAPSHOT` or `.cache/config-snapshot.json`, resolved against the working directory. */
export function defaultSnapshotPath(env: Record<string, string | undefined> = process.env): string {
  const fromEnv = env.GHOSTLINK_CONFIG_SNAPSHOT?.trim();
  return path.resolve(fromEnv ? fromEnv : DEFAULT_SNAPSHOT_PATH);
}

export interface SnapshotData {
  /** Configuration Version the snapshot was written at. */
  version: number;
  config: SystemConfig;
}

export type SnapshotReadResult =
  | { ok: true; version: number; config: ResolvedConfig }
  | { ok: false; reason: "MISSING" | "INVALID"; errors: string[] };

/** The raw configuration without the values `validateConfig` derives, so the file holds only what the tables hold. */
function stripDerived(config: SystemConfig | ResolvedConfig): SystemConfig {
  const { derived: _derived, ...rest } = config as ResolvedConfig;
  return rest as SystemConfig;
}

/** Reads and validates the snapshot. Never throws: a missing file is `MISSING`, anything unusable is `INVALID`. */
export async function readSnapshot(file: string): Promise<SnapshotReadResult> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { ok: false, reason: "MISSING", errors: [] };
    return { ok: false, reason: "INVALID", errors: [`cannot read the snapshot: ${(e as Error).message}`] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: "INVALID", errors: ["the snapshot is not valid JSON"] };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, reason: "INVALID", errors: ["the snapshot is not an object"] };
  }
  const { version, config } = parsed as { version?: unknown; config?: unknown };
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1) {
    return { ok: false, reason: "INVALID", errors: ["the snapshot version is not a positive whole number"] };
  }
  if (typeof config !== "object" || config === null || Array.isArray(config)) {
    return { ok: false, reason: "INVALID", errors: ["the snapshot has no configuration"] };
  }
  let result: ReturnType<typeof validateConfig>;
  try {
    result = validateConfig(config as SystemConfig);
  } catch (e) {
    // validateConfig expects the typed shape. A hand-edited file can break that in ways it does not guard against.
    return { ok: false, reason: "INVALID", errors: [`the snapshot configuration cannot be validated: ${(e as Error).message}`] };
  }
  if (!result.valid) return { ok: false, reason: "INVALID", errors: result.errors };
  return { ok: true, version, config: result.config };
}

const RENAME_RETRY_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);

export interface WriteSnapshotOptions {
  /** Rename attempts before giving up. Default 6. */
  renameAttempts?: number;
  /** Pause before a retry, multiplied by the attempt number. Default 25 ms. */
  renameDelayMs?: number;
  /** Test hook: replaces `fs.rename`. */
  renameImpl?: (from: string, to: string) => Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Writes the snapshot atomically (temporary file, flush, rename). Throws when the file cannot be replaced. The previous
 * snapshot is then still intact and the temporary file is removed.
 */
export async function writeSnapshot(file: string, data: SnapshotData, opts: WriteSnapshotOptions = {}): Promise<void> {
  const target = path.resolve(file);
  const dir = path.dirname(target);
  await mkdir(dir, { recursive: true });
  const body = `${JSON.stringify({ version: data.version, config: stripDerived(data.config) }, null, 2)}\n`;
  // Unique per write, so two writers in one process or two processes never share a temporary file.
  const temp = path.join(dir, `.${path.basename(target)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
  const doRename = opts.renameImpl ?? rename;
  const attempts = Math.max(1, opts.renameAttempts ?? 6);
  const delay = opts.renameDelayMs ?? 25;
  try {
    const handle = await open(temp, "wx", 0o600);
    try {
      await handle.writeFile(body, "utf8");
      await handle.sync(); // data reaches the disk before the rename makes it the snapshot
    } finally {
      await handle.close();
    }
    for (let attempt = 1; ; attempt += 1) {
      try {
        await doRename(temp, target);
        return;
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (attempt >= attempts || !code || !RENAME_RETRY_CODES.has(code)) throw e;
        await sleep(delay * attempt);
      }
    }
  } catch (e) {
    await unlink(temp).catch(() => undefined);
    throw e;
  }
}
